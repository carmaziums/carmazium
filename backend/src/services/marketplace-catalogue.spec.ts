import { BadRequestException, ConflictException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { MarketplaceCatalogueService, CatalogueRow, marketplaceEligibility, publicOperatingArea } from './marketplace-catalogue.service';
import { draftFixture } from './marketplace-offering.test-fixture';
import axios from 'axios';

function row(): CatalogueRow {
    const configuration = draftFixture(); configuration.collectionCoverage = { kind: 'POSTCODE_AREAS', areas: ['B'] };
    return { id: 'revision', capabilityId: 'cap', category: 'delivery', revision: 1, configuration,
        businessUserId: 'owner', businessId: 'shared-business', companyName: 'Synthetic test business', logo: null, businessAddress: 'Private street, Birmingham B19 1ES',
        capabilityStatus: 'APPROVED', verificationStatus: 'VERIFIED', verificationExpiresAt: new Date(Date.now() + 86400000), businessVerified: true, kycStatus: 'APPROVED', emailVerified: true, serviceEnabled: true };
}
function setup(record = row(), flags: Record<string, string> = { TRADEXCHANGE_MARKETPLACE_ENABLED: 'true' }) {
    const db = { $queryRaw: jest.fn().mockResolvedValue([record]), $executeRaw: jest.fn(), $transaction: jest.fn() };
    db.$transaction.mockImplementation(async callback => callback(db));
    const service = new MarketplaceCatalogueService(db as any, { get: (key: string) => flags[key] } as any);
    return { db, service, record };
}
const request = () => ({ collectionPostcode: 'B19 1ES', destinationPostcode: 'SW1A 1AA', vehicleType: 'CAR', vehicleCondition: 'RUNNING', preferredDate: '2099-01-05' }); // Monday

describe('Marketplace publication and customer quotation boundaries', () => {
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
        const route = jest.spyOn((service as any).routing, 'postcodeRoute').mockResolvedValue({ distanceMillimetres: 80_467_200, attribution: 'Mock road route — test only' });
        const result = await service.quote('customer', 'revision', request());
        expect(route).toHaveBeenCalledWith('B19 1ES', 'SW1A 1AA');
        expect(result.price).toMatchObject({ grossPence: 6250, platformFeePence: 563, contractorPence: 5687 });
        expect(result).toMatchObject({ routeMiles: 50, bookingAvailable: false, availability: 'WORKING_DAY_ONLY' });
        expect(db.$executeRaw).toHaveBeenCalledTimes(1);
        expect(Object.isFrozen(result.price)).toBe(true);
    });
    it('calculates an initial transport estimate without a date and never promises capacity', async () => {
        const { service, db } = setup(row(), { TRADEXCHANGE_MARKETPLACE_ENABLED: 'true', TRADEXCHANGE_ROUTE_SNAPSHOT_APPROVED: 'true' });
        jest.spyOn((service as any).routing, 'postcodeRoute').mockResolvedValue({ distanceMillimetres: 80_467_200, attribution: 'Mock route' });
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
        route.mockImplementation(async () => { record.verificationStatus = 'REVERIFICATION_REQUIRED'; return { distanceMillimetres: 1, attribution: 'Synthetic' }; });
        await expect(service.quote('customer', 'revision', request())).rejects.toBeInstanceOf(ConflictException);
        expect(db.$executeRaw).not.toHaveBeenCalled();
    });

    it('recalculates from full-address mileage and keeps both snapshots immutable', async () => {
        const { service, db } = setup(row(), { TRADEXCHANGE_MARKETPLACE_ENABLED: 'true', TRADEXCHANGE_ROUTE_SNAPSHOT_APPROVED: 'true' });
        const postcodeRoute = jest.spyOn((service as any).routing, 'postcodeRoute').mockResolvedValue({ distanceMillimetres: 2 * 1609344, attribution: 'Mock' });
        const addressRoute = jest.spyOn((service as any).routing, 'addressRoute').mockResolvedValue({ distanceMillimetres: 50 * 1609344, attribution: 'Mock' });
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
