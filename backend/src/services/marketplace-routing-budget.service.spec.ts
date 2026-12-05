import { ConfigService } from '@nestjs/config';
import { ServiceUnavailableException } from '@nestjs/common';
import { Redis } from 'ioredis';
import axios from 'axios';
import { MarketplaceRoutingBudgetService } from './marketplace-routing-budget.service';
import { MarketplaceRoadRouting } from './marketplace-road-routing';
import { MarketplaceCatalogueService } from './marketplace-catalogue.service';

const mockRedis = {
    status: 'wait',
    connect: jest.fn(), eval: jest.fn(), disconnect: jest.fn(), on: jest.fn(),
};
jest.mock('ioredis', () => ({ Redis: jest.fn(() => mockRedis) }));
const settings = (overrides: Record<string, unknown> = {}) => {
    const values = { TRADEXCHANGE_ROAD_ROUTING_ENABLED: 'true', TRADEXCHANGE_ROUTING_DAILY_REQUEST_LIMIT: '5',
        REDIS_URL: 'redis://127.0.0.1:16379/0', ...overrides };
    return { get: (key: string) => values[key] } as ConfigService;
};

describe('Shared marketplace routing request budget', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockRedis.status = 'wait';
        mockRedis.connect.mockImplementation(async () => { mockRedis.status = 'ready'; });
        mockRedis.eval.mockResolvedValue(1);
    });
    it.each([undefined, '', '0', '-1', '1.5', '1e3', ' 5', '5 ', '05', '1000001', '99999999999999', 5, null])
        ('refuses missing or invalid daily count %p without opening Redis', async value => {
            const budget = new MarketplaceRoutingBudgetService(settings({ TRADEXCHANGE_ROUTING_DAILY_REQUEST_LIMIT: value }));
            expect(Redis).not.toHaveBeenCalled();
            await expect(budget.consume()).rejects.toThrow('temporarily unavailable');
            expect(mockRedis.eval).not.toHaveBeenCalled();
        });
    it.each([undefined, '', 'http://localhost:6379', 'redis://', 'redis://localhost:6379?unexpected=1', 'redis://localhost:6379#fragment', 'redis://localhost:6379/not-a-db', 'redis://localhost:6379/1/2'])
        ('refuses missing or invalid Redis URL %p without a connection', async value => {
            const budget = new MarketplaceRoutingBudgetService(settings({ REDIS_URL: value }));
            expect(Redis).not.toHaveBeenCalled();
            await expect(budget.consume()).rejects.toThrow('temporarily unavailable');
        });
    it.each([undefined, 'false', 'TRUE', true])('does not connect while routing is disabled (%p)', async value => {
        const budget = new MarketplaceRoutingBudgetService(settings({ TRADEXCHANGE_ROAD_ROUTING_ENABLED: value }));
        expect(Redis).not.toHaveBeenCalled();
        await expect(budget.consume()).rejects.toThrow();
        expect(mockRedis.connect).not.toHaveBeenCalled();
    });
    it('connects lazily, shares first connection between concurrent callers, and counts each attempt once', async () => {
        const budget = new MarketplaceRoutingBudgetService(settings());
        expect(mockRedis.connect).not.toHaveBeenCalled();
        expect(Redis).toHaveBeenCalledWith('redis://127.0.0.1:16379/0', expect.objectContaining({
            lazyConnect: true, enableOfflineQueue: false, maxRetriesPerRequest: 0, commandTimeout: 2000,
        }));
        // Gate connection resolution to exercise simultaneous initial callers.
        let connected!: () => void;
        mockRedis.connect.mockImplementation(() => new Promise<void>(resolve => {
            connected = () => { mockRedis.status = 'ready'; resolve(); };
        }));
        const calls = Array.from({ length: 5 }, () => budget.consume());
        expect(mockRedis.connect).toHaveBeenCalledTimes(1);
        expect(mockRedis.eval).not.toHaveBeenCalled();
        connected();
        await Promise.all(calls);
        expect(mockRedis.eval).toHaveBeenCalledTimes(5);
        expect(mockRedis.eval).toHaveBeenCalledWith(MarketplaceRoutingBudgetService.SCRIPT, 1,
            MarketplaceRoutingBudgetService.KEY, '5');
        budget.onModuleDestroy();
        expect(mockRedis.disconnect).toHaveBeenCalledTimes(1);
    });
    it('retains one namespace when a configuration limit changes', async () => {
        const first = new MarketplaceRoutingBudgetService(settings());
        const second = new MarketplaceRoutingBudgetService(settings({ TRADEXCHANGE_ROUTING_DAILY_REQUEST_LIMIT: '3' }));
        await first.consume(); await second.consume();
        expect(mockRedis.eval.mock.calls.map(call => call[2])).toEqual([
            MarketplaceRoutingBudgetService.KEY, MarketplaceRoutingBudgetService.KEY,
        ]);
        expect(mockRedis.eval.mock.calls.map(call => call[3])).toEqual(['5', '3']);
    });
    it('reports exhausted quota without retry or local fallback', async () => {
        mockRedis.eval.mockResolvedValue(0);
        await expect(new MarketplaceRoutingBudgetService(settings()).consume()).rejects.toThrow('daily road quotation limit');
        expect(mockRedis.eval).toHaveBeenCalledTimes(1);
    });
    it.each([null, undefined, -2, '1', true, [], {}, 2])('fails closed for unexpected Redis result %p', async result => {
        mockRedis.eval.mockResolvedValue(result);
        await expect(new MarketplaceRoutingBudgetService(settings()).consume()).rejects.toThrow('temporarily unavailable');
        expect(mockRedis.eval).toHaveBeenCalledTimes(1);
    });
    it.each(['connect', 'eval'])('sanitizes %s failure without retrying uncertain consumption', async operation => {
        mockRedis[operation].mockRejectedValue(new Error('redis://private:secret@host private location'));
        const budget = new MarketplaceRoutingBudgetService(settings());
        const error = await budget.consume().catch(value => value);
        expect(error).toBeInstanceOf(ServiceUnavailableException);
        expect(error.message).toBe('Automatic road quotations are temporarily unavailable. No booking or payment has been made.');
        expect(mockRedis[operation]).toHaveBeenCalledTimes(1);
    });
});

