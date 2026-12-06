import { createHash } from 'node:crypto';
import { PROVIDER_FEE_POLICY_V1_VERSION, PROVIDER_FEE_POLICY_V1_TEXT, PROVIDER_FEE_POLICY_V1_SHA256,
    PROVIDER_FEE_POLICY_VERSION, PROVIDER_FEE_POLICY_TEXT, PROVIDER_FEE_POLICY_SHA256, providerFeePolicyDocument } from './provider-fee-policy.document';
describe('Versioned supplier fee terms', () => {
    it('preserves the original published disclosure byte for byte', () => {
        expect(PROVIDER_FEE_POLICY_V1_VERSION).toBe('provider-processing-2026-12-05-v1');
        expect(PROVIDER_FEE_POLICY_V1_SHA256).toBe('b8ea1a91b06979f150058364f9abaa52e497695ef0c6ec2abfac1bfe5f6c5773');
        expect(createHash('sha256').update(PROVIDER_FEE_POLICY_V1_TEXT).digest('hex')).toBe('b8ea1a91b06979f150058364f9abaa52e497695ef0c6ec2abfac1bfe5f6c5773');
        expect(PROVIDER_FEE_POLICY_V1_TEXT).toContain('dispute charges are outside');
    });
    it('publishes a distinct version requiring supplier chargeback consent', () => {
        expect(PROVIDER_FEE_POLICY_VERSION).not.toBe(PROVIDER_FEE_POLICY_V1_VERSION);
        expect(PROVIDER_FEE_POLICY_SHA256).not.toBe(PROVIDER_FEE_POLICY_V1_SHA256);
        expect(PROVIDER_FEE_POLICY_TEXT).toContain('supplier bears the unrecovered payment loss and applicable dispute fees');
        expect(PROVIDER_FEE_POLICY_TEXT).toContain('same loss is not charged twice');
        expect(PROVIDER_FEE_POLICY_TEXT).toContain('An open or challenged dispute is not a final loss');
        expect(PROVIDER_FEE_POLICY_TEXT).toContain('not VAT registered');
        expect(PROVIDER_FEE_POLICY_TEXT).toContain('does not alter amounts already agreed on historical bookings');
        expect(providerFeePolicyDocument()).toEqual({ version: PROVIDER_FEE_POLICY_VERSION, sha256: PROVIDER_FEE_POLICY_SHA256, text: PROVIDER_FEE_POLICY_TEXT });
    });
});
