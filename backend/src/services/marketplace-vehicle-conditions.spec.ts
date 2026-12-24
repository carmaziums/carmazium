import { BadRequestException, ConflictException } from '@nestjs/common';
import { CatalogueRow, MarketplaceCatalogueService, marketplaceEligibility } from './marketplace-catalogue.service';
import { draftFixture } from './marketplace-offering.test-fixture';
import { parseOfferingConfiguration, parseTransportSettings } from './marketplace-offering-config';
import { effectiveTransportVehicleConditions, parseTransportVehicleConditions, supportsTransportVehicleCondition } from './marketplace-vehicle-conditions';

const conditions = ['RUNNING', 'NON_RUNNING', 'DAMAGED'] as const;
const request = (condition = 'RUNNING') => ({ category: 'delivery', collectionPostcode: 'B19 1ES', destinationPostcode: 'SW1A 1AA', vehicleType: 'CAR', vehicleCondition: condition });
function row(id = 'revision', supported?: readonly typeof conditions[number][]): CatalogueRow {
    const configuration = draftFixture();
    configuration.collectionCoverage = { kind: 'POSTCODE_AREAS', areas: ['B'] };
    configuration.pricing!.model = { kind: 'FIXED', pricePence: 5000 }; configuration.pricing!.billableLegs = [];
    configuration.pricing!.minimumPence = 0;
    if (supported) configuration.transportVehicleConditions = { version: 1, supported: [...supported] };
    return { id, capabilityId: 'cap-' + id, category: 'delivery', revision: 1, configuration,
        businessUserId: 'owner', businessId: 'business', companyName: id, logo: null, businessAddress: 'Private street B19 1ES',
        capabilityStatus: 'APPROVED', verificationStatus: 'VERIFIED', verificationExpiresAt: new Date(Date.now() + 86400000),
        businessVerified: true, kycStatus: 'APPROVED', emailVerified: true, serviceEnabled: true, publicProfileVisible: true };
}
function fixture(records = [row()]) {
    const db: any = { $queryRaw: jest.fn().mockImplementation(async () => records), $executeRaw: jest.fn().mockResolvedValue(1) };
    db.$transaction = jest.fn().mockImplementation((run: any) => run(db));
    const service = new MarketplaceCatalogueService(db, { get: (key: string) =>
        ['TRADEXCHANGE_MARKETPLACE_ENABLED', 'TRADEXCHANGE_ROUTE_SNAPSHOT_APPROVED'].includes(key) ? 'true' : undefined } as any);
    const route = jest.spyOn((service as any).routing, 'postcodeRoute').mockImplementation(async (...args: any[]) => ({ collectionPostcode: args[0], destinationPostcode: args[1], precision: 'POSTCODE_ESTIMATE', distanceMillimetres: 16093440, attribution: 'Synthetic route' }));
    const quote = (condition: string) => { const { category, ...body } = request(condition); return service.quote('customer', records[0].id, body); };
    return { db, service, route, quote };
}
describe('owner-declared transport vehicle conditions', () => {
    it('preserves absent legacy JSON and running-only semantics', () => {
        const value = draftFixture(), before = JSON.stringify(value);
        expect(effectiveTransportVehicleConditions(value)).toEqual({ version: 1, supported: ['RUNNING'] });
        expect(JSON.stringify(value)).toBe(before);
        expect(parseOfferingConfiguration('delivery', value)).not.toHaveProperty('transportVehicleConditions');
        expect(supportsTransportVehicleCondition(value, 'NON_RUNNING')).toBe(false);
    });
    it('accepts all seven explicit nonempty subsets without forcing running or changing order', () => {
        for (let mask = 1; mask < 8; mask++) {
            const supported = conditions.filter((_item, index) => mask & (1 << index)).reverse();
            const value = { ...draftFixture(), transportVehicleConditions: { version: 1 as const, supported } };
            for (const category of ['delivery', 'collection', 'recovery'] as const) {
                const parsed = parseOfferingConfiguration(category, value);
                expect(parsed.transportVehicleConditions).toEqual(value.transportVehicleConditions);
                expect(parsed.transportVehicleConditions!.supported).not.toBe(supported);
            }
        }
    });
    it.each([null, [], 'RUNNING', {}, { version: 2, supported: ['RUNNING'] }, { version: '1', supported: ['RUNNING'] },
        { version: 1, supported: [] }, { version: 1, supported: ['RUNNING', 'RUNNING'] },
        { version: 1, supported: ['UNKNOWN'] }, { version: 1, supported: ['DAMAGED', null] },
        { version: 1, supported: 'DAMAGED' }, { version: 1, supported: ['RUNNING'], equipmentApproved: true }])
    ('rejects malformed or invented authority: %j', policy => {
        expect(() => parseTransportVehicleConditions(policy)).toThrow();
        expect(() => parseOfferingConfiguration('delivery', { ...draftFixture(), transportVehicleConditions: policy })).toThrow(BadRequestException);
        expect(supportsTransportVehicleCondition({ transportVehicleConditions: policy }, 'RUNNING')).toBe(false);
    });
    it('rejects transport support on inspections and preserves explicit category overrides', () => {
        const value = { ...draftFixture(), transportVehicleConditions: { version: 1 as const, supported: ['DAMAGED' as const] } };
        expect(() => parseOfferingConfiguration('inspection', value)).toThrow(BadRequestException);
        const parsed = parseTransportSettings({ defaults: value, overrides: { collection: {
            transportVehicleConditions: { version: 1, supported: ['RUNNING'] } } } });
        expect(parsed.defaults.transportVehicleConditions!.supported).toEqual(['DAMAGED']);
        expect(parsed.overrides.collection!.transportVehicleConditions!.supported).toEqual(['RUNNING']);
        expect(parsed.overrides.recovery).toBeUndefined();
    });
    it('reports normalized support on transport cards and omits it on inspection cards', async () => {
        const legacy = row(), f = fixture([legacy]);
        expect((await f.service.list({})).items[0].transportVehicleConditions).toEqual({ version: 1, supported: ['RUNNING'] });
        expect((f.service as any).card({ ...legacy, category: 'inspection' })).not.toHaveProperty('transportVehicleConditions');
    });
    it.each(['NON_RUNNING', 'DAMAGED'])('filters legacy %s providers before routing and never infers support from charge conditions', async condition => {
        const record = row(), rule = record.configuration.pricing!;
        rule.charges = [{ id: 'handling', label: 'Handling', amountPence: 500, minimumIncludes: true }];
        rule.adjustmentApplicability = { schemaVersion: 1, charges: [{ id: 'handling', when: { kind: 'MATCH', vehicleConditions: [condition as any] } }], discounts: [] };
        const f = fixture([record]);
        expect((await f.service.compare(request(condition))).items).toEqual([]);
        await expect(f.quote(condition)).rejects.toBeInstanceOf(BadRequestException);
        expect(f.route).not.toHaveBeenCalled(); expect(f.db.$executeRaw).not.toHaveBeenCalled();
    });
    it('filters support before global price ordering and pagination, including the cheapest beyond20', async () => {
        const records = Array.from({ length: 45 }, (_, index) => {
            const record = row(String(index).padStart(2, '0'), index < 20 ? ['RUNNING'] : ['DAMAGED']);
            record.configuration.pricing!.model = { kind: 'FIXED', pricePence: 10000 - index * 100 };
            return record;
        });
        const f = fixture(records), first = await f.service.compare(request('DAMAGED'));
        const second = await f.service.compare({ ...request('DAMAGED'), page: '2' });
        expect(first.total).toBe(25); expect(first.items).toHaveLength(20); expect(second.items).toHaveLength(5);
        expect(first.items[0].provider.id).toBe('44'); expect(second.items[0].provider.id).toBe('24');
        expect(f.route).toHaveBeenCalledTimes(2);
    });
    it('prices matching automatic adjustments from customer facts without requiring a surcharge', async () => {
        const record = row('specialist', ['DAMAGED']), rule = record.configuration.pricing!;
        const f = fixture([record]);
        expect((await f.quote('DAMAGED')).price.grossPence).toBe(5000);
        rule.charges = [{ id: 'handling', label: 'Handling', amountPence: 750, minimumIncludes: true }];
        rule.adjustmentApplicability = { schemaVersion: 1, charges: [{ id: 'handling', when: { kind: 'MATCH', vehicleConditions: ['DAMAGED'] } }], discounts: [] };
        expect((await f.quote('DAMAGED')).price.grossPence).toBe(5750);
        expect((await f.service.compare(request('DAMAGED'))).items[0].price.grossPence).toBe(5750);
        await expect(f.quote('RUNNING')).rejects.toBeInstanceOf(BadRequestException);
    });
    it('fixed-price readiness validates every declared vehicle and condition combination', () => {
        const record = row('specialist', ['RUNNING', 'DAMAGED']), rule = record.configuration.pricing!;
        record.configuration.vehicleTypes = ['CAR', 'VAN'];
        rule.model = { kind: 'FIXED', pricePence: 2147483647 };
        rule.charges = [{ id: 'overflow', label: 'Special handling', amountPence: 1, minimumIncludes: true }];
        rule.adjustmentApplicability = { schemaVersion: 1, charges: [{ id: 'overflow', when: { kind: 'MATCH', vehicleTypes: ['VAN'], vehicleConditions: ['DAMAGED'] } }], discounts: [] };
        expect(marketplaceEligibility(record)).toContain('invalidAutomaticPrice');
        record.configuration.transportVehicleConditions = { version: 1, supported: ['RUNNING'] };
        expect(marketplaceEligibility(record)).not.toContain('invalidAutomaticPrice');
    });
    it('rechecks supported condition after routing before saved quotation insertion', async () => {
        const record = row('specialist', ['DAMAGED']), f = fixture([record]);
        f.route.mockImplementation(async (...args: any[]) => {
            record.configuration = { ...record.configuration, transportVehicleConditions: { version: 1, supported: ['RUNNING'] } };
            return { collectionPostcode: args[0], destinationPostcode: args[1], precision: 'POSTCODE_ESTIMATE', distanceMillimetres: 16093440, attribution: 'Synthetic route' };
        });
        await expect(f.quote('DAMAGED')).rejects.toBeInstanceOf(ConflictException);
        expect(f.db.$executeRaw).not.toHaveBeenCalled();
    });
    it('fresh comparison removes a withdrawn condition before returning prices', async () => {
        const record = row('specialist', ['DAMAGED']), f = fixture([record]);
        f.route.mockImplementation(async (...args: any[]) => {
            record.configuration = { ...record.configuration, transportVehicleConditions: { version: 1, supported: ['RUNNING'] } };
            return { collectionPostcode: args[0], destinationPostcode: args[1], precision: 'POSTCODE_ESTIMATE', distanceMillimetres: 16093440, attribution: 'Synthetic route' };
        });
        expect((await f.service.compare(request('DAMAGED'))).total).toBe(0);
    });
    it('new admissions reject missing, malformed or unsupported immutable condition; existing booking continuity is unchanged', async () => {
        const record = row('specialist', ['DAMAGED']), f = fixture([record]);
        for (const details of [undefined, null, {}, { vehicleCondition: 'UNKNOWN' }, { vehicleCondition: 'RUNNING' }]) {
            await expect(f.service.lockReservationRevision(f.db, record.id, false, details)).rejects.toBeInstanceOf(ConflictException);
        }
        await expect(f.service.lockReservationRevision(f.db, record.id, true, { vehicleCondition: 'DAMAGED' })).resolves.toMatchObject({ id: record.id });
        record.configuration.transportVehicleConditions = { version: 1, supported: ['RUNNING'] };
        await expect(f.service.lockReservationRevision(f.db, record.id, true, { vehicleCondition: 'DAMAGED' })).rejects.toBeInstanceOf(ConflictException);
        await expect(f.service.lockExistingBookingRevision(f.db, record.id, 'owner')).resolves.toMatchObject({ id: record.id });
    });
});
