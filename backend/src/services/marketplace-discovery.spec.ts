import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import axios from 'axios';
import { MarketplaceDiscovery, operatingPostcode } from './marketplace-discovery';
import { MarketplaceCatalogueService, CatalogueRow } from './marketplace-catalogue.service';
import { draftFixture } from './marketplace-offering.test-fixture';

const locations: Record<string, any> = {
    'B19 1ES': { latitude: 52.5, longitude: -1.9, region: 'West Midlands', admin_county: null, admin_district: 'Birmingham', country: 'England' },
    'SW1A 1AA': { latitude: 51.5, longitude: -0.14, region: 'London', admin_county: null, admin_district: 'Westminster', country: 'England' },
    'EH1 1YZ': { latitude: 55.95, longitude: -3.19, region: null, admin_county: null, admin_district: 'City of Edinburgh', country: 'Scotland' },
    'CF10 1EP': { latitude: 51.48, longitude: -3.18, region: null, admin_county: null, admin_district: 'Cardiff', country: 'Wales' },
};
const response = (postcodes: string[]) => ({ data: { status: 200, result: postcodes.map(query => ({ query, result: locations[query] ? { postcode: query, ...locations[query] } : null })) } });
function harness() {
    const post = jest.fn().mockImplementation(async (_url, body) => response(body.postcodes));
    return { post, discovery: new MarketplaceDiscovery(true, { post } as any) };
}
const row = (id: string, postcode = 'B19 1ES'): CatalogueRow => ({ id, businessAddress: 'Private street ' + postcode, companyName: id, businessUserId: id, businessId: id,
    capabilityId: id, category: 'delivery', revision: 1, configuration: { ...draftFixture(), collectionCoverage: { kind: 'UK_NATIONWIDE' } }, logo: null,
    capabilityStatus: 'APPROVED', verificationStatus: 'VERIFIED', verificationExpiresAt: new Date(Date.now() + 86400000),
    businessVerified: true, kycStatus: 'APPROVED', emailVerified: true, serviceEnabled: true, publicProfileVisible: true });
