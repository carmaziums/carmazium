import { MarketplaceRoadRouting } from './marketplace-road-routing';

const matrix = (distance = 160934, origin = 'Birmingham B19 1ES, UK', destination = 'London SW1A 1AA, UK') => ({
    data: { status: 'OK', origin_addresses: [origin], destination_addresses: [destination],
        rows: [{ elements: [{ status: 'OK', distance: { value: distance } }] }] },
});
const property = (postcode = 'B19 1ES', id = 'test_place_1') => ({
    data: { status: 'OK', results: [{ place_id: id, types: ['street_address'],
        address_components: [
            { long_name: postcode, short_name: postcode, types: ['postal_code'] },
            { long_name: 'United Kingdom', short_name: 'GB', types: ['country', 'political'] },
        ], geometry: { location_type: 'ROOFTOP', location: { lat: 52.5, lng: -1.9 } },
    }] },
});
const config = { enabled: true, googleMapsApiKey: 'synthetic-test' };
const addresses = ['B19 1ES', 'SW1A 1AA', '10 Example Road B19 1ES', '20 Example Street SW1A 1AA'] as const;
const resolvedHttp = () => ({ get: jest.fn().mockResolvedValueOnce(property())
    .mockResolvedValueOnce(property('SW1A 1AA', 'test_place_2')).mockResolvedValueOnce(matrix()) });

