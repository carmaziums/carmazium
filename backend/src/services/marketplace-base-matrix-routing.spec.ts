import { MarketplaceRoadRouting, MarketplaceBasePostcodeRequest } from './marketplace-road-routing';
import type { ApprovedOperatingBase } from './business-operating-base.service';

const collection = 'B19 1ES', destination = 'M1 1AD';
const base = (index = 0): ApprovedOperatingBase => ({
    businessId: 'synthetic-business-' + index, submissionId: 'synthetic-submission-' + index, revision: 3,
    point: { latitude: 52.48 + index / 10000, longitude: -1.91 + index / 10000, accuracyMetres: 8 },
});
const plan = (count = 1): MarketplaceBasePostcodeRequest[] => Array.from({ length: count }, (_, index) => ({
    base: base(index), legs: ['BASE_TO_COLLECTION', 'DESTINATION_TO_BASE'],
}));
const geocode = (address: string) => {
    const postcode = address.includes(collection) ? collection : destination;
    const property = !address.endsWith(', UK');
    return { data: { status: 'OK', results: [{
        place_id: postcode === collection ? 'synthetic_collection' : 'synthetic_destination',
        types: [property ? 'street_address' : 'postal_code'],
        address_components: [
            { long_name: postcode, short_name: postcode, types: ['postal_code'] },
            { long_name: 'United Kingdom', short_name: 'GB', types: ['country'] },
        ],
        geometry: { location_type: property ? 'ROOFTOP' : 'APPROXIMATE', location: { lat: 52.5, lng: -1.9 } },
    }] } };
};
const matrix = (body: any) => {
    const outbound = !!body.origins[0].waypoint.location;
    const length = outbound ? body.origins.length : body.destinations.length;
    return { data: Array.from({ length }, (_, i) => ({
        originIndex: outbound ? i : 0, destinationIndex: outbound ? 0 : i, status: {},
        condition: 'ROUTE_EXISTS', distanceMeters: (outbound ? 100 : 200) + i,
    })).reverse() };
};
const deferred = <T>() => {
    let resolve!: (value: T) => void, reject!: (error: Error) => void;
    const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
    return { promise, resolve, reject };
};
const until = async (condition: () => boolean) => {
    for (let attempt = 0; attempt < 40 && !condition(); attempt++) await Promise.resolve();
    expect(condition()).toBe(true);
};
const make = () => {
    const http = {
        get: jest.fn().mockImplementation(async (_url: string, options: any) => geocode(options.params.address)),
        post: jest.fn().mockImplementation(async (url: string, body: any) => url.includes('computeRouteMatrix')
            ? matrix(body) : { data: { routes: [{ distanceMeters: 300, legs: [{ distanceMeters: 300 }] }] } }),
    };
    const budget = {
        consume: jest.fn().mockResolvedValue(undefined),
        assertMatrixConfigured: jest.fn(),
        reserveMatrixElements: jest.fn().mockResolvedValue(undefined),
    };
    const config = { enabled: true, googleMapsApiKey: 'synthetic-test-key', routingApi: 'ROUTES' };
    const routing = new MarketplaceRoadRouting(http, config, budget);
    return { http, budget, config, routing, request: routing.createRequestContext() };
};
const batch = (request: ReturnType<MarketplaceRoadRouting['createRequestContext']>, inputs = plan()) =>
    request.approvedBasePostcodeRoutes(inputs, collection, destination);