const routeConfig = { enabled: true, googleMapsApiKey: 'synthetic-budget-key', routingApi: 'ROUTES' };
const address = '10 Example Road B19 1ES';
const place = (postcode: string, full = false) => ({ data: { status: 'OK', results: [{
    place_id: 'synthetic_' + postcode.replace(/ /g, ''), types: [full ? 'street_address' : 'postal_code'],
    address_components: [{ long_name: postcode, types: ['postal_code'] }, { short_name: 'GB', types: ['country'] }],
    geometry: { location_type: full ? 'ROOFTOP' : 'APPROXIMATE', location: { lat: 52.5, lng: -1.9 } },
}] } });
const httpClient = (full = false) => ({
    get: jest.fn().mockResolvedValueOnce(place('B19 1ES', full)).mockResolvedValueOnce(place('SW1A 1AA', full)),
    post: jest.fn().mockResolvedValue({ data: { routes: [{ distanceMeters: 100, legs: [{ distanceMeters: 100 }] }] } }),
});

describe('Routing quota enforcement before paid HTTP attempts', () => {
    it.each([0, 1, 2])('stops before paid request %i when the remaining quota runs out', async allowed => {
        const http = httpClient(), budget = { consume: jest.fn() };
        for (let index = 0; index < allowed; index++) budget.consume.mockResolvedValueOnce(undefined);
        budget.consume.mockRejectedValue(new ServiceUnavailableException('daily road quotation limit'));
        await expect(new MarketplaceRoadRouting(http, routeConfig, budget).postcodeRoute('B19 1ES', 'SW1A 1AA'))
            .rejects.toThrow('daily road quotation limit');
        expect(http.get).toHaveBeenCalledTimes(Math.min(allowed, 2));
        expect(http.post).not.toHaveBeenCalled();
        expect(budget.consume).toHaveBeenCalledTimes(allowed + 1);
    });
    it('counts two geocodes and one Routes call for successful full-address routing', async () => {
        const http = httpClient(true), budget = { consume: jest.fn().mockResolvedValue(undefined) };
        await new MarketplaceRoadRouting(http, routeConfig, budget).addressRoute('B19 1ES', 'SW1A 1AA',
            address, '20 Example Street SW1A 1AA');
        expect(budget.consume).toHaveBeenCalledTimes(3);
        expect(http.get).toHaveBeenCalledTimes(2); expect(http.post).toHaveBeenCalledTimes(1);
    });
    it('resolves identical endpoints once and counts only the requests actually attempted', async () => {
        const http = httpClient(), budget = { consume: jest.fn().mockResolvedValue(undefined) };
        await new MarketplaceRoadRouting(http, routeConfig, budget).postcodeRoute('B19 1ES', 'B19 1ES');
        expect(budget.consume).toHaveBeenCalledTimes(2); expect(http.get).toHaveBeenCalledTimes(1);
    });
    it('also blocks legacy matrix and inspection geocoding before network access', async () => {
        const http = httpClient(true), budget = { consume: jest.fn().mockRejectedValue(new Error('quota unavailable')) };
        const routing = new MarketplaceRoadRouting(http, { ...routeConfig, routingApi: 'DISTANCE_MATRIX' }, budget);
        await expect(routing.postcodeRoute('B19 1ES', 'SW1A 1AA')).rejects.toThrow('quota unavailable');
        await expect(routing.verifyAddress('B19 1ES', address)).rejects.toThrow('quota unavailable');
        expect(http.get).not.toHaveBeenCalled(); expect(http.post).not.toHaveBeenCalled();
    });
    it('does not refund or retry an attempt when upstream outcome is uncertain', async () => {
        const http = httpClient(), budget = { consume: jest.fn().mockResolvedValue(undefined) };
        http.get.mockReset().mockRejectedValue(new Error('upstream timeout'));
        await expect(new MarketplaceRoadRouting(http, routeConfig, budget).postcodeRoute('B19 1ES', 'SW1A 1AA')).rejects.toThrow();
        expect(budget.consume).toHaveBeenCalledTimes(1); expect(http.get).toHaveBeenCalledTimes(1);
    });
    it('does not consume quota when routing is disabled or inputs are invalid', async () => {
        const http = httpClient(), budget = { consume: jest.fn() };
        await expect(new MarketplaceRoadRouting(http, { ...routeConfig, enabled: false }, budget)
            .postcodeRoute('B19 1ES', 'SW1A 1AA')).rejects.toThrow();
        await expect(new MarketplaceRoadRouting(http, routeConfig, budget).postcodeRoute('B19 1ES', 'invalid')).rejects.toThrow();
        expect(budget.consume).not.toHaveBeenCalled(); expect(http.get).not.toHaveBeenCalled();
    });
    it('catalogue routing fails closed when a standalone host omits the quota provider', async () => {
        const get = jest.spyOn(axios, 'get').mockRejectedValue(new Error('HTTP must not be called'));
        try {
            const config = settings({ GOOGLE_MAPS_API_KEY: 'synthetic-budget-key' });
            const catalogue = new MarketplaceCatalogueService({} as any, config);
            await expect((catalogue as any).routing.postcodeRoute('B19 1ES', 'SW1A 1AA'))
                .rejects.toThrow('temporarily unavailable');
            expect(get).not.toHaveBeenCalled();
        } finally { get.mockRestore(); }
    });
});