describe('Retail postcode provider discovery', () => {
    afterEach(() => jest.restoreAllMocks());
    it('does no lookup without geographical restrictions or for default sort/radius', async () => {
        const { post, discovery } = harness(), rows = [row('a')];
        expect(await discovery.filter(rows, {})).toBe(rows);
        expect(await discovery.filter(rows, { sort: 'name', radiusMiles: 'unlimited' })).toBe(rows);
        expect(post).not.toHaveBeenCalled();
    });
    it('fails closed when discovery is disabled', async () => {
        const post = jest.fn();
        await expect(new MarketplaceDiscovery(false, { post } as any).filter([row('a')], { region: 'London' })).rejects.toBeInstanceOf(ServiceUnavailableException);
        expect(post).not.toHaveBeenCalled();
    });
    it.each([
        { nearPostcode: 'invalid' }, { nearPostcode: 'BT1 1AA' }, { radiusMiles: '25' }, { sort: 'nearest' },
        { latitude: '52' }, { longitude: '-1.9' }, { latitude: 'Infinity', longitude: '0' },
        { latitude: '48', longitude: '0' }, { latitude: '52', longitude: '3' },
        { latitude: '52', longitude: '-1.9', nearPostcode: 'B19 1ES' },
        { radiusMiles: '0' }, { radiusMiles: '6' }, { sort: 'cheap' }, { region: ' '.repeat(121) },
    ])('rejects malformed discovery before external lookup: %j', async query => {
        const { post, discovery } = harness();
        await expect(discovery.filter([row('a')], query)).rejects.toBeInstanceOf(BadRequestException);
        expect(post).not.toHaveBeenCalled();
    });
    it.each(['5', '10', '25', '50', '100'])('matches supported %s mile radius without using it as road mileage', async radiusMiles => {
        const { discovery } = harness();
        const result = await discovery.filter([row('London', 'SW1A 1AA'), row('Local')], { nearPostcode: 'b191es', radiusMiles, sort: 'nearest' });
        expect(result.map(r => r.id)).toEqual(['Local']);
        expect((result[0] as any).discoveryDistanceMiles).toBe(0);
    });
    it('matches GPS coordinates and sorts nearest globally with deterministic ties', async () => {
        const { discovery } = harness();
        const result = await discovery.filter([row('London', 'SW1A 1AA'), row('Zed'), row('Alpha')], { latitude: '52.5', longitude: '-1.9', sort: 'nearest' });
        expect(result.map(r => r.id)).toEqual(['Alpha', 'Zed', 'London']);
    });
    it('does not round a provider into the radius', async () => {
        const { post } = harness();
        post.mockImplementation(async (_url, body) => ({ data: { status: 200, result: body.postcodes.map((query: string) => ({ query, result: { postcode: query, ...locations['B19 1ES'], latitude: 52.5 + 5.01 / 3958.8 * 180 / Math.PI } })) } }));
        const discovery = new MarketplaceDiscovery(true, { post } as any);
        expect(await discovery.filter([row('a')], { latitude: '52.5', longitude: '-1.9', radiusMiles: '5' })).toEqual([]);
        expect(await discovery.filter([row('a')], { latitude: '52.5', longitude: '-1.9', radiusMiles: '10' })).toHaveLength(1);
    });
    it.each([['west midlands', 'birmingham', 'B19 1ES'], ['Scotland', 'City of Edinburgh', 'EH1 1YZ'], ['Wales', 'Cardiff', 'CF10 1EP']])('matches administrative region %s and council %s', async (region, county, postcode) => {
        const { discovery } = harness();
        expect((await discovery.filter([row('a', postcode), row('London', 'SW1A 1AA')], { region, county })).map(r => r.id)).toEqual(['a']);
        expect(await discovery.filter([row('a', postcode)], { county: county.slice(0, 3) })).toEqual([]);
    });
    it('uses administrative county as well as unitary council and intersects region/radius', async () => {
        const { post } = harness();
        post.mockImplementation(async (_url, body) => { const r = response(body.postcodes); r.data.result[0].result!.admin_county = 'Warwickshire'; return r; });
        const discovery = new MarketplaceDiscovery(true, { post } as any);
        expect(await discovery.filter([row('a')], { county: 'Warwickshire', region: 'West Midlands', nearPostcode: 'B19 1ES', radiusMiles: '5' })).toHaveLength(1);
        expect(await discovery.filter([row('a')], { county: 'Warwickshire', region: 'London' })).toHaveLength(0);
    });
    it('excludes missing, ambiguous, unresolved and Northern Ireland bases without disclosing them', async () => {
        const { post, discovery } = harness();
        expect(operatingPostcode('B19 1ES, alternative SW1A 1AA')).toBeNull();
        expect(operatingPostcode('B19 1ES repeated B191ES')).toBe('B19 1ES');
        expect(await discovery.filter([row('a', ''), row('b', 'B19 1ES SW1A 1AA'), row('c', 'B99 9ZZ'), row('ni', 'BT1 1AA')], { region: 'London' })).toEqual([]);
        expect(post.mock.calls[0][1].postcodes).toEqual(['B99 9ZZ']);
    });
    it('keeps the search origin and provider matches when a new batch evicts them', async () => {
        const { discovery, post } = harness();
        const cache = (discovery as any).cache as Map<string, unknown>;
        await discovery.resolvePostcodes(['B19 1ES']);
        for (let i = 1; i < 2000; i++) cache.set('filler-' + i, { value: null, expires: Date.now() + 60000 });
        const matches = await discovery.filter([row('local'), row('far', 'SW1A 1AA')],
            { nearPostcode: 'B19 1ES', radiusMiles: '5', region: 'West Midlands' });
        expect(matches.map(r => r.id)).toEqual(['local']);
        expect(post).toHaveBeenCalledTimes(2);
        expect(cache.size).toBe(2000);
    });
    it('keeps each lookup result independent of concurrent refreshes', async () => {
        const { discovery, post } = harness();
        await discovery.resolvePostcodes(['B19 1ES']);
        let finish!: (value: unknown) => void;
        post.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
        const pending = discovery.resolvePostcodes(['SW1A 1AA', 'B19 1ES']);
        const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 16 * 60_000);
        post.mockResolvedValueOnce({ data: { status: 200, result: [{ query: 'B19 1ES', result: null }] } });
        expect((await discovery.resolvePostcodes(['B19 1ES'])).get('B19 1ES')).toBeNull();
        finish(response(['SW1A 1AA']));
        const result = await pending;
        expect([...result.keys()]).toEqual(['SW1A 1AA', 'B19 1ES']);
        expect(result.get('B19 1ES')?.district).toBe('Birmingham');
        expect((await discovery.resolvePostcodes(['B19 1ES'])).get('B19 1ES')).toBeNull();
        clock.mockRestore();
    });
    it('caches and deduplicates repeated shared businesses, then expires postcode data', async () => {
        const { discovery, post } = harness();
        const now = jest.spyOn(Date, 'now').mockReturnValue(1000000);
        await discovery.filter([row('a'), row('b')], { nearPostcode: 'B19 1ES' });
        await discovery.filter([row('a')], { county: 'Birmingham' });
        expect(post).toHaveBeenCalledTimes(1); expect(post.mock.calls[0][1].postcodes).toHaveLength(1);
        now.mockReturnValue(2000000);
        await discovery.filter([row('a')], { county: 'Birmingham' }); expect(post).toHaveBeenCalledTimes(2);
    });
    it('reports a non-existent origin instead of reusing cached coordinates', async () => {
        const { discovery } = harness();
        await discovery.filter([row('a')], { nearPostcode: 'B19 1ES' });
        await expect(discovery.filter([row('a')], { nearPostcode: 'B99 9ZZ' })).rejects.toThrow('could not be located');
    });
    it.each(['missing', 'duplicate', 'mismatch', 'coordinates', 'country', 'terminated', 'network'])('rejects incomplete/untrusted lookup: %s', async mode => {
        const { post } = harness();
        post.mockImplementation(async (_url, body) => {
            if (mode === 'network') throw Error('secret-config');
            const responseData = response(body.postcodes);
            if (mode === 'missing') responseData.data.result.pop();
            if (mode === 'duplicate') responseData.data.result[1] = responseData.data.result[0];
            const r = responseData.data.result[0]?.result;
            if (r && mode === 'mismatch') r.postcode = 'EH1 1YZ';
            if (r && mode === 'coordinates') r.latitude = null;
            if (r && mode === 'country') r.country = 'Northern Ireland';
            if (r && mode === 'terminated') r.date_of_termination = '202601';
            return responseData;
        });
        await expect(new MarketplaceDiscovery(true, { post } as any).filter([row('a'), row('b', 'SW1A 1AA')], { region: 'London' })).rejects.toThrow('Provider locations could not be checked');
    });
    it('filters and sorts before pagination and never publishes private coordinates/address', async () => {
        const records = [row('A far', 'SW1A 1AA'), ...Array.from({ length: 26 }, (_, i) => row('Local ' + String(i).padStart(2, '0')))];
        const db = { $queryRaw: jest.fn().mockResolvedValue(records) };
        jest.spyOn(axios, 'post').mockImplementation(async (_url, body: any) => response(body.postcodes) as any);
        const service = new MarketplaceCatalogueService(db as any, { get: (key: string) => ['TRADEXCHANGE_MARKETPLACE_ENABLED', 'TRADEXCHANGE_DISCOVERY_GEOGRAPHY_ENABLED'].includes(key) ? 'true' : undefined } as any);
        const first = await service.list({ nearPostcode: 'B19 1ES', radiusMiles: '5', sort: 'nearest' });
        const second = await service.list({ nearPostcode: 'B19 1ES', radiusMiles: '5', sort: 'nearest', page: '2' });
        expect(first.total).toBe(26); expect(first.items).toHaveLength(20); expect(second.items).toHaveLength(6);
        expect(new Set([...first.items, ...second.items].map(r => r.id)).size).toBe(26);
        expect(first.items[0]).toMatchObject({ discoveryDistrict: 'Birmingham', discoveryDistanceMiles: 0, operatingArea: 'B19' });
        expect(JSON.stringify(first)).not.toMatch(/Private street|latitude|longitude|B19 1ES/);
        expect(first.discoveryAttribution).toContain('Royal Mail');
    });
    it('keeps the candidate safety cap and rejects invalid filters before database access', async () => {
        const db = { $queryRaw: jest.fn().mockResolvedValue(Array.from({ length: 501 }, (_, i) => row(String(i)))) };
        const service = new MarketplaceCatalogueService(db as any, { get: (key: string) => key === 'TRADEXCHANGE_DISCOVERY_INDEX_ENABLED' ? undefined : 'true' } as any);
        await expect(service.list({ radiusMiles: '25' })).rejects.toThrow('Enter a postcode'); expect(db.$queryRaw).not.toHaveBeenCalled();
        await expect(service.list({ region: 'London' })).rejects.toThrow('Narrow your service');
    });
});
