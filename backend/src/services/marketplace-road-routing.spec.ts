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
    it('rejects one place ID claiming two different property postcodes before requesting distance', async () => {
        const http = { get: jest.fn().mockResolvedValueOnce(property('B19 1ES', 'same_place'))
            .mockResolvedValueOnce(property('SW1A 1AA', 'same_place')).mockResolvedValueOnce(matrix()) };
        await expect(new MarketplaceRoadRouting(http, config).addressRoute(...addresses)).rejects.toThrow('inconsistent');
        expect(http.get).toHaveBeenCalledTimes(2);
    });
    it.each(['DISTANCE_MATRIX', 'ROUTES'] as const)('rejects contradictory coordinates for one same-postcode place before %s routing', async api => {
        const first = property('B19 1ES', 'same_place');
        const second = property('B19 1ES', 'same_place');
        second.data.results[0].geometry.location.lat = 53.5;
        const http = { get: jest.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(second)
            .mockResolvedValueOnce(matrix(100, 'B19 1ES, UK', 'B19 1ES, UK')),
            post: jest.fn().mockResolvedValue({data:{routes:[{distanceMeters:100,legs:[{distanceMeters:100}]}]}}) };
        const routing = new MarketplaceRoadRouting(http, {...config, routingApi:api});
        await expect(routing.addressRoute('B19 1ES', 'B19 1ES', addresses[2], '20 Example Road B19 1ES')).rejects.toThrow('inconsistent');
        expect(http.get).toHaveBeenCalledTimes(2);
        expect(http.post).not.toHaveBeenCalled();
    });
    it('allows consistent same-postcode aliases of the same place', async () => {
        const http = {get:jest.fn().mockResolvedValueOnce(property('B19 1ES','same_place'))
            .mockResolvedValueOnce(property('B19 1ES','same_place')).mockResolvedValueOnce(matrix(0,'B19 1ES, UK','B19 1ES, UK'))};
        const result = await new MarketplaceRoadRouting(http,config).addressRoute('B19 1ES','B19 1ES',addresses[2],'10 Example Road Birmingham B19 1ES');
        expect(result.distanceMillimetres).toBe(0);
        expect(http.get).toHaveBeenCalledTimes(3);
    });

    it('verifies both properties and routes by those place IDs, without exposing geocoder content', async () => {
        const http = resolvedHttp();
        const result = await new MarketplaceRoadRouting(http, config).addressRoute(...addresses);
        expect(result).toMatchObject({ precision: 'ADDRESS_ESTIMATE', distanceMillimetres: 160934000 });
        expect(http.get).toHaveBeenCalledTimes(3);
        expect(http.get.mock.calls[0]).toEqual(['https://maps.googleapis.com/maps/api/geocode/json',
            { params: { address: addresses[2], components: 'country:GB', language: 'en', region: 'uk', key: 'synthetic-test' }, timeout: 5000, maxRedirects: 0, signal: expect.any(AbortSignal) }]);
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
        const http = { get: jest.fn().mockResolvedValueOnce(response).mockResolvedValueOnce(property('SW1A 1AA', 'test_place_2')).mockResolvedValueOnce(matrix()) };
        expect((await new MarketplaceRoadRouting(http, config).addressRoute(...addresses)).precision).toBe('ADDRESS_ESTIMATE');
    });
    it('resolves identical endpoints once and still requests an actual driving distance', async () => {
        const http = { get: jest.fn().mockResolvedValueOnce(property()).mockResolvedValueOnce(matrix(0, 'B19 1ES, UK', 'B19 1ES, UK')) };
        const result = await new MarketplaceRoadRouting(http, config).addressRoute('B19 1ES', 'b191es', addresses[2], addresses[2].toLowerCase());
        expect(result.distanceMillimetres).toBe(0); expect(http.get).toHaveBeenCalledTimes(2);
        expect(http.get.mock.calls[1][1].params.origins).toBe(http.get.mock.calls[1][1].params.destinations);
    });
    it('rechecks the matrix endpoint even after geocoding', async () => {
        const http = { get: jest.fn().mockResolvedValueOnce(property()).mockResolvedValueOnce(property('SW1A 1AA', 'test_place_2'))
            .mockResolvedValueOnce(matrix(100, 'Wrong location B18 1AA, UK')) };
        await expect(new MarketplaceRoadRouting(http, config).addressRoute(...addresses)).rejects.toThrow('could not confirm');
        expect(http.get).toHaveBeenCalledTimes(3);
    });
    it('accepts a verified zero-mile postcode journey so the pricing minimum can be applied', async () => {
        const http = { get: jest.fn().mockResolvedValue(matrix(0, 'B19 1ES, UK', 'B19 1ES, UK')) };
        expect((await new MarketplaceRoadRouting(http, config).postcodeRoute('B19 1ES', 'B19 1ES')).distanceMillimetres).toBe(0);
    });
});

