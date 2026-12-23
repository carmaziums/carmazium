import { calculateMarketplacePrice, PricingRule } from '../services/marketplace-pricing';
import { customerChargeSplit, customerChargeCheckoutItems, customerChargeRefund, customerChargePosition } from '../services/marketplace-customer-charge';
import { reviewCustomerChargePosition, reviewedRecovery } from './customer-charge-review';
import { customerChargeTerms, reviewsWholeRefundFee } from '../services/provider-fee-policy.document';

// Cross-module acceptance fixture, not a VAT invoice or a live processor tariff.
describe('Current customer charge: VAT-inclusive supplier price through settlement review', () => {
    it.each([
        ['EXCLUSIVE', 10000],
        ['INCLUSIVE', 12000],
    ] as const)('preserves the supplier VAT basis (%s), proportional credits and a single retained fee', (mode, pricePence) => {
        const rule: PricingRule = {
            version: 'synthetic-vat-fixture', model: { kind: 'FIXED', pricePence },
            billableLegs: [], basePence: 0, minimumPence: 0,
            discountTiming: 'AFTER_MINIMUM', charges: [], discounts: [],
            tax: { mode, basisPoints: 2000 },
        };
        const quoted = calculateMarketplacePrice(rule, { routeLegs: [], chargeIds: [], discountIds: [] });
        expect(quoted).toMatchObject({ grossPence: 12000, netPence: 10000, taxPence: 2000, platformFeePence: 1080, contractorPence: 10920 });
        const price = Object.freeze({ ...customerChargeSplit(quoted.grossPence), currency: 'GBP' });
        expect(customerChargeCheckoutItems(price).map(x => x.price_data.unit_amount)).toEqual([12000, 360]);
        expect(customerChargeTerms().version).toBe('customer-service-charge-v3');
        expect(reviewsWholeRefundFee(customerChargeTerms().version, false)).toBe(true);
        expect(reviewsWholeRefundFee('customer-service-charge-v2', false)).toBe(false);
        // Synthetic verified processor fee input, not a fee-rate assumption.
        const processingPence = 205;
        expect(customerChargePosition(quoted.grossPence, processingPence)).toMatchObject({ contractorPence: 10920, platformNetPence: 1235 });
        const first = customerChargeRefund(price, 0, 4800);
        const second = customerChargeRefund(price, 4800, 7200);
        expect(first).toMatchObject({ customerRefundPence: 4944, chargeRefundPence: 144, commissionCreditPence: 432, supplierReductionPence: 4368 });
        expect(second).toMatchObject({ customerRefundPence: 7416, chargeRefundPence: 216, commissionCreditPence: 648, supplierReductionPence: 6552 });
        const r1 = { id: 'synthetic-r1', status: 'succeeded', movementStatus: 'available', servicePence: 4800, customerPence: 4944, processingCreditPence: 0 };
        const r2 = { ...r1, id: 'synthetic-r2', servicePence: 7200, customerPence: 7416 };
        const original = { chargedPence: 12360, processingPence, transferredPence: 10920, disputed: false };
        expect(reviewCustomerChargePosition(price, { ...original, reversedPence: 4368, refundedPence: 4944, refunds: [r1] }))
            .toMatchObject({ status: 'RECONCILED', remainingSupplierSharePence: 6552, supplierDifferenceBeforeCostsPence: 0,
                remainingCommissionPence: 648, remainingChargePence: 216, retainedProcessingPence: 205, platformBeforeRecoveryAndOtherCostsPence: 659 });
        expect(reviewedRecovery(205, 0, []).remainingPence).toBe(-205);
        expect(reviewCustomerChargePosition(price, { ...original, reversedPence: 10920, refundedPence: 12360, refunds: [r1, r2] }))
            .toMatchObject({ status: 'RECONCILED', remainingSupplierSharePence: 0, supplierDifferenceBeforeCostsPence: 0,
                remainingCommissionPence: 0, remainingChargePence: 0, retainedProcessingPence: 205, platformBeforeRecoveryAndOtherCostsPence: -205 });
        // One separately reviewed, cleared receipt would settle the fee, not a second deduction.
        expect(reviewedRecovery(205, 0, [{ amountPence: 205 }]).remainingPence).toBe(0);
        expect(reviewedRecovery(205, 50, [{ amountPence: 205 }]).remainingPence).toBe(50);
        expect(price).toMatchObject({ grossPence: 12360, contractorPence: 10920, platformFeePence: 1080, customerServiceChargePence: 360 });
        expect(quoted.taxPence).toBe(2000);
    });
});
