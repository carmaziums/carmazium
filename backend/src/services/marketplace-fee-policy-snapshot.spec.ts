import { quotationProviderFeePolicy, assertQuotationFeeSettlementReady } from './marketplace-fee-policy-snapshot';
import { publicQuotationDetails } from './marketplace-operating-base-coverage';
import { PROVIDER_FEE_POLICY_VERSION, PROVIDER_FEE_POLICY_SHA256, PROVIDER_FEE_POLICY_TEXT } from './provider-fee-policy.document';
const provider = { capabilityId: 'cap', businessUserId: 'owner' };
const receipt = () => ({ id: '10000000-0000-4000-8000-000000000001', contractorId: '20000000-0000-4000-8000-000000000001',
    actorUserId: 'owner', policyVersion: PROVIDER_FEE_POLICY_VERSION, documentSha256: PROVIDER_FEE_POLICY_SHA256,
    documentText: PROVIDER_FEE_POLICY_TEXT, channel: 'NATIVE', acceptedAt: new Date('2026-12-05T12:00:00Z') });
describe('Private quotation fee acceptance binding', () => {
    it('binds canonical current provider consent without exposing the receipt to the customer', async () => {
        const db = { $queryRaw: jest.fn().mockResolvedValue([receipt()]) };
        const policy = await quotationProviderFeePolicy(db as any, provider);
        expect(policy.acceptanceId).toBe(receipt().id);
        expect(policy.termsVersion).toBe(PROVIDER_FEE_POLICY_VERSION);
        expect(policy.documentSha256).toBe(PROVIDER_FEE_POLICY_SHA256);
        expect(db.$queryRaw.mock.calls[0][0].values).toEqual(['cap', 'owner', 'owner', PROVIDER_FEE_POLICY_VERSION]);
        expect(publicQuotationDetails({ collectionPostcode: 'B19 1ES', providerFeePolicy: policy })).toEqual({ collectionPostcode: 'B19 1ES' });
    });
    it.each([[], [receipt(), receipt()], [{...receipt(), actorUserId: 'another'}],
        [{...receipt(), policyVersion: 'provider-processing-2026-12-05-v1'}],
        [{...receipt(), documentSha256: '0'.repeat(64)}], [{...receipt(), documentText: 'edited'}],
        [{...receipt(), acceptedAt: new Date('invalid')}], [{...receipt(), acceptedAt: new Date('2099-01-01')}],
        [{...receipt(), channel: 'ADMIN'}], [{...receipt(), id: 'bad-id'}]])('rejects inconsistent consent %p', async (...rows) => {
        // Jest spreads row arrays; reconstruct the original result set.
        const db = { $queryRaw: jest.fn().mockResolvedValue(rows) };
        await expect(quotationProviderFeePolicy(db as any, provider)).rejects.toThrow('must accept the current fee policy');
    });
    it('preserves unmarked historical obligations but cannot fall back for marked or newly required policies', () => {
        expect(() => assertQuotationFeeSettlementReady({ precision: 'ADDRESS_ESTIMATE' })).not.toThrow();
        expect(() => assertQuotationFeeSettlementReady({}, true)).toThrow('awaiting verification');
        for (const providerFeePolicy of [null, false, {}, { termsVersion: PROVIDER_FEE_POLICY_VERSION }])
            expect(() => assertQuotationFeeSettlementReady({ providerFeePolicy })).toThrow('awaiting verification');
    });
});
