import { PROVIDER_FEE_POLICY_VERSION, PROVIDER_FEE_POLICY_SHA256, PROVIDER_FEE_POLICY_TEXT } from './provider-fee-policy.document';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { MarketplaceCatalogueService, CatalogueRow } from './marketplace-catalogue.service';
import { catalogueCoveragePredicate } from './marketplace-catalogue-filters';
import { operatingBaseStamp, publicQuotationDetails } from './marketplace-operating-base-coverage';
import { draftFixture } from './marketplace-offering.test-fixture';

const base = { businessId: 'shared-business', submissionId: 'private-submission-id', revision: 7,
    point: { latitude: 52.49, longitude: -1.91, accuracyMetres: 10 } };
const inside = { latitude: 52.495, longitude: -1.9 }, outside = { latitude: 53.49, longitude: -2 };
const route = { collectionPostcode: 'B19 1ES', destinationPostcode: 'B20 3AA', distanceMillimetres: 1609344, source: 'GOOGLE_ROUTES', attribution: 'Synthetic routing', precision: 'ADDRESS_ESTIMATE' };
const input = { collectionPostcode: 'B19 1ES', destinationPostcode: 'B20 3AA', vehicleType: 'CAR', vehicleCondition: 'RUNNING',
    collectionAddress: '10 Synthetic Road B19 1ES', destinationAddress: '20 Synthetic Road B20 3AA' };
function row(): CatalogueRow {
    const configuration = draftFixture();
    configuration.collectionCoverage = { kind: 'BASE_RADIUS', miles: 10 };
    configuration.destinationCoverage = { kind: 'BASE_RADIUS', miles: 10 };
    return { id: 'revision', capabilityId: 'cap', category: 'delivery', revision: 1, configuration,
        businessUserId: 'owner', businessId: base.businessId, companyName: 'Synthetic business', logo: null,
        businessAddress: 'Private registered street, Birmingham B19 1ES', capabilityStatus: 'APPROVED',
        verificationStatus: 'VERIFIED', verificationExpiresAt: new Date(Date.now() + 86400000),
        businessVerified: true, kycStatus: 'APPROVED', emailVerified: true, serviceEnabled: true, publicProfileVisible: true };
}
function setup(records = [row()], overrides: Record<string, string | undefined> = {}, resolver = true) {
    const flags: Record<string, string | undefined> = { TRADEXCHANGE_MARKETPLACE_ENABLED: 'true',
        TRADEXCHANGE_BASE_RADIUS_COVERAGE_ENABLED: 'true', TRADEXCHANGE_ROUTE_SNAPSHOT_APPROVED: 'true', ...overrides };
    const db = { $queryRaw: jest.fn().mockImplementation(async () => records), $executeRaw: jest.fn(), $transaction: jest.fn() };
    db.$transaction.mockImplementation(async callback => callback(db));
    const bases = { resolveApprovedBases: jest.fn(async (ids: string[]) => new Map(ids.map(id => [id, { ...base, businessId: id }]))) };
    const service = new MarketplaceCatalogueService(db as any, { get: (key: string) => flags[key] } as any,
        { consume: jest.fn() } as any, resolver ? bases as any : undefined);
    const scope = { verifyProperty: jest.fn(async (_postcode: string, _address: string) => ({ placeId: 'private-place-id', point: inside })),
        addressRoute: jest.fn(async () => route), postcodeRoute: jest.fn(async (collectionPostcode: string, destinationPostcode: string) => ({ ...route, collectionPostcode, destinationPostcode, precision: 'POSTCODE_ESTIMATE' })), dispose: jest.fn() };
    jest.spyOn((service as any).routing, 'createRequestContext').mockReturnValue(scope);
    jest.spyOn((service as any).routing, 'postcodeRoute').mockImplementation(async (...args: any[]) => ({ ...route, collectionPostcode: args[0], destinationPostcode: args[1], precision: 'POSTCODE_ESTIMATE' }));
    return { service, db, bases, scope, flags, record: records[0] };
}
const savedDetails = (db: ReturnType<typeof setup>['db']) => {
    const statement = db.$executeRaw.mock.calls.find(([query]) => query.sql.includes('INSERT INTO marketplace_quotation_snapshots'))?.[0];
    return statement?.values.filter((value: unknown) => typeof value === 'string').map((value: string) => {
        try { return JSON.parse(value); } catch { return null; }
    }).find((value: any) => value?.precision);
};

