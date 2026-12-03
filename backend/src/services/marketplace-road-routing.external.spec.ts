import axios from 'axios';
import { Agent } from 'https';
import { MarketplaceRoadRouting } from './marketplace-road-routing';

// Explicit, bounded operator-run network acceptance. Never runs in ordinary CI.
// Use only a temporary server/IP-restricted credential. No database or payment calls.
const external = process.env.TRADE_GOOGLE_ROUTING_TEST === '1' ? describe : describe.skip;
external('Actual Google Routes and Geocoding acceptance', () => {
    let routing: MarketplaceRoadRouting;
    const counts = { geocoding: 0, routes: 0 };
    const agent = new Agent({ family: 4 });
    beforeAll(() => {
        if (process.env.NODE_ENV === 'production' || !/^AIza[A-Za-z0-9_-]{20,}$/.test(process.env.GOOGLE_MAPS_API_KEY ?? '')) {
            throw new Error('Explicit non-production network acceptance requires an authorised restricted credential.');
        }
        routing = new MarketplaceRoadRouting({
            get: async (url, config) => {
                if (url !== 'https://maps.googleapis.com/maps/api/geocode/json' || ++counts.geocoding > 6) throw new Error('External test request cap');
                return axios.get(url, { ...config, httpsAgent: agent });
            },
            post: async (url, body, config) => {
                if (url !== 'https://routes.googleapis.com/directions/v2:computeRoutes' || ++counts.routes > 2) throw new Error('External test request cap');
                return axios.post(url, body, { ...config, httpsAgent: agent });
            },
        }, { enabled: true, googleMapsApiKey: process.env.GOOGLE_MAPS_API_KEY, routingApi: 'ROUTES' });
    });
    afterAll(() => { agent.destroy(); });
    it('verifies two actual UK postcodes and a positive driving route', async () => {
        const r = await routing.postcodeRoute('B19 1ES', 'SW1A 2AA');
        expect(r.distanceMillimetres > 0 && Number.isSafeInteger(r.distanceMillimetres)).toBe(true);
        expect(r.precision).toBe('POSTCODE_ESTIMATE'); expect(r.source).toBe('GOOGLE_ROUTES');
    }, 20000);
    it('verifies both real properties before an address-specific driving route', async () => {
        const r = await routing.addressRoute('B19 1ES', 'SW1A 2AA',
            '181 Hunters Road, Birmingham B19 1ES', '10 Downing Street, London SW1A 2AA');
        expect(r.distanceMillimetres > 0 && Number.isSafeInteger(r.distanceMillimetres)).toBe(true);
        expect(r.precision).toBe('ADDRESS_ESTIMATE');
        expect(Object.keys(r).sort()).toEqual(['attribution','collectionPostcode','destinationPostcode','distanceMillimetres','precision','source'].sort());
    }, 20000);
    it('verifies a real inspection property without requesting a road leg', async () => {
        const before = counts.routes;
        expect(await routing.verifyAddress('B19 1ES', '181 Hunters Road, Birmingham B19 1ES'))
            .toEqual({ attribution: 'Address verification by Google Maps' });
        expect(counts.routes).toBe(before);
    }, 10000);
    it('rejects a real property paired with the wrong postcode and stays within request limits', async () => {
        await expect(routing.verifyAddress('B19 1ES', '10 Downing Street, London B19 1ES')).rejects.toMatchObject({ status: 400 });
        expect(counts).toEqual({ geocoding: 6, routes: 2 });
    }, 10000);
});
