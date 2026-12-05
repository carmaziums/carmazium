import { ConfigService } from '@nestjs/config';
import { Redis } from 'ioredis';
import { MarketplaceRoutingBudgetService } from './marketplace-routing-budget.service';

// This suite needs a separately started ephemeral Redis service, never a user's
// configured REDIS_URL. It removes only the fixed quota key in disposable DB 15.
const enabled = process.env.TRADE_ROUTING_REDIS_TEST === '1';
const url = process.env.TRADE_ROUTING_REDIS_URL;
if (enabled && url !== 'redis://127.0.0.1:16379/15') {
    throw new Error('Routing Redis acceptance requires the disposable localhost:16379 database 15.');
}
const suite = enabled ? describe : describe.skip;

suite('Real Redis marketplace routing quota', () => {
    let inspection: Redis;
    const services: MarketplaceRoutingBudgetService[] = [];
    const key = MarketplaceRoutingBudgetService.KEY;
    const service = (limit: number) => {
        const config = { get: (name: string) => ({
            TRADEXCHANGE_ROAD_ROUTING_ENABLED: 'true',
            TRADEXCHANGE_ROUTING_DAILY_REQUEST_LIMIT: String(limit),
            REDIS_URL: url,
        }[name]) } as ConfigService;
        const result = new MarketplaceRoutingBudgetService(config);
        services.push(result);
        return result;
    };
    const day = async () => Math.floor(Number((await inspection.time())[0]) / 86400);
    beforeAll(async () => {
        inspection = new Redis(url!, { lazyConnect: true, connectTimeout: 2000, commandTimeout: 2000,
            enableOfflineQueue: false, maxRetriesPerRequest: 0, retryStrategy: () => null });
        inspection.on('error', () => undefined);
        await inspection.connect();
        expect(await inspection.ping()).toBe('PONG');
    });
    beforeEach(async () => { await inspection.del(key); });
    afterEach(async () => {
        for (const budget of services.splice(0)) budget.onModuleDestroy();
        await inspection.del(key);
    });
    afterAll(() => inspection?.disconnect());

    it('admits exactly the global limit across simultaneous instances', async () => {
        const first = service(7), second = service(7);
        const outcomes = await Promise.allSettled(Array.from({ length: 100 }, (_, index) =>
            (index % 2 ? first : second).consume()));
        expect(outcomes.filter(result => result.status === 'fulfilled')).toHaveLength(7);
        expect(outcomes.filter(result => result.status === 'rejected')).toHaveLength(93);
        const persisted = await inspection.hgetall(key);
        expect(persisted).toEqual({ day: String(await day()), count: '7', limit: '7' });
    });

    it('does not reset usage or raise the cap when configuration changes during the UTC day', async () => {
        const first = service(10);
        for (let index = 0; index < 4; index++) await first.consume();
        await expect(service(3).consume()).rejects.toThrow('daily road quotation limit');
        await expect(first.consume()).rejects.toThrow('daily road quotation limit');
        expect(await inspection.hgetall(key)).toEqual({ day: String(await day()), count: '4', limit: '3' });
    });

    it('rolls over a stored previous UTC day and retains the key beyond midnight', async () => {
        const currentDay = await day();
        await inspection.hset(key, { day: String(currentDay - 1), count: '100', limit: '100' });
        await service(5).consume();
        expect(await inspection.hgetall(key)).toEqual({ day: String(currentDay), count: '1', limit: '5' });
        const ttl = await inspection.ttl(key);
        expect(ttl).toBeGreaterThanOrEqual(2 * 86400 - 2);
        expect(ttl).toBeLessThanOrEqual(3 * 86400);
    });

    it('never resets the counter when the stored clock is ahead', async () => {
        await inspection.hset(key, { day: String((await day()) + 1), count: '2', limit: '5' });
        await expect(service(5).consume()).rejects.toThrow('temporarily unavailable');
        expect(await inspection.hget(key, 'count')).toBe('2');
    });

    it.each([
        { count: '1', limit: '5' },
        { day: 'invalid', count: '1', limit: '5' },
        { day: '1', count: '-1', limit: '5' },
        { day: '1', count: '1.5', limit: '5' },
        { day: '1', count: '1', limit: '0' },
    ])('rejects malformed retained quota state %# without granting a request', async state => {
        await inspection.hset(key, state);
        await expect(service(5).consume()).rejects.toThrow('temporarily unavailable');
        expect(await inspection.hgetall(key)).toEqual(state);
    });

    it('rejects a key of the wrong type without exposing Redis details', async () => {
        await inspection.set(key, 'corrupt');
        await expect(service(5).consume()).rejects.toThrow(
            'Automatic road quotations are temporarily unavailable. No booking or payment has been made.');
        expect(await inspection.get(key)).toBe('corrupt');
    });
});