describe('Complete approved-base postcode matrices', () => {
    it('prices all 500 bases with two directed matrices, correct unordered mapping and 1000 reserved elements', async () => {
        const { request, http, budget } = make();
        try {
            const result = await batch(request, plan(500));
            expect(result).toHaveLength(500);
            expect(result[0].legs.map(leg => leg.distanceMillimetres)).toEqual([100000, 200000]);
            expect(result[499].legs.map(leg => leg.distanceMillimetres)).toEqual([599000, 699000]);
            expect(result[499].index).toBe(499);
            expect(http.post).toHaveBeenCalledTimes(2);
            expect(budget.reserveMatrixElements).toHaveBeenCalledTimes(1);
            expect(budget.reserveMatrixElements).toHaveBeenCalledWith(1000);
            expect(budget.consume).toHaveBeenCalledTimes(2);
            const [outbound, inbound] = http.post.mock.calls;
            expect(outbound[1].origins).toHaveLength(500); expect(outbound[1].destinations).toHaveLength(1);
            expect(inbound[1].origins).toHaveLength(1); expect(inbound[1].destinations).toHaveLength(500);
            expect(outbound[1].origins[499]).toEqual({ waypoint: { location: { latLng: {
                latitude: base(499).point.latitude, longitude: base(499).point.longitude,
            } } } });
            expect(outbound[1].destinations).toEqual([{ waypoint: { placeId: 'synthetic_collection' } }]);
            expect(inbound[1].origins).toEqual([{ waypoint: { placeId: 'synthetic_destination' } }]);
            expect(outbound[0]).toBe('https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix');
            expect(outbound[1]).toMatchObject({ travelMode: 'DRIVE', routingPreference: 'TRAFFIC_UNAWARE' });
            expect(outbound[2]).toMatchObject({ timeout: 5000, maxRedirects: 0, headers: {
                'X-Goog-FieldMask': 'originIndex,destinationIndex,status,condition,distanceMeters,fallbackInfo',
            } });
            expect(Object.isFrozen(result)).toBe(true);
            expect(Object.isFrozen(result[0])).toBe(true);
            expect(Object.isFrozen(result[0].legs)).toBe(true);
            expect(Object.isFrozen(result[0].legs[0])).toBe(true);
            expect(result[0].legs[0].precision).toBe('POSTCODE_ESTIMATE');
            expect(JSON.stringify(result)).not.toMatch(/latitude|longitude|placeId|businessId|submissionId|revision|synthetic|52\.48|-1\.91/);
        } finally { request.dispose(); }
    });

    it('deduplicates physical points without losing original provider indices or requested directions', async () => {
        const { request, http, budget } = make();
        try {
            const first = base(), duplicate = { ...base(1), point: { ...first.point } };
            const result = await batch(request, [
                { base: first, legs: ['DESTINATION_TO_BASE', 'BASE_TO_COLLECTION'] },
                { base: duplicate, legs: ['BASE_TO_COLLECTION'] },
            ]);
            expect(budget.reserveMatrixElements).toHaveBeenCalledWith(2);
            expect(http.post.mock.calls.every(call => call[1].origins.length === 1 && call[1].destinations.length === 1)).toBe(true);
            expect(result[0].legs.map(leg => leg.distanceMillimetres)).toEqual([200000, 100000]);
            expect(result[1]).toEqual({ index: 1, legs: [result[0].legs[1]] });
        } finally { request.dispose(); }
    });

    it.each(['BASE_TO_COLLECTION', 'DESTINATION_TO_BASE'] as const)('requests only the configured %s direction', async leg => {
        const { request, http, budget } = make();
        try {
            const result = await batch(request, [{ base: base(), legs: [leg] }]);
            expect(result[0].legs.map(item => item.leg)).toEqual([leg]);
            expect(http.get).toHaveBeenCalledTimes(1); expect(http.post).toHaveBeenCalledTimes(1);
            expect(budget.consume).toHaveBeenCalledTimes(1); expect(budget.reserveMatrixElements).toHaveBeenCalledWith(1);
        } finally { request.dispose(); }
    });

    it('shares postcode lookup promises with the customer route and preserves its six-field DTO', async () => {
        const { request, http, budget } = make();
        try {
            const [result, customer] = await Promise.all([batch(request, plan(2)), request.postcodeRoute(collection, destination)]);
            expect(result).toHaveLength(2); expect(http.get).toHaveBeenCalledTimes(2);
            expect(budget.consume).toHaveBeenCalledTimes(3); expect(budget.reserveMatrixElements).toHaveBeenCalledWith(4);
            expect(Object.keys(customer).sort()).toEqual(['attribution', 'collectionPostcode', 'destinationPostcode', 'distanceMillimetres', 'precision', 'source']);
            expect(customer.precision).toBe('POSTCODE_ESTIMATE');
        } finally { request.dispose(); }
    });

    it('reuses one postcode lookup when collection and destination match but retains both directed matrices', async () => {
        const { request, http, budget } = make();
        try {
            const result = await request.approvedBasePostcodeRoutes(plan(), collection, collection);
            expect(http.get).toHaveBeenCalledTimes(1); expect(http.post).toHaveBeenCalledTimes(2);
            expect(result[0].legs.map(leg => leg.distanceMillimetres)).toEqual([100000, 200000]);
            expect(budget.reserveMatrixElements).toHaveBeenCalledWith(2);
        } finally { request.dispose(); }
    });

    it('reuses pending and settled identical plans and never runs more than two matrices', async () => {
        const { request, http, budget } = make(), gates = [deferred<any>(), deferred<any>()];
        let concurrent = 0, maximum = 0;
        http.post.mockImplementation(async (_url: string, _body: any) => {
            const index = concurrent++; maximum = Math.max(maximum, concurrent);
            return gates[index].promise.finally(() => { concurrent--; });
        });
        try {
            const first = batch(request, plan(3)), second = batch(request, plan(3));
            await until(() => http.post.mock.calls.length === 2);
            await expect(batch(request, plan(4))).rejects.toThrow('one complete');
            expect(maximum).toBe(2); expect(budget.reserveMatrixElements).toHaveBeenCalledTimes(1);
            gates.forEach((gate, index) => gate.resolve(matrix(http.post.mock.calls[index][1])));
            const [a, b] = await Promise.all([first, second]);
            expect(a).toBe(b); expect(await batch(request, plan(3))).toBe(a);
            expect(http.post).toHaveBeenCalledTimes(2);
        } finally { request.dispose(); }
    });

    it('copies the complete base snapshot and requested legs before any asynchronous work', async () => {
        const { request, http } = make(), gate = deferred<void>();
        const approved = base(), requests = [{ base: approved, legs: ['BASE_TO_COLLECTION'] as any[] }];
        const realGet = http.get.getMockImplementation()!;
        http.get.mockImplementation(async (...args: any[]) => { await gate.promise; return realGet(...args); });
        try {
            const pending = batch(request, requests);
            approved.point.latitude = 59; approved.point.longitude = 2; approved.revision = 9;
            requests[0].legs.push('DESTINATION_TO_BASE'); gate.resolve();
            const result = await pending;
            expect(http.post).toHaveBeenCalledTimes(1);
            expect(http.post.mock.calls[0][1].origins[0].waypoint.location.latLng).toEqual({ latitude: 52.48, longitude: -1.91 });
            expect(result[0].legs).toHaveLength(1);
        } finally { request.dispose(); }
    });

    it('never promotes a postcode endpoint to property authority or exposes it to the caller', async () => {
        const { request, http } = make();
        try {
            await batch(request);
            const forged = { placeId: 'synthetic_collection', point: { latitude: 52.5, longitude: -1.9 } };
            await expect(request.approvedBaseRoute(base(), forged, 'BASE_TO_COLLECTION')).rejects.toThrow('verified in this');
            const property = await request.verifyProperty(collection, '10 Example Road ' + collection);
            const result = await request.approvedBaseRoute(base(), property, 'BASE_TO_COLLECTION');
            expect(result.precision).toBe('ADDRESS_ESTIMATE');
            expect(http.get).toHaveBeenCalledTimes(3); // two postcode checks plus a distinct full-property check
        } finally { request.dispose(); }
    });

    it('accepts an empty plan without paid traffic', async () => {
        const { request, http, budget } = make();
        try {
            expect(await batch(request, [])).toEqual([]);
            expect(http.get).not.toHaveBeenCalled(); expect(http.post).not.toHaveBeenCalled();
            expect(budget.reserveMatrixElements).not.toHaveBeenCalled();
        } finally { request.dispose(); }
    });

    it.each([
        ['more than500', () => plan(501)], ['missing array', () => null],
        ['missing request', () => [null]], ['missing base', () => [{ base: null, legs: ['BASE_TO_COLLECTION'] }]],
        ['empty directions', () => [{ base: base(), legs: [] }]],
        ['duplicate directions', () => [{ base: base(), legs: ['BASE_TO_COLLECTION', 'BASE_TO_COLLECTION'] }]],
        ['customer leg', () => [{ base: base(), legs: ['COLLECTION_TO_DESTINATION'] }]],
        ['string directions', () => [{ base: base(), legs: 'BASE_TO_COLLECTION' }]],
        ['missing identity', () => [{ base: { ...base(), businessId: '' }, legs: ['BASE_TO_COLLECTION'] }]],
        ['bad revision', () => [{ base: { ...base(), revision: NaN }, legs: ['BASE_TO_COLLECTION'] }]],
        ['negative latitude', () => [{ base: { ...base(), point: { ...base().point, latitude: -52 } }, legs: ['BASE_TO_COLLECTION'] }]],
        ['NaN longitude', () => [{ base: { ...base(), point: { ...base().point, longitude: NaN } }, legs: ['BASE_TO_COLLECTION'] }]],
        ['outside GB', () => [{ base: { ...base(), point: { ...base().point, latitude: 62 } }, legs: ['BASE_TO_COLLECTION'] }]],
    ])('rejects invalid plan %s before quota or traffic', async (_name, inputs: any) => {
        const { request, http, budget } = make();
        try {
            await expect(batch(request, inputs())).rejects.toThrow();
            expect(http.get).not.toHaveBeenCalled(); expect(http.post).not.toHaveBeenCalled();
            expect(budget.consume).not.toHaveBeenCalled(); expect(budget.reserveMatrixElements).not.toHaveBeenCalled();
        } finally { request.dispose(); }
    });

    it('validates both postcodes before any paid work', async () => {
        const { request, http, budget } = make();
        try {
            await expect(request.approvedBasePostcodeRoutes(plan(), collection, 'not-a-postcode')).rejects.toThrow();
            expect(http.get).not.toHaveBeenCalled(); expect(budget.consume).not.toHaveBeenCalled();
        } finally { request.dispose(); }
    });

    it.each(['disabled', 'missing key', 'legacy', 'unknown API', 'missing post', 'missing reserve', 'missing readiness', 'unconfigured budget'])
    ('fails closed for %s configuration without I/O', async failure => {
        const { request, routing, http, config, budget } = make();
        if (failure === 'disabled') config.enabled = false;
        if (failure === 'missing key') config.googleMapsApiKey = '';
        if (failure === 'legacy') config.routingApi = 'DISTANCE_MATRIX';
        if (failure === 'unknown API') config.routingApi = 'INVALID';
        if (failure === 'missing post') (http as any).post = undefined;
        if (failure === 'missing reserve') (budget as any).reserveMatrixElements = undefined;
        if (failure === 'missing readiness') (budget as any).assertMatrixConfigured = undefined;
        if (failure === 'unconfigured budget') budget.assertMatrixConfigured.mockImplementation(() => { throw Error('budget unavailable'); });
        try {
            expect(() => routing.assertBaseMatrixReady()).toThrow();
            await expect(batch(request)).rejects.toThrow();
            expect(http.get).not.toHaveBeenCalled(); expect(budget.consume).not.toHaveBeenCalled();
        } finally { request.dispose(); }
    });

    it.each([
        ['zero defaults', { condition: 'ROUTE_EXISTS', status: {} }],
        ['omitted status', { condition: 'ROUTE_EXISTS' }],
        ['explicit zeros', { originIndex: 0, destinationIndex: 0, status: { code: 0 }, condition: 'ROUTE_EXISTS', distanceMeters: 0 }],
    ])('accepts protocol %s with a verified existing route', async (_name, element) => {
        const { request, http } = make();
        http.post.mockResolvedValue({ data: [element] });
        try {
            const result = await batch(request);
            expect(result[0].legs.map(leg => leg.distanceMillimetres)).toEqual([0, 0]);
        } finally { request.dispose(); }
    });

    it.each([
        ['nonarray', {}], ['empty array', []], ['null element', [null]],
        ['missing condition', [{ status: {} }]],
        ['route not found', [{ condition: 'ROUTE_NOT_FOUND', status: {} }]],
        ['bad status', [{ condition: 'ROUTE_EXISTS', status: { code: 7 } }]],
        ['string status', [{ condition: 'ROUTE_EXISTS', status: 'OK' }]],
        ['null status', [{ condition: 'ROUTE_EXISTS', status: null }]],
        ['string OK code', [{ condition: 'ROUTE_EXISTS', status: { code: '0' } }]],
        ['fallback', [{ condition: 'ROUTE_EXISTS', fallbackInfo: {} }]],
        ['negative origin', [{ condition: 'ROUTE_EXISTS', originIndex: -1 }]],
        ['out-of-range origin', [{ condition: 'ROUTE_EXISTS', originIndex: 1 }]],
        ['out-of-range destination', [{ condition: 'ROUTE_EXISTS', destinationIndex: 1 }]],
        ['fractional index', [{ condition: 'ROUTE_EXISTS', originIndex: 0.5 }]],
        ['null index', [{ condition: 'ROUTE_EXISTS', destinationIndex: null }]],
        ['string index', [{ condition: 'ROUTE_EXISTS', originIndex: '0' }]],
        ['negative distance', [{ condition: 'ROUTE_EXISTS', distanceMeters: -1 }]],
        ['fractional distance', [{ condition: 'ROUTE_EXISTS', distanceMeters: 1.5 }]],
        ['NaN distance', [{ condition: 'ROUTE_EXISTS', distanceMeters: NaN }]],
        ['infinite distance', [{ condition: 'ROUTE_EXISTS', distanceMeters: Infinity }]],
        ['excessive distance', [{ condition: 'ROUTE_EXISTS', distanceMeters: 100000001 }]],
        ['null distance', [{ condition: 'ROUTE_EXISTS', distanceMeters: null }]],
        ['string distance', [{ condition: 'ROUTE_EXISTS', distanceMeters: '10' }]],
    ])('rejects the entire comparison for %s', async (_name, data) => {
        const { request, http, budget } = make();
        http.post.mockResolvedValue({ data });
        try {
            await expect(batch(request)).rejects.toThrow('incomplete or unverifiable');
            await expect(batch(request)).rejects.toThrow('incomplete or unverifiable');
            expect(budget.reserveMatrixElements).toHaveBeenCalledTimes(1);
            expect(http.post).toHaveBeenCalledTimes(2);
        } finally { request.dispose(); }
    });

    it.each(['duplicate', 'missing', 'extra'])('rejects %s matrix elements for a multibase plan', async failure => {
        const { request, http } = make();
        http.post.mockImplementation(async (_url: string, body: any) => {
            const response = matrix(body);
            if (failure === 'duplicate') response.data[1] = { ...response.data[0] };
            if (failure === 'missing') response.data.pop();
            if (failure === 'extra') response.data.push({ ...response.data[0] });
            return response;
        });
        try { await expect(batch(request, plan(2))).rejects.toThrow('incomplete or unverifiable'); }
        finally { request.dispose(); }
    });

    it('reserves all elements before either matrix and preserves an ambiguous failed reservation', async () => {
        const { request, http, budget } = make(), gate = deferred<void>();
        budget.reserveMatrixElements.mockReturnValue(gate.promise);
        const pending = batch(request).catch(error => error);
        await until(() => budget.reserveMatrixElements.mock.calls.length === 1);
        expect(http.post).not.toHaveBeenCalled();
        gate.reject(Error('shared limit exhausted'));
        expect((await pending).message).toBe('shared limit exhausted');
        await expect(batch(request)).rejects.toThrow('shared limit exhausted');
        expect(http.post).not.toHaveBeenCalled(); expect(budget.reserveMatrixElements).toHaveBeenCalledTimes(1);
        request.dispose();
    });

    it('sanitizes upstream HTTP errors, never retries, and rejects both directions together', async () => {
        const { request, http, budget } = make();
        http.post.mockRejectedValue(Error('secret synthetic-test-key latitude=52.48 property=synthetic_collection'));
        try {
            await expect(batch(request)).rejects.toThrow('complete provider road comparison could not be verified');
            await expect(batch(request)).rejects.not.toThrow(/secret|latitude|synthetic/);
            expect(http.post).toHaveBeenCalledTimes(2); expect(budget.reserveMatrixElements).toHaveBeenCalledTimes(1);
        } finally { request.dispose(); }
    });

    it('does not dispatch after disposal while matrix budget reservation is blocked', async () => {
        const { request, http, budget } = make(), gate = deferred<void>();
        budget.reserveMatrixElements.mockReturnValue(gate.promise);
        const pending = batch(request).catch(error => error);
        await until(() => budget.reserveMatrixElements.mock.calls.length === 1);
        request.dispose();
        expect((await pending).message).toContain('ended');
        gate.resolve(); await Promise.resolve(); await Promise.resolve();
        expect(http.post).not.toHaveBeenCalled();
    });

    it('does not dispatch geocodes or matrices after disposal while ordinary quota is blocked', async () => {
        const { request, http, budget } = make(), gate = deferred<void>();
        budget.consume.mockReturnValue(gate.promise);
        const pending = batch(request).catch(error => error);
        await until(() => budget.consume.mock.calls.length === 2);
        request.dispose(); expect((await pending).message).toContain('ended');
        gate.resolve(); await Promise.resolve(); await Promise.resolve();
        expect(http.get).not.toHaveBeenCalled(); expect(http.post).not.toHaveBeenCalled();
        expect(budget.reserveMatrixElements).not.toHaveBeenCalled();
    });

    it('closes a failed scope before a sibling geocode waiting for budget can dispatch', async () => {
        const { request, http, budget } = make(), gate = deferred<void>();
        budget.consume.mockResolvedValueOnce(undefined).mockReturnValueOnce(gate.promise);
        http.get.mockRejectedValue(Error('synthetic upstream secret'));
        const pending = batch(request).catch(error => error);
        await until(() => http.get.mock.calls.length === 1);
        expect((await pending).message).toContain('could not be verified');
        gate.resolve(); await Promise.resolve(); await Promise.resolve();
        expect(http.get).toHaveBeenCalledTimes(1); expect(http.post).not.toHaveBeenCalled();
        expect(budget.reserveMatrixElements).not.toHaveBeenCalled();
        request.dispose();
    });

    it('discards late successful matrices after disposal and the next context has no cached provider data', async () => {
        const { request, routing, http, budget } = make(), gate = deferred<void>();
        http.post.mockImplementation(async (_url: string, body: any) => { await gate.promise; return matrix(body); });
        const pending = batch(request).catch(error => error);
        await until(() => http.post.mock.calls.length === 2);
        request.dispose(); expect((await pending).message).toContain('ended');
        gate.resolve(); await Promise.resolve(); await Promise.resolve();
        const next = routing.createRequestContext();
        try {
            await batch(next);
            expect(http.get).toHaveBeenCalledTimes(4); expect(budget.reserveMatrixElements).toHaveBeenCalledTimes(2);
        } finally { next.dispose(); }
    });

    it('shares a strict25second deadline across quota waits and prevents all late dispatch', async () => {
        jest.useFakeTimers();
        const { request, http, budget } = make(), gate = deferred<void>();
        budget.consume.mockReturnValue(gate.promise);
        const pending = batch(request).catch(error => error);
        try {
            await jest.advanceTimersByTimeAsync(25000);
            expect((await pending).message).toContain('timed out');
            gate.resolve(); await Promise.resolve(); await Promise.resolve();
            expect(http.get).not.toHaveBeenCalled(); expect(http.post).not.toHaveBeenCalled();
            await expect(request.postcodeRoute(collection, destination)).rejects.toThrow('timed out');
        } finally { request.dispose(); jest.useRealTimers(); }
    });

    it('clamps every HTTP timeout to the remaining shared deadline', async () => {
        jest.useFakeTimers();
        const { request, http } = make();
        try {
            await jest.advanceTimersByTimeAsync(22000);
            await batch(request);
            expect(http.get.mock.calls.every(call => call[1].timeout === 3000)).toBe(true);
            expect(http.post.mock.calls.every(call => call[2].timeout === 3000)).toBe(true);
        } finally { request.dispose(); jest.useRealTimers(); }
    });

    it('enforces the same deadline while a customer route response is pending', async () => {
        jest.useFakeTimers();
        const { request, http } = make(), gate = deferred<any>();
        http.post.mockReturnValue(gate.promise);
        const pending = request.postcodeRoute(collection, destination).catch(error => error);
        try {
            await until(() => http.post.mock.calls.length === 1);
            await jest.advanceTimersByTimeAsync(25000);
            expect((await pending).message).toContain('timed out');
            gate.resolve({ data: { routes: [{ distanceMeters: 300, legs: [{ distanceMeters: 300 }] }] } });
            await Promise.resolve();
        } finally { request.dispose(); jest.useRealTimers(); }
    });
});


