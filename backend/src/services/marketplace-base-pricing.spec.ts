import { BadRequestException, ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { MarketplaceCatalogueService, marketplaceEligibility, type CatalogueRow } from './marketplace-catalogue.service';
import { operatingBaseStamp } from './marketplace-operating-base-coverage';
import { MILLIMETRES_PER_MILE as M } from './marketplace-pricing';
import { draftFixture } from './marketplace-offering.test-fixture';

const input = { collectionPostcode: 'B19 1ES', destinationPostcode: 'B20 3AA', vehicleType: 'CAR', vehicleCondition: 'RUNNING',
    collectionAddress: '10 Synthetic Road B19 1ES', destinationAddress: '20 Synthetic Road B20 3AA' };
const comparison = { category: 'delivery', collectionPostcode: input.collectionPostcode, destinationPostcode: input.destinationPostcode,
    vehicleType: 'CAR', vehicleCondition: 'RUNNING' };
const point = { latitude: 52.49, longitude: -1.91, accuracyMetres: 10 };
const base = (businessId = 'business') => ({ businessId, submissionId: 'private-submission-' + businessId, revision: 7, point: { ...point } });
const road = { collectionPostcode: input.collectionPostcode, destinationPostcode: input.destinationPostcode,
    distanceMillimetres: 50 * M, source: 'GOOGLE_ROUTES', attribution: 'Synthetic route', precision: 'ADDRESS_ESTIMATE' };
function row(id = 'revision', businessId = 'business'): CatalogueRow {
    const configuration = draftFixture();
    configuration.collectionCoverage = { kind: 'UK_NATIONWIDE' }; configuration.destinationCoverage = { kind: 'UK_NATIONWIDE' };
    configuration.pricing = { ...configuration.pricing!, model: { kind: 'MILEAGE', pencePerMile: 100 },
        billableLegs: ['BASE_TO_COLLECTION', 'COLLECTION_TO_DESTINATION', 'DESTINATION_TO_BASE'], basePence: 0, minimumPence: 0,
        charges: [], discounts: [], tax: { mode: 'NONE' } };
    return { id, capabilityId: 'cap-' + id, category: 'delivery', revision: 1, configuration,
        businessUserId: 'owner-' + businessId, businessId, companyName: 'Synthetic ' + businessId, logo: null,
        businessAddress: 'Private registered street, Birmingham B19 1ES', capabilityStatus: 'APPROVED',
        verificationStatus: 'VERIFIED', verificationExpiresAt: new Date(Date.now() + 86400000),
        businessVerified: true, kycStatus: 'APPROVED', emailVerified: true, serviceEnabled: true, publicProfileVisible: true };
}
function setup(records = [row()], overrides: Record<string, any> = {}, resolver = true) {
    const flags: Record<string, any> = { TRADEXCHANGE_MARKETPLACE_ENABLED: 'true', TRADEXCHANGE_BASE_LEG_PRICING_ENABLED: 'true',
        TRADEXCHANGE_BASE_RADIUS_COVERAGE_ENABLED: 'false', TRADEXCHANGE_ROUTE_SNAPSHOT_APPROVED: 'true',
        TRADEXCHANGE_ROAD_ROUTING_ENABLED: 'true', TRADEXCHANGE_GOOGLE_ROUTING_API: 'ROUTES', GOOGLE_MAPS_API_KEY: 'synthetic-not-used', ...overrides };
    const db = { $queryRaw: jest.fn(async () => records), $executeRaw: jest.fn(), $transaction: jest.fn() };
    db.$transaction.mockImplementation(async callback => callback(db));
    const bases = { resolveApprovedBases: jest.fn(async (ids: string[]) => new Map(ids.map(id => [id, base(id)]))) };
    const budget = { consume: jest.fn(), assertMatrixConfigured: jest.fn(), reserveMatrixElements: jest.fn() };
    const service = new MarketplaceCatalogueService(db as any, { get: (key: string) => flags[key] } as any, budget as any,
        resolver ? bases as any : undefined);
    const scope = {
        verifyProperty: jest.fn(async (postcode: string, _address: string) => ({ placeId: 'private-place-' + postcode,
            point: { latitude: 52.495, longitude: -1.9 } })),
        approvedBaseRoute: jest.fn(async (_base: any, _endpoint: any, leg: string) => ({ leg,
            distanceMillimetres: (leg === 'BASE_TO_COLLECTION' ? 10 : 20) * M, source: 'GOOGLE_ROUTES',
            attribution: 'Synthetic route', precision: 'ADDRESS_ESTIMATE' })),
        approvedBasePostcodeRoutes: jest.fn(async (requests: readonly any[], _collection: string, _destination: string) =>
            requests.map((request, index) => ({ index, legs: request.legs.map((leg: string) => ({ leg,
                distanceMillimetres: (leg === 'BASE_TO_COLLECTION' ? 10 : 20) * M, source: 'GOOGLE_ROUTES',
                attribution: 'Synthetic route', precision: 'POSTCODE_ESTIMATE' })) }))),
        addressRoute: jest.fn(async () => road), postcodeRoute: jest.fn(async () => ({ ...road, precision: 'POSTCODE_ESTIMATE' })),
        dispose: jest.fn(),
    };
    jest.spyOn((service as any).routing, 'createRequestContext').mockReturnValue(scope);
    jest.spyOn((service as any).routing, 'postcodeRoute').mockResolvedValue({ ...road, precision: 'POSTCODE_ESTIMATE' });
    return { service, db, bases, budget, scope, flags, records };
}
function storedDetails(db: ReturnType<typeof setup>['db']) {
    const statement = db.$executeRaw.mock.calls.find(([query]) => query.sql.includes('INSERT INTO marketplace_quotation_snapshots'))?.[0];
    return statement?.values.filter((value: unknown) => typeof value === 'string').map((value: string) => {
        try { return JSON.parse(value); } catch { return null; }
    }).find((value: any) => value?.precision);
}

describe('Approved operating-base provider-leg pricing consumer', () => {
    it.each([undefined, false, true, 'false', 'TRUE', '1'])('keeps provider-leg pricing disabled for %p', async flag => {
        const f = setup(undefined, { TRADEXCHANGE_BASE_LEG_PRICING_ENABLED: flag });
        expect((await f.service.list({})).items).toEqual([]);
        await expect(f.service.quote('customer', 'revision', input)).rejects.toBeInstanceOf(ConflictException);
        expect(f.bases.resolveApprovedBases).not.toHaveBeenCalled();
        expect(f.scope.approvedBasePostcodeRoutes).not.toHaveBeenCalled();
    });
    it('requires a current approved base for nationwide provider-leg services', async () => {
        const f = setup(); f.bases.resolveApprovedBases.mockResolvedValue(new Map());
        expect((await f.service.list({})).items).toEqual([]);
        await expect(f.service.quote('customer', 'revision', input)).rejects.toBeInstanceOf(ConflictException);
        expect(f.scope.verifyProperty).not.toHaveBeenCalled();
    });
    it.each([
        { ...base(), point: { ...point, latitude: Infinity } },
        { ...base(), point: { ...point, accuracyMetres: 0 } },
        { ...base(), submissionId: '' },
        { ...base(), businessId: 'other' },
    ])('excludes an invalid depot from nationwide provider-leg discovery and pricing (%j)', async invalid => {
        const f = setup();
        f.bases.resolveApprovedBases.mockResolvedValue(new Map([['business', invalid]]));
        expect((await f.service.list({})).items).toEqual([]);
        expect((await f.service.compare(comparison)).total).toBe(0);
        await expect(f.service.quote('customer', 'revision', input)).rejects.toBeInstanceOf(ConflictException);
        expect(f.scope.approvedBasePostcodeRoutes).not.toHaveBeenCalled();
        expect(f.scope.approvedBaseRoute).not.toHaveBeenCalled();
        expect(f.scope.verifyProperty).not.toHaveBeenCalled();
        expect(f.db.$executeRaw).not.toHaveBeenCalled();
    });

    it('fails the entire enabled comparison when the authority resolver is missing', async () => {
        const f = setup(undefined, {}, false);
        await expect(f.service.compare(comparison)).rejects.toBeInstanceOf(ServiceUnavailableException);
        expect(f.db.$queryRaw).not.toHaveBeenCalled();
    });
    it.each([undefined, 'DISTANCE_MATRIX', 'UNKNOWN'])('rejects matrix API misconfiguration before comparison eligibility: %p', async routingApi => {
        const f = setup(undefined, { TRADEXCHANGE_GOOGLE_ROUTING_API: routingApi });
        await expect(f.service.compare(comparison)).rejects.toBeInstanceOf(ServiceUnavailableException);
        expect(f.db.$queryRaw).not.toHaveBeenCalled();
        await expect(f.service.readiness('owner', 'revision')).rejects.toBeInstanceOf(ServiceUnavailableException);
        await expect(f.service.publish('owner', 'revision', 'PUBLISH')).rejects.toBeInstanceOf(ServiceUnavailableException);
        expect(f.db.$executeRaw).not.toHaveBeenCalled();
    });
    it('propagates matrix budget configuration failure without hiding provider prices', async () => {
        const f = setup(); f.budget.assertMatrixConfigured.mockImplementation(() => { throw new ServiceUnavailableException('Synthetic budget unavailable'); });
        await expect(f.service.compare(comparison)).rejects.toThrow('Synthetic budget unavailable');
        expect(f.bases.resolveApprovedBases).not.toHaveBeenCalled();
    });
    it.each(['HOURLY', 'FIXED'])('does not admit unsupported or malformed %s provider-leg pricing', kind => {
        const record = row(); (record.configuration.pricing!.model as any) = kind === 'HOURLY'
            ? { kind, pencePerHour: 100 } : { kind, pricePence: 100 };
        expect(marketplaceEligibility({ ...record, baseLegPricingEnabled: true, operatingBase: base() }))
            .toContain('advancedPricingAutomation');
    });
    it('keeps inspection provider legs unsupported', () => {
        const record = row(); record.category = 'inspection'; record.configuration.destinationCoverage = null;
        record.configuration.inspectionPackages = [{ id: 'full', name: 'Full', description: 'Synthetic', includedChecks: ['Brakes'],
            durationMinutes: 60, vehicleTypes: ['CAR'], pricing: record.configuration.pricing! }];
        record.configuration.pricing = null;
        expect(marketplaceEligibility({ ...record, baseLegPricingEnabled: true, operatingBase: base() }))
            .toContain('advancedPricingAutomation');
    });
    it.each(['delivery', 'collection', 'recovery'] as const)('stops %s comparison before any matrix call if paused during base lookup', async category => {
        const flag = 'NEXT_PUBLIC_FEATURE_DELIVERY';
        const original = process.env[flag];
        process.env[flag] = 'true';
        try {
            const record = row(); record.category = category;
            const f = setup([record]);
            f.bases.resolveApprovedBases.mockImplementationOnce(async ids => {
                process.env[flag] = 'false';
                return new Map(ids.map(id => [id, base(id)]));
            });
            await expect(f.service.compare({ ...comparison, category })).rejects.toBeInstanceOf(ServiceUnavailableException);
            expect(f.bases.resolveApprovedBases).toHaveBeenCalledTimes(1);
            expect(f.scope.approvedBasePostcodeRoutes).not.toHaveBeenCalled();
            expect(f.scope.postcodeRoute).not.toHaveBeenCalled();
            expect(f.scope.dispose).not.toHaveBeenCalled();
            expect(f.db.$executeRaw).not.toHaveBeenCalled();
            expect(f.db.$transaction).not.toHaveBeenCalled();
        } finally {
            if (original === undefined) delete process.env[flag]; else process.env[flag] = original;
        }
    });
    it.each(['delivery', 'collection', 'recovery'] as const)('stops %s comparison after an in-flight matrix returns while paused', async category => {
        const flag = 'NEXT_PUBLIC_FEATURE_DELIVERY';
        const original = process.env[flag];
        process.env[flag] = 'true';
        try {
            const record = row(); record.category = category;
            const f = setup([record]);
            const matrix = f.scope.approvedBasePostcodeRoutes.getMockImplementation()!;
            f.scope.approvedBasePostcodeRoutes.mockImplementationOnce(async (...args) => {
                const result = await matrix(...args);
                process.env[flag] = 'false';
                return result;
            });
            await expect(f.service.compare({ ...comparison, category })).rejects.toBeInstanceOf(ServiceUnavailableException);
            expect(f.scope.approvedBasePostcodeRoutes).toHaveBeenCalledTimes(1);
            expect(f.scope.postcodeRoute).not.toHaveBeenCalled();
            expect(f.scope.dispose).toHaveBeenCalledTimes(1);
            expect(f.db.$queryRaw).toHaveBeenCalledTimes(1);
            expect(f.db.$executeRaw).not.toHaveBeenCalled();
            expect(f.db.$transaction).not.toHaveBeenCalled();
        } finally {
            if (original === undefined) delete process.env[flag]; else process.env[flag] = original;
        }
    });
    it('prices all 500 bases before global ordering and pagination with bounded resolver batches', async () => {
        const records = Array.from({ length: 500 }, (_, n) => row('revision-' + n, 'business-' + n)), f = setup(records);
        f.scope.approvedBasePostcodeRoutes.mockImplementation(async requests => requests.map((request, index) => ({
            index, legs: request.legs.map((leg: string) => ({ leg, distanceMillimetres: (500 - Number(request.base.businessId.split('-')[1])) * M,
                source: 'GOOGLE_ROUTES', attribution: 'Synthetic route', precision: 'POSTCODE_ESTIMATE' })) })));
        const result = await f.service.compare({ ...comparison, page: '2' });
        expect(result).toMatchObject({ total: 500, page: 2, precision: 'POSTCODE_ESTIMATE', unavailablePriceCount: 0 });
        expect(result.items).toHaveLength(20); expect(result.items[0].provider.id).toBe('revision-479');
        expect(f.scope.approvedBasePostcodeRoutes).toHaveBeenCalledTimes(1);
        expect(f.scope.approvedBasePostcodeRoutes.mock.calls[0][0]).toHaveLength(500);
        expect(f.scope.approvedBasePostcodeRoutes.mock.calls[0][0].reduce((n, r) => n + r.legs.length, 0)).toBe(1000);
        expect(f.bases.resolveApprovedBases).toHaveBeenCalledTimes(10);
        expect(f.bases.resolveApprovedBases.mock.calls.every(([ids]) => ids.length <= 100)).toBe(true);
        expect(f.scope.postcodeRoute).toHaveBeenCalledTimes(1); expect(f.scope.dispose).toHaveBeenCalledTimes(1);
        expect(f.scope.verifyProperty).not.toHaveBeenCalled();
        expect(JSON.stringify(result)).not.toMatch(/private-submission|private-place|operatingBaseAuthority|latitude|longitude|accuracyMetres/);
        expect(result.items.every(item => !item.provider.coverageRequiresAddress)).toBe(true);
    });
    it('unions shared-base matrix work without charging an offer for another offer’s selected leg', async () => {
        const one = row('one'), two = row('two'); one.configuration.pricing!.billableLegs = ['BASE_TO_COLLECTION'];
        two.configuration.pricing!.billableLegs = ['DESTINATION_TO_BASE'];
        const f = setup([one, two]), result = await f.service.compare(comparison);
        expect(f.scope.approvedBasePostcodeRoutes.mock.calls[0][0]).toHaveLength(1);
        expect(new Set(f.scope.approvedBasePostcodeRoutes.mock.calls[0][0][0].legs)).toEqual(new Set(['BASE_TO_COLLECTION', 'DESTINATION_TO_BASE']));
        expect(result.items.map(item => item.price.grossPence)).toEqual([1000, 2000]);
    });
    it.each(['missing-result', 'missing-leg', 'duplicate-index', 'wrong-precision', 'negative-distance'])('rejects the whole comparison for %s', async problem => {
        const f = setup([row('one', 'first'), row('two', 'second')]);
        const original = f.scope.approvedBasePostcodeRoutes.getMockImplementation()!;
        f.scope.approvedBasePostcodeRoutes.mockImplementation(async (...args) => {
            const result = await original(...args);
            if (problem === 'missing-result') result.pop();
            if (problem === 'missing-leg') result[0].legs.pop();
            if (problem === 'duplicate-index') result[1].index = 0;
            if (problem === 'wrong-precision') result[0].legs[0].precision = 'ADDRESS_ESTIMATE';
            if (problem === 'negative-distance') result[0].legs[0].distanceMillimetres = -1;
            return result;
        });
        await expect(f.service.compare(comparison)).rejects.toBeInstanceOf(ServiceUnavailableException);
        expect(f.scope.dispose).toHaveBeenCalledTimes(1); expect(f.scope.postcodeRoute).not.toHaveBeenCalled();
    });
    it('requests a fresh comparison if a newly eligible revision needs unplanned private mileage', async () => {
        const f = setup();
        f.scope.postcodeRoute.mockImplementationOnce(async () => {
            f.records.push(row('late', 'other-business'));
            return { ...road, precision: 'POSTCODE_ESTIMATE' };
        });
        await expect(f.service.compare(comparison)).rejects.toBeInstanceOf(ConflictException);
        expect(f.scope.approvedBasePostcodeRoutes).toHaveBeenCalledTimes(1);
        expect(f.scope.dispose).toHaveBeenCalledTimes(1);
        expect(f.db.$executeRaw).not.toHaveBeenCalled();
        const refreshed = await f.service.compare(comparison);
        expect(refreshed.total).toBe(2);
        expect(refreshed.unavailablePriceCount).toBe(0);
    });
    it('does not return cheaper partial results when the matrix request or budget fails', async () => {
        const ordinary = row('ordinary'); ordinary.configuration.pricing!.billableLegs = ['COLLECTION_TO_DESTINATION'];
        const f = setup([ordinary, row()]);
        f.scope.approvedBasePostcodeRoutes.mockRejectedValue(new ServiceUnavailableException('Synthetic quota exhausted'));
        await expect(f.service.compare(comparison)).rejects.toThrow('Synthetic quota exhausted');
        expect(f.scope.dispose).toHaveBeenCalledTimes(1); expect(f.db.$executeRaw).not.toHaveBeenCalled();
    });
    it.each(['revision', 'submission', 'withdrawal', 'kyc', 'flag'])('rejects the whole comparison when %s changes during routing', async change => {
        const f = setup(), original = f.scope.approvedBasePostcodeRoutes.getMockImplementation()!;
        f.scope.approvedBasePostcodeRoutes.mockImplementation(async (...args) => {
            const result = await original(...args);
            if (change === 'revision' || change === 'submission') f.bases.resolveApprovedBases.mockImplementation(async ids =>
                new Map(ids.map(id => [id, { ...base(id), ...(change === 'revision' ? { revision: 8 } : { submissionId: 'replacement' }) }])));
            if (change === 'withdrawal') f.bases.resolveApprovedBases.mockResolvedValue(new Map());
            if (change === 'kyc') f.records[0].kycStatus = 'PENDING';
            if (change === 'flag') f.flags.TRADEXCHANGE_BASE_LEG_PRICING_ENABLED = 'false';
            return result;
        });
        await expect(f.service.compare(comparison)).rejects.toBeInstanceOf(ConflictException);
        expect(f.db.$executeRaw).not.toHaveBeenCalled(); expect(f.scope.dispose).toHaveBeenCalledTimes(1);
    });
    it('shares the exact price context between postcode comparison and property quotation and keeps authority private', async () => {
        const f = setup(), compared = await f.service.compare(comparison), quoted = await f.service.quote('customer', 'revision', input);
        expect(quoted.price).toEqual(compared.items[0].price); expect(quoted.price.grossPence).toBe(8000);
        expect(quoted.context.routeLegs.map(leg => leg.leg)).toEqual(['COLLECTION_TO_DESTINATION', 'BASE_TO_COLLECTION', 'DESTINATION_TO_BASE']);
        expect(f.scope.approvedBaseRoute.mock.calls.map(call => call[2])).toEqual(['BASE_TO_COLLECTION', 'DESTINATION_TO_BASE']);
        expect(storedDetails(f.db).operatingBaseAuthority).toEqual(operatingBaseStamp(base()));
        expect(quoted.precision).toBe('ADDRESS_ESTIMATE');
        expect(JSON.stringify(quoted)).not.toMatch(/private-submission|private-place|operatingBaseAuthority|latitude|longitude|accuracyMetres/);
        expect(JSON.stringify(f.db.$executeRaw.mock.calls)).not.toMatch(/private-place|latitude|longitude|accuracyMetres/);
    });
    it.each([
        { model: { kind: 'TIERED_MILEAGE' as const, tiers: [{ upToMiles: 60, pencePerMile: 100 }, { upToMiles: null, pencePerMile: 200 }] }, grossPence: 12600 },
        { model: { kind: 'BANDED_MILEAGE' as const, bands: [{ upToMiles: 60, pencePerMile: 100 }, { upToMiles: null, pencePerMile: 200 }] }, grossPence: 15930 },
    ])('keeps aggregate provider legs, minimum and automatic adjustments identical for $model.kind', async ({ model, grossPence }) => {
        const record = row();
        record.configuration.pricing = { ...record.configuration.pricing!, model, basePence: 700, minimumPence: 14000,
            discountTiming: 'AFTER_MINIMUM',
            charges: [{ id: 'handling', label: 'Handling', amountPence: 1000, minimumIncludes: true }],
            discounts: [{ id: 'running-car', label: 'Running car', kind: 'PERCENT', basisPoints: 1000 }],
            adjustmentApplicability: { schemaVersion: 1, charges: [{ id: 'handling', when: { kind: 'ALWAYS' } }],
                discounts: [{ id: 'running-car', when: { kind: 'MATCH', vehicleTypes: ['CAR'], vehicleConditions: ['RUNNING'] } }] } };
        const f = setup([record]), compared = await f.service.compare(comparison), quoted = await f.service.quote('customer', 'revision', input);
        expect(quoted.price).toEqual(compared.items[0].price);
        expect(quoted.price).toMatchObject({ grossPence, billableMillimetres: 80 * M, basePence: 700, minimumPence: 14000 });
        expect(quoted.context).toMatchObject({ chargeIds: ['handling'], discountIds: ['running-car'] });
    });
    it('requires both full addresses before any provider route', async () => {
        const f = setup(), { collectionAddress, destinationAddress, ...postcodes } = input;
        await expect(f.service.quote('customer', 'revision', postcodes)).rejects.toBeInstanceOf(BadRequestException);
        await expect(f.service.quote('customer', 'revision', { ...postcodes, collectionAddress })).rejects.toBeInstanceOf(BadRequestException);
        expect(f.scope.verifyProperty).not.toHaveBeenCalled();
    });
    it.each(['distanceMillimetres', 'base', 'routeLegs'])('rejects caller-supplied %s', async key => {
        const f = setup();
        await expect(f.service.quote('customer', 'revision', { ...input, [key]: 'caller' })).rejects.toBeInstanceOf(BadRequestException);
        expect(f.scope.approvedBaseRoute).not.toHaveBeenCalled();
    });

    it.each([
        { leg: 'DESTINATION_TO_BASE' }, { precision: 'POSTCODE_ESTIMATE' },
        { distanceMillimetres: -1 }, { distanceMillimetres: 1.5 },
        { distanceMillimetres: 100_000_000_001 }, { distanceMillimetres: NaN },
    ])('rejects inconsistent full-address base-leg evidence %p before persistence', async override => {
        const f = setup();
        f.scope.approvedBaseRoute.mockResolvedValueOnce({
            leg: 'BASE_TO_COLLECTION', distanceMillimetres: 10 * M, source: 'GOOGLE_ROUTES',
            attribution: 'Synthetic route', precision: 'ADDRESS_ESTIMATE', ...override,
        });
        await expect(f.service.quote('customer', 'revision', input)).rejects.toBeInstanceOf(ServiceUnavailableException);
        expect(f.scope.approvedBaseRoute).toHaveBeenCalledTimes(1);
        expect(f.scope.addressRoute).not.toHaveBeenCalled();
        expect(f.db.$executeRaw).not.toHaveBeenCalled();
        expect(f.scope.dispose).toHaveBeenCalledTimes(1);
    });
    it.each([
        { collectionPostcode: 'SW1A 1AA' }, { destinationPostcode: 'SW1A 1AA' },
        { precision: 'POSTCODE_ESTIMATE' }, { distanceMillimetres: -1 },
        { distanceMillimetres: 100_000_000_001 },
    ])('rejects inconsistent main route evidence %p for a base-aware quote', async override => {
        const f = setup();
        f.scope.addressRoute.mockResolvedValueOnce({ ...road, ...override });
        await expect(f.service.quote('customer', 'revision', input)).rejects.toBeInstanceOf(ServiceUnavailableException);
        expect(f.db.$executeRaw).not.toHaveBeenCalled();
        expect(f.scope.dispose).toHaveBeenCalledTimes(1);
    });

    it('rechecks the nationwide base stamp after address routing before insertion', async () => {
        const f = setup();
        f.scope.addressRoute.mockImplementation(async () => { f.bases.resolveApprovedBases.mockResolvedValue(new Map()); return road; });
        await expect(f.service.quote('customer', 'revision', input)).rejects.toBeInstanceOf(ConflictException);
        expect(f.db.$executeRaw).not.toHaveBeenCalled(); expect(f.scope.dispose).toHaveBeenCalledTimes(1);
    });
    it('requires a private stamp for new nationwide holds while preserving accepted bookings after withdrawal and flag-off', async () => {
        const f = setup();
        await expect(f.service.lockReservationRevision(f.db as any, 'revision', true, {})).rejects.toBeInstanceOf(ConflictException);
        await expect(f.service.lockReservationRevision(f.db as any, 'revision', true,
            { operatingBaseAuthority: operatingBaseStamp(base()), vehicleCondition: 'RUNNING' })).resolves.toMatchObject({ id: 'revision' });
        f.flags.TRADEXCHANGE_BASE_LEG_PRICING_ENABLED = 'false';
        f.bases.resolveApprovedBases.mockClear().mockRejectedValue(new Error('Must not read base authority for accepted booking'));
        await expect(f.service.lockExistingBookingRevision(f.db as any, 'revision', 'owner')).resolves.toMatchObject({ id: 'revision' });
        expect(f.bases.resolveApprovedBases).not.toHaveBeenCalled();
        f.records[0].kycStatus = 'PENDING';
        await expect(f.service.lockExistingBookingRevision(f.db as any, 'revision', 'owner')).rejects.toBeInstanceOf(ConflictException);
    });
});
