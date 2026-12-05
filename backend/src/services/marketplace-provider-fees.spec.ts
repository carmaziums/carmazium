import { MAX_MONEY_PENCE, splitMarketplaceGross } from './marketplace-money';
import { calculateProviderProcessingSettlement as calculate, PROVIDER_PROCESSING_POLICY } from './marketplace-provider-fees';
const base = { policyVersion: PROVIDER_PROCESSING_POLICY, grossPence: 10000, refundedPence: 0, processingFeePence: 170, processingFeeReturnedPence: 0 };
describe('Provider-paid processing policy (not yet activated)', () => {
    it('separates commission, actual fee and provider net without adding a customer charge', () => {
        expect(calculate(base)).toMatchObject({ grossPence: 10000, platformFeePence: 900, retainedProcessingFeePence: 170, providerTransferPence: 8930, providerLiabilityPence: 0 });
        expect(splitMarketplaceGross(10000)).toEqual({ platformFeePence: 900, contractorPence: 9100 });
    });
    it('keeps an unreturned processing fee on a partial refund', () => {
        expect(calculate({ ...base, refundedPence: 2000 })).toMatchObject({ refundedPence: 2000, platformFeePence: 720, retainedProcessingFeePence: 170, providerTransferPence: 7110, providerLiabilityPence: 0 });
    });
    it('records the retained fee as provider liability after a full customer refund', () => {
        expect(calculate({ ...base, refundedPence: 10000 })).toMatchObject({ refundedPence: 10000, platformFeePence: 0, providerTransferPence: 0, providerLiabilityPence: 170 });
    });
    it('credits only confirmed processor fee returns and never assumes a proportional return', () => {
        expect(calculate({ ...base, refundedPence: 10000, processingFeeReturnedPence: 70 })).toMatchObject({ retainedProcessingFeePence: 100, providerTransferPence: 0, providerLiabilityPence: 100 });
        expect(calculate({ ...base, refundedPence: 10000, processingFeeReturnedPence: 170 }).providerLiabilityPence).toBe(0);
    });
    it('does not mutate input or allow modification of the returned calculation', () => {
        const input = Object.freeze({ ...base });
        const result = calculate(input);
        expect(input).toEqual(base); expect(Object.isFrozen(result)).toBe(true);
    });
    it.each([null, undefined, '', 'legacy-91', 'provider-processing-2026-12-06-v1'])('rejects unrecorded or unsupported policy %p', policyVersion => {
        expect(() => calculate({ ...base, policyVersion } as any)).toThrow(/policy/);
    });
    it.each(['grossPence', 'refundedPence', 'processingFeePence', 'processingFeeReturnedPence'])('rejects missing, fractional or unbounded %s', key => {
        for (const value of [undefined, null, NaN, Infinity, -1, 1.5, MAX_MONEY_PENCE + 1, '170'])
            expect(() => calculate({ ...base, [key]: value } as any)).toThrow();
    });
    it('rejects refunds beyond the original price or original processing charge', () => {
        expect(() => calculate({ ...base, refundedPence: 10001 })).toThrow(/refund exceeds/);
        expect(() => calculate({ ...base, processingFeeReturnedPence: 171 })).toThrow(/fee exceeds/);
    });
    it('conserves money at penny rounding boundaries and supported maximum values', () => {
        for (const grossPence of [0, 1, 5, 6, 30, 50, 99, 100, 555, 9999, MAX_MONEY_PENCE]) {
            for (const refundedPence of [0, Math.floor(grossPence / 2), grossPence]) {
                for (const processingFeePence of [0, 1, 170, MAX_MONEY_PENCE]) {
                    const r = calculate({ ...base, grossPence, refundedPence, processingFeePence });
                    expect(r.refundedPence + r.platformFeePence + r.retainedProcessingFeePence + r.providerTransferPence - r.providerLiabilityPence).toBe(grossPence);
                    expect(r.providerTransferPence).toBeGreaterThanOrEqual(0); expect(r.providerLiabilityPence).toBeGreaterThanOrEqual(0);
                    expect(r.providerTransferPence * r.providerLiabilityPence).toBe(0);
                }
            }
        }
    });
});