describe('Matrix failure cancels the rest of the routing scope', () => {
    it('prevents a queued customer route from dispatching after one directional matrix fails', async () => {
        const { request, http, budget } = make(), customerQuota = deferred<void>(), firstMatrix = deferred<any>();
        let consumed = 0;
        budget.consume.mockImplementation(() => ++consumed === 3 ? customerQuota.promise : Promise.resolve());
        http.post.mockImplementation((url: string, body: any) => {
            if (!url.includes('computeRouteMatrix')) throw Error('Late customer route must not dispatch');
            return http.post.mock.calls.length === 1 ? firstMatrix.promise : Promise.resolve(matrix(body));
        });
        const matrixResult = batch(request).catch(error => error);
        const customerResult = request.postcodeRoute(collection, destination).catch(error => error);
        await until(() => consumed === 3 && http.post.mock.calls.length === 2);
        firstMatrix.reject(Error('private upstream detail'));
        expect((await matrixResult).message).toContain('complete provider road comparison could not be verified');
        expect((await customerResult).message).toContain('complete provider road comparison could not be verified');
        customerQuota.resolve(); await Promise.resolve(); await Promise.resolve();
        expect(http.post).toHaveBeenCalledTimes(2);
        expect(budget.reserveMatrixElements).toHaveBeenCalledTimes(1);
        request.dispose();
    });

    it('retains an uncertain reservation but blocks both matrices when its shared deadline expires', async () => {
        jest.useFakeTimers();
        const { request, http, budget } = make(), reservation = deferred<void>();
        budget.reserveMatrixElements.mockReturnValue(reservation.promise);
        const pending = batch(request).catch(error => error);
        try {
            await until(() => budget.reserveMatrixElements.mock.calls.length === 1);
            await jest.advanceTimersByTimeAsync(25000);
            expect((await pending).message).toContain('timed out');
            reservation.resolve(); await Promise.resolve(); await Promise.resolve();
            expect(http.post).not.toHaveBeenCalled();
            expect(budget.reserveMatrixElements).toHaveBeenCalledTimes(1);
            await expect(batch(request)).rejects.toThrow('timed out');
            expect(budget.reserveMatrixElements).toHaveBeenCalledTimes(1);
        } finally { request.dispose(); jest.useRealTimers(); }
    });
});


