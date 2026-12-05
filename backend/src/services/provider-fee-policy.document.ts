import { createHash } from 'node:crypto';
import { PROVIDER_PROCESSING_POLICY } from './marketplace-provider-fees';

/** Versioned allocation disclosure. This does not activate settlement or replace other service terms. */
export const PROVIDER_FEE_POLICY_TEXT = [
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
export const PROVIDER_FEE_POLICY_SHA256 = createHash('sha256').update(PROVIDER_FEE_POLICY_TEXT, 'utf8').digest('hex');
export const providerFeePolicyDocument = () => ({
    version: PROVIDER_PROCESSING_POLICY,
    sha256: PROVIDER_FEE_POLICY_SHA256,
    text: PROVIDER_FEE_POLICY_TEXT,
});
