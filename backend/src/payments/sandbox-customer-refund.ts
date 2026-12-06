import type Stripe from 'stripe';
import { ConflictException } from '@nestjs/common';
import { reviewTransferPosition, verifiedMovements } from './service-adjustment-review';
import { readServiceProcessingFeeEvidence, ServiceProcessingFeeBinding } from './service-processing-fee-evidence';

export const refundWriteDeadline=(createdAt:Date)=>new Date(createdAt.getTime()+23*3600000);

// Only these fixed messages may be written to the administrator history.
export class RefundReview extends ConflictException {
    constructor(readonly guidance:string) { super(guidance); }
}

// One isolated refund per payment. The caller owns the durable
// operation, checks local authority before each write and finalises under lock.
export async function reconcileSandboxRefund(stripe: Stripe, scope: {
    binding: ServiceProcessingFeeBinding; operationId:string; createdAt:Date;
    chargeId:string; feeId:string; processing:number; transferId:string|null; destination:string;
    releaseClaim:string; transferred:number; returnToCustomer:number; recoverFromTransfer:number; revisedTransfer:number;
}, recheck?:()=>Promise<void>, ready?:(destination:string)=>Promise<boolean>) {
    const stop=()=>new ConflictException('Refund requires reconciliation. Resume the same operation after checking its records.');
    const b=scope.binding;
    const metadata={serviceJobId:b.jobId,servicePaymentId:b.paymentId,refundOperation:scope.operationId};
    const options={timeout:8000,maxNetworkRetries:0};
    const write=async (kind:string)=>{
        if (!recheck) throw stop();
        await recheck();
        const age=Date.now()-scope.createdAt.getTime();
        if (!Number.isFinite(age) || age<0 || Date.now()>=refundWriteDeadline(scope.createdAt).getTime())
            throw new RefundReview('The write window has closed. Check Stripe and reconcile existing movements. No new request can be sent from this operation.');
        return {...options,idempotencyKey:'qa-customer-'+scope.operationId+'-'+kind};
    };
    const requireDestination=async()=>{
        if (!ready || !await ready(scope.destination))
            throw new RefundReview('The supplier account is not ready for the revised transfer. Check the account and resume this operation.');
    };
    const matches=(m:Stripe.Metadata|null)=>m?.serviceJobId===b.jobId &&
        m.servicePaymentId===b.paymentId && m.refundOperation===scope.operationId;
    // Read again after each write. A lost response is recovered from canonical
    // lists on the next attempt, with the same key if no object exists yet.
    for (let step=0;step<3;step++) {
        if (!b.testMode || (await stripe.balance.retrieve({},options)).livemode!==false) throw stop();
        const fee=await readServiceProcessingFeeEvidence(stripe,b);
        if (fee.status!=='VERIFIED' || fee.chargeId!==scope.chargeId ||
            fee.balanceTransactionId!==scope.feeId || fee.processingFeePence!==scope.processing) throw stop();
        const [charge,refunds,disputes,transfers]=await Promise.all([
            stripe.charges.retrieve(scope.chargeId,{},options),
            stripe.refunds.list({charge:scope.chargeId,limit:2,expand:['data.balance_transaction']},options),
            stripe.disputes.list({charge:scope.chargeId,limit:1},options),
            stripe.transfers.list({transfer_group:'service-job-'+b.jobId,limit:2},options),
        ]);
        if (charge.balance_transaction!==scope.feeId || disputes.data.length || refunds.data.length>1) throw stop();
        const movements=verifiedMovements({chargeId:scope.chargeId,paymentIntentId:b.paymentIntentId,
            grossPence:b.grossPence,processingFeePence:scope.processing,testMode:true},charge,refunds,disputes);
        if (refunds.data[0]?.status==='pending' ||
            (movements.status==='REVIEW_REQUIRED' && movements.reason==='MOVEMENT_PENDING'))
            throw new RefundReview('Stripe has a pending refund or balance movement. Wait for settlement, then resume this operation.');
        const t=transfers.data[0], refund=refunds.data[0];
        const revised=scope.revisedTransfer;
        if (!Number.isSafeInteger(revised) || revised<0 || revised>b.grossPence-scope.returnToCustomer ||
            (revised && (scope.transferId || scope.transferred || scope.recoverFromTransfer))) throw stop();
        // A revised transfer can only follow the verified refund for this operation.
        // Never adopt another transfer found in the same job group.
        if (revised && t && (!refund || !matches(t.metadata) || t.metadata.settlement!=='revised-share')) throw stop();
        const transferId=scope.transferId ?? (revised && t ? t.id : null);
        const expectedSent=revised && t ? revised : scope.transferred;
        const position=reviewTransferPosition({jobId:b.jobId,paymentId:b.paymentId,chargeId:scope.chargeId,
            grossPence:b.grossPence,testMode:true,destination:scope.destination,released:!!transferId,
            transferIds:transferId?[transferId]:[],reversalId:null},transfers,expectedSent);
        if (movements.status!=='VERIFIED' || position.status!=='ALLOCATION_ONLY' ||
            position.transferredPence!==expectedSent) throw stop();
        if (scope.transferId) {
            if (!t || t.metadata.releaseClaim!==scope.releaseClaim || !t.reversals || t.reversals.data.length>1) throw stop();
        } else if (!revised && (t || scope.returnToCustomer!==b.grossPence || scope.recoverFromTransfer || scope.transferred)) throw stop();
        const reversal=t?.reversals?.data[0];
        if (!reversal && scope.recoverFromTransfer>0) {
            if (refund) throw stop();
            if (!recheck) throw new RefundReview('No matching transfer reversal was found. Check Stripe before resuming the approved reversal.');
            await stripe.transfers.createReversal(t.id,{amount:scope.recoverFromTransfer,metadata},await write('reversal'));
            continue;
        }
        if (position.reversedPence!==scope.recoverFromTransfer) throw stop();
        if (reversal) {
            const txn=reversal.balance_transaction;
            if (!matches(reversal.metadata) || reversal.source_refund!==null ||
                typeof txn!=='string' || !txn.startsWith('txn_') || txn===scope.feeId) throw stop();
            const credit=await stripe.balanceTransactions.retrieve(txn,{},options);
            if (credit.id===txn && credit.source===t.id && credit.status==='pending')
                throw new RefundReview('The transfer reversal credit is pending. Check its availability in Stripe before resuming this operation.');
            if (credit.object!=='balance_transaction' || credit.id!==txn || credit.source!==t.id ||
                credit.type!=='transfer_refund' || credit.reporting_category!=='transfer_reversal' ||
                credit.status!=='available' || credit.currency!=='gbp' || credit.fee!==0 ||
                !Array.isArray(credit.fee_details) || credit.fee_details.length ||
                credit.amount!==scope.recoverFromTransfer || credit.net!==credit.amount) throw stop();
        }
        if (!refund) {
            if (!recheck) throw new RefundReview('No matching customer refund was found. Check Stripe before resuming the approved refund.');
            if (revised) await requireDestination();
            await stripe.refunds.create({charge:scope.chargeId,amount:scope.returnToCustomer,metadata},await write('refund'));
            continue;
        }
        if (!matches(refund.metadata) || movements.refunded!==scope.returnToCustomer) throw stop();
        if (revised && !t) {
            if (!recheck) throw new RefundReview('The customer refund is verified. The revised supplier transfer is still missing. Check Stripe before resuming it.');
            await requireDestination();
            await stripe.transfers.create({
                amount:revised,currency:'gbp',destination:scope.destination,
                source_transaction:scope.chargeId,transfer_group:'service-job-'+b.jobId,
                metadata:{...metadata,settlement:'revised-share'},
            },await write('revised-share'));
            continue;
        }
        return {transferId,refundId:refund.id,reversalId:reversal?.id ?? null,processingCredit:movements.credits};
    }
    throw stop();
}
