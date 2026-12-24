import { MarketplaceRoadRouting } from './marketplace-road-routing';
import type { ApprovedOperatingBase } from './business-operating-base.service';

const base = (): ApprovedOperatingBase => ({
    businessId: 'synthetic-business', submissionId: 'synthetic-approved-submission', revision: 3,
    point: { latitude: 52.48, longitude: -1.91, accuracyMetres: 8 },
});
const property = () => ({ data: { status: 'OK', results: [{
    place_id: 'synthetic_property', types: ['street_address'],
    address_components: [
        { long_name: 'B19 1ES', short_name: 'B19 1ES', types: ['postal_code'] },
        { long_name: 'United Kingdom', short_name: 'GB', types: ['country'] },
    ],
    geometry: { location_type: 'ROOFTOP', location: { lat: 52.5, lng: -1.9 } },
}] } });
const routes = (metres = 110) => ({ data: { routes: [{ distanceMeters: metres, legs: [{ distanceMeters: metres }] }] } });
const matrix = (outbound = true, metres = 110) => ({ data: {
    status: 'OK',
    origin_addresses: [outbound ? 'Approved premises, UK' : '10 Example Road B19 1ES, UK'],
    destination_addresses: [outbound ? '10 Example Road B19 1ES, UK' : 'Approved premises, UK'],
    rows: [{ elements: [{ status: 'OK', distance: { value: metres } }] }],
} });
const make = (routingApi: 'ROUTES' | 'DISTANCE_MATRIX' = 'ROUTES') => {
    const http = {
        get: jest.fn().mockImplementation(async (url: string, options: any) => url.includes('/geocode/')
            ? property() : matrix(!options.params.origins.startsWith('place_id:'), options.params.origins.startsWith('place_id:') ? 210 : 110)),
        post: jest.fn().mockImplementation(async (_url: string, body: any) => routes(body.origin.placeId ? 210 : 110)),
    };
    const budget = { consume: jest.fn().mockResolvedValue(undefined) };
    const config = { enabled: true, googleMapsApiKey: 'synthetic-test-key', routingApi };
    const routing = new MarketplaceRoadRouting(http, config, budget);
    return { http, budget, config, routing, request: routing.createRequestContext() };
};
const verify = (request: ReturnType<MarketplaceRoadRouting['createRequestContext']>) =>
    request.verifyProperty('B19 1ES', '10 Example Road B19 1ES');