describe('Road quotations fail closed and use existing integration only', () => {
    it('makes no request until explicitly enabled and configured', async () => {
        const http = { get: jest.fn() };
        for (const disabled of [{ enabled: false, googleMapsApiKey: 'synthetic-test' }, { enabled: true }]) {
            const routing = new MarketplaceRoadRouting(http, disabled);
            await expect(routing.postcodeRoute('B19 1ES', 'SW1A 1AA')).rejects.toThrow('not yet available');
            await expect(routing.addressRoute(...addresses)).rejects.toThrow('not yet available');
        }
        expect(http.get).not.toHaveBeenCalled();
    });
    it('validates both postcodes and full addresses before a billable request', async () => {
        const http = { get: jest.fn() }, routing = new MarketplaceRoadRouting(http, config);
        await expect(routing.postcodeRoute('invalid', 'SW1A 1AA')).rejects.toThrow('valid UK postcode');
        await expect(routing.addressRoute('B19 1ES', 'SW1A 1AA', addresses[2], 'Wrong postcode B18 1AA')).rejects.toThrow('selected postcode');
        await expect(routing.addressRoute('B19 1ES', 'SW1A 1AA', addresses[2], 'SW1A 1AA')).rejects.toThrow();
        expect(http.get).not.toHaveBeenCalled();
    });
    it('retains the actual road measurement without rounding miles or inventing distance', async () => {
        const http = { get: jest.fn().mockResolvedValue(matrix()) };
        const result = await new MarketplaceRoadRouting(http, config).postcodeRoute('b191es', 'sw1a1aa');
        expect(result).toMatchObject({ collectionPostcode: 'B19 1ES', distanceMillimetres: 160934000, precision: 'POSTCODE_ESTIMATE' });
        expect(http.get).toHaveBeenCalledTimes(1);
        expect(http.get.mock.calls[0][1]).toMatchObject({ timeout: 5000, maxRedirects: 0, params: { mode: 'driving' } });
    });
    it('redacts upstream exceptions and never retries or substitutes straight-line mileage', async () => {
        const http = { get: jest.fn().mockRejectedValue(new Error('SECRET_KEY exact-address')) };
        const routing = new MarketplaceRoadRouting(http, config);
        await expect(routing.postcodeRoute('B19 1ES', 'SW1A 1AA')).rejects.toThrow('The road route could not be verified');
        expect(http.get).toHaveBeenCalledTimes(1);
        await expect(routing.addressRoute(...addresses)).rejects.toThrow('The road route could not be verified');
        expect(http.get).toHaveBeenCalledTimes(2);
    });
    it.each([
        { data: { status: 'REQUEST_DENIED' } },
        { data: { ...matrix().data, rows: [{ elements: [{ status: 'ZERO_RESULTS' }] }] } },
        matrix(-1), matrix(1.5), matrix(NaN), matrix(100000001),
    ])('rejects unusable routing results', async value => {
        const http = { get: jest.fn().mockResolvedValue(value) };
        await expect(new MarketplaceRoadRouting(http, config).postcodeRoute('B19 1ES', 'SW1A 1AA')).rejects.toThrow();
    });
    it.each([
        matrix(100, 'Birmingham B18 1AA, UK'),
        matrix(100, 'Birmingham, UK'),
        matrix(100, 'Birmingham B19 1ES, Jersey'),
        matrix(100, 'Birmingham B19 1ES, UK', 'London SW1A 2AA, UK'),
        { data: { ...matrix().data, origin_addresses: [] } },
        { data: { ...matrix().data, destination_addresses: ['London SW1A 1AA, UK', 'Other'] } },
        { data: { ...matrix().data, rows: [] } },
        { data: { ...matrix().data, rows: [...matrix().data.rows, ...matrix().data.rows] } },
        { data: { ...matrix().data, rows: [{ elements: [...matrix().data.rows[0].elements, ...matrix().data.rows[0].elements] }] } },
    ])('rejects corrected, non-UK, missing or ambiguous postcode routes', async value => {
        const http = { get: jest.fn().mockResolvedValue(value) };
        await expect(new MarketplaceRoadRouting(http, config).postcodeRoute('B19 1ES', 'SW1A 1AA')).rejects.toThrow('could not confirm');
        expect(http.get).toHaveBeenCalledTimes(1);
    });
    it('verifies both properties and routes by those place IDs, without exposing geocoder content', async () => {
        const http = resolvedHttp();
        const result = await new MarketplaceRoadRouting(http, config).addressRoute(...addresses);
        expect(result).toMatchObject({ precision: 'ADDRESS_ESTIMATE', distanceMillimetres: 160934000 });
        expect(http.get).toHaveBeenCalledTimes(3);
        expect(http.get.mock.calls[0]).toEqual(['https://maps.googleapis.com/maps/api/geocode/json',
            { params: { address: addresses[2], components: 'country:GB', language: 'en', region: 'uk', key: 'synthetic-test' }, timeout: 5000, maxRedirects: 0 }]);
        expect(http.get.mock.calls[2][1].params).toMatchObject({ origins: 'place_id:test_place_1', destinations: 'place_id:test_place_2', mode: 'driving' });
        expect(JSON.stringify(result)).not.toMatch(/test_place|Example Road|location|synthetic-test/);
    });
    it.each([
        ['partial match', (r: any) => { r.partial_match = true; }],
        ['malformed partial marker', (r: any) => { r.partial_match = 'false'; }],
        ['postcode centroid', (r: any) => { r.types = ['postal_code']; }],
        ['street without property', (r: any) => { r.types = ['route']; }],
        ['approximate point', (r: any) => { r.geometry.location_type = 'APPROXIMATE'; }],
        ['wrong postcode', (r: any) => { r.address_components[0].long_name = 'B18 1AA'; }],
        ['country outside UK', (r: any) => { r.address_components[1].short_name = 'JE'; }],
        ['missing components', (r: any) => { r.address_components = []; }],
        ['ambiguous postcode components', (r: any) => { r.address_components.push(r.address_components[0]); }],
        ['missing place ID', (r: any) => { delete r.place_id; }],
        ['injected place ID', (r: any) => { r.place_id = 'test|another'; }],
        ['malformed coordinates', (r: any) => { r.geometry.location.lat = NaN; }],
        ['out of range coordinates', (r: any) => { r.geometry.location.lng = 181; }],
    ] as const)('rejects %s before requesting a road distance', async (_name, mutate) => {
        const response = property(); mutate(response.data.results[0]);
        const http = { get: jest.fn().mockResolvedValue(response) };
        await expect(new MarketplaceRoadRouting(http, config).addressRoute(...addresses)).rejects.toThrow('could not be verified to a UK property');
        expect(http.get).toHaveBeenCalledTimes(1);
    });
    it.each([
        { data: { status: 'ZERO_RESULTS', results: [] } },
        { data: { status: 'OK', results: [] } },
        { data: { status: 'OK', results: [property().data.results[0], property().data.results[0]] } },
        { data: { status: 'OVER_QUERY_LIMIT' } },
        { data: { status: 'REQUEST_DENIED' } },
    ])('fails closed on absent, ambiguous or unavailable geocoding', async response => {
        const http = { get: jest.fn().mockResolvedValue(response) };
        await expect(new MarketplaceRoadRouting(http, config).addressRoute(...addresses)).rejects.toThrow();
        expect(http.get).toHaveBeenCalledTimes(1);
    });
    it('does not call the matrix when the destination fails after a valid collection', async () => {
        const http = { get: jest.fn().mockResolvedValueOnce(property()).mockResolvedValueOnce({ data: { status: 'ZERO_RESULTS' } }) };
        await expect(new MarketplaceRoadRouting(http, config).addressRoute(...addresses)).rejects.toThrow();
        expect(http.get).toHaveBeenCalledTimes(2);
    });
    it('accepts range-interpolated property results as estimates, never exact service access guarantees', async () => {
        const response = property(); response.data.results[0].geometry.location_type = 'RANGE_INTERPOLATED';
        const http = { get: jest.fn().mockResolvedValueOnce(response).mockResolvedValueOnce(property('SW1A 1AA')).mockResolvedValueOnce(matrix()) };
        expect((await new MarketplaceRoadRouting(http, config).addressRoute(...addresses)).precision).toBe('ADDRESS_ESTIMATE');
    });
    it('resolves identical endpoints once and still requests an actual driving distance', async () => {
        const http = { get: jest.fn().mockResolvedValueOnce(property()).mockResolvedValueOnce(matrix(0, 'B19 1ES, UK', 'B19 1ES, UK')) };
        const result = await new MarketplaceRoadRouting(http, config).addressRoute('B19 1ES', 'b191es', addresses[2], addresses[2].toLowerCase());
        expect(result.distanceMillimetres).toBe(0); expect(http.get).toHaveBeenCalledTimes(2);
        expect(http.get.mock.calls[1][1].params.origins).toBe(http.get.mock.calls[1][1].params.destinations);
    });
    it('rechecks the matrix endpoint even after geocoding', async () => {
        const http = { get: jest.fn().mockResolvedValueOnce(property()).mockResolvedValueOnce(property('SW1A 1AA'))
            .mockResolvedValueOnce(matrix(100, 'Wrong location B18 1AA, UK')) };
        await expect(new MarketplaceRoadRouting(http, config).addressRoute(...addresses)).rejects.toThrow('could not confirm');
        expect(http.get).toHaveBeenCalledTimes(3);
    });
    it('accepts a verified zero-mile postcode journey so the pricing minimum can be applied', async () => {
        const http = { get: jest.fn().mockResolvedValue(matrix(0, 'B19 1ES, UK', 'B19 1ES, UK')) };
        expect((await new MarketplaceRoadRouting(http, config).postcodeRoute('B19 1ES', 'B19 1ES')).distanceMillimetres).toBe(0);
    });
});
