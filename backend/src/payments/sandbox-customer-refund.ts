import type Stripe from 'stripe';
import { ConflictException } from '@nestjs/common';
import { reviewTransferPosition, verifiedMovements } from './service-adjustment-review';
import { readServiceProcessingFeeEvidence, ServiceProcessingFeeBinding } from './service-processing-fee-evidence';

export const refundWriteDeadline=(createdAt:Date)=>new Date(createdAt.getTime()+23*3600000);

// Only these fixed messages may be written to the administrator history.
export class RefundReview extends ConflictException {
    constructor(readonly guidance:string) { super(guidance); }
}

export type PriorRefund = {
    operationId:string; refundId:string; reversalId:string|null;
    customer:number; reversed:number; revisedTransfer:number;
};

// One isolated refund per approval. The caller owns the durable
// operation, checks local authority before each write and finalises under lock.
export async function reconcileSandboxRefund(stripe: Stripe, scope: {
    finalDispute?:{id:string;status:'won'|'lost'};
    prior?:PriorRefund[]; binding: ServiceProcessingFeeBinding; operationId:string; createdAt:Date;
    chargeId:string; feeId:string; processing:number; transferId:string|null; destination:string;
    releaseClaim:string; transferred:number; returnToCustomer:number; recoverFromTransfer:number; revisedTransfer:number;
}, recheck?:()=>Promise<void>, ready?:(destination:string)=>Promise<boolean>) {
    const stop=()=>new ConflictException('Refund requires reconciliation. Resume the same operation after checking its records.');
    const bank=scope.finalDispute;
    if (bank && (recheck || ready)) throw stop();
    const b=scope.binding, prior=scope.prior ?? [];
    // Validate all approved monetary amounts before any reversal or refund write.
    const pence=(n:number)=>Number.isSafeInteger(n) && n>=0;
    const approvalId=(id:unknown):id is string=>typeof id==="string" && id.length>0 && id.trim()===id;
    if (b.testMode!==true || !approvalId(scope.operationId)) throw stop();
    if (!pence(b.grossPence) || !b.grossPence || !pence(scope.returnToCustomer) || !scope.returnToCustomer ||
        !pence(scope.transferred) || scope.transferred>b.grossPence || !pence(scope.recoverFromTransfer) ||
        !pence(scope.revisedTransfer) ||
        prior.length>=100 || (prior.length && (!scope.transferId || scope.revisedTransfer))) throw stop();
    for (const row of prior) {
        if (!pence(row.customer) || !row.customer || !pence(row.reversed) || !pence(row.revisedTransfer) ||
            row.customer>b.grossPence || row.reversed>scope.transferred || row.revisedTransfer>b.grossPence) throw stop();
    }
    // Each completed approval must be distinct from the current approval and
    // every other historical approval before reusing any Stripe idempotency key.
    const operations=new Set<string>([scope.operationId]);
    for (const row of prior) {
        if (!approvalId(row.operationId) || operations.has(row.operationId)) throw stop();
        operations.add(row.operationId);
    }
    const previousCustomer=prior.reduce((n,r)=>n+r.customer,0);
    const previousReversed=prior.reduce((n,r)=>n+r.reversed,0);
    if (previousCustomer+scope.returnToCustomer>b.grossPence ||
        previousReversed+scope.recoverFromTransfer>scope.transferred) throw stop();
    const metadata={serviceJobId:b.jobId,servicePaymentId:b.paymentId,refundOperation:scope.operationId};
    const options={timeout:8000,maxNetworkRetries:0};
    const write=async (kind:string)=>{
        if (!recheck) throw stop();
        const assertWriteWindow=()=>{
            const age=scope.createdAt instanceof Date ? Date.now()-scope.createdAt.getTime() : NaN;
            if (!Number.isFinite(age) || age<0 || age>=23*3600000)
                throw new RefundReview('The write window has closed. Check Stripe and reconcile existing movements. No new request can be sent from this operation.');
        };
        // Reject stale authority before consulting the administrator and again
        // after the awaited recheck, which may cross the write deadline.
        assertWriteWindow();
        await recheck();
        assertWriteWindow();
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
        if (b.testMode!==true || (await stripe.balance.retrieve({},options)).livemode!==false) throw stop();
        const fee=await readServiceProcessingFeeEvidence(stripe,b);
        if (fee.status!=='VERIFIED' || fee.chargeId!==scope.chargeId ||
            fee.balanceTransactionId!==scope.feeId || fee.processingFeePence!==scope.processing) throw stop();
        const [charge,refunds,disputes,transfers]=await Promise.all([
            stripe.charges.retrieve(scope.chargeId,{},options),
            stripe.refunds.list({charge:scope.chargeId,limit:100,expand:['data.balance_transaction']},options),
            stripe.disputes.list({charge:scope.chargeId,limit:1},options),
            stripe.transfers.list({transfer_group:'service-job-'+b.jobId,limit:2},options),
        ]);
        if (charge.balance_transaction!==scope.feeId || disputes.data.length!==(bank?1:0) ||
            (bank && (disputes.data[0].id!==bank.id || disputes.data[0].status!==bank.status || refunds.data.length!==prior.length+1)) ||
            refunds.data.length>prior.length+1) throw stop();
        const movements=verifiedMovements({chargeId:scope.chargeId,paymentIntentId:b.paymentIntentId,balanceTransactionId:scope.feeId,
            grossPence:b.grossPence,processingFeePence:scope.processing,testMode:true},charge,refunds,disputes,!!bank,bank?'FINAL_REMAINDER_REVIEW':undefined);
        if (refunds.data.some(r=>r.status==='pending') ||
            (movements.status==='REVIEW_REQUIRED' && movements.reason==='MOVEMENT_PENDING'))
            throw new RefundReview('Stripe has a pending refund or balance movement. Wait for settlement, then resume this operation.');
        const t=transfers.data[0];
        if (t?.reversals?.has_more) {
            const page=await stripe.transfers.listReversals(t.id,{limit:100},options);
            if (page.has_more) throw stop();
            t.reversals=page;
        }
        const known=(m:Stripe.Metadata|null,op:string)=>m?.serviceJobId===b.jobId &&
            m.servicePaymentId===b.paymentId && m.refundOperation===op;
        for (const row of prior) {
            const found=refunds.data.find(r=>r.id===row.refundId);
            if (!found || !known(found.metadata,row.operationId) || found.amount!==row.customer) throw stop();
        }
        const extra=refunds.data.filter(r=>!prior.some(row=>row.refundId===r.id));
        if (extra.length>1 || extra.length+prior.length!==refunds.data.length) throw stop();
        const refund=extra[0];
        if (refund && (!matches(refund.metadata) || refund.amount!==scope.returnToCustomer)) throw stop();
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
            if (!t || !t.reversals) throw stop();
            const first=prior[0];
            if (first?.revisedTransfer) {
                if (t.amount!==first.revisedTransfer || !known(t.metadata,first.operationId) ||
                    t.metadata.settlement!=='revised-share') throw stop();
            } else if (t.metadata.releaseClaim!==scope.releaseClaim) throw stop();
        } else if (!revised && (t || scope.returnToCustomer!==b.grossPence || scope.recoverFromTransfer || scope.transferred)) throw stop();
        const reversals=t?.reversals?.data ?? [];
        const used=new Set([scope.feeId,...refunds.data.map(r=>typeof r.balance_transaction==='string'
            ? r.balance_transaction : r.balance_transaction?.id)]);
        if (bank) for (const movement of disputes.data[0].balance_transactions) {
            if (used.has(movement.id)) throw stop();
            used.add(movement.id);
        }
        const verifyCredit=async (r:Stripe.TransferReversal,op:string,amount:number)=>{
            const txn=r.balance_transaction;
            if (!t || !known(r.metadata,op) || r.amount!==amount || r.source_refund!==null ||
                typeof txn!=='string' || !txn.startsWith('txn_') || used.has(txn)) throw stop();
            used.add(txn);
            const credit=await stripe.balanceTransactions.retrieve(txn,{},options);
            if (credit.id===txn && credit.source===t.id && credit.status==='pending')
                throw new RefundReview('The transfer reversal credit is pending. Check its availability in Stripe before resuming this operation.');
            if (credit.object!=='balance_transaction' || credit.id!==txn || credit.source!==t.id ||
                credit.type!=='transfer_refund' || credit.reporting_category!=='transfer_reversal' ||
                credit.status!=='available' || credit.currency!=='gbp' || credit.exchange_rate != null || credit.fee!==0 ||
                !Array.isArray(credit.fee_details) || credit.fee_details.length ||
                credit.amount!==amount || credit.net!==credit.amount) throw stop();
        };
        for (const row of prior) {
            if (!row.reversed && !row.reversalId) continue;
            const r=reversals.find(item=>item.id===row.reversalId);
            if (!r || !row.reversed) throw stop();
            await verifyCredit(r,row.operationId,row.reversed);
        }
        const other=reversals.filter(r=>!prior.some(row=>row.reversalId===r.id));
        if (other.length>1) throw stop();
        const reversal=other[0];
        if (!reversal && scope.recoverFromTransfer>0) {
            if (!t || refund || position.reversedPence!==previousReversed) throw stop();
            if (!recheck) throw new RefundReview('No matching transfer reversal was found. Check Stripe before resuming the approved reversal.');
            await stripe.transfers.createReversal(t.id,{amount:scope.recoverFromTransfer,metadata},await write('reversal'));
            continue;
        }
        if (position.reversedPence!==previousReversed+scope.recoverFromTransfer) throw stop();
        if (reversal) await verifyCredit(reversal,scope.operationId,scope.recoverFromTransfer);
        if (!refund) {
            if (!recheck) throw new RefundReview('No matching customer refund was found. Check Stripe before resuming the approved refund.');
            if (revised) await requireDestination();
            await stripe.refunds.create({charge:scope.chargeId,amount:scope.returnToCustomer,metadata},await write('refund'));
            continue;
        }
        if (!matches(refund.metadata) || movements.refunded!==previousCustomer+scope.returnToCustomer) throw stop();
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
        return {transferId,refundId:refund.id,reversalId:reversal?.id ?? null,processingCredit:movements.credits,
            ...(bank ? {bank:{status:bank.status,lost:movements.lost,fees:movements.disputeFees}} : {})};
    }
    throw stop();
}
