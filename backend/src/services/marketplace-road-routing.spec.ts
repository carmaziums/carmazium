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

    it('uses full addresses and rejects a route resolved to the wrong postcode', async () => {
        const resolved = response(4000);
        Object.assign(resolved.data, { origin_addresses: ['10 Example Road, Birmingham B19 1ES, UK'], destination_addresses: ['20 Example Street, London SW1A 1AA, UK'] });
        const http = { get: jest.fn().mockResolvedValue(resolved) };
        const routing = new MarketplaceRoadRouting(http, { enabled: true, googleMapsApiKey: 'synthetic-test' });
        const args = ['B19 1ES', 'SW1A 1AA', '10 Example Road, Birmingham B19 1ES', '20 Example Street, London SW1A 1AA'] as const;
        expect(await routing.addressRoute(...args)).toMatchObject({ precision: 'ADDRESS_ESTIMATE', distanceMillimetres: 4000000 });
        expect(http.get.mock.calls[0][1].params).toMatchObject({ origins: args[2], destinations: args[3] });
        Object.assign(resolved.data, { origin_addresses: ['Unrelated street, Birmingham B18 1AA, UK'] });
        await expect(routing.addressRoute(...args)).rejects.toThrow('could not confirm');
    });
    it('does not use postcode-only or straight-line routing if full-address resolution is missing', async () => {
        const http = { get: jest.fn().mockResolvedValue(response()) };
        const routing = new MarketplaceRoadRouting(http, { enabled: true, googleMapsApiKey: 'synthetic-test' });
        await expect(routing.addressRoute('B19 1ES', 'SW1A 1AA', '10 Example Road B19 1ES', '20 Example Street SW1A 1AA')).rejects.toThrow('could not confirm');
        expect(http.get).toHaveBeenCalledTimes(1);
        await expect(routing.addressRoute('B19 1ES', 'SW1A 1AA', '10 Example Road B18 1AA', '20 Example Street SW1A 1AA')).rejects.toThrow('selected postcode');
        expect(http.get).toHaveBeenCalledTimes(1);
    });
    it('accepts a verified zero-mile journey so the pricing minimum can be applied', async () => {
        const http = { get: jest.fn().mockResolvedValue(response(0)) };
        expect((await new MarketplaceRoadRouting(http, { enabled: true, googleMapsApiKey: 'synthetic-test' }).postcodeRoute('B19 1ES', 'B19 1ES')).distanceMillimetres).toBe(0);
    });
});