describe('Routing scope actively cancels transport', () => {
    it.each(['postcode geocodes', 'base matrices', 'customer Routes', 'customer legacy'])
    ('passes one abort signal and cancels pending %s on disposal', async path => {
        const { request, config, http } = make();
        const signals: AbortSignal[] = [];
        const waitForAbort = (signal: AbortSignal) => {
            signals.push(signal);
            return new Promise<any>((_resolve, reject) => signal.addEventListener('abort',
                () => reject(signal.reason), { once: true }));
        };
        if (path === 'customer legacy') config.routingApi = 'DISTANCE_MATRIX';
        if (path === 'postcode geocodes' || path === 'customer legacy') {
            http.get.mockImplementation((_url: string, options: any) => waitForAbort(options.signal));
        } else http.post.mockImplementation((_url: string, _body: any, options: any) => waitForAbort(options.signal));
        const pending = (path.startsWith('customer') ? request.postcodeRoute(collection, destination) : batch(request)).catch(error => error);
        await until(() => signals.length === (path === 'base matrices' || path === 'postcode geocodes' ? 2 : 1));
        expect(signals.every(signal => signal instanceof AbortSignal && !signal.aborted)).toBe(true);
        expect(new Set(signals).size).toBe(1);
        request.dispose();
        expect((await pending).message).toContain('ended');
        expect(signals.every(signal => signal.aborted)).toBe(true);
        if (path === 'base matrices') {
            expect(http.get.mock.calls.every(call => call[1].signal === signals[0])).toBe(true);
            expect(http.post).toHaveBeenCalledTimes(2);
        }
        if (path === 'postcode geocodes') expect(http.post).not.toHaveBeenCalled();
    });

    it('aborts both in-flight matrices at the shared deadline without retaining or retrying results', async () => {
        jest.useFakeTimers();
        const { request, http, budget } = make(), signals: AbortSignal[] = [];
        http.post.mockImplementation((_url: string, _body: any, options: any) => {
            signals.push(options.signal);
            return new Promise<any>((_resolve, reject) => options.signal.addEventListener('abort',
                () => reject(options.signal.reason), { once: true }));
        });
        const pending = batch(request).catch(error => error);
        try {
            await until(() => signals.length === 2);
            await jest.advanceTimersByTimeAsync(25000);
            expect((await pending).message).toContain('timed out');
            expect(signals.every(signal => signal.aborted)).toBe(true);
            expect(http.post).toHaveBeenCalledTimes(2);
            expect(budget.reserveMatrixElements).toHaveBeenCalledTimes(1);
            await expect(batch(request)).rejects.toThrow('timed out');
        } finally { request.dispose(); jest.useRealTimers(); }
    });
});
