import { moneyPence, roundRatio, splitMarketplaceGross } from './marketplace-money';

export const CUSTOMER_CHARGE_POLICY = 'CUSTOMER_SERVICE_3_V1';
export const CUSTOMER_CHARGE_PREVIEW = 'TRADEXCHANGE_CUSTOMER_CHARGE_PREVIEW_ENABLED';

// The service amount already includes discounts, minimums and any supplier VAT.
// Round once per booking. The 9% commission never applies to the customer charge.
export function customerChargeSplit(supplierPricePence: number) {
    moneyPence(supplierPricePence);
    const customerServiceChargePence = roundRatio(BigInt(supplierPricePence) * 3n, 100n);
    return {
        customerChargePolicy: CUSTOMER_CHARGE_POLICY,
        supplierPricePence, customerServiceChargePence,
        grossPence: moneyPence(supplierPricePence + customerServiceChargePence),
        ...splitMarketplaceGross(supplierPricePence),
    };
}

// Only use verified aggregate processor costs. A shortfall stays with the
// platform. Do not bill the customer twice or reduce the supplier transfer.
export function customerChargePosition(supplierPricePence: number, processorCostsPence: number) {
    const split = customerChargeSplit(supplierPricePence);
    moneyPence(processorCostsPence);
    const serviceChargeBalancePence = split.customerServiceChargePence - processorCostsPence;
    return { ...split, processorCostsPence, serviceChargeBalancePence,
        platformNetPence: split.platformFeePence + serviceChargeBalancePence };
}

// Build Stripe line items only from an internally retrieved price snapshot.
// Old quotes and mismatched allocations cannot silently receive a new charge.
export function customerChargeCheckoutItems(price: ReturnType<typeof customerChargeSplit> & { currency: string }) {
    const expected = customerChargeSplit(price.supplierPricePence);
    if (price.currency !== 'GBP' || expected.grossPence < 30 ||
        (Object.keys(expected) as (keyof typeof expected)[]).some(key => price[key] !== expected[key]))
        throw new Error('The customer service charge quotation needs review.');
    const item = (name: string, unit_amount: number) => ({
        quantity: 1, price_data: { currency: 'gbp', unit_amount, product_data: { name } },
    });
    return [item('Trade Exchange service', expected.supplierPricePence),
        item('CarMazium customer service charge (3%)', expected.customerServiceChargePence)];
}
