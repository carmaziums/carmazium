import { BadRequestException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { MarketplaceCatalogueService, CatalogueRow } from './marketplace-catalogue.service';
import { draftFixture } from './marketplace-offering.test-fixture';
import { comparisonWindows } from './marketplace-comparison-windows';
import { MarketplaceReservationsService } from './marketplace-reservations.service';
import { ServiceCustomerPermissionsService } from './service-customer-permissions.service';

const request = () => ({ category: 'delivery', collectionPostcode: 'B19 1ES', destinationPostcode: 'SW1A 1AA', vehicleType: 'CAR', vehicleCondition: 'RUNNING' });
function row(id: string, pence = 6250): CatalogueRow {
    const configuration = draftFixture();
    configuration.collectionCoverage = { kind: 'POSTCODE_AREAS', areas: ['B'] };
    configuration.pricing!.model = { kind: 'FIXED', pricePence: pence };
    configuration.pricing!.billableLegs = [];
    configuration.pricing!.minimumPence = 0;
    return { id, capabilityId: 'cap-' + id, category: 'delivery', revision: 1, configuration,
        businessUserId: 'owner-' + id, businessId: 'business-' + id, companyName: id, logo: null, businessAddress: 'Private street B19 1ES',
        accountRating: 4.3, accountReviewCount: 7, capabilityStatus: 'APPROVED', verificationStatus: 'VERIFIED',
        verificationExpiresAt: new Date(Date.now() + 86400000), businessVerified: true, kycStatus: 'APPROVED', emailVerified: true, serviceEnabled: true, publicProfileVisible: true };
}
function setup(rows = [row('A')], flags: Record<string, string> = { TRADEXCHANGE_MARKETPLACE_ENABLED: 'true', TRADEXCHANGE_ROUTE_SNAPSHOT_APPROVED: 'true' }) {
    const db = { $queryRaw: jest.fn().mockResolvedValue(rows), $executeRaw: jest.fn(), $transaction: jest.fn() };
    const service = new MarketplaceCatalogueService(db as any, { get: (key: string) => flags[key] } as any);
    const route = jest.spyOn((service as any).routing, 'postcodeRoute').mockImplementation(async (...args: any[]) => ({ collectionPostcode: args[0], destinationPostcode: args[1], precision: 'POSTCODE_ESTIMATE', distanceMillimetres: 50 * 1609344, attribution: 'Synthetic road fixture' }));
    return { db, service, route };
}
describe('Inspection comparison elapsed duration', () => {
    it.each([
        ['2027-03-28', 120, true], ['2027-03-28', 121, false],
        ['2027-10-31', 240, true], ['2027-10-31', 241, false],
        ['2027-04-04', 180, true], ['2027-04-04', 181, false],
        ['2027-04-04', 0, false], ['2027-04-04', undefined, false],
    ] as const)('matches actual elapsed minutes on %s for a %s-minute package', async (date, duration, fits) => {
        const record = row('Inspector');
        record.category = 'inspection';
        record.verificationExpiresAt = new Date('2027-12-01T00:00:00Z');
        record.configuration.availability!.weekly = [{day: 0, startMinute: 0, endMinute: 180, capacity: 2}];
        const db = { marketplaceCapacityHold: {findMany: jest.fn().mockResolvedValue([])},
            serviceJob: {findMany: jest.fn().mockResolvedValue([])},
            $transaction: jest.fn((queries: Promise<unknown>[]) => Promise.all(queries)) };
        const find = await comparisonWindows(db as any, [record], date, new Date('2027-03-01T00:00:00Z'));
        expect(Boolean(find(record, duration))).toBe(fits);
    });
});
describe('Inspection reservation elapsed duration', () => {
    afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });
    it.each([
        ['2027-03-28', 120, true], ['2027-03-28', 121, false],
        ['2027-10-31', 240, true], ['2027-10-31', 241, false],
        ['2027-03-28', 0, false],
    ] as const)('advertises and holds only sufficient elapsed minutes on %s for %s', async (date, durationMinutes, fits) => {
        jest.useFakeTimers({ now: new Date('2027-03-01T00:00:00Z') });
        jest.spyOn(ServiceCustomerPermissionsService.prototype, 'runtime').mockResolvedValue({customerId:'customer'} as any);
        jest.spyOn(ServiceCustomerPermissionsService.prototype, 'assertQuotation').mockImplementation(() => undefined);
        jest.spyOn(ServiceCustomerPermissionsService.prototype, 'audit').mockResolvedValue(undefined as any);
        const record = row('Inspector');
        record.category = 'inspection';
        record.verificationExpiresAt = new Date('2027-12-01T00:00:00Z');
        record.configuration.availability!.weekly = [{day:0,startMinute:0,endMinute:180,capacity:2}];
        record.configuration.inspectionPackages = [{id:'pack',name:'Inspection',description:'Inspection scope',includedChecks:['Brakes'],durationMinutes,vehicleTypes:['CAR'],pricing:record.configuration.pricing!}];
        const quote = {id:'quote',revisionId:record.id,expiresAt:new Date('2027-03-01T01:00:00Z'),details:{precision:'ADDRESS_ESTIMATE',packageId:'pack'},snapshot:{price:{grossPence:6250}}};
        const tx = {marketplaceQuotationSnapshot:{findFirst:jest.fn().mockResolvedValue(quote)},
            marketplaceCapacityHold:{findMany:jest.fn().mockResolvedValue([]),findUnique:jest.fn().mockResolvedValue(null),
                create:jest.fn(async ({data})=>({id:'hold',...data}))},
            serviceJob:{findMany:jest.fn().mockResolvedValue([])}};
        const db = {$transaction:jest.fn(async callback=>callback(tx))};
        const catalogue = {lockReservationRevision:jest.fn().mockResolvedValue(record)};
        const service = new MarketplaceReservationsService(db as any,{get:()=> 'true'} as any,catalogue as any);
        const result = await service.availability('customer','quote',date);
        expect(result.windows).toHaveLength(fits ? 1 : 0);
        const hold = service.reserve('customer','quote',{date,startMinute:0,endMinute:180,acceptedGrossPence:6250});
        if (fits) await expect(hold).resolves.toMatchObject({status:'HELD'});
        else await expect(hold).rejects.toThrow('This inspection does not fit the service window.');
        expect(tx.marketplaceCapacityHold.create).toHaveBeenCalledTimes(fits ? 1 : 0);
    });
});
describe('Inspection capacity hold conversion', () => {
    it.each([
        ['2027-03-28', 120, 'pack', true], ['2027-03-28', 121, 'pack', false],
        ['2027-10-31', 240, 'pack', true], ['2027-10-31', 241, 'pack', false],
        ['2027-04-04', 180, 'pack', true], ['2027-04-04', 181, 'pack', false],
        ['2027-04-04', 30, 'removed', false], ['2027-04-04', 30, undefined, false],
        ['2027-04-04', 0, 'pack', false],
    ] as const)('checks the immutable inspection package on %s (%s minutes, %s)', async (date, durationMinutes, packageId, fits) => {
        const record = row('Inspector');
        record.category = 'inspection';
        record.verificationExpiresAt = new Date('2027-12-01T00:00:00Z');
        record.configuration.availability!.weekly = [{day:0,startMinute:0,endMinute:180,capacity:2}];
        record.configuration.inspectionPackages = [{id:'pack',name:'Inspection',description:'Inspection scope',includedChecks:['Brakes'],durationMinutes,vehicleTypes:['CAR'],pricing:record.configuration.pricing!}];
        const hold = {id:'hold',serviceDate:new Date(date),startMinute:0,endMinute:180,quotation:{details:{packageId}}};
        const tx = {marketplaceCapacityHold:{findMany:jest.fn().mockResolvedValue([{id:'hold',capacityLimit:2}])},
            serviceJob:{findMany:jest.fn().mockResolvedValue([])}};
        const service = new MarketplaceReservationsService({} as any,{} as any,{} as any);
        const conversion = service.assertConvertibleCapacity(tx as any, record, hold, new Date('2027-03-01T00:00:00Z'));
        if (fits) await expect(conversion).resolves.toBeUndefined();
        else await expect(conversion).rejects.toThrow();
    });
});
describe('Shared journey provider comparison', () => {
    describe('Emergency transport comparison cost gate', () => {
        const flag = 'NEXT_PUBLIC_FEATURE_DELIVERY';
        const inspectionFlag = 'NEXT_PUBLIC_FEATURE_INSPECTION';
        let original: string | undefined;
        let originalInspection: string | undefined;
        beforeEach(() => {
            original = process.env[flag];
            originalInspection = process.env[inspectionFlag];
            process.env[flag] = 'true';
            process.env[inspectionFlag] = 'false';
        });
        afterEach(() => {
            if (original === undefined) delete process.env[flag]; else process.env[flag] = original;
            if (originalInspection === undefined) delete process.env[inspectionFlag]; else process.env[inspectionFlag] = originalInspection;
        });
        it.each(['delivery', 'collection', 'recovery'] as const)('rejects paused %s before paid routing or writes', async category => {
            const record = row('A'); record.category = category;
            const { service, db, route } = setup([record]);
            process.env[flag] = 'false';
            await expect(service.compare({ ...request(), category })).rejects.toBeInstanceOf(ServiceUnavailableException);
            expect(route).not.toHaveBeenCalled();
            expect(db.$executeRaw).not.toHaveBeenCalled();
            expect(db.$transaction).not.toHaveBeenCalled();
        });
        it('rejects a comparison if transport pauses during the shared road request', async () => {
            const { service, db, route } = setup();
            route.mockImplementation(async () => {
                process.env[flag] = 'false';
                return { collectionPostcode: 'B19 1ES', destinationPostcode: 'SW1A 1AA', precision: 'POSTCODE_ESTIMATE', distanceMillimetres: 80_467_200, attribution: 'Synthetic route' };
            });
            await expect(service.compare(request())).rejects.toBeInstanceOf(ServiceUnavailableException);
            expect(route).toHaveBeenCalledTimes(1);
            expect(db.$executeRaw).not.toHaveBeenCalled();
        });
        it('preserves read-only inspection package comparison during an inspection pause', async () => {
            const record = row('Inspector'); record.category = 'inspection';
            const rule = record.configuration.pricing!;
            record.configuration.pricing = null; record.configuration.destinationCoverage = null;
            record.configuration.inspectionPackages = [
                { id: 'basic', name: 'Basic', description: 'Basic scope', includedChecks: ['Brakes'], durationMinutes: 30, vehicleTypes: ['CAR'], pricing: rule },
            ];
            const { service, route, db } = setup([record]);
            const result = await service.compare({ category: 'inspection', collectionPostcode: 'B19 1ES', vehicleType: 'CAR' });
            expect(result.total).toBe(1);
            expect(result).toMatchObject({ bookingAvailable: false, reservationAvailable: false });
            expect(route).not.toHaveBeenCalled();
            expect(db.$executeRaw).not.toHaveBeenCalled();
        });
    });

    it.each([null, {}, {distanceMillimetres: -1}, {distanceMillimetres: 1.5}, {distanceMillimetres: NaN}, {distanceMillimetres: Infinity}, {distanceMillimetres: 100_000_000_001}])('rejects invalid shared road evidence before comparing even fixed prices %#', async invalid => {
        const { service, db, route } = setup();
        route.mockResolvedValue(invalid);
        await expect(service.compare(request())).rejects.toBeInstanceOf(ServiceUnavailableException);
        expect(db.$queryRaw).toHaveBeenCalledTimes(1);
        expect(db.$executeRaw).not.toHaveBeenCalled();
        expect(db.$transaction).not.toHaveBeenCalled();
    });
    it.each([{ collectionPostcode: 'B20 3AA' }, { destinationPostcode: 'B20 3AA' }, { destinationPostcode: undefined }, { precision: 'ADDRESS_ESTIMATE' }])('rejects a misbound shared road result %# before comparing providers', async override => {
        const { service, db, route } = setup();
        route.mockResolvedValue({ collectionPostcode: 'B19 1ES', destinationPostcode: 'SW1A 1AA', precision: 'POSTCODE_ESTIMATE', distanceMillimetres: 80_467_200, attribution: 'Synthetic route', ...override });
        await expect(service.compare(request())).rejects.toBeInstanceOf(ServiceUnavailableException);
        expect(db.$queryRaw).toHaveBeenCalledTimes(1);
        expect(db.$transaction).not.toHaveBeenCalled();
        expect(db.$executeRaw).not.toHaveBeenCalled();
    });
    it.each(['delivery', 'collection', 'recovery'])('compares %s totals including VAT/base/minimum with one route and no writes', async category => {
        const first = row('A', 5000), second = row('B', 4000);
        first.category = second.category = category as any;
        first.configuration.pricing!.tax = { mode: 'EXCLUSIVE', basisPoints: 2000 };
        second.configuration.pricing!.basePence = 1000; second.configuration.pricing!.minimumPence = 5500;
        const { service, db, route } = setup([first, second]);
        const result = await service.compare({ ...request(), category });
        expect(result.items.map(item => item.provider.id)).toEqual(['B', 'A']);
        expect(result.items.map(item => item.price.grossPence)).toEqual([5500, 6000]);
        expect(result.items[0].price.minimumAdjustmentPence).toBe(500);
        expect(result.items[1].price.taxPence).toBe(1000);
        for (const item of result.items) expect(item.price.platformFeePence + item.price.contractorPence).toBe(item.price.grossPence);
        expect(route).toHaveBeenCalledTimes(1);
        expect(route).toHaveBeenCalledWith('B19 1ES', 'SW1A 1AA');
        expect(result).toMatchObject({ routeMiles: 50, bookingAvailable: false, reservationAvailable: false, availability: 'DATE_REQUIRED' });
        expect(result.items[0].provider.rating).toEqual({ average: 4.3, count: 7 });
        expect(JSON.stringify(result)).not.toMatch(/Private street|capabilityStatus|verificationExpiresAt/);
        expect(db.$executeRaw).not.toHaveBeenCalled(); expect(db.$transaction).not.toHaveBeenCalled();
    });
    it('sorts every provider before pagination, including the cheapest beyond the first 20', async () => {
        const rows = Array.from({ length: 25 }, (_, index) => row(String(index).padStart(2, '0'), 10000 - index * 100));
        const { service, route } = setup(rows);
        const first = await service.compare(request());
        const second = await service.compare({ ...request(), page: '2' });
        expect(first.total).toBe(25); expect(first.items).toHaveLength(20); expect(second.items).toHaveLength(5);
        expect(first.items[0].provider.id).toBe('24'); expect(second.items[0].provider.id).toBe('04');
        expect(new Set([...first.items, ...second.items].map(item => item.provider.id)).size).toBe(25);
        expect(route).toHaveBeenCalledTimes(2);
    });
    it('rejects stale pagination when an off-page price changes without changing rank or count', async () => {
        const rows = Array.from({ length: 21 }, (_, i) => row(String(i), 5000 + i));
        const { service, db } = setup(rows);
        const { comparisonVersion } = await service.compare(request());
        expect(comparisonVersion).toMatch(/^[a-f0-9]{64}$/);
        const next = { ...request(), page: '2', comparisonVersion };
        expect((await service.compare(next)).comparisonVersion).toBe(comparisonVersion);
        rows[20] = row('20', 9900);
        await expect(service.compare(next)).rejects.toMatchObject({status: 409});
        expect((await service.compare(request())).comparisonVersion).not.toBe(comparisonVersion);
        expect(db.$executeRaw).not.toHaveBeenCalled();
    });
    it('uses stable business/revision/package tie breaks', async () => {
        const { service } = setup([row('B'), row('A')]);
        expect((await service.compare(request())).items.map(item => item.provider.id)).toEqual(['A', 'B']);
    });
    it('filters verification, coverage, vehicle and holidays before requesting a route', async () => {
        const rows = ['verification', 'coverage', 'vehicle', 'holiday'].map(id => row(id));
        rows[0].serviceEnabled = false;
        rows[1].configuration.collectionCoverage = { kind: 'POSTCODE_AREAS', areas: ['SW'] };
        rows[2].configuration.vehicleTypes = ['VAN'];
        rows[3].configuration.availability!.unavailableDates = ['2099-01-05'];
        const { service, route } = setup(rows);
        expect((await service.compare({ ...request(), preferredDate: '2099-01-05' })).total).toBe(0);
        expect(route).not.toHaveBeenCalled();
    });
    it.each(['delivery', 'collection', 'recovery'] as const)('ranks the current %s revision before pagination when prices change during routing', async category => {
        const retained = Array.from({ length: 20 }, (_, i) => row('other-' + i, 9000 + i));
        const old = row('old', 1000);
        const replacement = { ...old, id: 'new', revision: 2, configuration: row('new', 4200).configuration };
        for (const offer of [...retained, old, replacement]) offer.category = category;
        const { service, db, route } = setup();
        db.$queryRaw.mockResolvedValueOnce([old, ...retained]).mockResolvedValueOnce([...retained, replacement]);
        const result = await service.compare({ ...request(), category });
        expect(result).toMatchObject({ total: 21, unavailablePriceCount: 0 });
        expect(result.items).toHaveLength(20);
        expect(result.items[0]).toMatchObject({ provider: { id: 'new' }, price: { grossPence: 4200 } });
        expect(result.items.some(item => item.provider.id === 'old')).toBe(false);
        expect(route).toHaveBeenCalledTimes(1);
        expect(db.$executeRaw).not.toHaveBeenCalled();
    });
    it('compares every supported inspection package without pretending scope is equivalent or calling routing', async () => {
        const record = row('Inspector'); record.category = 'inspection'; record.configuration.vehicleTypes = ['CAR', 'VAN'];
        const rule = record.configuration.pricing!;
        record.configuration.pricing = null; record.configuration.destinationCoverage = null;
        record.configuration.inspectionPackages = [
            { id: 'full', name: 'Full', description: 'Full scope', includedChecks: ['Brakes', 'Engine'], durationMinutes: 90, vehicleTypes: ['CAR'], pricing: { ...rule, model: { kind: 'FIXED', pricePence: 20000 } } },
            { id: 'basic', name: 'Basic', description: 'Basic scope', includedChecks: ['Brakes'], durationMinutes: 30, vehicleTypes: ['CAR'], pricing: { ...rule, model: { kind: 'FIXED', pricePence: 10000 } } },
            { id: 'van', name: 'Van', description: 'Van only', includedChecks: ['Brakes'], durationMinutes: 30, vehicleTypes: ['VAN'], pricing: rule },
        ];
        const { service, route, db } = setup([record]);
        const result = await service.compare({ category: 'inspection', collectionPostcode: 'B19 1ES', vehicleType: 'CAR' });
        expect(result.items.map(item => item.package?.id)).toEqual(['basic', 'full']);
        expect(result.items[0].package).toMatchObject({ durationMinutes: 30, includedChecks: ['Brakes'] });
        expect(result.items[1].price.grossPence).toBe(20000);
        expect(route).not.toHaveBeenCalled(); expect(db.$executeRaw).not.toHaveBeenCalled();
    });
    it.each([
        null, [], {}, { ...request(), comparisonVersion: 'invalid' }, { ...request(), mileage: '1' }, { ...request(), grossPence: '1' },
        { ...request(), vehicleType: ['CAR'] }, { ...request(), vehicleType: '' },
        { ...request(), category: 'other' }, { ...request(), page: '0' }, { ...request(), page: '1.5' },
        { ...request(), collectionPostcode: 'invalid' }, { ...request(), vehicleCondition: 'UNKNOWN' },
        { ...request(), preferredDate: '2099-02-30' }, { ...request(), preferredDate: '2000-01-01' },
        { ...request(), category: 'inspection' }, { ...request(), collectionAddress: 'Private address' },
    ])('rejects unsupported or tampered comparison input %#', async input => {
        const { service, route } = setup();
        await expect(service.compare(input)).rejects.toBeInstanceOf(BadRequestException);
        expect(route).not.toHaveBeenCalled();
    });
    it('fails closed while marketplace or road retention approval is disabled', async () => {
        const off = setup([row('A')], {});
        await expect(off.service.compare(request())).rejects.toBeInstanceOf(NotFoundException);
        expect(off.db.$queryRaw).not.toHaveBeenCalled();
        const noRoute = setup([row('A')], { TRADEXCHANGE_MARKETPLACE_ENABLED: 'true' });
        await expect(noRoute.service.compare(request())).rejects.toBeInstanceOf(ServiceUnavailableException);
        expect(noRoute.route).not.toHaveBeenCalled();
    });
    it('returns no partial price table when routing fails', async () => {
        const { service, route, db } = setup();
        route.mockRejectedValue(new ServiceUnavailableException('No verified route'));
        await expect(service.compare(request())).rejects.toBeInstanceOf(ServiceUnavailableException);
        expect(db.$executeRaw).not.toHaveBeenCalled();
    });
    it('refuses an incomplete catalogue instead of silently claiming all providers were compared', async () => {
        const { service, route } = setup(Array.from({ length: 501 }, (_, i) => row(String(i))));
        await expect(service.compare(request())).rejects.toBeInstanceOf(BadRequestException);
        expect(route).not.toHaveBeenCalled();
    });
});

