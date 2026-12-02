import { MarketplaceRoadRouting } from './marketplace-road-routing';

describe('Road quotations fail closed and use existing integration only', () => {
    const response = (distance = 160934) => ({ data: { status: 'OK', rows: [{ elements: [{ status: 'OK', distance: { value: distance } }] }] } });
    it('makes no request until explicitly enabled and configured', async () => {
        const http = { get: jest.fn() };
        await expect(new MarketplaceRoadRouting(http, { enabled: false, googleMapsApiKey: 'synthetic-test' }).postcodeRoute('B19 1ES', 'SW1A 1AA')).rejects.toThrow('not yet available');
        await expect(new MarketplaceRoadRouting(http, { enabled: true }).postcodeRoute('B19 1ES', 'SW1A 1AA')).rejects.toThrow('not yet available');
        expect(http.get).not.toHaveBeenCalled();
    });
    it('validates postcodes before requesting a billable route', async () => {
        const http = { get: jest.fn() };
        await expect(new MarketplaceRoadRouting(http, { enabled: true, googleMapsApiKey: 'synthetic-test' }).postcodeRoute('invalid', 'SW1A 1AA')).rejects.toThrow('valid UK postcode');
        expect(http.get).not.toHaveBeenCalled();
    });
    it('retains the actual road measurement without rounding miles or inventing distance', async () => {
        const http = { get: jest.fn().mockResolvedValue(response()) };
        const result = await new MarketplaceRoadRouting(http, { enabled: true, googleMapsApiKey: 'synthetic-test' }).postcodeRoute('b191es', 'sw1a1aa');
        expect(result).toMatchObject({ collectionPostcode: 'B19 1ES', distanceMillimetres: 160934000, precision: 'POSTCODE_ESTIMATE' });
        expect(http.get).toHaveBeenCalledTimes(1);
        expect(http.get.mock.calls[0][1]).toMatchObject({ timeout: 5000, maxRedirects: 0, params: { mode: 'driving' } });
    });
    it('redacts upstream exceptions and does not retry or substitute straight-line mileage', async () => {
        const http = { get: jest.fn().mockRejectedValue(new Error('SECRET_KEY exact-address')) };
        await expect(new MarketplaceRoadRouting(http, { enabled: true, googleMapsApiKey: 'synthetic-test' }).postcodeRoute('B19 1ES', 'SW1A 1AA'))
            .rejects.toThrow('The road route could not be verified');
        expect(http.get).toHaveBeenCalledTimes(1);
    });
    it.each([
        { data: { status: 'REQUEST_DENIED' } },
        { data: { status: 'OK', rows: [{ elements: [{ status: 'ZERO_RESULTS' }] }] } },
        response(-1), response(1.5), response(NaN), response(100000001),
    ])('rejects unusable routing results', async value => {
        const http = { get: jest.fn().mockResolvedValue(value) };
        await expect(new MarketplaceRoadRouting(http, { enabled: true, googleMapsApiKey: 'synthetic-test' }).postcodeRoute('B19 1ES', 'SW1A 1AA')).rejects.toThrow();
    });
    it('accepts a verified zero-mile journey so the pricing minimum can be applied', async () => {
        const http = { get: jest.fn().mockResolvedValue(response(0)) };
        expect((await new MarketplaceRoadRouting(http, { enabled: true, googleMapsApiKey: 'synthetic-test' }).postcodeRoute('B19 1ES', 'B19 1ES')).distanceMillimetres).toBe(0);
    });
});
