import { Injectable, OnModuleDestroy, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Redis } from 'ioredis';

const UNAVAILABLE = 'Automatic road quotations are temporarily unavailable. No booking or payment has been made.';
const EXHAUSTED = 'The daily road quotation limit has been reached. Please try again later. No booking or payment has been made.';
const MATRIX_EXHAUSTED = 'The road quotation service is busy. Please try again later. No booking or payment has been made.';

/** Counts potentially billable attempts, not money. One shared UTC-day counter
 * covers geocoding and both routing APIs across every marketplace instance.
 * A geocode/ordinary route is one unit; each matrix element is one unit.
 * The matrix rolling-minute record contains quota metadata only, never locations.
 * Production Redis must retain this key across restarts and use no-eviction;
 * clearing/evicting Redis would erase usage. Provider quotas remain required.
 */
@Injectable()
export class MarketplaceRoutingBudgetService implements OnModuleDestroy {
    private readonly redis: Redis | null;
    private readonly dailyLimit: number | null;
    private readonly matrixMinuteLimit: number | null;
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
        elseif redis.call('HEXISTS', KEYS[1], 'matrixDay') == 1
            or redis.call('HEXISTS', KEYS[1], 'matrixLimit') == 1
            or redis.call('HEXISTS', KEYS[1], 'matrixLastMs') == 1
            or redis.call('HEXISTS', KEYS[1], 'matrixReservations') == 1 then
            -- Matrix spend cannot exist without its shared daily counter.
            -- Treat partial deletion as corruption, never as a fresh budget.
            return -2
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

    static readonly MATRIX_SCRIPT = `
        local configured = tonumber(ARGV[1])
        local configuredMinute = tonumber(ARGV[2])
        local units = tonumber(ARGV[3])
        local function integer(value, lower, upper)
            return type(value) == 'number' and value >= lower and value <= upper and value == math.floor(value)
        end
        if not integer(configured, 1, 1000000) or not integer(configuredMinute, 1, 3000)
            or not integer(units, 1, 1000) then return -2 end
        local now = redis.call('TIME')
        local nowMs = tonumber(now[1]) * 1000 + math.floor(tonumber(now[2]) / 1000)
        local day = math.floor(tonumber(now[1]) / 86400)
        local saved = redis.call('HMGET', KEYS[1], 'day', 'count', 'limit')
        local count = 0
        local limit = configured
        if saved[1] or saved[2] or saved[3] then
            local priorDay, priorCount, priorLimit = tonumber(saved[1]), tonumber(saved[2]), tonumber(saved[3])
            if not integer(priorDay, 0, day) or not integer(priorCount, 0, 1000000)
                or not integer(priorLimit, 1, 1000000) then return -2 end
            if priorDay == day then count = priorCount; limit = math.min(configured, priorLimit) end
        end
        local window = redis.call('HMGET', KEYS[1], 'matrixDay', 'matrixLimit', 'matrixLastMs', 'matrixReservations')
        local dayMinuteLimit = configuredMinute
        local minuteLimit = configuredMinute
        local retained = {}
        local used = 0
        if window[1] or window[2] or window[3] or window[4] then
            local priorDay, priorLimit, priorMs = tonumber(window[1]), tonumber(window[2]), tonumber(window[3])
            local raw = window[4]
            if not saved[1] or not saved[2] or not saved[3] or not priorDay
                or priorDay > tonumber(saved[1]) then return -2 end
            if not integer(priorDay, 0, day) or not integer(priorLimit, 1, 3000)
                or not integer(priorMs, 0, nowMs) or math.floor(priorMs / 86400000) ~= priorDay
                or type(raw) ~= 'string' or #raw > 200000
                or not string.match(raw, '^%[') or not string.match(raw, '%]$') then return -2 end
            local ok, records = pcall(cjson.decode, raw)
            if not ok or type(records) ~= 'table' or #records > 3000 then return -2 end
            local keys = 0
            for index, _ in pairs(records) do
                if not integer(index, 1, #records) then return -2 end
                keys = keys + 1
            end
            if keys ~= #records then return -2 end
            if priorDay == day then dayMinuteLimit = math.min(configuredMinute, priorLimit) end
            minuteLimit = dayMinuteLimit
            local previousMs = -1
            local storedUnits = 0
            local savedDayUnits = 0
            for _, record in ipairs(records) do
                if type(record) ~= 'table' or #record ~= 3 then return -2 end
                local recordKeys = 0
                for index, _ in pairs(record) do
                    if not integer(index, 1, 3) then return -2 end
                    recordKeys = recordKeys + 1
                end
                if recordKeys ~= 3 or not integer(record[1], 0, priorMs)
                    or record[1] <= priorMs - 60000 or record[1] < previousMs or not integer(record[2], 1, 1000)
                    or not integer(record[3], 1, 3000) then return -2 end
                previousMs = record[1]
                storedUnits = storedUnits + record[2]
                if storedUnits > 3000 then return -2 end
                if math.floor(record[1] / 86400000) == tonumber(saved[1]) then
                    savedDayUnits = savedDayUnits + record[2]
                end
                if record[1] > nowMs - 60000 then
                    -- A cap lowered on a denial also constrains these original
                    -- attempts across midnight, without extending their timestamps.
                    record[3] = math.min(record[3], priorLimit, dayMinuteLimit)
                    table.insert(retained, record)
                    used = used + record[2]
                    -- Keep a previous UTC day's lower cap until those attempts age out.
                    minuteLimit = math.min(minuteLimit, record[3])
                end
            end
            if savedDayUnits > tonumber(saved[2]) then return -2 end
        end
        local outcome = 1
        if count + units > limit then outcome = 0
        elseif used + units > minuteLimit then outcome = -3 end
        if outcome == 1 then
            count = count + units
            -- Store this day's cap, not a carried earlier-day cap: the latter
            -- must expire with its original attempts rather than propagate forever.
            table.insert(retained, {nowMs, units, dayMinuteLimit})
        end
        local encoded = #retained == 0 and '[]' or cjson.encode(retained)
        -- One atomic hash write reserves both budgets or neither. Denials retain
        -- lowered caps and prune only elapsed attempts; daily usage is unchanged.
        redis.call('HSET', KEYS[1], 'day', day, 'count', count, 'limit', limit,
            'matrixDay', day, 'matrixLimit', dayMinuteLimit, 'matrixLastMs', nowMs, 'matrixReservations', encoded)
        redis.call('EXPIREAT', KEYS[1], (day + 3) * 86400)
        return outcome
    `;