describe('Comparison and quotation share explicit applicability', () => {
    function adjusted() {
        const record = row('Adjusted', 6250), pricing = record.configuration.pricing!;
        pricing.charges = [{ id: 'car', label: 'Car supplement', amountPence: 1000, minimumIncludes: true }];
        pricing.discounts = [{ id: 'running', label: 'Running discount', kind: 'FIXED', amountPence: 500 }];
        pricing.adjustmentApplicability = { schemaVersion: 1,
            charges: [{ id: 'car', when: { kind: 'MATCH', vehicleTypes: ['CAR'] } }],
            discounts: [{ id: 'running', when: { kind: 'MATCH', vehicleConditions: ['RUNNING'] } }] };
        return record;
    }
    it.each(['delivery', 'collection', 'recovery'] as const)('sorts %s by the same adjusted amount saved in its quotation', async category => {
        const record = adjusted(), competitor = row('Plain', 6500);
        record.category = competitor.category = category;
        const { service, db, route } = setup([record, competitor]);
        const comparison = await service.compare({ ...request(), category });
        expect(comparison.items.map(item => [item.provider.id, item.price.grossPence])).toEqual([['Plain', 6500], ['Adjusted', 6750]]);
        expect(db.$executeRaw).not.toHaveBeenCalled(); expect(db.$transaction).not.toHaveBeenCalled();
        db.$queryRaw.mockResolvedValue([record]);
        db.$transaction.mockImplementation(async callback => callback(db));
        const { category: _category, ...details } = request();
        const quotation = await service.quote('customer', record.id, details);
        expect(quotation.price).toEqual(comparison.items[1].price);
        expect(quotation.context).toMatchObject({ chargeIds: ['car'], discountIds: ['running'] });
        expect(route).toHaveBeenCalledTimes(2); expect(db.$executeRaw).toHaveBeenCalledTimes(1);
    });
    it('filters legacy adjustments and removes a policy that becomes unavailable during routing', async () => {
        const legacy = adjusted(); legacy.id = 'Legacy'; delete legacy.configuration.pricing!.adjustmentApplicability;
        const current = adjusted();
        const { service, route } = setup([legacy, current]);
        route.mockImplementation(async (...args: any[]) => {
            delete current.configuration.pricing!.adjustmentApplicability;
            return { collectionPostcode: args[0], destinationPostcode: args[1], precision: 'POSTCODE_ESTIMATE', distanceMillimetres: 50 * 1609344, attribution: 'Synthetic route' };
        });
        expect((await service.compare(request())).items).toEqual([]);
        expect(route).toHaveBeenCalledTimes(1);
    });
    it('excludes undeclared conditions and rejects injected adjustment IDs', async () => {
        const { service, route, db } = setup([adjusted()]);
        for (const vehicleCondition of ['NON_RUNNING', 'DAMAGED']) {
            expect((await service.compare({ ...request(), vehicleCondition })).total).toBe(0);
        }
        for (const input of [
            { ...request(), chargeIds: 'car' }, { ...request(), discountIds: 'running' },
        ]) await expect(service.compare(input)).rejects.toBeInstanceOf(BadRequestException);
        expect(route).not.toHaveBeenCalled(); expect(db.$executeRaw).not.toHaveBeenCalled();
    });
});

