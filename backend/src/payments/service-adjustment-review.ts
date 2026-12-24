import { moneyPence, splitMarketplaceGross } from '../services/marketplace-money';
import { calculateProviderProcessingSettlement, PROVIDER_PROCESSING_POLICY } from '../services/marketplace-provider-fees';

type Original = { chargeId: string; paymentIntentId: string; balanceTransactionId: string; grossPence: number; processingFeePence: number; testMode: boolean };
const review = (reason: string) => ({ status: 'REVIEW_REQUIRED' as const, reason });
const ref = (value: any) => typeof value === 'string' ? value : value?.id;
const id = (value: unknown, prefix: string) => typeof value === 'string' && value.startsWith(prefix) && value.length > prefix.length && value.length <= 255;
const complete = (list: any) => list?.object === 'list' && list.has_more === false && Array.isArray(list.data) && list.data.length <= 100;

// Signed fee credits reduce the original debit. Reject taxes, conversions and
// unexplained net movements instead of attributing them to the supplier.
function movement(row: any, source: string, seen: Set<string>) {
    if (row?.object !== 'balance_transaction' || !id(row.id,'txn_') || seen.has(row.id) ||
        ref(row.source) !== source || row.currency !== 'gbp' || row.exchange_rate != null ||
        row.status !== 'available' || !Number.isSafeInteger(row.amount) ||
        !Number.isSafeInteger(row.fee) || row.net !== row.amount - row.fee || !Array.isArray(row.fee_details)) throw Error();
    seen.add(row.id);
    moneyPence(Math.abs(row.amount)); moneyPence(Math.abs(row.fee));
    let fee = 0;
    for (const item of row.fee_details) {
        if (item?.type !== 'stripe_fee' || item.application != null || item.currency !== 'gbp' ||
            !Number.isSafeInteger(item.amount)) throw Error();
        fee += item.amount;
        moneyPence(Math.abs(fee));
    }
    if (fee !== row.fee) throw Error();
}