    constructor(config: ConfigService) {
        const rawMinute = config.get<string>('TRADEXCHANGE_ROUTING_MATRIX_ELEMENTS_PER_MINUTE');
        const parsedMinute = typeof rawMinute === 'string' && /^[1-9]\d{0,3}$/.test(rawMinute) ? Number(rawMinute) : NaN;
        this.matrixMinuteLimit = Number.isSafeInteger(parsedMinute) && parsedMinute <= 3000 ? parsedMinute : null;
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


    /** Local validation only. Publication/preflight must not spend quota or open Redis. */
    assertMatrixConfigured(): void {
        if (!this.redis || this.dailyLimit === null || this.matrixMinuteLimit === null) {
            throw new ServiceUnavailableException(UNAVAILABLE);
        }
    }

    /** Reserve the entire directed matrix once before either outbound matrix call.
     * Each potentially billable element is one daily unit and one rolling-minute unit.
     * Reservations are never refunded or retried after an uncertain Redis response. */
    async reserveMatrixElements(units: number): Promise<void> {
        this.assertMatrixConfigured();
        if (!Number.isSafeInteger(units) || units < 1 || units > 1000) {
            throw new ServiceUnavailableException(UNAVAILABLE);
        }
        let result: unknown;
        try {
            if (this.redis!.status !== 'ready') {
                if (!this.connecting) {
                    this.connecting = this.redis!.connect().then(() => undefined).finally(() => { this.connecting = undefined; });
                }
                await this.connecting;
            }
            result = await this.redis!.eval(MarketplaceRoutingBudgetService.MATRIX_SCRIPT, 1,
                MarketplaceRoutingBudgetService.KEY, String(this.dailyLimit), String(this.matrixMinuteLimit), String(units));
        } catch {
            throw new ServiceUnavailableException(UNAVAILABLE);
        }
        if (result === 0) throw new ServiceUnavailableException(EXHAUSTED);
        if (result === -3) throw new ServiceUnavailableException(MATRIX_EXHAUSTED);
        if (result !== 1) throw new ServiceUnavailableException(UNAVAILABLE);
    }

    onModuleDestroy(): void {
        this.redis?.disconnect();
    }
}