describe('Approved operating-base road legs stay private and request-scoped', () => {
    it.each(['ROUTES', 'DISTANCE_MATRIX'] as const)('routes both directions independently with %s and exposes only measurements', async api => {
        const { request, http, budget } = make(api);
        try {
            const endpoint = await verify(request), approved = base();
            const outbound = await request.approvedBaseRoute(approved, endpoint, 'BASE_TO_COLLECTION');
            const inbound = await request.approvedBaseRoute(approved, endpoint, 'DESTINATION_TO_BASE');
            expect(outbound).toEqual({ leg: 'BASE_TO_COLLECTION', distanceMillimetres: 110000,
                source: api === 'ROUTES' ? 'GOOGLE_ROUTES' : 'GOOGLE_DISTANCE_MATRIX',
                attribution: 'Google Maps', precision: 'ADDRESS_ESTIMATE' });
            expect(inbound.distanceMillimetres).toBe(210000);
            expect(Object.isFrozen(outbound)).toBe(true);
            expect(JSON.stringify([outbound, inbound])).not.toMatch(/latitude|longitude|placeId|businessId|revision|submissionId|synthetic|52\.48|-1\.91|premises/);
            expect(budget.consume).toHaveBeenCalledTimes(3); // one shared property check, two directed roads
            if (api === 'ROUTES') {
                expect(http.post.mock.calls[0][1]).toMatchObject({
                    origin: { location: { latLng: { latitude: 52.48, longitude: -1.91 } } },
                    destination: { placeId: 'synthetic_property' }, travelMode: 'DRIVE',
                    routingPreference: 'TRAFFIC_UNAWARE', computeAlternativeRoutes: false,
                });
                expect(http.post.mock.calls[1][1]).toMatchObject({
                    origin: { placeId: 'synthetic_property' },
                    destination: { location: { latLng: { latitude: 52.48, longitude: -1.91 } } },
                });
                expect(http.post.mock.calls[0][2]).toMatchObject({ timeout: 5000, maxRedirects: 0,
                    headers: { 'X-Goog-FieldMask': 'routes.distanceMeters,routes.legs.distanceMeters,fallbackInfo' } });
                expect(http.get).toHaveBeenCalledTimes(1);
            } else {
                expect(http.get.mock.calls[1][1].params).toMatchObject({ origins: '52.48,-1.91', destinations: 'place_id:synthetic_property' });
                expect(http.get.mock.calls[2][1].params).toMatchObject({ origins: 'place_id:synthetic_property', destinations: '52.48,-1.91' });
                expect(http.post).not.toHaveBeenCalled();
            }
        } finally { request.dispose(); }
    });

    it('shares pending and settled identical legs without spending quota twice', async () => {
        const { request, http, budget } = make();
        let resolve!: (value: ReturnType<typeof routes>) => void;
        http.post.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
        try {
            const endpoint = await verify(request), approved = base();
            const first = request.approvedBaseRoute(approved, endpoint, 'BASE_TO_COLLECTION');
            const second = request.approvedBaseRoute(base(), endpoint, 'BASE_TO_COLLECTION');
            await Promise.resolve();
            expect(http.post).toHaveBeenCalledTimes(1); expect(budget.consume).toHaveBeenCalledTimes(2);
            resolve(routes());
            const [a, b] = await Promise.all([first, second]);
            expect(a).toBe(b);
            expect(await request.approvedBaseRoute(approved, endpoint, 'BASE_TO_COLLECTION')).toBe(a);
            expect(http.post).toHaveBeenCalledTimes(1);
        } finally { request.dispose(); }
    });

    it.each([
        ['missing base', () => null],
        ['missing business', () => ({ ...base(), businessId: '' })],
        ['missing submission', () => ({ ...base(), submissionId: '' })],
        ['uncanonical business', () => ({ ...base(), businessId: ' business ' })],
        ['oversized submission', () => ({ ...base(), submissionId: 'x'.repeat(129) })],
        ['zero revision', () => ({ ...base(), revision: 0 })],
        ['negative revision', () => ({ ...base(), revision: -1 })],
        ['fractional revision', () => ({ ...base(), revision: 1.5 })],
        ['nonfinite revision', () => ({ ...base(), revision: NaN })],
        ['missing point', () => ({ ...base(), point: undefined })],
        ['NaN latitude', () => ({ ...base(), point: { ...base().point, latitude: NaN } })],
        ['negative latitude', () => ({ ...base(), point: { ...base().point, latitude: -52 } })],
        ['northern latitude', () => ({ ...base(), point: { ...base().point, latitude: 61.01 } })],
        ['southern latitude', () => ({ ...base(), point: { ...base().point, latitude: 48.99 } })],
        ['western longitude', () => ({ ...base(), point: { ...base().point, longitude: -9.01 } })],
        ['eastern longitude', () => ({ ...base(), point: { ...base().point, longitude: 2.51 } })],
        ['nonfinite longitude', () => ({ ...base(), point: { ...base().point, longitude: Infinity } })],
        ['string longitude', () => ({ ...base(), point: { ...base().point, longitude: '-1.9' } })],
        ['zero accuracy', () => ({ ...base(), point: { ...base().point, accuracyMetres: 0 } })],
        ['imprecise point', () => ({ ...base(), point: { ...base().point, accuracyMetres: 101 } })],
    ])('rejects %s before route quota or traffic', async (_name, makeBase: any) => {
        const { request, http, budget } = make();
        try {
            const endpoint = await verify(request);
            await expect(request.approvedBaseRoute(makeBase(), endpoint, 'BASE_TO_COLLECTION')).rejects.toThrow('verified current UK operating base');
            expect(http.post).not.toHaveBeenCalled(); expect(http.get).toHaveBeenCalledTimes(1);
            expect(budget.consume).toHaveBeenCalledTimes(1);
        } finally { request.dispose(); }
    });

    it('rejects forged, cloned and foreign-context property endpoints before spending route quota', async () => {
        const { request, routing, http, budget } = make(), foreign = routing.createRequestContext();
        try {
            const own = await verify(request), other = await verify(foreign);
            for (const endpoint of [{ ...own }, other, { placeId: 'synthetic_property', point: { latitude: 52.5, longitude: -1.9 } }, null]) {
                await expect(request.approvedBaseRoute(base(), endpoint as any, 'BASE_TO_COLLECTION')).rejects.toThrow('verified in this road routing request');
            }
            await expect(request.approvedBaseRoute(base(), own, 'COLLECTION_TO_DESTINATION' as any)).rejects.toThrow('direction');
            expect(http.post).not.toHaveBeenCalled(); expect(budget.consume).toHaveBeenCalledTimes(2);
        } finally { request.dispose(); foreign.dispose(); }
    });

    it('copies the approved point before waiting for quota and separates authority revisions', async () => {
        const { request, http, budget } = make();
        try {
            const endpoint = await verify(request), approved = base();
            let release!: () => void;
            budget.consume.mockImplementationOnce(() => new Promise<void>(done => { release = done; }));
            const pending = request.approvedBaseRoute(approved, endpoint, 'BASE_TO_COLLECTION');
            approved.point.latitude = 55; approved.point.longitude = 1; approved.revision = 9;
            release(); await pending;
            expect(http.post.mock.calls[0][1].origin).toEqual({ location: { latLng: { latitude: 52.48, longitude: -1.91 } } });
            await request.approvedBaseRoute({ ...base(), revision: 4 }, endpoint, 'BASE_TO_COLLECTION');
            expect(http.post).toHaveBeenCalledTimes(2);
        } finally { request.dispose(); }
    });

    it.each(['ROUTES', 'DISTANCE_MATRIX'] as const)('retains a redacted failed %s promise, without paid retries or fallback', async api => {
        const { request, http, budget } = make(api);
        try {
            const endpoint = await verify(request);
            if (api === 'ROUTES') http.post.mockRejectedValue(new Error('SECRET private_base=52.48,-1.91 synthetic_property'));
            else http.get.mockRejectedValue(new Error('SECRET private_base=52.48,-1.91 synthetic_property'));
            for (let attempt = 0; attempt < 2; attempt++) {
                await expect(request.approvedBaseRoute(base(), endpoint, 'BASE_TO_COLLECTION')).rejects.toThrow('The road route could not be verified. Please try again before booking.');
            }
            expect(budget.consume).toHaveBeenCalledTimes(2);
            expect(http.post).toHaveBeenCalledTimes(api === 'ROUTES' ? 1 : 0);
            expect(http.get).toHaveBeenCalledTimes(api === 'ROUTES' ? 1 : 2);
        } finally { request.dispose(); }
    });

    it('does not contact Google after a quota rejection and retains the failed leg', async () => {
        const { request, http, budget } = make();
        try {
            const endpoint = await verify(request);
            budget.consume.mockRejectedValue(new Error('Routing budget exhausted'));
            for (let attempt = 0; attempt < 2; attempt++) {
                await expect(request.approvedBaseRoute(base(), endpoint, 'BASE_TO_COLLECTION')).rejects.toThrow('Routing budget exhausted');
            }
            expect(http.post).not.toHaveBeenCalled(); expect(budget.consume).toHaveBeenCalledTimes(2);
        } finally { request.dispose(); }
    });

    it.each(['ROUTES', 'DISTANCE_MATRIX'] as const)('prevents %s network dispatch if disposed while awaiting quota', async api => {
        const { request, http, budget } = make(api), endpoint = await verify(request);
        let release!: () => void;
        budget.consume.mockImplementationOnce(() => new Promise<void>(done => { release = done; }));
        const pending = request.approvedBaseRoute(base(), endpoint, 'BASE_TO_COLLECTION');
        request.dispose(); release();
        await expect(pending).rejects.toThrow('request has ended');
        expect(http.post).not.toHaveBeenCalled(); expect(http.get).toHaveBeenCalledTimes(1);
    });

    it('rejects a late completed leg after disposal and cannot reuse private endpoints across requests', async () => {
        const { request, routing, http } = make(), endpoint = await verify(request);
        let release!: (value: ReturnType<typeof routes>) => void;
        http.post.mockImplementationOnce(() => new Promise(done => { release = done; }));
        const pending = request.approvedBaseRoute(base(), endpoint, 'BASE_TO_COLLECTION');
        await Promise.resolve(); request.dispose(); release(routes());
        await expect(pending).rejects.toThrow('request has ended');
        await expect(request.approvedBaseRoute(base(), endpoint, 'BASE_TO_COLLECTION')).rejects.toThrow('request has ended');
        const next = routing.createRequestContext();
        try {
            await expect(next.approvedBaseRoute(base(), endpoint, 'BASE_TO_COLLECTION')).rejects.toThrow('verified in this road routing request');
            const fresh = await verify(next); await next.approvedBaseRoute(base(), fresh, 'BASE_TO_COLLECTION');
            expect(http.get).toHaveBeenCalledTimes(2); expect(http.post).toHaveBeenCalledTimes(2);
        } finally { next.dispose(); }
    });

    it('bounds distinct base legs before spending quota and still recovers a cached leg at the cap', async () => {
        const { request, http, budget } = make();
        try {
            const endpoint = await verify(request);
            for (let n = 0; n < 32; n++) await request.approvedBaseRoute({ ...base(), businessId: 'business-' + n }, endpoint, 'BASE_TO_COLLECTION');
            await expect(request.approvedBaseRoute(base(), endpoint, 'BASE_TO_COLLECTION')).rejects.toThrow('Refine the provider search');
            await request.approvedBaseRoute({ ...base(), businessId: 'business-0' }, endpoint, 'BASE_TO_COLLECTION');
            expect(http.post).toHaveBeenCalledTimes(32); expect(budget.consume).toHaveBeenCalledTimes(33);
        } finally { request.dispose(); }
    });

    it('does not infer zero road distance even when a base equals the geocoded property', async () => {
        const { request, http } = make();
        try {
            const endpoint = await verify(request);
            const approved = { ...base(), point: { ...endpoint.point, accuracyMetres: 1 } };
            expect((await request.approvedBaseRoute(approved, endpoint, 'BASE_TO_COLLECTION')).distanceMillimetres).toBe(110000);
            expect(http.post).toHaveBeenCalledTimes(1);
        } finally { request.dispose(); }
    });

    it.each([
        { data: { fallbackInfo: {}, routes: routes().data.routes } },
        { data: { routes: [] } },
        routes(-1), routes(1.5), routes(NaN), routes(100000001),
        { data: { routes: [{ distanceMeters: 110, legs: [{ distanceMeters: 113 }] }] } },
    ])('rejects an unverifiable current API base route', async response => {
        const { request, http } = make();
        try {
            const endpoint = await verify(request); http.post.mockResolvedValue(response as any);
            await expect(request.approvedBaseRoute(base(), endpoint, 'BASE_TO_COLLECTION')).rejects.toThrow();
        } finally { request.dispose(); }
    });

    it.each([
        ['BASE_TO_COLLECTION', { ...matrix().data, destination_addresses: ['Wrong B18 1AA, UK'] }],
        ['DESTINATION_TO_BASE', { ...matrix(false).data, origin_addresses: ['Wrong B18 1AA, UK'] }],
        ['BASE_TO_COLLECTION', { ...matrix().data, origin_addresses: ['Outside, Ireland'] }],
        ['DESTINATION_TO_BASE', { ...matrix(false).data, destination_addresses: ['Outside, France'] }],
        ['BASE_TO_COLLECTION', { ...matrix().data, origin_addresses: [] }],
        ['BASE_TO_COLLECTION', { ...matrix().data, rows: [{ elements: [...matrix().data.rows[0].elements, ...matrix().data.rows[0].elements] }] }],
        ['BASE_TO_COLLECTION', matrix(true, -1).data],
        ['BASE_TO_COLLECTION', matrix(true, 1.5).data],
        ['BASE_TO_COLLECTION', { ...matrix().data, status: 'REQUEST_DENIED' }],
    ] as const)('rejects altered or ambiguous legacy %s endpoints/distance', async (leg, data) => {
        const { request, http } = make('DISTANCE_MATRIX');
        try {
            const endpoint = await verify(request); http.get.mockResolvedValue({ data } as any);
            await expect(request.approvedBaseRoute(base(), endpoint, leg)).rejects.toThrow();
        } finally { request.dispose(); }
    });

    it('rechecks existing enablement before a base route without a new activation path', async () => {
        const { request, config, http, budget } = make();
        try {
            const endpoint = await verify(request); config.enabled = false;
            await expect(request.approvedBaseRoute(base(), endpoint, 'BASE_TO_COLLECTION')).rejects.toThrow('not yet available');
            expect(http.post).not.toHaveBeenCalled(); expect(budget.consume).toHaveBeenCalledTimes(1);
        } finally { request.dispose(); }
    });
});


