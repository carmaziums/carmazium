import { customerChargeCheckoutItems, customerChargeRefund } from '../services/marketplace-customer-charge';
import { moneyPence } from '../services/marketplace-money';

type Price = Parameters<typeof customerChargeRefund>[0];
type Refund = {
    id: string; status: string; movementStatus: string; servicePence: number;
    customerPence: number; processingCreditPence: number;
};

// The caller must verify Stripe identities, currency, complete lists and payment
// bindings first. Refunds are ordered by the recorded service refund sequence.
// This projection never authorises collection, payout or an additional refund.
export function reviewCustomerChargePosition(price: Price, evidence: {
    processingPence: number; transferredPence: number; reversedPence: number;
    chargedPence: number; refundedPence: number; disputed: boolean; refunds: Refund[];
}) {
    const review = {status:'REVIEW_REQUIRED' as const};
    try {
        customerChargeCheckoutItems(price);
        const {processingPence,transferredPence,reversedPence,chargedPence,refundedPence}=evidence;
        for(const n of [processingPence,transferredPence,reversedPence,chargedPence,refundedPence]) moneyPence(n);
        if(evidence.disputed!==false || chargedPence!==price.grossPence || reversedPence>transferredPence ||
            (transferredPence!==0 && transferredPence!==price.contractorPence)) return review;
        const seen=new Set<string>();
        let prior=0,customer=0,credits=0,commission=price.platformFeePence,
            supplier=price.contractorPence,charge=price.customerServiceChargePence;
        for(const row of evidence.refunds) {
            if(!row.id || seen.has(row.id) || row.status!=='succeeded' || row.movementStatus!=='available') return review;
            seen.add(row.id);
            const plan=customerChargeRefund(price,prior,row.servicePence);
            if(row.customerPence!==plan.customerRefundPence) return review;
            credits+=moneyPence(row.processingCreditPence);
            if(credits>processingPence) return review;
            prior=plan.cumulativeServiceRefundPence;
            customer=plan.cumulativeCustomerRefundPence;
            commission=plan.remainingCommissionPence;
            supplier=plan.remainingSupplierPence;
            charge=plan.remainingChargePence;
        }
        if(customer!==refundedPence || supplier+charge+commission!==chargedPence-customer) return review;
        const retainedProcessingPence=processingPence-credits;
        return {status:'RECONCILED' as const,customerRefundedPence:customer,
            customerChargeRefundedPence:price.customerServiceChargePence-charge,
            commissionCreditPence:price.platformFeePence-commission,
            remainingCommissionPence:commission,remainingChargePence:charge,
            remainingSupplierSharePence:supplier,supplierDifferenceBeforeCostsPence:supplier-transferredPence+reversedPence,
            retainedProcessingPence,platformBeforeRecoveryAndOtherCostsPence:commission+charge-retainedProcessingPence,
            retainedRefundCostNeedsReview:customer>0 && retainedProcessingPence>0};
    } catch { return review; }
}

// Rows come from the immutable receipt ledger, including signed corrections.
// Positive remaining amounts are excess recoveries and require manual review.
export function reviewedRecovery(cost:number, credit:number, receipts:ReadonlyArray<{amountPence:number}>) {
    const retained=moneyPence(moneyPence(cost)-moneyPence(credit));
    const recovered=moneyPence(receipts.reduce((total,row)=>{
        moneyPence(Math.abs(row.amountPence));
        const next=total+row.amountPence;
        if (!Number.isSafeInteger(next)) throw Error('Invalid receipt total');
        return next;
    },0));
    return {retained,recovered,remainingPence:recovered-retained};
}