describe('Request-local verified property endpoints', () => {
    it('shares an in-flight property lookup with coverage then road routing without extra quota', async () => {
        let release!: (response: ReturnType<typeof property>) => void;
        const pending = new Promise<ReturnType<typeof property>>(resolve => { release = resolve; });
        const http = { get: jest.fn().mockReturnValueOnce(pending)
            .mockResolvedValueOnce(property('SW1A 1AA', 'test_place_2')).mockResolvedValueOnce(matrix()) };
        const budget = { consume: jest.fn().mockResolvedValue(undefined) };
        const request = new MarketplaceRoadRouting(http, config, budget).createRequestContext();
        try {
            const coverage = request.verifyProperty('b191es', addresses[2].toLowerCase());
            const road = request.addressRoute(...addresses);
            await Promise.resolve();
            expect(http.get).toHaveBeenCalledTimes(1);
            expect(budget.consume).toHaveBeenCalledTimes(1);
            release(property());
            const endpoint = await coverage;
            expect(endpoint).toEqual({ placeId: 'test_place_1', point: { latitude: 52.5, longitude: -1.9 } });
            expect(Object.isFrozen(endpoint)).toBe(true); expect(Object.isFrozen(endpoint.point)).toBe(true);
            const result = await road;
            expect(http.get).toHaveBeenCalledTimes(3); expect(budget.consume).toHaveBeenCalledTimes(3);
            expect(Object.keys(result).sort()).toEqual(['attribution', 'collectionPostcode', 'destinationPostcode', 'distanceMillimetres', 'precision', 'source']);
            expect(JSON.stringify(result)).not.toMatch(/point|latitude|longitude|placeId|test_place|synthetic-test|Example/);
        } finally { request.dispose(); }
    });
    it('copies immutable geometry and discards its request cache explicitly', async () => {
        const response = property(), http = { get: jest.fn().mockResolvedValue(response) };
        const budget = { consume: jest.fn().mockResolvedValue(undefined) };
        const routing = new MarketplaceRoadRouting(http, config, budget), request = routing.createRequestContext();
        const endpoint = await request.verifyProperty(addresses[0], addresses[2]);
        response.data.results[0].geometry.location.lat = 50;
        expect(endpoint.point.latitude).toBe(52.5);
        expect(await request.verifyProperty(addresses[0], addresses[2])).toBe(endpoint);
        request.dispose();
        await expect(request.verifyProperty(addresses[0], addresses[2])).rejects.toThrow('request has ended');
        await expect(request.addressRoute(...addresses)).rejects.toThrow('request has ended');
        expect(http.get).toHaveBeenCalledTimes(1); expect(budget.consume).toHaveBeenCalledTimes(1);
        const next = routing.createRequestContext();
        try {
            expect((await next.verifyProperty(addresses[0], addresses[2])).point.latitude).toBe(50);
            expect(http.get).toHaveBeenCalledTimes(2); expect(budget.consume).toHaveBeenCalledTimes(2);
        } finally { next.dispose(); }
    });
    it('keeps the inspection public response free of request-local geometry and identifiers', async () => {
        const http = { get: jest.fn().mockResolvedValue(property()) }, budget = { consume: jest.fn().mockResolvedValue(undefined) };
        const routing = new MarketplaceRoadRouting(http, config, budget);
        expect(await routing.verifyAddress(addresses[0], addresses[2])).toEqual({ attribution: 'Address verification by Google Maps' });
        expect(await routing.verifyAddress(addresses[0], addresses[2])).toEqual({ attribution: 'Address verification by Google Maps' });
        expect(http.get).toHaveBeenCalledTimes(2); expect(budget.consume).toHaveBeenCalledTimes(2);
    });
    it.each([
        (result: any) => { delete result.geometry; },
        (result: any) => { delete result.geometry.location; },
        (result: any) => { result.geometry.location.lat = null; },
        (result: any) => { result.geometry.location.lng = '-1.9'; },
        (result: any) => { result.geometry.location.lat = Infinity; },
        (result: any) => { result.geometry.location.lat = 91; },
        (result: any) => { result.geometry.location.lng = -181; },
    ])('does not expose malformed property geometry to internal coverage callers', async mutate => {
        const response = property(); mutate(response.data.results[0]);
        const http = { get: jest.fn().mockResolvedValue(response) }, budget = { consume: jest.fn().mockResolvedValue(undefined) };
        const request = new MarketplaceRoadRouting(http, config, budget).createRequestContext();
        try {
            await expect(request.verifyProperty(addresses[0], addresses[2])).rejects.toThrow('could not be verified to a UK property');
            expect(http.get).toHaveBeenCalledTimes(1); expect(budget.consume).toHaveBeenCalledTimes(1);
        } finally { request.dispose(); }
    });
    it('validates property inputs before spending quota', async () => {
        const http = { get: jest.fn() }, budget = { consume: jest.fn() };
        const request = new MarketplaceRoadRouting(http, config, budget).createRequestContext();
        try {
            await expect(request.verifyProperty('invalid', addresses[2])).rejects.toThrow();
            await expect(request.verifyProperty('B19 1ES', 'Wrong Street SW1A 1AA')).rejects.toThrow();
            expect(http.get).not.toHaveBeenCalled(); expect(budget.consume).not.toHaveBeenCalled();
        } finally { request.dispose(); }
    });
    it('bounds request-local endpoints and reuses existing entries without spending more quota', async () => {
        const http = { get: jest.fn().mockResolvedValue(property()) }, budget = { consume: jest.fn().mockResolvedValue(undefined) };
        const request = new MarketplaceRoadRouting(http, config, budget).createRequestContext();
        try {
            for (let building = 1; building <= 16; building++) await request.verifyProperty('B19 1ES', building + ' Example Road B19 1ES');
            await expect(request.verifyProperty('B19 1ES', '17 Example Road B19 1ES')).rejects.toThrow('Too many locations');
            await request.verifyProperty('b191es', '1 example road b19 1es');
            expect(http.get).toHaveBeenCalledTimes(16); expect(budget.consume).toHaveBeenCalledTimes(16);
        } finally { request.dispose(); }
    });
    it('does not retry or leak failed request URLs, address inputs or credentials within a scope', async () => {
        const http = { get: jest.fn().mockRejectedValue(new Error('https://private.invalid?key=SECRET exact-address')) };
        const budget = { consume: jest.fn().mockResolvedValue(undefined) };
        const request = new MarketplaceRoadRouting(http, config, budget).createRequestContext();
        try {
            for (let attempt = 0; attempt < 2; attempt++) {
                await expect(request.verifyProperty(addresses[0], addresses[2])).rejects.toThrow('The road route could not be verified. Please try again before booking.');
            }
            expect(http.get).toHaveBeenCalledTimes(1); expect(budget.consume).toHaveBeenCalledTimes(1);
        } finally { request.dispose(); }
    });
});