describe('Unpriceable providers do not suppress valid comparison results', () => {
    function unpriceable(overflow = false) {
        const record = row('Unpriceable'), pricing = record.configuration.pricing!;
        pricing.model = { kind: 'MILEAGE', pencePerMile: 1 }; pricing.billableLegs = ['COLLECTION_TO_DESTINATION'];
        pricing.discounts = overflow ? [] : [{ id: 'excess', label: 'Excessive discount', kind: 'FIXED', amountPence: 2000 }];
        pricing.charges = overflow ? [{ id: 'large', label: 'Large supplement', amountPence: 2147483647, minimumIncludes: true }] : [];
        pricing.adjustmentApplicability = { schemaVersion: 1,
            charges: pricing.charges.map(({ id }) => ({ id, when: { kind: 'ALWAYS' } })),
            discounts: pricing.discounts.map(({ id }) => ({ id, when: { kind: 'ALWAYS' } })) };
        return record;
    }
    it.each([false, true])('discloses excluded dynamic prices and keeps a valid neighbor (overflow=%s)', async overflow => {
        const { service, db } = setup([unpriceable(overflow), row('Valid')]);
        const result = await service.compare(request());
        expect(result.items.map(item => item.provider.id)).toEqual(['Valid']);
        expect(result).toMatchObject({ total: 1, unavailablePriceCount: 1, message: expect.stringContaining('1 offer(s)') });
        expect(db.$executeRaw).not.toHaveBeenCalled(); expect(db.$transaction).not.toHaveBeenCalled();
    });
    it('does not hide database failures as individual unavailable prices', async () => {
        const { service, db, route } = setup([unpriceable(), row('Valid')]);
        db.$queryRaw.mockRejectedValue(new Error('Database unavailable'));
        await expect(service.compare(request())).rejects.toThrow('Database unavailable');
        expect(route).not.toHaveBeenCalled();
    });
});

