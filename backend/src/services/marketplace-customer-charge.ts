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

// Use the original rounded charge as the pool. Differences between cumulative
// entitlements prevent repeated small refunds from losing or creating pennies.
// Inputs are service-only amounts. Prior refunds must be confirmed and reconciled.
export function customerChargeRefund(price: Parameters<typeof customerChargeCheckoutItems>[0],
    priorServiceRefundPence: number, nextServiceRefundPence: number) {
    customerChargeCheckoutItems(price);
    moneyPence(priorServiceRefundPence);
    moneyPence(nextServiceRefundPence);
    const through = priorServiceRefundPence + nextServiceRefundPence;
    if (!nextServiceRefundPence || through > price.supplierPricePence)
        throw new Error('Refund exceeds the remaining service amount or is empty.');
    const cumulativeCharge = (p: number) => roundRatio(
        BigInt(price.customerServiceChargePence) * BigInt(p), BigInt(price.supplierPricePence));
    const chargeRefundPence = cumulativeCharge(through) - cumulativeCharge(priorServiceRefundPence);
    const before = splitMarketplaceGross(price.supplierPricePence - priorServiceRefundPence);
    const after = splitMarketplaceGross(price.supplierPricePence - through);
    return {
        serviceRefundPence: nextServiceRefundPence,
        chargeRefundPence,
        customerRefundPence: nextServiceRefundPence + chargeRefundPence,
        commissionCreditPence: before.platformFeePence - after.platformFeePence,
        supplierReductionPence: before.contractorPence - after.contractorPence,
        cumulativeServiceRefundPence: through,
        cumulativeCustomerRefundPence: through + cumulativeCharge(through),
        remainingCustomerPence: price.grossPence - through - cumulativeCharge(through),
        remainingSupplierPence: after.contractorPence,
        remainingCommissionPence: after.platformFeePence,
        remainingChargePence: price.customerServiceChargePence - cumulativeCharge(through),
    };
}

export function hasCustomerCharge(details: unknown): boolean {
    return !!details && typeof details==='object' && ('customerChargePolicy' in details || 'customerChargeConsent' in details);
}

export function storedCustomerCharge(snapshot: unknown) {
    const price=(snapshot as {price?: Parameters<typeof customerChargeCheckoutItems>[0]})?.price;
    if (!price) throw new Error('Missing customer charge price.');
    customerChargeCheckoutItems(price);
    return customerChargeSplit(price.supplierPricePence);
}
