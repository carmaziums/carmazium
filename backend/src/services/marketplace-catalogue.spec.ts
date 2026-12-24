import { BadRequestException, ConflictException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { MarketplaceCatalogueService, CatalogueRow, marketplaceEligibility, publicOperatingArea } from './marketplace-catalogue.service';
import { draftFixture } from './marketplace-offering.test-fixture';
import axios from 'axios';

function row(): CatalogueRow {
    const configuration = draftFixture(); configuration.collectionCoverage = { kind: 'POSTCODE_AREAS', areas: ['B'] };
    return { id: 'revision', capabilityId: 'cap', category: 'delivery', revision: 1, configuration,
        businessUserId: 'owner', businessId: 'shared-business', companyName: 'Synthetic test business', logo: null, businessAddress: 'Private street, Birmingham B19 1ES',
        capabilityStatus: 'APPROVED', verificationStatus: 'VERIFIED', verificationExpiresAt: new Date(Date.now() + 86400000), businessVerified: true, kycStatus: 'APPROVED', emailVerified: true, serviceEnabled: true, publicProfileVisible: true };
}
function setup(record = row(), flags: Record<string, string> = { TRADEXCHANGE_MARKETPLACE_ENABLED: 'true' }) {
    const db = { $queryRaw: jest.fn().mockResolvedValue([record]), $executeRaw: jest.fn(), $transaction: jest.fn() };
    db.$transaction.mockImplementation(async callback => callback(db));
    const service = new MarketplaceCatalogueService(db as any, { get: (key: string) => flags[key] } as any,
        { consume: jest.fn().mockResolvedValue(undefined) } as any);
    return { db, service, record };
}
const request = () => ({ collectionPostcode: 'B19 1ES', destinationPostcode: 'SW1A 1AA', vehicleType: 'CAR', vehicleCondition: 'RUNNING', preferredDate: '2099-01-05' }); // Monday

describe('Marketplace publication and customer quotation boundaries', () => {
    it.each([null, {}, {distanceMillimetres: -1}, {distanceMillimetres: 1.5}, {distanceMillimetres: NaN}, {distanceMillimetres: Infinity}, {distanceMillimetres: 100_000_000_001}])('rejects invalid ordinary transport road evidence before storing either quote %#', async invalid => {
        const r = row();
        r.configuration.pricing!.model = {kind: 'FIXED', pricePence: 6250};
        r.configuration.pricing!.billableLegs = [];
        const { service, db } = setup(r, { TRADEXCHANGE_MARKETPLACE_ENABLED: 'true', TRADEXCHANGE_ROUTE_SNAPSHOT_APPROVED: 'true' });
        jest.spyOn((service as any).routing, 'postcodeRoute').mockResolvedValue(invalid);
        jest.spyOn((service as any).routing, 'addressRoute').mockResolvedValue(invalid);
        await expect(service.quote('customer', 'revision', request())).rejects.toBeInstanceOf(ServiceUnavailableException);
        await expect(service.quote('customer', 'revision', {...request(), collectionAddress: '10 Example Road B19 1ES', destinationAddress: '20 Example Street SW1A 1AA'})).rejects.toBeInstanceOf(ServiceUnavailableException);
        expect(db.$transaction).not.toHaveBeenCalled();
        expect(db.$executeRaw).not.toHaveBeenCalled();
    });
    it.each(['wrong-collection', 'wrong-destination', 'missing-endpoint', 'wrong-precision'] as const)('rejects %s road binding before saving an ordinary quotation', async kind => {
        const { service, db } = setup(row(), { TRADEXCHANGE_MARKETPLACE_ENABLED: 'true', TRADEXCHANGE_ROUTE_SNAPSHOT_APPROVED: 'true' });
        for (const precision of ['POSTCODE_ESTIMATE', 'ADDRESS_ESTIMATE'] as const) {
            const result = { collectionPostcode: 'B19 1ES', destinationPostcode: 'SW1A 1AA', precision, distanceMillimetres: 80_467_200, attribution: 'Synthetic route' };
            const invalid = { ...result, ...(kind === 'wrong-collection' ? { collectionPostcode: 'B20 3AA' } : kind === 'wrong-destination' ? { destinationPostcode: 'B20 3AA' } : kind === 'missing-endpoint' ? { destinationPostcode: undefined } : { precision: precision === 'ADDRESS_ESTIMATE' ? 'POSTCODE_ESTIMATE' : 'ADDRESS_ESTIMATE' }) };
            jest.spyOn((service as any).routing, precision === 'ADDRESS_ESTIMATE' ? 'addressRoute' : 'postcodeRoute').mockResolvedValue(invalid);
            const input = precision === 'ADDRESS_ESTIMATE' ? { ...request(), collectionAddress: '10 Example Road B19 1ES', destinationAddress: '20 Example Street SW1A 1AA' } : request();
            await expect(service.quote('customer', 'revision', input)).rejects.toBeInstanceOf(ServiceUnavailableException);
        }
        expect(db.$transaction).not.toHaveBeenCalled();
        expect(db.$executeRaw).not.toHaveBeenCalled();
    });
    it('uses shared identity and reduces the operating address to an outward postcode', () => {
        expect(publicOperatingArea('Residential 42 Secret Road Birmingham B19 1ES')).toBe('B19');
        expect(publicOperatingArea('Private street without postcode')).toBeNull();
        expect(marketplaceEligibility(row())).toEqual([]);
    });
    it.each([
        ['businessVerified', false], ['kycStatus', 'PENDING'], ['emailVerified', false], ['serviceEnabled', false],
        ['verificationStatus', 'REVERIFICATION_REQUIRED'], ['capabilityStatus', 'SUSPENDED'], ['verificationExpiresAt', new Date(0)], ['verificationExpiresAt', null], ['verificationExpiresAt', 'invalid'],
    ])('rejects ineligible %s', (key, value) => { expect(marketplaceEligibility({ ...row(), [key]: value })).not.toEqual([]); });
    it('requires genuine coverage and supported charge automation', () => {
        const r = row(); r.configuration.collectionCoverage = { kind: 'BASE_RADIUS', miles: 50 };
        r.configuration.pricing!.charges = [{ id: 'equipment', label: 'Equipment', amountPence: 100, minimumIncludes: false }];
        expect(marketplaceEligibility(r)).toEqual(expect.arrayContaining(['verifiedOperatingCoordinates', 'advancedPricingAutomation']));
    });
    it.each([undefined, 'false', 'TRUE', '1'])('fails closed before database access when the marketplace flag is %s', async flag => {
        const { db, service } = setup(row(), flag ? { TRADEXCHANGE_MARKETPLACE_ENABLED: flag } : {});
        await expect(service.list({})).rejects.toBeInstanceOf(NotFoundException);
        await expect(service.quote('customer', 'revision', request())).rejects.toBeInstanceOf(NotFoundException);
        await expect(service.publish('owner', 'revision', 'PUBLISH')).rejects.toBeInstanceOf(NotFoundException);
        expect(db.$queryRaw).not.toHaveBeenCalled(); expect(db.$transaction).not.toHaveBeenCalled();
    });
    it('filters collection separately from nationwide destination and never leaks a street address', async () => {
        const { service } = setup();
        expect((await service.list({ collectionPostcode: 'SW1A 1AA' })).items).toEqual([]);
        const result = await service.list({ collectionPostcode: 'B19 1ES', destinationPostcode: 'SW1A 1AA' });
        expect(result.items[0]).toMatchObject({ operatingArea: 'B19', profileHref: '/profile/owner#service-delivery', businessId: 'shared-business' });
        expect(JSON.stringify(result)).not.toContain('Private street');
        expect(result.items[0].rating).toEqual({ average: null, count: 0 });
        expect(result.items[0].instantBookingAvailable).toBe(false);
    });
    it.each(['delivery', 'collection', 'recovery', 'inspection'] as const)('uses the same account rating for %s, never a category average', async category => {
        const r = row(); r.accountRating = 4.3; r.accountReviewCount = 7;
        const { service } = setup(r);
        // Cards share one canonical identity; category does not change reputation.
        const card = (service as any).card({ ...r, category });
        expect(card.rating).toEqual({ average: 4.3, count: 7 });
        expect(card.businessUserId).toBe('owner');
    });
    it.each([0, 1, 12])('returns the recorded account-wide completed count %s without changing its rating', async completedJobs => {
        const r = row(); r.completedJobs = completedJobs; r.accountRating = 4.3; r.accountReviewCount = 7;
        const { service } = setup(r);
        const result = await service.list({});
        expect(result.items[0]).toMatchObject({ completedJobs, rating: { average: 4.3, count: 7 } });
    });
    it.each([undefined, -1, 1.5, NaN, Infinity])('never invents a completed count from an invalid value %s', async completedJobs => {
        const r = row(); r.completedJobs = completedJobs;
        const { service } = setup(r);
        expect((await service.list({})).items[0].completedJobs).toBeNull();
    });
    it('rejects malformed filters and price/mileage tampering before querying', async () => {
        const { service, db } = setup();
        await expect(service.list({ name: ['a'] } as any)).rejects.toBeInstanceOf(BadRequestException);
        await expect(service.quote('customer', 'revision', { ...request(), mileage: 1, grossPence: 1 })).rejects.toBeInstanceOf(BadRequestException);
        await expect(service.quote('customer', 'revision', { ...request(), vehicleType: {} })).rejects.toBeInstanceOf(BadRequestException);
        expect(db.$queryRaw).not.toHaveBeenCalled();
    });
    it('fails closed when routing retention/activation is not approved and never writes a quotation', async () => {
        const { service, db } = setup();
        await expect(service.quote('customer', 'revision', request())).rejects.toBeInstanceOf(ServiceUnavailableException);
        expect(db.$executeRaw).not.toHaveBeenCalled();
    });
    it('rejects non-running transport and provider holidays before routing', async () => {
        const { service, db, record } = setup();
        await expect(service.quote('customer', 'revision', { ...request(), vehicleCondition: 'NON_RUNNING' })).rejects.toBeInstanceOf(BadRequestException);
        record.configuration.availability!.unavailableDates = [request().preferredDate];
        await expect(service.quote('customer', 'revision', request())).rejects.toBeInstanceOf(BadRequestException);
        expect(db.$executeRaw).not.toHaveBeenCalled();
    });
    it('calculates server-derived road mileage and stores an immutable itemised snapshot with 9/91 allocation', async () => {
        const { service, db } = setup(row(), { TRADEXCHANGE_MARKETPLACE_ENABLED: 'true', TRADEXCHANGE_ROUTE_SNAPSHOT_APPROVED: 'true' });
        const route = jest.spyOn((service as any).routing, 'postcodeRoute').mockImplementation(async (...args: any[]) => ({ collectionPostcode: args[0], destinationPostcode: args[1], precision: 'POSTCODE_ESTIMATE', distanceMillimetres: 80_467_200, attribution: 'Mock road route — test only' }));
        const result = await service.quote('customer', 'revision', request());
        expect(route).toHaveBeenCalledWith('B19 1ES', 'SW1A 1AA');
        expect(result.price).toMatchObject({ grossPence: 6250, platformFeePence: 563, contractorPence: 5687 });
        expect(result).toMatchObject({ routeMiles: 50, bookingAvailable: false, availability: 'WORKING_DAY_ONLY' });
        expect(db.$executeRaw).toHaveBeenCalledTimes(1);
        expect(Object.isFrozen(result.price)).toBe(true);
    });
    it('calculates an initial transport estimate without a date and never promises capacity', async () => {
        const { service, db } = setup(row(), { TRADEXCHANGE_MARKETPLACE_ENABLED: 'true', TRADEXCHANGE_ROUTE_SNAPSHOT_APPROVED: 'true' });
        jest.spyOn((service as any).routing, 'postcodeRoute').mockImplementation(async (...args: any[]) => ({ collectionPostcode: args[0], destinationPostcode: args[1], precision: 'POSTCODE_ESTIMATE', distanceMillimetres: 80_467_200, attribution: 'Mock route' }));
        const { preferredDate, ...withoutDate } = request();
        const result = await service.quote('customer', 'revision', withoutDate);
        expect(result).toMatchObject({ availability: 'DATE_REQUIRED', bookingAvailable: false, details: { preferredDate: null }, price: { grossPence: 6250 } });
        expect(db.$executeRaw).toHaveBeenCalledTimes(1);
    });
    it.each(['', '2099-02-30', '2000-01-01', 'tomorrow'])('rejects a supplied invalid or past date %s', async preferredDate => {
        const { service, db } = setup();
        await expect(service.quote('customer', 'revision', { ...request(), preferredDate })).rejects.toBeInstanceOf(BadRequestException);
        expect(db.$executeRaw).not.toHaveBeenCalled();
    });
    it('does not persist a price when routing fails or the provider becomes ineligible', async () => {
        const { service, db, record } = setup(row(), { TRADEXCHANGE_MARKETPLACE_ENABLED: 'true', TRADEXCHANGE_ROUTE_SNAPSHOT_APPROVED: 'true' });
        const route = jest.spyOn((service as any).routing, 'postcodeRoute').mockRejectedValue(new ServiceUnavailableException('No route'));
        await expect(service.quote('customer', 'revision', request())).rejects.toBeInstanceOf(ServiceUnavailableException);
        route.mockImplementation(async (...args: any[]) => { record.verificationStatus = 'REVERIFICATION_REQUIRED'; return { collectionPostcode: args[0], destinationPostcode: args[1], precision: 'POSTCODE_ESTIMATE', distanceMillimetres: 1, attribution: 'Synthetic' }; });
        await expect(service.quote('customer', 'revision', request())).rejects.toBeInstanceOf(ConflictException);
        expect(db.$executeRaw).not.toHaveBeenCalled();
    });

    it('recalculates from full-address mileage and keeps both snapshots immutable', async () => {
        const { service, db } = setup(row(), { TRADEXCHANGE_MARKETPLACE_ENABLED: 'true', TRADEXCHANGE_ROUTE_SNAPSHOT_APPROVED: 'true' });
        const postcodeRoute = jest.spyOn((service as any).routing, 'postcodeRoute').mockImplementation(async (...args: any[]) => ({ collectionPostcode: args[0], destinationPostcode: args[1], precision: 'POSTCODE_ESTIMATE', distanceMillimetres: 2 * 1609344, attribution: 'Mock' }));
        const addressRoute = jest.spyOn((service as any).routing, 'addressRoute').mockImplementation(async (...args: any[]) => ({ collectionPostcode: args[0], destinationPostcode: args[1], precision: 'ADDRESS_ESTIMATE', distanceMillimetres: 50 * 1609344, attribution: 'Mock' }));
        const estimate = await service.quote('customer', 'revision', request());
        const confirmed = await service.quote('customer', 'revision', { ...request(), collectionAddress: '10 Example Road B19 1ES', destinationAddress: '20 Example Street SW1A 1AA' });
        expect(estimate.price.grossPence).toBe(5000);
        expect(confirmed.price.grossPence).toBe(6250);
        expect(confirmed.id).not.toBe(estimate.id);
        expect(confirmed).toMatchObject({ precision: 'ADDRESS_ESTIMATE', bookingAvailable: false, details: { collectionAddress: '10 Example Road B19 1ES' } });
        expect(postcodeRoute).toHaveBeenCalledTimes(1); expect(addressRoute).toHaveBeenCalledTimes(1);
        expect(db.$executeRaw).toHaveBeenCalledTimes(2);
        expect(estimate.price.grossPence).toBe(5000);
    });
    it.each((['delivery', 'collection', 'recovery'] as const).flatMap(category => ['DISTANCE_MATRIX', 'ROUTES'].map(api => ({category,api}))))('runs $category full-address pricing through $api and rejects a centroid without saving', async ({category,api}) => {
        const r = row(); r.category = category;
        const { service, db } = setup(r, { TRADEXCHANGE_MARKETPLACE_ENABLED: 'true',
            TRADEXCHANGE_ROUTE_SNAPSHOT_APPROVED: 'true', TRADEXCHANGE_ROAD_ROUTING_ENABLED: 'true', GOOGLE_MAPS_API_KEY: 'synthetic-only', TRADEXCHANGE_GOOGLE_ROUTING_API: api });
        const property = (postcode: string, id: string) => ({ data: { status: 'OK', results: [{
            place_id: id, types: ['street_address'], geometry: { location_type: 'ROOFTOP', location: { lat: 52, lng: -1 } },
            address_components: [{ long_name: postcode, types: ['postal_code'] }, { short_name: 'GB', types: ['country'] }],
        }] } });
        const http = jest.spyOn(axios, 'get').mockResolvedValueOnce(property('B19 1ES', 'collection'))
            .mockResolvedValueOnce(property('SW1A 1AA', 'destination'));
        const post = jest.spyOn(axios, 'post').mockResolvedValue({data:{routes:[{distanceMeters:80467,legs:[{distanceMeters:80467}]}]}});
        if (api === 'DISTANCE_MATRIX') http.mockResolvedValueOnce({ data: { status: 'OK', origin_addresses: ['B19 1ES, UK'], destination_addresses: ['SW1A 1AA, UK'],
                rows: [{ elements: [{ status: 'OK', distance: { value: 80467 } }] }] } });
        try {
            const input = { ...request(), collectionAddress: '10 Example Road B19 1ES', destinationAddress: '20 Example Street SW1A 1AA' };
            const accepted = await service.quote('customer', 'revision', input);
            expect(accepted.price).toMatchObject({ grossPence: 6250, platformFeePence: 563, contractorPence: 5687 });
            expect(http).toHaveBeenCalledTimes(api === 'ROUTES' ? 2 : 3); expect(db.$executeRaw).toHaveBeenCalledTimes(1);
            if (api === 'ROUTES') {
                expect(post).toHaveBeenCalledTimes(1);
                expect(post.mock.calls[0][1]).toMatchObject({origin:{placeId:'collection'},destination:{placeId:'destination'}});
            } else { expect(http.mock.calls[2][1]?.params).toMatchObject({ origins: 'place_id:collection', destinations: 'place_id:destination' }); expect(post).not.toHaveBeenCalled(); }
            const centroid = property('B19 1ES', 'postcode-centre'); centroid.data.results[0].types = ['postal_code'];
            http.mockResolvedValueOnce(centroid);
            await expect(service.quote('customer', 'revision', input)).rejects.toBeInstanceOf(BadRequestException);
            expect(db.$executeRaw).toHaveBeenCalledTimes(1);
            expect(accepted.price.grossPence).toBe(6250);
            expect(JSON.stringify(accepted)).not.toMatch(/synthetic-only|place_id|address_components/);
        } finally { http.mockRestore(); post.mockRestore(); }
    });
    it('requires both transport addresses before routing and never exposes addresses in cards', async () => {
        const { service, db } = setup();
        const route = jest.spyOn((service as any).routing, 'addressRoute');
        await expect(service.quote('customer', 'revision', { ...request(), collectionAddress: '10 Example Road B19 1ES' })).rejects.toBeInstanceOf(BadRequestException);
        await expect(service.quote('customer', 'revision', { ...request(), collectionAddress: '10 Example Road B18 1AA', destinationAddress: '20 Example Street SW1A 1AA' })).rejects.toBeInstanceOf(BadRequestException);
        expect(route).not.toHaveBeenCalled(); expect(db.$executeRaw).not.toHaveBeenCalled();
        expect(JSON.stringify(await service.list({}))).not.toContain('collectionAddress');
    });
    it('calculates an inspection package without routing and with a genuine supported vehicle', async () => {
        const r = row(); r.category = 'inspection'; const pricing = { ...r.configuration.pricing!, model: { kind: 'FIXED' as const, pricePence: 20000 }, billableLegs: [] };
        r.configuration.pricing = null; r.configuration.destinationCoverage = null;
        r.configuration.inspectionPackages = [{ id: 'full', name: 'Full', description: 'Synthetic', includedChecks: ['Brakes'], durationMinutes: 60, vehicleTypes: ['CAR'], pricing }];
        const { service, db } = setup(r); const route = jest.spyOn((service as any).routing, 'postcodeRoute');
        const result = await service.quote('customer', 'revision', { collectionPostcode: 'B19 1ES', vehicleType: 'CAR', packageId: 'full' });
        expect(result.price).toMatchObject({ grossPence: 20000, platformFeePence: 1800, contractorPence: 18200 });
        expect(route).not.toHaveBeenCalled(); expect(db.$executeRaw).toHaveBeenCalledTimes(1);
    });
});

describe('Inspection property verification before an address-specific quotation', () => {
    const inspection = () => {
        const r = row(); r.category = 'inspection';
        const pricing = { ...r.configuration.pricing!, model: { kind: 'FIXED' as const, pricePence: 20000 }, billableLegs: [] };
        r.configuration.pricing = null; r.configuration.destinationCoverage = null;
        r.configuration.inspectionPackages = [{ id: 'full', name: 'Full', description: 'Synthetic', includedChecks: ['Brakes'], durationMinutes: 60, vehicleTypes: ['CAR'], pricing }];
        return r;
    };
    const input = { collectionPostcode: 'B19 1ES', collectionAddress: '10 Synthetic Road B19 1ES', vehicleType: 'CAR', packageId: 'full' };
    const flags = { TRADEXCHANGE_MARKETPLACE_ENABLED: 'true', TRADEXCHANGE_ROAD_ROUTING_ENABLED: 'true', GOOGLE_MAPS_API_KEY: 'synthetic-only', TRADEXCHANGE_CAPACITY_HOLDS_ENABLED: 'true' };
    const property = () => ({ data: { status: 'OK', results: [{ place_id: 'private-fixture-place',
        types: ['street_address'], geometry: { location_type: 'ROOFTOP', location: { lat: 52.5, lng: -1.9 } },
        address_components: [{ long_name: 'B19 1ES', types: ['postal_code'] }, { short_name: 'GB', types: ['country'] }],
    }] } });
    it.each(['before', 'during'] as const)('rejects an inspection quotation when the service is paused %s property lookup', async timing => {
        const { service, db } = setup(inspection(), flags);
        const before = process.env.NEXT_PUBLIC_FEATURE_INSPECTION;
        process.env.NEXT_PUBLIC_FEATURE_INSPECTION = timing === 'before' ? 'false' : 'true';
        const http = jest.spyOn(axios, 'get').mockImplementation(async () => {
            process.env.NEXT_PUBLIC_FEATURE_INSPECTION = 'false';
            return property();
        });
        try {
            await expect(service.quote('customer', 'revision', input)).rejects.toBeInstanceOf(ServiceUnavailableException);
            expect(http).toHaveBeenCalledTimes(timing === 'before' ? 0 : 1);
            expect(db.$executeRaw).not.toHaveBeenCalled();
        } finally { http.mockRestore(); if (before === undefined) delete process.env.NEXT_PUBLIC_FEATURE_INSPECTION; else process.env.NEXT_PUBLIC_FEATURE_INSPECTION = before; }
    });

    it('verifies one property without pricing a road leg, preserves fixed money and keeps geocoder content out of storage', async () => {
        const { service, db } = setup(inspection(), flags);
        const http = jest.spyOn(axios, 'get').mockResolvedValue(property());
        try {
            const initial = await service.quote('customer', 'revision', { collectionPostcode: input.collectionPostcode, vehicleType: input.vehicleType, packageId: input.packageId });
            expect(http).not.toHaveBeenCalled(); expect(initial.reservationAvailable).toBe(false);
            const result = await service.quote('customer', 'revision', input);
            expect(http).toHaveBeenCalledTimes(1); expect(http.mock.calls[0][0]).toContain('/geocode/json');
            expect(result).toMatchObject({ precision: 'ADDRESS_ESTIMATE', routeMiles: null, reservationAvailable: true, attribution: 'Address verification by Google Maps',
                price: { grossPence: 20000, platformFeePence: 1800, contractorPence: 18200, billableMillimetres: 0 } });
            expect(initial.price.grossPence).toBe(20000); expect(result.id).not.toBe(initial.id);
            expect(JSON.stringify(db.$executeRaw.mock.calls)).not.toMatch(/private-fixture-place|address_components|location_type|synthetic-only/);
        } finally { http.mockRestore(); }
    });
    it.each(['centroid', 'partial', 'wrong-postcode', 'non-UK', 'outage'])('refuses %s before saving an inspection address quote', async reason => {
        const { service, db } = setup(inspection(), flags), response = property();
        if (reason === 'centroid') response.data.results[0].types = ['postal_code'];
        if (reason === 'partial') (response.data.results[0] as any).partial_match = true;
        if (reason === 'wrong-postcode') response.data.results[0].address_components[0].long_name = 'B18 1AA';
        if (reason === 'non-UK') response.data.results[0].address_components[1].short_name = 'JE';
        if (reason === 'outage') response.data.status = 'REQUEST_DENIED';
        const http = jest.spyOn(axios, 'get').mockResolvedValue(response);
        try {
            await expect(service.quote('customer', 'revision', input)).rejects.toThrow();
            expect(db.$executeRaw).not.toHaveBeenCalled(); expect(http).toHaveBeenCalledTimes(1);
        } finally { http.mockRestore(); }
    });
    it('does not claim a verified address when Google configuration is unavailable', async () => {
        const { service, db } = setup(inspection());
        const http = jest.spyOn(axios, 'get');
        try {
            await expect(service.quote('customer', 'revision', input)).rejects.toBeInstanceOf(ServiceUnavailableException);
            expect(http).not.toHaveBeenCalled(); expect(db.$executeRaw).not.toHaveBeenCalled();
        } finally { http.mockRestore(); }
    });
    it('rechecks capability eligibility after property verification and does not persist a stale quotation', async () => {
        const { service, db, record } = setup(inspection(), flags);
        const http = jest.spyOn(axios, 'get').mockImplementation(async () => { record.verificationStatus = 'REVERIFICATION_REQUIRED'; return property(); });
        try {
            await expect(service.quote('customer', 'revision', input)).rejects.toBeInstanceOf(ConflictException);
            expect(db.$executeRaw).not.toHaveBeenCalled();
        } finally { http.mockRestore(); }
    });
});

describe('Emergency service switches for new reservations', () => {
    it.each(['delivery', 'collection', 'recovery'] as const)('rejects a new %s quotation before road lookup when the service is paused', async category => {
        const record = row(); record.category = category;
        const { service, db } = setup(record, { TRADEXCHANGE_MARKETPLACE_ENABLED: 'true', TRADEXCHANGE_ROUTE_SNAPSHOT_APPROVED: 'true' });
        const route = jest.spyOn((service as any).routing, 'postcodeRoute').mockResolvedValue({ collectionPostcode: 'B19 1ES', destinationPostcode: 'SW1A 1AA', precision: 'POSTCODE_ESTIMATE', distanceMillimetres: 80_467_200 });
        const before = process.env.NEXT_PUBLIC_FEATURE_DELIVERY;
        process.env.NEXT_PUBLIC_FEATURE_DELIVERY = 'false';
        try {
            await expect(service.quote('customer', 'revision', request())).rejects.toBeInstanceOf(ServiceUnavailableException);
            expect(route).not.toHaveBeenCalled();
            expect(db.$executeRaw).not.toHaveBeenCalled();
        } finally { route.mockRestore(); if (before === undefined) delete process.env.NEXT_PUBLIC_FEATURE_DELIVERY; else process.env.NEXT_PUBLIC_FEATURE_DELIVERY = before; }
    });
    it('rejects a new quotation when transport is paused during road lookup', async () => {
        const { service, db } = setup(row(), { TRADEXCHANGE_MARKETPLACE_ENABLED: 'true', TRADEXCHANGE_ROUTE_SNAPSHOT_APPROVED: 'true' });
        const before = process.env.NEXT_PUBLIC_FEATURE_DELIVERY;
        process.env.NEXT_PUBLIC_FEATURE_DELIVERY = 'true';
        const route = jest.spyOn((service as any).routing, 'postcodeRoute').mockImplementation(async () => {
            process.env.NEXT_PUBLIC_FEATURE_DELIVERY = 'false';
            return { collectionPostcode: 'B19 1ES', destinationPostcode: 'SW1A 1AA', precision: 'POSTCODE_ESTIMATE', distanceMillimetres: 80_467_200 };
        });
        try {
            await expect(service.quote('customer', 'revision', request())).rejects.toBeInstanceOf(ServiceUnavailableException);
            expect(route).toHaveBeenCalledTimes(1);
            expect(db.$executeRaw).not.toHaveBeenCalled();
        } finally { route.mockRestore(); if (before === undefined) delete process.env.NEXT_PUBLIC_FEATURE_DELIVERY; else process.env.NEXT_PUBLIC_FEATURE_DELIVERY = before; }
    });


    it.each(['delivery', 'collection', 'recovery', 'inspection'] as const)('blocks new %s reservations without hiding existing booking eligibility', async category => {
        const record = row(); record.category = category;
        // Isolate the switch here; full provider eligibility is tested above.
        const f = setup(record);
        jest.spyOn(f.service as any, 'lockedRow').mockResolvedValue(record);
        const flag = category === 'inspection' ? 'NEXT_PUBLIC_FEATURE_INSPECTION' : 'NEXT_PUBLIC_FEATURE_DELIVERY';
        const before = process.env[flag]; process.env[flag] = 'false';
        try {
            await expect(f.service.lockReservationRevision(f.db as any, 'revision', true)).rejects.toBeInstanceOf(ServiceUnavailableException);
        } finally { if (before === undefined) delete process.env[flag]; else process.env[flag] = before; }
    });
    it('retains existing provider confirmation eligibility while new delivery is paused', async () => {
        const f = setup(); jest.spyOn(f.service as any, 'lockedRow').mockResolvedValue(f.record);
        const before = process.env.NEXT_PUBLIC_FEATURE_DELIVERY; process.env.NEXT_PUBLIC_FEATURE_DELIVERY = 'false';
        try { await expect(f.service.lockExistingBookingRevision(f.db as any, 'revision', 'owner')).resolves.toBe(f.record); }
        finally { if (before === undefined) delete process.env.NEXT_PUBLIC_FEATURE_DELIVERY; else process.env.NEXT_PUBLIC_FEATURE_DELIVERY = before; }
    });
});

describe('Explicit automatic adjustments in published quotations', () => {
    function adjusted() {
        const record = row(), pricing = record.configuration.pricing!;
        pricing.charges = [{ id: 'car', label: 'Car supplement', amountPence: 1000, minimumIncludes: true }];
        pricing.discounts = [{ id: 'running', label: 'Running discount', kind: 'FIXED', amountPence: 500 }];
        pricing.adjustmentApplicability = { schemaVersion: 1,
            charges: [{ id: 'car', when: { kind: 'MATCH', vehicleTypes: ['CAR'] } }],
            discounts: [{ id: 'running', when: { kind: 'MATCH', vehicleConditions: ['RUNNING'] } }] };
        return record;
    }
    it('allows only explicitly bound adjustments and retains exact immutable selections/details', async () => {
        const record = adjusted();
        expect(marketplaceEligibility(record)).toEqual([]);
        const { service, db } = setup(record, { TRADEXCHANGE_MARKETPLACE_ENABLED: 'true', TRADEXCHANGE_ROUTE_SNAPSHOT_APPROVED: 'true' });
        jest.spyOn((service as any).routing, 'postcodeRoute').mockImplementation(async (...args: any[]) => ({ collectionPostcode: args[0], destinationPostcode: args[1], precision: 'POSTCODE_ESTIMATE', distanceMillimetres: 80_467_200, attribution: 'Synthetic route' }));
        const result = await service.quote('customer', 'revision', request());
        expect(result.context).toMatchObject({ chargeIds: ['car'], discountIds: ['running'] });
        expect(result.price).toMatchObject({ grossPence: 6750, platformFeePence: 608, contractorPence: 6142 });
        expect(result.details).toMatchObject({ vehicleType: 'CAR', vehicleCondition: 'RUNNING' });
        expect((result.rule as any).adjustmentApplicability).toEqual(record.configuration.pricing!.adjustmentApplicability);
        expect(Object.isFrozen(result.context.chargeIds)).toBe(true);
        record.configuration.pricing!.charges[0].amountPence = 9999;
        expect(result.rule.charges[0].amountPence).toBe(1000);
        expect(db.$executeRaw).toHaveBeenCalledTimes(1);
    });
    it.each([
        (record: CatalogueRow) => { delete record.configuration.pricing!.adjustmentApplicability; },
        (record: CatalogueRow) => { record.configuration.pricing!.adjustmentApplicability!.charges = []; },
        (record: CatalogueRow) => { record.configuration.pricing!.model = { kind: 'HOURLY', pencePerHour: 1000 }; record.configuration.pricing!.billableLegs = []; },
        (record: CatalogueRow) => { record.configuration.pricing!.billableLegs.push('BASE_TO_COLLECTION'); },
    ])('keeps legacy, incomplete, hourly and provider-base adjustments unpublished', async change => {
        const record = adjusted(); change(record);
        expect(marketplaceEligibility(record)).toContain('advancedPricingAutomation');
        const { service, db } = setup(record);
        await expect(service.quote('customer', 'revision', request())).rejects.toBeInstanceOf(ConflictException);
        expect(db.$executeRaw).not.toHaveBeenCalled();
    });
    it.each(['NON_RUNNING', 'DAMAGED'])('does not infer provider support for %s from an adjustment policy', async vehicleCondition => {
        const record = adjusted();
        const { service, db } = setup(record);
        await expect(service.quote('customer', 'revision', { ...request(), vehicleCondition })).rejects.toBeInstanceOf(BadRequestException);
        expect(db.$executeRaw).not.toHaveBeenCalled();
    });
    it.each(['chargeIds', 'discountIds', 'adjustmentApplicability'])('rejects caller-selected %s even when valid policy exists', async key => {
        const { service, db } = setup(adjusted());
        await expect(service.quote('customer', 'revision', { ...request(), [key]: 'running' })).rejects.toBeInstanceOf(BadRequestException);
        expect(db.$queryRaw).not.toHaveBeenCalled(); expect(db.$executeRaw).not.toHaveBeenCalled();
    });
    it('rechecks configured applicability after routing before persisting a quote', async () => {
        const { service, db, record } = setup(adjusted(), { TRADEXCHANGE_MARKETPLACE_ENABLED: 'true', TRADEXCHANGE_ROUTE_SNAPSHOT_APPROVED: 'true' });
        jest.spyOn((service as any).routing, 'postcodeRoute').mockImplementation(async (...args: any[]) => {
            db.$queryRaw.mockResolvedValue([{ ...record, configuration: { ...record.configuration, pricing: { ...record.configuration.pricing!, adjustmentApplicability: undefined } } }]);
            return { collectionPostcode: args[0], destinationPostcode: args[1], precision: 'POSTCODE_ESTIMATE', distanceMillimetres: 80_467_200, attribution: 'Synthetic route' };
        });
        await expect(service.quote('customer', 'revision', request())).rejects.toBeInstanceOf(ConflictException);
        expect(db.$executeRaw).not.toHaveBeenCalled();
    });
    it('allows type-only fixed inspection adjustments but rejects missing condition requirements', async () => {
        const record = adjusted(), pricing = record.configuration.pricing!;
        pricing.model = { kind: 'FIXED', pricePence: 10000 }; pricing.billableLegs = []; pricing.minimumPence = 0;
        pricing.discounts = []; pricing.adjustmentApplicability!.discounts = [];
        record.category = 'inspection'; record.configuration.pricing = null; record.configuration.destinationCoverage = null;
        record.configuration.inspectionPackages = [{ id: 'standard', name: 'Standard', description: '', includedChecks: ['Mechanical checks'],
            durationMinutes: 60, vehicleTypes: ['CAR'], pricing }];
        expect(marketplaceEligibility(record)).toEqual([]);
        const { service, db } = setup(record);
        const result = await service.quote('customer', 'revision', { collectionPostcode: 'B19 1ES', vehicleType: 'CAR', packageId: 'standard' });
        expect(result.price.grossPence).toBe(11000);
        expect(result.context).toMatchObject({ routeLegs: [], chargeIds: ['car'], discountIds: [] });
        expect(db.$executeRaw).toHaveBeenCalledTimes(1);
        pricing.adjustmentApplicability!.charges[0].when = { kind: 'MATCH', vehicleConditions: ['RUNNING'] };
        expect(marketplaceEligibility(record)).toContain('advancedPricingAutomation');
    });
});

describe('Unpriceable automatic rule containment', () => {
    function excessive(fixed = false) {
        const record = row(), pricing = record.configuration.pricing!;
        pricing.model = fixed ? { kind: 'FIXED', pricePence: 1000 } : { kind: 'MILEAGE', pencePerMile: 1 };
        pricing.billableLegs = fixed ? [] : ['COLLECTION_TO_DESTINATION'];
        pricing.minimumPence = 0;
        pricing.discounts = [{ id: 'discount', label: 'Discount', kind: 'FIXED', amountPence: 2000 }];
        pricing.adjustmentApplicability = { schemaVersion: 1, charges: [], discounts: [{ id: 'discount', when: { kind: 'ALWAYS' } }] };
        return record;
    }
    it('rejects determinably invalid fixed prices in readiness, publication and catalogue', async () => {
        const record = excessive(true), { service, db } = setup(record);
        expect((await service.readiness('owner', 'revision')).reasons).toContain('invalidAutomaticPrice');
        expect((await service.list({})).items).toEqual([]);
        jest.spyOn(service as any, 'lockedRow').mockResolvedValue(record);
        db.$queryRaw.mockResolvedValue([]);
        await expect(service.publish('owner', 'revision', 'PUBLISH')).rejects.toThrow('invalidAutomaticPrice');
        expect(db.$executeRaw).not.toHaveBeenCalled();
    });
    it('rejects summed fixed-price overflow without changing each valid configured amount', () => {
        const record = excessive(true), pricing = record.configuration.pricing!;
        pricing.discounts = []; pricing.adjustmentApplicability!.discounts = [];
        pricing.charges = [{ id: 'large', label: 'Large supplement', amountPence: 2147483647, minimumIncludes: true }];
        pricing.adjustmentApplicability!.charges = [{ id: 'large', when: { kind: 'ALWAYS' } }];
        expect(marketplaceEligibility(record)).toContain('invalidAutomaticPrice');
        expect(pricing.charges[0].amountPence).toBe(2147483647);
    });
    it('returns a controlled conflict for route-dependent excessive discounts without saving', async () => {
        const { service, db } = setup(excessive(), { TRADEXCHANGE_MARKETPLACE_ENABLED: 'true', TRADEXCHANGE_ROUTE_SNAPSHOT_APPROVED: 'true' });
        jest.spyOn((service as any).routing, 'postcodeRoute').mockImplementation(async (...args: any[]) => ({ collectionPostcode: args[0], destinationPostcode: args[1], precision: 'POSTCODE_ESTIMATE', distanceMillimetres: 1609344, attribution: 'Synthetic route' }));
        await expect(service.quote('customer', 'revision', request())).rejects.toMatchObject({
            status: 409, message: expect.stringContaining('cannot calculate an automatic price'),
        });
        expect(db.$executeRaw).not.toHaveBeenCalled(); expect(db.$transaction).not.toHaveBeenCalled();
    });
});