/** Read-only, cumulative per-charge figures. Never a transfer instruction or an invoice. */
export function verifiedMovements(original: Original, charge: any, refunds: any, disputes: any, supplierBearsWonFee = false, overlap?: 'FINAL_REMAINDER_REVIEW') {
    const { chargeId, paymentIntentId, balanceTransactionId, grossPence, processingFeePence, testMode } = original;
    if (charge?.object !== 'charge' || charge.id !== chargeId || ref(charge.payment_intent) !== paymentIntentId ||
        !id(balanceTransactionId,'txn_') || ref(charge.balance_transaction) !== balanceTransactionId ||
        charge.currency !== 'gbp' || charge.livemode !== !testMode || charge.status !== 'succeeded' ||
        charge.amount !== grossPence || charge.amount_captured !== grossPence || charge.paid !== true || charge.captured !== true)
        return review('CHARGE');
    if (!complete(refunds) || !complete(disputes)) return review('INCOMPLETE_HISTORY');
    // The original processing debit cannot also be a refund credit or dispute movement.
    const seen = new Set<string>([balanceTransactionId]);
    let refunded = 0, credits = 0, lost = 0, disputeFees = 0;
    try {
        if (moneyPence(grossPence) === 0 || moneyPence(processingFeePence) > grossPence || typeof testMode !== 'boolean') return review('ORIGINAL_AMOUNT');
        const bound = (item: any) => ref(item.charge) === chargeId && ref(item.payment_intent) === paymentIntentId &&
            item.currency === 'gbp' && moneyPence(item.amount) > 0 && !seen.has(item.id);
        for (const refund of refunds.data) {
            if (refund?.object !== 'refund' || !id(refund.id,'re_') || !bound(refund)) return review('REFUND_BINDING');
            seen.add(refund.id);
            if (refund.status !== 'succeeded' || refund.failure_balance_transaction != null) return review('REFUND_STATUS');
            const row = refund.balance_transaction;
            if (row?.status === 'pending') return review('MOVEMENT_PENDING');
            movement(row, refund.id, seen);
            if (row.type !== 'refund' || row.amount !== -refund.amount || row.fee > 0) return review('REFUND_MOVEMENT');
            refunded += refund.amount;
            credits -= row.fee;
        }
        if (refunded !== charge.amount_refunded || charge.refunded !== (refunded === grossPence) ||
            refunded > grossPence || credits > processingFeePence) return review('REFUND_TOTAL');
        if (charge.disputed !== (disputes.data.length > 0)) return review('DISPUTE_HISTORY');
        for (const dispute of disputes.data) {
            if (dispute?.object !== 'dispute' || !(id(dispute.id,'dp_') || id(dispute.id,'du_')) || !bound(dispute) ||
                dispute.livemode !== !testMode) return review('DISPUTE_BINDING');
            seen.add(dispute.id);
            if (!['lost','won'].includes(dispute.status)) return review('DISPUTE_OPEN');
            if (!Array.isArray(dispute.balance_transactions) || !dispute.balance_transactions.length) return review('DISPUTE_MOVEMENTS');
            let principal = 0, fees = 0, withdrawn = 0;
            for (const row of dispute.balance_transactions) {
                if (row?.status === 'pending') return review('MOVEMENT_PENDING');
                movement(row, dispute.id, seen);
                if (row.type !== 'adjustment' || !['dispute','dispute_reversal'].includes(row.reporting_category) ||
                    (row.amount < 0 && row.reporting_category !== 'dispute') ||
                    (row.amount > 0 && row.reporting_category !== 'dispute_reversal'))
                    return review('DISPUTE_MOVEMENTS');
                principal -= row.amount; fees += row.fee;
                if (row.amount < 0) withdrawn -= row.amount;
                moneyPence(Math.abs(principal)); moneyPence(Math.abs(fees));
            }
            if (dispute.amount > grossPence || withdrawn !== dispute.amount || principal < 0 || principal > dispute.amount || fees < 0 ||
                (dispute.status === 'won' ? principal !== 0 : principal === 0)) return review('DISPUTE_TOTAL');
            if (dispute.status === 'won' && fees > 0 && !supplierBearsWonFee) return review('WON_FEE_REVIEW');
            lost += principal; disputeFees += fees;
        }
        if (refunded + lost > grossPence) return review('REFUND_DISPUTE_OVERLAP');
        if (refunded && disputes.data.length && overlap==='FINAL_REMAINDER_REVIEW') {
            // Only a fully restored win or loss of the exact unrefunded principal
            // has an unambiguous service and customer-charge split.
            const remaining=grossPence-refunded;
            if (disputes.data.length!==1 || disputes.data[0].amount>remaining ||
                (lost!==0 && lost!==remaining)) return review('REFUND_DISPUTE_OVERLAP');
        } else if (refunded && lost) return review('REFUND_DISPUTE_OVERLAP');
        return {status:'VERIFIED' as const,refunded,credits,lost,disputeFees:moneyPence(disputeFees)};
    } catch { return review('UNVERIFIED_MOVEMENT'); }
}

export function reviewAdjustments(original: Original, charge: any, refunds: any, disputes: any) {
    const movements=verifiedMovements(original,charge,refunds,disputes);
    if (movements.status!=='VERIFIED') return movements;
    const {grossPence,processingFeePence}=original;
    const {refunded,credits,lost,disputeFees}=movements;
    // Verified fee evidence does not establish authority to recover it from a connected account.
    // UK standard Connect pricing restricts dispute-fee pass-through. Hold live allocation
    // and receipt/preview authorization for manual review; preserve historical terms and
    // sandbox-only diagnostic calculations. Do not silently change the principal split.
    if (!original.testMode && disputeFees > 0) return review('DISPUTE_FEE_AUTHORITY_REQUIRED');
    try {
        const allocation = calculateProviderProcessingSettlement({ policyVersion: PROVIDER_PROCESSING_POLICY,
            grossPence, refundedPence: refunded + lost, processingFeePence, processingFeeReturnedPence: credits });
        // Difference of rounded totals keeps successive credits consistent to the penny.
        const originalCommissionPence = splitMarketplaceGross(grossPence).platformFeePence;
        const facts = { originalCommissionPence, remainingServicePence: allocation.remainingServicePence,
            reversedCommissionPence: originalCommissionPence - allocation.platformFeePence,
            currency: 'gbp', grossPence, refundedPence: refunded, processingFeePence,
            processingFeeReturnedPence: credits, retainedProcessingFeePence: allocation.retainedProcessingFeePence,
            lostPrincipalPence: lost, disputeFeePence: moneyPence(disputeFees) };
        // Commission is reversed on unrecovered principal. Report refunds and chargebacks separately.
        const net = allocation.providerTransferPence - allocation.providerLiabilityPence - disputeFees;
        return { status: 'ALLOCATION_ONLY' as const, ...facts, commissionPence: allocation.platformFeePence,
            commissionVatPence: 0, supplierNetBeforeTransfersPence: net };
    } catch { return review('UNVERIFIED_MOVEMENT'); }
}

