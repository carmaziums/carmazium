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
