import { BadRequestException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { BusinessOperatingBaseService } from './business-operating-base.service';

describe('Private operating-base input boundaries', () => {
    let db: any, service: BusinessOperatingBaseService;
    const valid = () => ({ expectedRevision: 0, addressSource: 'BUSINESS_ADDRESS', latitude: 52.49,
        longitude: -1.91, accuracyMetres: 10, capturedAt: new Date().toISOString(),
        firstPartyAtPremises: true, useExistingPrivateAddressProof: true });
    beforeEach(() => {
        db = { user: { findUnique: jest.fn() }, $transaction: jest.fn() };
        service = new BusinessOperatingBaseService(db, { signPath: jest.fn() } as any);
    });
    it.each([
        { latitude: '52.49' }, { latitude: NaN }, { latitude: Infinity }, { latitude: 48.99 },
        { latitude: 61.01 }, { longitude: -9.01 }, { longitude: 2.51 }, { longitude: null },
        { accuracyMetres: 0 }, { accuracyMetres: 100.01 }, { accuracyMetres: '10' },
        { firstPartyAtPremises: false }, { useExistingPrivateAddressProof: false },
        { expectedRevision: -1 }, { expectedRevision: 1.5 }, { expectedRevision: '0' },
        { addressSource: 'GOOGLE_GEOCODING', pointSource: 'GOOGLE' },
        { evidencePath: 'another-business/proofOfAddress/file.pdf' }, { status: 'APPROVED' },
        { capturedAt: 'not-a-date' }, { capturedAt: '2020-01-01T00:00:00Z' },
    ])('rejects unsupported or untrusted submission values %p', async override => {
        await expect(service.submit('owner', 'capability', { ...valid(), ...override })).rejects.toBeInstanceOf(BadRequestException);
        expect(db.$transaction).not.toHaveBeenCalled();
    });
    it('rejects normalized invalid calendar dates rather than treating them as fresh captures', async () => {
        jest.useFakeTimers({ now: new Date('2026-03-02T12:00:00Z') });
        try {
            await expect(service.submit('owner', 'capability', { ...valid(), capturedAt: '2026-02-30T12:00:00Z' }))
                .rejects.toBeInstanceOf(BadRequestException);
            expect(db.$transaction).not.toHaveBeenCalled();
        } finally { jest.useRealTimers(); }
    });
    it('rejects a future capture beyond the permitted clock skew', async () => {
        await expect(service.submit('owner', 'capability', { ...valid(), capturedAt: new Date(Date.now() + 60_000).toISOString() }))
            .rejects.toBeInstanceOf(BadRequestException);
    });
    it.each([
        { decision: 'VERIFIED' }, { evidenceReviewed: false }, { pointCorroborated: false },
        { expectedReviewVersion: 'old' }, { reviewNote: 'ok' }, { latitude: 52 },
    ])('requires explicit current-evidence corroboration for approval %p', async override => {
        await expect(service.review('admin', 'capability', 'submission', {
            expectedRevision: 1, expectedReviewVersion: 'a'.repeat(64), decision: 'APPROVED',
            evidenceReviewed: true, pointCorroborated: true, reviewNote: 'Reviewed current address and point evidence.',
            ...override,
        })).rejects.toBeInstanceOf(BadRequestException);
        expect(db.$transaction).not.toHaveBeenCalled();
    });
});

describe('Private operating-base withdrawal and resolver boundaries', () => {
    let db: any, service: BusinessOperatingBaseService;
    beforeEach(() => {
        db = { user: { findUnique: jest.fn() }, $transaction: jest.fn(), $queryRaw: jest.fn().mockResolvedValue([]) };
        service = new BusinessOperatingBaseService(db, {} as any);
    });
    it.each([
        { expectedRevision: -1 }, { expectedRevision: '1' }, { expectedReviewVersion: 'old' },
        { reason: 'short' }, { reason: 'x'.repeat(1001) }, { reason: null }, { latitude: 52 },
    ])('rejects malformed withdrawal before authority or database changes: %p', async override => {
        await expect(service.withdraw('admin', 'capability', 'submission', {
            expectedRevision: 1, expectedReviewVersion: 'a'.repeat(64),
            reason: 'Current premises verification withdrawn.', ...override,
        })).rejects.toBeInstanceOf(BadRequestException);
        expect(db.user.findUnique).not.toHaveBeenCalled();
        expect(db.$transaction).not.toHaveBeenCalled();
    });
    it.each([null, 'business', [null], [''], [' business'], ['x'.repeat(129)], Array(101).fill('business')])(
        'bounds internal batches and rejects malformed identifiers: %p', async ids => {
            await expect(service.resolveApprovedBases(ids as any)).rejects.toBeInstanceOf(BadRequestException);
            expect(db.$queryRaw).not.toHaveBeenCalled();
        });
    it('returns an empty map without querying for an empty batch', async () => {
        expect(await service.resolveApprovedBases([])).toEqual(new Map());
        expect(db.$queryRaw).not.toHaveBeenCalled();
    });
    it.each([
        [null, true], [{ proofOfAddress: { status: 'UNKNOWN' } }, false],
        [{ proofOfAddress: { status: 'REJECTED' } }, false], [{ proofOfAddress: [] }, false], ['invalid-container', false],
    ])('revalidates proof state even when a snapshot carries matching revision and hashes: %p', async (statuses, usable) => {
        const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
        const path = 'business/proofOfAddress/11111111-1111-1111-1111-111111111111.pdf';
        const business = { id: 'business', operatingBaseRevision: 2, businessAddress: '10 Synthetic Road, Birmingham B19 1ES',
            kyc: { proofOfAddressPath: path, documentStatuses: statuses } };
        const submission = { id: 'submission', dealerProfileId: business.id, revision: 2,
            addressSource: 'BUSINESS_ADDRESS', sourceAddressHash: digest({ addressSource: 'BUSINESS_ADDRESS', address: business.businessAddress }),
            evidencePath: path, evidenceVersion: digest({ path, review: (statuses as any)?.proofOfAddress ?? null }),
            latitude: 52.49, longitude: -1.91, accuracyMetres: 10 };
        db.$queryRaw.mockResolvedValue([{ business, submission }]);
        expect((await service.resolveApprovedBases(['business'])).has('business')).toBe(usable);
    });
    it('uses the supplied transaction client once and keeps input values parameterized', async () => {
        const tx = { $queryRaw: jest.fn().mockResolvedValue([]) };
        const suspiciousId = "business'); SELECT 'private'; --";
        expect(await service.resolveApprovedBases([suspiciousId, suspiciousId], tx as any)).toEqual(new Map());
        expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
        expect(db.$queryRaw).not.toHaveBeenCalled();
        const sql = tx.$queryRaw.mock.calls[0][0];
        expect(sql.values).toEqual([suspiciousId]);
        expect(sql.strings.join('')).not.toContain(suspiciousId);
    });
});

describe('Operating-base global radius activation disclosure', () => {
    it.each([undefined, false, true, 'false', 'TRUE', '1', 'true'])(
        'reports only the strict global flag, preserving two-argument construction: %p', async flag => {
            const db = { businessOperatingBaseSubmission: { findMany: jest.fn().mockResolvedValue([]) } };
            const documents = { signPath: jest.fn() };
            const service = flag === undefined ? new BusinessOperatingBaseService(db as any, documents as any)
                : new BusinessOperatingBaseService(db as any, documents as any, { get: (key: string) =>
                    key === 'TRADEXCHANGE_BASE_RADIUS_COVERAGE_ENABLED' ? flag : undefined } as any);
            jest.spyOn(service as any, 'context').mockResolvedValue({ id: 'business', operatingBaseRevision: 0,
                businessAddress: '10 Synthetic Road B19 1ES', kyc: null });
            const result = await service.get('owner', 'capability');
            expect(result.radiusCoverageEnabled).toBe(flag === 'true');
            expect(result.submissions).toEqual([]);
            expect(result).not.toHaveProperty('eligible');
            expect(documents.signPath).not.toHaveBeenCalled();
        });
});