type TransferScope = { jobId: string; paymentId: string; chargeId: string; destination: string | null;
    transferIds: string[]; reversalId: string | null; testMode: boolean; grossPence: number; released: boolean };

/** Subtract only the net amount already sent for this booking. A positive or
 * negative difference still needs review of any off-platform collections. */
export function reviewTransferPosition(scope: TransferScope, transfers: any, supplierNet: number) {
    try {
        if (!moneyPence(scope.grossPence) || typeof scope.testMode !== 'boolean' ||
            typeof scope.released !== 'boolean' || supplierNet > scope.grossPence) return review('TRANSFER_AMOUNT');
        moneyPence(Math.abs(supplierNet));
        if (typeof supplierNet !== 'number') return review('TRANSFER_AMOUNT');
    } catch { return review('TRANSFER_AMOUNT'); }
    if (!complete(transfers) || transfers.data.length > 1) return review('TRANSFER_HISTORY');
    const transfer = transfers.data[0];
    let sent = 0, reversed = 0;
    if (!transfer) {
        if (scope.transferIds.length || scope.reversalId || scope.released) return review('TRANSFER_MISSING');
    } else {
        if (!scope.transferIds.length || scope.transferIds.some(value => value !== transfer.id) ||
            !id(transfer.id,'tr_') || transfer.object !== 'transfer' || transfer.currency !== 'gbp' ||
            transfer.livemode !== !scope.testMode || ref(transfer.source_transaction) !== scope.chargeId ||
            !id(scope.destination,'acct_') || ref(transfer.destination) !== scope.destination ||
            transfer.transfer_group !== 'service-job-' + scope.jobId ||
            transfer.metadata?.serviceJobId !== scope.jobId || transfer.metadata?.servicePaymentId !== scope.paymentId ||
            !Number.isSafeInteger(transfer.amount) || transfer.amount <= 0 || transfer.amount > scope.grossPence ||
            !complete(transfer.reversals)) return review('TRANSFER_BINDING');
        sent = transfer.amount;
        const seen = new Set<string>();
        for (const reversal of transfer.reversals.data) {
            if (reversal?.object !== 'transfer_reversal' || !id(reversal.id,'trr_') || seen.has(reversal.id) ||
                ref(reversal.transfer) !== transfer.id || reversal.currency !== 'gbp' ||
                !Number.isSafeInteger(reversal.amount) || reversal.amount <= 0) return review('REVERSAL_BINDING');
            seen.add(reversal.id);
            reversed += reversal.amount;
        }
        if ((scope.reversalId && !seen.has(scope.reversalId)) || reversed > sent ||
            reversed !== transfer.amount_reversed || transfer.reversed !== (sent === reversed)) return review('REVERSAL_TOTAL');
    }
    const difference = supplierNet - sent + reversed;
    try { moneyPence(Math.abs(difference)); } catch { return review('TRANSFER_AMOUNT'); }
    return { status: 'ALLOCATION_ONLY' as const, transferredPence: sent, reversedPence: reversed,
        differenceBeforeOtherRecoveriesPence: difference };
}