describe('Approved-base radius quotations and provisional catalogue', () => {
    it.each([undefined, 'false', 'TRUE', '1'])('keeps radius default-off for flag %s', async flag => {
        const f = setup(undefined, { TRADEXCHANGE_BASE_RADIUS_COVERAGE_ENABLED: flag });
        expect((await f.service.list({})).items).toEqual([]);
        await expect(f.service.quote('customer', 'revision', input)).rejects.toBeInstanceOf(ConflictException);
        expect(f.bases.resolveApprovedBases).not.toHaveBeenCalled(); expect(f.scope.verifyProperty).not.toHaveBeenCalled();
    });
    it('fails closed when the flag is on but no authority resolver is injected', async () => {
        const f = setup(undefined, {}, false);
        expect((await f.service.list({})).items).toEqual([]);
        await expect(f.service.quote('customer', 'revision', input)).rejects.toBeInstanceOf(ConflictException);
    });
    it.each([
        { ...base, point: { ...base.point, latitude: NaN } },
        { ...base, point: { ...base.point, accuracyMetres: 101 } },
        { ...base, revision: 0 },
        { ...base, businessId: 'another-business' },
        { ...base, submissionId: '' },
    ])('hides a malformed or foreign base from unfiltered discovery and prevents paid quotation work (%j)', async invalid => {
        const f = setup();
        f.bases.resolveApprovedBases.mockResolvedValue(new Map([[base.businessId, invalid]]));
        expect((await f.service.list({})).items).toEqual([]);
        expect((await f.service.list({ collectionPostcode: input.collectionPostcode })).items).toEqual([]);
        await expect(f.service.quote('customer', 'revision', input)).rejects.toBeInstanceOf(ConflictException);
        expect(f.scope.verifyProperty).not.toHaveBeenCalled();
        expect(f.scope.addressRoute).not.toHaveBeenCalled();
        expect(f.db.$executeRaw).not.toHaveBeenCalled();
        // Existing accepted obligations remain independent of later base invalidation.
        await expect(f.service.lockExistingBookingRevision(f.db as any, 'revision', 'owner')).resolves.toMatchObject({ id: 'revision' });
    });
    it('rejects a same-revision base whose point becomes invalid during address routing', async () => {
        const f = setup();
        f.scope.addressRoute.mockImplementation(async () => {
            f.bases.resolveApprovedBases.mockResolvedValue(new Map([[base.businessId, { ...base, point: { ...base.point, longitude: Infinity } }]]));
            return route;
        });
        await expect(f.service.quote('customer', 'revision', input)).rejects.toBeInstanceOf(ConflictException);
        expect(f.db.$executeRaw).not.toHaveBeenCalled();
        expect(f.scope.dispose).toHaveBeenCalledTimes(1);
    });

    it('includes opt-in radius SQL candidates without a postcode-centroid test', () => {
        const off = catalogueCoveragePredicate('collectionCoverage', 'B19 1ES');
        const on = catalogueCoveragePredicate('collectionCoverage', 'B19 1ES', true);
        expect(JSON.stringify(off.values)).not.toContain('BASE_RADIUS');
        expect(JSON.stringify(on.values)).toContain('BASE_RADIUS');
        expect(on.sql).not.toMatch(/latitude|longitude|distance|centroid/i);
    });
    it('batches 500 businesses before pagination and does not expose base authority in cards', async () => {
        const rows = Array.from({ length: 500 }, (_, index) => ({ ...row(), id: 'revision-' + index, businessId: 'business-' + index }));
        const f = setup(rows), page = await f.service.list({ page: '2', collectionPostcode: 'SW1A 1AA' });
        expect(page).toMatchObject({ total: 500, page: 2 });
        expect(page.items).toHaveLength(20);
        expect(f.bases.resolveApprovedBases).toHaveBeenCalledTimes(5);
        expect(f.bases.resolveApprovedBases.mock.calls.every(([ids]) => ids.length === 100)).toBe(true);
        expect(page.items.every(item => item.coverageRequiresAddress)).toBe(true);
        expect(JSON.stringify(page)).not.toMatch(/private-submission-id|operatingBase|accuracyMetres|latitude|longitude|Private registered/);
    });
    it('deduplicates shared businesses and rejects the 501 candidate cap before base queries', async () => {
        const f = setup(Array.from({ length: 100 }, (_, index) => ({ ...row(), id: 'revision-' + index })));
        await f.service.list({});
        expect(f.bases.resolveApprovedBases.mock.calls[0][0]).toEqual([base.businessId]);
        const capped = setup(Array.from({ length: 501 }, () => row()));
        await expect(capped.service.list({})).rejects.toBeInstanceOf(BadRequestException);
        expect(capped.bases.resolveApprovedBases).not.toHaveBeenCalled();
    });
    it('keeps postcode comparison provisional without geocoding or centroid exclusion', async () => {
        const f = setup();
        const result = await f.service.compare({ category: 'delivery', collectionPostcode: 'SW1A 1AA',
            destinationPostcode: 'EH1 1AA', vehicleType: 'CAR', vehicleCondition: 'RUNNING' });
        expect(result.total).toBe(1); expect(result.items[0].provider.coverageRequiresAddress).toBe(true);
        expect(result.message).toContain('not confirmed by this postcode comparison');
        expect(f.scope.verifyProperty).not.toHaveBeenCalled(); expect(f.db.$executeRaw).not.toHaveBeenCalled();
    });
    it('requires full addresses for a radius quotation before any paid work', async () => {
        const f = setup();
        const { collectionAddress, destinationAddress, ...postcodes } = input;
        await expect(f.service.quote('customer', 'revision', postcodes)).rejects.toBeInstanceOf(BadRequestException);
        expect(f.scope.verifyProperty).not.toHaveBeenCalled(); expect(f.db.$executeRaw).not.toHaveBeenCalled();
    });

    it('saves current fee consent privately and makes the unimplemented settlement unavailable', async () => {
        const f = setup(undefined, { TRADEXCHANGE_PROVIDER_FEE_POLICY_SNAPSHOTS_ENABLED: 'true', TRADEXCHANGE_CAPACITY_HOLDS_ENABLED: 'true' });
        const consent = { id: '10000000-0000-4000-8000-000000000001', contractorId: '20000000-0000-4000-8000-000000000001',
            actorUserId: 'owner', policyVersion: PROVIDER_FEE_POLICY_VERSION, documentSha256: PROVIDER_FEE_POLICY_SHA256,
            documentText: PROVIDER_FEE_POLICY_TEXT, channel: 'WEB', acceptedAt: new Date('2026-12-05T12:00:00Z') };
        f.db.$queryRaw.mockImplementation(async (sql: any) => sql.sql.includes('FROM provider_fee_acceptances') ? [consent] : [f.record]);
        const result = await f.service.quote('customer', 'revision', input);
        expect(savedDetails(f.db).providerFeePolicy.acceptanceId).toBe(consent.id);
        expect(result.reservationAvailable).toBe(false);
        expect(JSON.stringify(result)).not.toMatch(/providerFeePolicy|acceptanceId|documentSha256/);
        f.flags.TRADEXCHANGE_PROVIDER_FEE_POLICY_SNAPSHOTS_ENABLED = 'false';
        await expect(f.service.lockReservationRevision(f.db as any, 'revision', false, savedDetails(f.db))).rejects.toThrow('awaiting verification');
    });
    it('does not save a quotation when the opted-in provider has not accepted current terms', async () => {
        const f = setup(undefined, { TRADEXCHANGE_PROVIDER_FEE_POLICY_SNAPSHOTS_ENABLED: 'true' });
        f.db.$queryRaw.mockImplementation(async (sql: any) => sql.sql.includes('FROM provider_fee_acceptances') ? [] : [f.record]);
        await expect(f.service.quote('customer', 'revision', input)).rejects.toThrow('must accept');
        expect(savedDetails(f.db)).toBeUndefined();
    });
    it('uses one scope, stamps privately, and returns every existing public detail without private authority', async () => {
        const f = setup(), result = await f.service.quote('customer', 'revision', input);
        expect(f.scope.verifyProperty).toHaveBeenCalledTimes(2);
        expect(f.scope.addressRoute).toHaveBeenCalledTimes(1); expect(f.scope.dispose).toHaveBeenCalledTimes(1);
        expect(savedDetails(f.db).operatingBaseAuthority).toEqual(operatingBaseStamp(base));
        expect(result.details).toEqual({ ...input, packageId: null, preferredDate: null, precision: 'ADDRESS_ESTIMATE', purchaseWorkspace: 'personal' });
        expect(JSON.stringify(result)).not.toMatch(/private-submission-id|operatingBaseAuthority|private-place-id|accuracyMetres|latitude|longitude/);
        expect(JSON.stringify(f.db.$executeRaw.mock.calls)).not.toMatch(/private-place-id|accuracyMetres|latitude|longitude/);
        expect(f.bases.resolveApprovedBases).toHaveBeenCalledTimes(2);
    });
    it.each(['collection', 'destination'])('rejects an outside %s independently and releases request geometry', async endpoint => {
        const f = setup();
        f.scope.verifyProperty.mockImplementation(async postcode => ({ placeId: 'private-place-id',
            point: (postcode === input.collectionPostcode) === (endpoint === 'collection') ? outside : inside }));
        await expect(f.service.quote('customer', 'revision', input)).rejects.toBeInstanceOf(BadRequestException);
        expect(f.scope.dispose).toHaveBeenCalledTimes(1);
        expect(f.scope.addressRoute).not.toHaveBeenCalled(); expect(f.db.$executeRaw).not.toHaveBeenCalled();
    });
    it('applies mixed pickup radius and destination postcode coverage without substituting route miles', async () => {
        const r = row(); r.configuration.destinationCoverage = { kind: 'POSTCODE_AREAS', areas: ['B'] };
        const f = setup([r]); await f.service.quote('customer', 'revision', input);
        expect(f.scope.verifyProperty).toHaveBeenCalledTimes(1);
        expect(f.scope.verifyProperty).toHaveBeenCalledWith(input.collectionPostcode, input.collectionAddress);
    });
    it.each(['new-revision', 'withdrawn', 'core-kyc'])('rejects %s during routing before persisting', async change => {
        const f = setup();
        f.scope.addressRoute.mockImplementation(async () => {
            if (change === 'new-revision') f.bases.resolveApprovedBases.mockImplementation(async ids =>
                new Map(ids.map(id => [id, { ...base, businessId: id, revision: 8 }])));
            if (change === 'withdrawn') f.bases.resolveApprovedBases.mockResolvedValue(new Map());
            if (change === 'core-kyc') f.record.kycStatus = 'PENDING';
            return route;
        });
        await expect(f.service.quote('customer', 'revision', input)).rejects.toBeInstanceOf(ConflictException);
        expect(f.db.$executeRaw).not.toHaveBeenCalled(); expect(f.scope.dispose).toHaveBeenCalledTimes(1);
    });
    it('checks only the inspection property and never adds a transport leg', async () => {
        const r = row(); r.category = 'inspection'; r.configuration.destinationCoverage = null;
        const pricing = { ...r.configuration.pricing!, model: { kind: 'FIXED' as const, pricePence: 20000 }, billableLegs: [] };
        r.configuration.pricing = null; r.configuration.inspectionPackages = [{ id: 'full', name: 'Full', description: 'Synthetic',
            includedChecks: ['Brakes'], durationMinutes: 60, vehicleTypes: ['CAR'], pricing }];
        const f = setup([r]), result = await f.service.quote('customer', 'revision', { collectionPostcode: input.collectionPostcode,
            collectionAddress: input.collectionAddress, vehicleType: 'CAR', packageId: 'full' });
        expect(f.scope.verifyProperty).toHaveBeenCalledTimes(1); expect(f.scope.addressRoute).not.toHaveBeenCalled();
        expect(result).toMatchObject({ routeMiles: null, price: { grossPence: 20000, billableMillimetres: 0 } });
        expect(savedDetails(f.db).operatingBaseAuthority).toEqual(operatingBaseStamp(base));
    });
    it.each([undefined, {}, { ...operatingBaseStamp(base), revision: 6 }, { ...operatingBaseStamp(base), businessId: 'other' },
        { ...operatingBaseStamp(base), point: inside }])('fails closed on a missing or mismatched new-admission stamp (%j)', async stamp => {
        const f = setup();
        await expect(f.service.lockReservationRevision(f.db as any, 'revision', true, { operatingBaseAuthority: stamp, vehicleCondition: 'RUNNING' }))
            .rejects.toBeInstanceOf(ConflictException);
    });
    it('admits a fresh matching stamp and keeps existing confirmation independent of later base withdrawal', async () => {
        const f = setup();
        await expect(f.service.lockReservationRevision(f.db as any, 'revision', true,
            { operatingBaseAuthority: operatingBaseStamp(base), vehicleCondition: 'RUNNING' })).resolves.toMatchObject({ id: 'revision' });
        f.bases.resolveApprovedBases.mockClear().mockRejectedValue(new Error('Base resolver unavailable'));
        f.flags.TRADEXCHANGE_BASE_RADIUS_COVERAGE_ENABLED = 'false';
        await expect(f.service.lockExistingBookingRevision(f.db as any, 'revision', 'owner')).resolves.toMatchObject({ id: 'revision' });
        expect(f.bases.resolveApprovedBases).not.toHaveBeenCalled();
        f.record.kycStatus = 'PENDING';
        await expect(f.service.lockExistingBookingRevision(f.db as any, 'revision', 'owner')).rejects.toBeInstanceOf(ConflictException);
    });
    it('public details use an explicit allowlist, including existing purchase workspace compatibility', () => {
        const details = { ...input, precision: 'ADDRESS_ESTIMATE', packageId: null, preferredDate: null, purchaseWorkspace: 'dealer:business' };
        expect(publicQuotationDetails({ ...details, operatingBaseAuthority: operatingBaseStamp(base), latitude: 52, evidencePath: 'private' }))
            .toEqual(details);
    });
});
