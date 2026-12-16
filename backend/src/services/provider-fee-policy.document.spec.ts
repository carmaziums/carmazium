import { createHash } from 'node:crypto';
import { customerChargeTerms, reviewsWholeRefundFee, PROVIDER_FEE_POLICY_V1_VERSION, PROVIDER_FEE_POLICY_V1_TEXT, PROVIDER_FEE_POLICY_V1_SHA256,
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

describe('Customer charge supplier consent',()=>{
    it.each([
        ['customer-service-charge-v1','00f3a79f2846146d87385fd40cef251d171b381ec7c8b7644808f990aeea9f14'],
        ['customer-service-charge-v2','5d4d2020f2e99b75fdeaf72d5add6a9e51adaa325e094173130929e7a580799a'],
    ])('preserves %s and leaves partial refund allocation for individual review',(version,sha256)=>{
        expect(customerChargeTerms(version)).toMatchObject({version,sha256});
        expect(reviewsWholeRefundFee(version,false)).toBe(false);
        expect(reviewsWholeRefundFee(version,true)).toBe(true);
    });
    it('requires fresh consent for the entire retained cost on a partial refund',()=>{
        const policy=customerChargeTerms();
        expect(policy.version).toBe('customer-service-charge-v3');
        expect(policy.sha256).toBe('dfec6af2ffe0a81b50db1d36eed0415bcd7d8e74ae025c33d6b66931face63ed');
        expect(policy.text).toContain('once per payment');
        expect(reviewsWholeRefundFee(policy.version,false)).toBe(true);
        expect(reviewsWholeRefundFee(policy.version,true)).toBe(true);
    });
});