describe('Every routing operation respects its request lifetime', () => {
    it('does not geocode after disposal while its quota reservation is pending', async () => {
        const { request, http, budget } = make();
        let release!: () => void;
        budget.consume.mockImplementationOnce(() => new Promise<void>(done => { release = done; }));
        const pending = verify(request);
        request.dispose(); release();
        await expect(pending).rejects.toThrow('request has ended');
        expect(http.get).not.toHaveBeenCalled(); expect(http.post).not.toHaveBeenCalled();
    });

    it('does not dispatch the second geocode after a parallel failure disposes the owner request', async () => {
        const { request, http, budget } = make();
        let release!: () => void;
        budget.consume.mockResolvedValueOnce(undefined)
            .mockImplementationOnce(() => new Promise<void>(done => { release = done; }));
        http.get.mockRejectedValueOnce(new Error('Private provider error'));
        const first = verify(request), second = request.verifyProperty('B19 1ES', '11 Example Road B19 1ES');
        const owned = Promise.all([first, second]).finally(() => request.dispose());
        await expect(owned).rejects.toThrow('could not be verified');
        release();
        await expect(second).rejects.toThrow('request has ended');
        expect(http.get).toHaveBeenCalledTimes(1); expect(http.post).not.toHaveBeenCalled();
    });

    it.each(['ROUTES', 'DISTANCE_MATRIX'] as const)('does not send a customer %s route after disposal during quota reservation', async api => {
        const { request, http, budget } = make(api);
        await verify(request);
        let release!: () => void, entered!: () => void;
        const waiting = new Promise<void>(done => { entered = done; });
        budget.consume.mockImplementationOnce(() => { entered(); return new Promise<void>(done => { release = done; }); });
        const pending = request.addressRoute('B19 1ES', 'B19 1ES', '10 Example Road B19 1ES', '10 Example Road B19 1ES');
        await waiting; request.dispose(); release();
        await expect(pending).rejects.toThrow('request has ended');
        expect(http.get).toHaveBeenCalledTimes(1); expect(http.post).not.toHaveBeenCalled();
    });

    it('does not send a legacy postcode route after disposal while reserving quota', async () => {
        const { request, http, budget } = make('DISTANCE_MATRIX');
        let release!: () => void;
        budget.consume.mockImplementationOnce(() => new Promise<void>(done => { release = done; }));
        const pending = request.postcodeRoute('B19 1ES', 'SW1A 1AA');
        request.dispose(); release();
        await expect(pending).rejects.toThrow('request has ended');
        expect(http.get).not.toHaveBeenCalled(); expect(http.post).not.toHaveBeenCalled();
    });

    it.each(['ROUTES', 'DISTANCE_MATRIX'] as const)('does not return a late completed customer %s route after disposal', async api => {
        const { request, http } = make(api);
        await verify(request);
        let release!: (value: any) => void, entered!: () => void;
        const waiting = new Promise<void>(done => { entered = done; });
        const pendingResponse = () => { entered(); return new Promise<any>(done => { release = done; }); };
        if (api === 'ROUTES') http.post.mockImplementationOnce(pendingResponse);
        else http.get.mockImplementationOnce(pendingResponse);
        const pending = request.addressRoute('B19 1ES', 'B19 1ES', '10 Example Road B19 1ES', '10 Example Road B19 1ES');
        await waiting; request.dispose();
        release(api === 'ROUTES' ? routes() : { data: { ...matrix().data,
            origin_addresses: ['10 Example Road B19 1ES, UK'], destination_addresses: ['10 Example Road B19 1ES, UK'] } });
        await expect(pending).rejects.toThrow('request has ended');
    });
});