describe('Comparison ordering across the complete candidate set',()=>{
    it('orders by unrounded discovery distance before pagination, using total for ties',async()=>{
        const rows=Array.from({length:21},(_,i)=>({...row(String(i),5000+i),discoveryDistanceMiles:2.04-i/1000}));
        const {service}=setup();
        jest.spyOn((service as any).discovery,'parse').mockReturnValue({active:true,nearest:true});
        jest.spyOn(service as any,'eligibleRows').mockResolvedValue({eligible:rows,page:1});
        const result=await service.compare({...request(),nearPostcode:'B19 1ES',comparisonOrder:'nearest'});
        expect(result.items[0].provider.id).toBe('20');
        expect(result.items).toHaveLength(20);
    });
    it.each([
        [{}, {nearPostcode:'B19 1ES'}, true],
        [{nearPostcode:'SW1A 1AA'}, {nearPostcode:'SW1A 1AA'}, false],
        [{latitude:'52.4',longitude:'-1.8'}, {latitude:'52.4',longitude:'-1.8'}, false],
    ] as const)('uses the vehicle postcode only without a chosen centre %j',async(input,expected,fallback)=>{
        const {service,route}=setup();
        jest.spyOn((service as any).discovery,'parse').mockReturnValue({active:true,nearest:true});
        const lookup=jest.spyOn(service as any,'eligibleRows').mockResolvedValue({eligible:[],page:1});
        const result=await service.compare({...request(),...input,comparisonOrder:'nearest'});
        expect(lookup.mock.calls[0][0]).toMatchObject({...expected,sort:'nearest'});
        expect((lookup.mock.calls[0][0] as any).nearPostcode).toBe((expected as any).nearPostcode);
        expect(result.message.includes('vehicle postcode')).toBe(fallback);
        expect(route).not.toHaveBeenCalled();
    });
    it('rejects an unavailable calendar or unknown ordering before requesting road mileage',async()=>{
        const {service,route}=setup();
        for (const comparisonOrder of ['earliest','other'])
            await expect(service.compare({...request(),comparisonOrder})).rejects.toThrow();
        expect(route).not.toHaveBeenCalled();
    });
});
