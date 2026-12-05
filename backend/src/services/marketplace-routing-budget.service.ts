import { Injectable, OnModuleDestroy, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Redis } from 'ioredis';

const UNAVAILABLE = 'Automatic road quotations are temporarily unavailable. No booking or payment has been made.';
const EXHAUSTED = 'The daily road quotation limit has been reached. Please try again later. No booking or payment has been made.';

/** Counts potentially billable attempts, not money. One shared UTC-day counter
 * covers geocoding and both routing APIs across every marketplace instance.
 * Production Redis must retain this key across restarts and use no-eviction;
 * clearing/evicting Redis would erase usage. Provider quotas remain required.
 */
@Injectable()
export class MarketplaceRoutingBudgetService implements OnModuleDestroy {
    private readonly redis: Redis | null;
    private readonly dailyLimit: number | null;
    private connecting?: Promise<void>;
    static readonly KEY = 'carmazium:tradexchange:routing-budget:v1';
    static readonly SCRIPT = `
        local configured = tonumber(ARGV[1])
        if not configured or configured < 1 or configured > 1000000 or configured ~= math.floor(configured) then return -2 end
        local now = redis.call('TIME')
        local day = math.floor(tonumber(now[1]) / 86400)
        local saved = redis.call('HMGET', KEYS[1], 'day', 'count', 'limit')
        local count = 0
        local limit = configured
        if saved[1] or saved[2] or saved[3] then
            local priorDay = tonumber(saved[1])
            local priorCount = tonumber(saved[2])
            local priorLimit = tonumber(saved[3])
            if not priorDay or not priorCount or not priorLimit
                or priorDay < 0 or priorDay ~= math.floor(priorDay)
                or priorCount < 0 or priorCount ~= math.floor(priorCount)
                or priorLimit < 1 or priorLimit > 1000000 or priorLimit ~= math.floor(priorLimit)
                or priorCount > 1000000 or priorDay > day then return -2 end
            if priorDay == day then
                count = priorCount
                limit = math.min(configured, priorLimit)
            end
        end
        -- Persist a lowered limit even when the day's budget is exhausted.
        redis.call('HSET', KEYS[1], 'day', day, 'count', count, 'limit', limit)
        -- Rollover uses the saved UTC day, never the TTL. Retain two full days
        -- after the current day so midnight/expiry races cannot reset usage.
        redis.call('EXPIREAT', KEYS[1], (day + 3) * 86400)
        if count >= limit then return 0 end
        redis.call('HINCRBY', KEYS[1], 'count', 1)
        return 1
    `;

    constructor(config: ConfigService) {
        const rawLimit = config.get<string>('TRADEXCHANGE_ROUTING_DAILY_REQUEST_LIMIT');
        const parsed = typeof rawLimit === 'string' && /^[1-9]\d{0,6}$/.test(rawLimit) ? Number(rawLimit) : NaN;
        this.dailyLimit = Number.isSafeInteger(parsed) && parsed <= 1_000_000 ? parsed : null;
        const rawUrl = config.get<string>('REDIS_URL');
        let validUrl = false;
        try {
            const url = typeof rawUrl === 'string' ? new URL(rawUrl) : null;
            validUrl = !!url && ['redis:', 'rediss:'].includes(url.protocol) && !!url.hostname && !url.search && !url.hash &&
                (url.pathname === '' || url.pathname === '/' || /^\/(?:0|[1-9]\d{0,4})$/.test(url.pathname));
        } catch { /* Invalid configuration stays unavailable; never log secrets. */ }
        this.redis = config.get('TRADEXCHANGE_ROAD_ROUTING_ENABLED') === 'true' && this.dailyLimit !== null && validUrl
            ? new Redis(rawUrl!, {
                lazyConnect: true, enableOfflineQueue: false, maxRetriesPerRequest: 0,
                connectTimeout: 2000, commandTimeout: 2000, retryStrategy: () => null,
            }) : null;
        // ioredis otherwise emits an unhandled error that can include connection details.
        this.redis?.on('error', () => undefined);
    }

    async consume(): Promise<void> {
        if (!this.redis || this.dailyLimit === null) throw new ServiceUnavailableException(UNAVAILABLE);
        let result: unknown;
        try {
            if (this.redis.status !== 'ready') {
                if (!this.connecting) {
                    this.connecting = this.redis.connect().then(() => undefined).finally(() => { this.connecting = undefined; });
                }
                await this.connecting;
            }
            result = await this.redis.eval(MarketplaceRoutingBudgetService.SCRIPT, 1,
                MarketplaceRoutingBudgetService.KEY, String(this.dailyLimit));
        } catch {
            // No local fallback and no retry: the server may already have counted
            // an uncertain request. Never disclose Redis URL or upstream errors.
            throw new ServiceUnavailableException(UNAVAILABLE);
        }
        if (result === 0) throw new ServiceUnavailableException(EXHAUSTED);
        if (result !== 1) throw new ServiceUnavailableException(UNAVAILABLE);
    }

    onModuleDestroy(): void {
        this.redis?.disconnect();
    }
}
