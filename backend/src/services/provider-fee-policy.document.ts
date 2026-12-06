import { createHash } from 'node:crypto';
export const PROVIDER_FEE_POLICY_V1_VERSION = 'provider-processing-2026-12-05-v1' as const;

/** Versioned allocation disclosure. This does not activate settlement or replace other service terms. */
export const PROVIDER_FEE_POLICY_V1_TEXT = [
    'Trade Exchange provider fees',
    'For new bookings made under this policy, CarMazium charges 9% of the agreed customer service price.',
    'Applicable payment processing fees are also deducted from the provider share, without an additional processing-fee markup.',
    'The customer service price is not increased by this allocation.',
    'The processing fee and final provider net are confirmed from payment evidence; an unavailable fee is not treated as zero.',
    'On a customer refund, CarMazium commission is calculated on the remaining service value. The provider bears any original processing fee retained by the payment processor.',
    'A full customer refund may leave a provider fee liability. That liability does not reduce the customer refund or itself authorise an automatic debit.',
    'This policy does not alter amounts already agreed on historical bookings.',
    'Connect account, payout, foreign-exchange and dispute charges are outside this processing-fee allocation.',
].join('\n');
export const PROVIDER_FEE_POLICY_V1_SHA256 = createHash('sha256').update(PROVIDER_FEE_POLICY_V1_TEXT, 'utf8').digest('hex');
export const PROVIDER_FEE_POLICY_V2_VERSION = 'provider-fees-2026-12-05-v2' as const;
export const PROVIDER_FEE_POLICY_V2_TEXT = PROVIDER_FEE_POLICY_V1_TEXT.replace(
    'Connect account, payout, foreign-exchange and dispute charges are outside this processing-fee allocation.',
    'Connect account, payout and foreign-exchange charges are outside this processing-fee allocation.',
) + '\n' + [
    'For a lost bank chargeback, the supplier bears the unrecovered payment loss and applicable dispute fees. Confirmed recoveries and fee credits must be reconciled so the same loss is not charged twice.',
    'An open or challenged dispute is not a final loss. A liability record does not itself authorise an automatic debit or a deduction from unrelated bookings.',
    'CarMazium confirmed on 5 December 2026 that it is not VAT registered. No VAT is added to its commission under this version. The provider remains responsible for the VAT treatment of its own services.',
].join('\n');
export const PROVIDER_FEE_POLICY_V2_SHA256 = createHash('sha256').update(PROVIDER_FEE_POLICY_V2_TEXT, 'utf8').digest('hex');
export const PROVIDER_FEE_POLICY_VERSION = 'provider-fees-2026-12-05-v3' as const;
export const PROVIDER_FEE_POLICY_TEXT = PROVIDER_FEE_POLICY_V2_TEXT + '\n' +
    'CarMazium reverses commission on the unrecovered amount of a finally lost chargeback, just as for a refund. Commission is 9% of the remaining service value. Later recoveries and credits are reconciled once.';
export const PROVIDER_FEE_POLICY_SHA256 = createHash('sha256').update(PROVIDER_FEE_POLICY_TEXT, 'utf8').digest('hex');
export const providerFeePolicyDocument = () => ({
    version: PROVIDER_FEE_POLICY_VERSION,
    sha256: PROVIDER_FEE_POLICY_SHA256,
    text: PROVIDER_FEE_POLICY_TEXT,
});

const customerTermsText = (wonDispute: string, refundCost: string) => [
    'Trade Exchange customer service charge and supplier commission',
    'For new bookings the customer pays the service price plus a 3% CarMazium service charge, with no minimum. The service price includes discounts and applicable supplier VAT. The charge is the same for every payment method.',
    'CarMazium takes 9% commission on the service price alone. The supplier receives the balance. Ordinary processing costs are not deducted again. For a £100 service the customer pays £103 and the supplier share is £91.',
    'We round each percentage to the nearest penny, rounding half pennies up. We calculate successive credits cumulatively so a full refund returns the entire service charge.',
    'On a refund the customer receives the refunded service amount and the same proportion of the original customer charge. We recalculate commission on the remaining service value and reverse the difference. The supplier share falls by the refunded service amount less the commission credit.',
    refundCost,
    'For a finally lost chargeback the supplier bears the unrecovered service loss and applicable dispute fees. We reverse commission on the lost service amount. ' + wonDispute,
    'CarMazium confirmed on 5 December 2026 that it is not VAT registered. Suppliers remain responsible for their own VAT. Earlier agreements remain unchanged.',
].join('\n');
const earlierRefundCost = 'Any confirmed processing cost retained on a refund is reviewed separately under the supplier refund rule. It never reduces the customer refund. Credits and recoveries count once. An unresolved allocation cannot trigger an automatic debit.';
const wonFee = 'Open disputes require review. If you win a chargeback, you keep your service earnings and bear only the verified dispute fee Stripe retains after credits. We count recoveries once. A statement does not authorise an automatic debit or deductions from other bookings.';
const wholeRefundCost = 'If any part of a payment is refunded, the supplier bears the entire processing fee Stripe retains on that payment after credits. This applies once per payment, even for a partial refund or several refunds. We subtract later fee credits and recoveries already recorded. This never reduces the customer refund. We review any shortfall or excess separately. This does not authorise automatic collection.';
const documents = {
    'customer-service-charge-v1': customerTermsText('Open disputes and retained fees on won disputes require review.', earlierRefundCost),
    'customer-service-charge-v2': customerTermsText(wonFee, earlierRefundCost),
    'customer-service-charge-v3': customerTermsText(wonFee, wholeRefundCost),
};

export function customerChargeTerms(acceptedVersion?: string) {
    const version = acceptedVersion === 'customer-service-charge-v1' || acceptedVersion === 'customer-service-charge-v2'
        ? acceptedVersion : 'customer-service-charge-v3';
    const text = documents[version];
    return {version, text, sha256:createHash('sha256').update(text, 'utf8').digest('hex')};
}

// Use only after the exact accepted document and quotation binding have been verified.
export function reviewsWholeRefundFee(version:string, full:boolean) {
    return full || version === 'customer-service-charge-v3';
}