describe('UK property geometry boundary', () => {
    it.each([{lat:48.99,lng:-1.9},{lat:61.01,lng:-1.9},{lat:52.5,lng:-9.01},{lat:52.5,lng:2.51},{lat:-33.8,lng:151.2}])('rejects out-of-area geometry even with GB postcode metadata: %j', async point => {
        const response=property(); response.data.results[0].geometry.location=point;
        const http={get:jest.fn().mockResolvedValue(response)}, request=new MarketplaceRoadRouting(http,config).createRequestContext();
        try { await expect(request.verifyProperty('B19 1ES',addresses[2])).rejects.toThrow('UK property'); expect(http.get).toHaveBeenCalledTimes(1); }
        finally { request.dispose(); }
    });
});

describe('Directed road request cost boundary', () => {
    it('shares concurrent identical postcode estimates but never across request scopes', async () => {
        const http = { get: jest.fn().mockResolvedValue(matrix()) };
        const budget = { consume: jest.fn().mockResolvedValue(undefined) };
        const routing = new MarketplaceRoadRouting(http, config, budget);
        const request = routing.createRequestContext();
        try {
            const result = await Promise.all([
                request.postcodeRoute('b191es', 'sw1a1aa'),
                request.postcodeRoute('B19 1ES', 'SW1A 1AA'),
            ]);
            expect(result[0]).toEqual(result[1]);
            expect(http.get).toHaveBeenCalledTimes(1);
            expect(budget.consume).toHaveBeenCalledTimes(1);
        } finally { request.dispose(); }
        await routing.postcodeRoute('B19 1ES', 'SW1A 1AA');
        expect(http.get).toHaveBeenCalledTimes(2);
        expect(budget.consume).toHaveBeenCalledTimes(2);
    });
    it('does not repeat an uncertain ordinary route inside one logical operation', async () => {
        const http = { get: jest.fn().mockRejectedValue(new Error('synthetic upstream failure')) };
        const budget = { consume: jest.fn().mockResolvedValue(undefined) };
        const request = new MarketplaceRoadRouting(http, config, budget).createRequestContext();
        try {
            for (let attempt = 0; attempt < 2; attempt++) {
                await expect(request.postcodeRoute('B19 1ES', 'SW1A 1AA')).rejects.toThrow('The road route could not be verified');
            }
            expect(http.get).toHaveBeenCalledTimes(1);
            expect(budget.consume).toHaveBeenCalledTimes(1);
        } finally { request.dispose(); }
    });
});
