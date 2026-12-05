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

suite('Real Redis atomic matrix element reservations', () => {
    let inspection: Redis;
    const services: MarketplaceRoutingBudgetService[] = [];
    const key = MarketplaceRoutingBudgetService.KEY;
    const service = (daily = 10000, minute = 3000) => {
        const config = { get: (name: string) => ({
            TRADEXCHANGE_ROAD_ROUTING_ENABLED: 'true',
            TRADEXCHANGE_ROUTING_DAILY_REQUEST_LIMIT: String(daily),
            TRADEXCHANGE_ROUTING_MATRIX_ELEMENTS_PER_MINUTE: String(minute),
            REDIS_URL: url,
        }[name]) } as ConfigService;
        const budget = new MarketplaceRoutingBudgetService(config);
        services.push(budget);
        return budget;
    };
    const nowMs = async () => {
        const time = await inspection.time();
        return Number(time[0]) * 1000 + Math.floor(Number(time[1]) / 1000);
    };
    const records = async () => JSON.parse((await inspection.hget(key, 'matrixReservations'))!);
    // Only the test copy replaces Redis TIME; the production API has no clock input.
    // Executing the same Lua in real Redis makes boundary checks deterministic.
    const reserveAt = (time: number, daily: number, minute: number, units: number) => {
        const marker = "local now = redis.call('TIME')";
        const script = MarketplaceRoutingBudgetService.MATRIX_SCRIPT;
        expect(script.split(marker)).toHaveLength(2);
        const clock = "local now = {'" + Math.floor(time / 1000) + "', '" + (time % 1000) * 1000 + "'}";
        return inspection.eval(script.replace(marker, clock), 1, key, String(daily), String(minute), String(units));
    };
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

    it('atomically shares the existing daily count between mixed simultaneous consumers', async () => {
        const budgets = [service(25), service(25)];
        const units = Array.from({ length: 100 }, (_, index) => index % 2 ? 1 : 3);
        const outcomes = await Promise.allSettled(units.map((amount, index) =>
            amount === 1 ? budgets[index % 2].consume() : budgets[index % 2].reserveMatrixElements(amount)));
        const admitted = outcomes.reduce((sum, result, index) => sum + (result.status === 'fulfilled' ? units[index] : 0), 0);
        const matrixAdmitted = outcomes.reduce((sum, result, index) =>
            sum + (result.status === 'fulfilled' && units[index] === 3 ? 3 : 0), 0);
        expect(admitted).toBe(25);
        expect(outcomes.some(result => result.status === 'rejected')).toBe(true);
        expect(await inspection.hget(key, 'count')).toBe('25');
        expect((await records()).reduce((sum: number, record: number[]) => sum + record[1], 0)).toBe(matrixAdmitted);
    });
    it.each(['matrixDay', 'matrixLimit', 'matrixLastMs', 'matrixReservations'])
        ('ordinary consumption rejects orphaned %s rather than resetting the shared daily spend', async field => {
            const budget = service();
            await budget.reserveMatrixElements(10);
            const value = (await inspection.hget(key, field))!;
            await inspection.del(key);
            await inspection.hset(key, field, value);
            await expect(budget.consume()).rejects.toThrow('temporarily unavailable');
            expect(await inspection.hgetall(key)).toEqual({ [field]: value });
        });
    it('admits one complete 1000-element batch across concurrent instances with only 1500 available', async () => {
        const budgets = [service(100000, 1500), service(100000, 1500)];
        const outcomes = await Promise.allSettled(Array.from({ length: 30 }, (_, index) =>
            budgets[index % 2].reserveMatrixElements(1000)));
        expect(outcomes.filter(result => result.status === 'fulfilled')).toHaveLength(1);
        expect(outcomes.filter(result => result.status === 'rejected')).toHaveLength(29);
        expect(await inspection.hget(key, 'count')).toBe('1000');
        expect(await records()).toHaveLength(1);
        await budgets[0].reserveMatrixElements(500);
        await expect(budgets[1].reserveMatrixElements(1)).rejects.toThrow('service is busy');
        expect(await inspection.hget(key, 'count')).toBe('1500');
    });
    it('retains old geocode/route consumption and makes no partial reservation when daily units are insufficient', async () => {
        const budget = service(5);
        await budget.consume(); await budget.consume();
        await expect(budget.reserveMatrixElements(4)).rejects.toThrow('daily road quotation limit');
        expect(await inspection.hget(key, 'count')).toBe('2');
        expect(await records()).toEqual([]);
        await budget.reserveMatrixElements(3);
        const metadata = await inspection.hmget(key, 'matrixDay', 'matrixLimit', 'matrixLastMs', 'matrixReservations');
        await expect(budget.consume()).rejects.toThrow('daily road quotation limit');
        expect(await inspection.hget(key, 'count')).toBe('5');
        expect(await inspection.hmget(key, 'matrixDay', 'matrixLimit', 'matrixLastMs', 'matrixReservations')).toEqual(metadata);
    });
    it('persists both lowered caps even on denial and prevents higher instances from raising either cap', async () => {
        const high = service(10000, 3000);
        await high.reserveMatrixElements(1000);
        await expect(service(900, 500).reserveMatrixElements(1)).rejects.toThrow('daily road quotation limit');
        await expect(high.reserveMatrixElements(1)).rejects.toThrow('daily road quotation limit');
        expect(await inspection.hmget(key, 'count', 'limit', 'matrixLimit')).toEqual(['1000', '900', '500']);
        expect((await records())[0][2]).toBe(500);
    });
    it('retains a lowered minute cap despite denial without consuming daily units', async () => {
        const high = service(10000, 3000);
        await high.reserveMatrixElements(1000);
        await expect(service(10000, 500).reserveMatrixElements(1)).rejects.toThrow('service is busy');
        await expect(high.reserveMatrixElements(1)).rejects.toThrow('service is busy');
        expect(await inspection.hmget(key, 'count', 'matrixLimit')).toEqual(['1000', '500']);
    });
    it('does not grant a double burst at the wall-clock minute boundary', async () => {
        const midnight = Math.floor((await nowMs()) / 86400000) * 86400000;
        const start = midnight + 60 * 60 * 1000 + 59900;
        expect(await reserveAt(start, 10000, 1000, 1000)).toBe(1);
        expect(await reserveAt(start + 200, 10000, 1000, 1)).toBe(-3);
        expect(await reserveAt(start + 59999, 10000, 1000, 1)).toBe(-3);
        expect(await reserveAt(start + 60000, 10000, 1000, 1000)).toBe(1);
        expect(await inspection.hget(key, 'count')).toBe('2000');
        expect(await records()).toEqual([[start + 60000, 1000, 1000]]);
    });
    it('rolls daily units at UTC midnight while retaining previous-day attempts and their lower cap', async () => {
        const midnight = (Math.floor((await nowMs()) / 86400000) + 1) * 86400000;
        expect(await reserveAt(midnight - 100, 1000, 1500, 1000)).toBe(1);
        expect(await reserveAt(midnight + 100, 10000, 3000, 500)).toBe(1);
        expect(await reserveAt(midnight + 101, 10000, 3000, 1)).toBe(-3);
        expect(await inspection.hmget(key, 'count', 'limit', 'matrixLimit')).toEqual(['500', '10000', '3000']);
        // The new day's record must not inherit yesterday's cap forever.
        expect(await reserveAt(midnight + 59900, 10000, 3000, 1000)).toBe(1);
        expect(await reserveAt(midnight + 59901, 10000, 3000, 1000)).toBe(1);
        expect(await inspection.hget(key, 'count')).toBe('2500');
        const retained = await records();
        expect(retained.map((record: number[]) => record[2])).toEqual([3000, 3000, 3000]);
    });
    it('carries a cap lowered on a rejected attempt across midnight until its original attempts expire', async () => {
        const midnight = (Math.floor((await nowMs()) / 86400000) + 1) * 86400000;
        expect(await reserveAt(midnight - 200, 10000, 3000, 1000)).toBe(1);
        expect(await reserveAt(midnight - 100, 10000, 500, 1)).toBe(-3);
        expect(await reserveAt(midnight + 1, 10000, 3000, 1)).toBe(-3);
        expect(await inspection.hget(key, 'count')).toBe('0');
        expect(await reserveAt(midnight + 59800, 10000, 3000, 1000)).toBe(1);
        expect(await records()).toEqual([[midnight + 59800, 1000, 3000]]);
    });
    it('does not reset usage on clock rollback or a future stored day', async () => {
        const time = await nowMs();
        expect(await reserveAt(time, 10000, 3000, 10)).toBe(1);
        const before = await inspection.hgetall(key);
        expect(await reserveAt(time - 1, 10000, 3000, 1)).toBe(-2);
        expect(await reserveAt(time - 86400000, 10000, 3000, 1)).toBe(-2);
        expect(await inspection.hgetall(key)).toEqual(before);
    });
    it('retains the key beyond two full days and uses UTC day rather than TTL to determine spend', async () => {
        const budget = service(2);
        await budget.reserveMatrixElements(2);
        const ttl = await inspection.ttl(key);
        expect(ttl).toBeGreaterThanOrEqual(2 * 86400 - 2);
        expect(ttl).toBeLessThanOrEqual(3 * 86400);
        await inspection.expire(key, 100);
        await expect(budget.reserveMatrixElements(1)).rejects.toThrow('daily road quotation limit');
        expect(await inspection.hget(key, 'count')).toBe('2');
        expect(await inspection.ttl(key)).toBeGreaterThanOrEqual(2 * 86400 - 2);
    });
    it.each([
        'missing matrix field', 'missing daily fields', 'daily count below reservations',
        'future matrix day', 'matrix day beyond daily day', 'future clock', 'wrong clock day', 'zero minute cap',
        'fractional minute cap', 'bad JSON', 'object JSON', 'oversize JSON', 'too many records',
        'bad tuple shape', 'string timestamp', 'zero units', 'fractional units', 'oversize units',
        'bad record cap', 'future record', 'expired retained record', 'unordered records', 'excess total units',
    ])('fails closed without changing corrupted state: %s', async issue => {
        const time = (await nowMs()) - 100;
        const day = Math.floor(time / 86400000);
        const state: Record<string, string> = {
            day: String(day), count: '1', limit: '10000', matrixDay: String(day),
            matrixLimit: '3000', matrixLastMs: String(time), matrixReservations: JSON.stringify([[time, 1, 3000]]),
        };
        const encode = (value: unknown) => { state.matrixReservations = JSON.stringify(value); };
        switch (issue) {
            case 'missing matrix field': delete state.matrixLimit; break;
            case 'missing daily fields': delete state.day; delete state.count; delete state.limit; break;
            case 'daily count below reservations': state.count = '0'; break;
            case 'future matrix day': state.matrixDay = String(day + 1); break;
            case 'matrix day beyond daily day': state.day = String(day - 1); break;
            case 'future clock': state.matrixLastMs = String(time + 600000); break;
            case 'wrong clock day': state.matrixDay = String(day - 1); break;
            case 'zero minute cap': state.matrixLimit = '0'; break;
            case 'fractional minute cap': state.matrixLimit = '1.5'; break;
            case 'bad JSON': state.matrixReservations = '[malformed]'; break;
            case 'object JSON': state.matrixReservations = '{}'; break;
            case 'oversize JSON': state.matrixReservations = '[' + ' '.repeat(200000) + ']'; break;
            case 'too many records': encode(Array.from({ length: 3001 }, () => [time, 1, 3000])); break;
            case 'bad tuple shape': encode([[time, 1, 3000, 0]]); break;
            case 'string timestamp': encode([[String(time), 1, 3000]]); break;
            case 'zero units': encode([[time, 0, 3000]]); break;
            case 'fractional units': encode([[time, 0.5, 3000]]); break;
            case 'oversize units': encode([[time, 1001, 3000]]); break;
            case 'bad record cap': encode([[time, 1, 3001]]); break;
            case 'future record': encode([[time + 1, 1, 3000]]); break;
            case 'expired retained record': encode([[time - 60000, 1, 3000]]); break;
            case 'unordered records': encode([[time, 1, 3000], [time - 1, 1, 3000]]); break;
            case 'excess total units': encode(Array.from({ length: 4 }, () => [time, 1000, 3000])); break;
        }
        await inspection.hset(key, state);
        await expect(service().reserveMatrixElements(1)).rejects.toThrow('temporarily unavailable');
        expect(await inspection.hgetall(key)).toEqual(state);
    });
    it('rejects a wrong Redis key type without changing it or disclosing details', async () => {
        await inspection.set(key, 'corrupt');
        await expect(service().reserveMatrixElements(1)).rejects.toThrow(
            'Automatic road quotations are temporarily unavailable. No booking or payment has been made.');
        expect(await inspection.get(key)).toBe('corrupt');
    });
    it.each([['0', '3000', '1'], ['10000', '3001', '1'], ['10000', '3000', '1001']])
        ('validates limits inside Lua too (%s/%s/%s)', async (daily, minute, units) => {
            expect(await inspection.eval(MarketplaceRoutingBudgetService.MATRIX_SCRIPT, 1, key, daily, minute, units)).toBe(-2);
            expect(await inspection.exists(key)).toBe(0);
        });
});
