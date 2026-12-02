import { calculateMarketplacePrice, createQuotationSnapshot, assertQuotationCurrent, MILLIMETRES_PER_MILE, PricingRule, PriceContext } from './marketplace-pricing';
import { MAX_MONEY_PENCE, splitMarketplaceGross } from './marketplace-money';

const rule = (changes: Partial<PricingRule> = {}): PricingRule => ({
    version: 'provider-price-1', model: { kind: 'MILEAGE', pencePerMile: 125 },
    billableLegs: ['COLLECTION_TO_DESTINATION'], basePence: 0, minimumPence: 5000,
    discountTiming: 'AFTER_MINIMUM', charges: [], discounts: [], tax: { mode: 'NONE' }, ...changes,
});
const journey = (miles: number, changes: Partial<PriceContext> = {}): PriceContext => ({
    routeLegs: [{ leg: 'COLLECTION_TO_DESTINATION', distanceMillimetres: miles * MILLIMETRES_PER_MILE }],
    chargeIds: [], discountIds: [], ...changes,
});

describe('Trade Exchange provider pricing', () => {
    it.each([[0, 5000], [2, 5000], [40, 5000], [10, 5000], [25, 5000], [50, 6250], [100, 12500], [200, 25000]])(
        'charges %s miles at the director-specified £1.25/mile / £50 minimum correctly', (miles, total) => {
            expect(calculateMarketplacePrice(rule(), journey(miles)).grossPence).toBe(total);
        },
    );
    it.each([[0, 5000], [2, 5250], [10, 6250], [25, 8125], [40, 10000], [50, 11250], [100, 17500]])('adds the separately configured £50 call-out at %s miles without double-counting the minimum', (miles, grossPence) => {
        const price = calculateMarketplacePrice(rule({ basePence: 5000 }), journey(miles));
        expect(price.grossPence).toBe(grossPence);
        expect(price.minimumAdjustmentPence).toBe(0);
        expect(price.platformFeePence + price.contractorPence).toBe(grossPence);
    });
    it('keeps the customer route separate from billable travel with no double counted legs', () => {
        const quote = calculateMarketplacePrice(rule({ billableLegs: ['BASE_TO_COLLECTION', 'COLLECTION_TO_DESTINATION', 'DESTINATION_TO_BASE'] }), journey(50, {
            routeLegs: [
                { leg: 'BASE_TO_COLLECTION', distanceMillimetres: 10 * MILLIMETRES_PER_MILE },
                { leg: 'COLLECTION_TO_DESTINATION', distanceMillimetres: 50 * MILLIMETRES_PER_MILE },
                { leg: 'DESTINATION_TO_BASE', distanceMillimetres: 40 * MILLIMETRES_PER_MILE },
            ],
        }));
        expect(quote).toMatchObject({ routeMillimetres: 50 * MILLIMETRES_PER_MILE, billableMillimetres: 100 * MILLIMETRES_PER_MILE, grossPence: 12500 });
    });
    it('supports incremental tiers and whole-journey bands as distinct pricing methods', () => {
        const tiers = [{ upToMiles: 50, pencePerMile: 200 }, { upToMiles: null, pencePerMile: 100 }];
        expect(calculateMarketplacePrice(rule({ model: { kind: 'TIERED_MILEAGE', tiers } }), journey(100)).grossPence).toBe(15000);
        expect(calculateMarketplacePrice(rule({ model: { kind: 'BANDED_MILEAGE', bands: tiers } }), journey(100)).grossPence).toBe(10000);
        expect(calculateMarketplacePrice(rule({ model: { kind: 'BANDED_MILEAGE', bands: tiers } }), journey(50)).grossPence).toBe(10000);
    });
    it('rounds exact fractional-mile and hourly prices half up', () => {
        expect(calculateMarketplacePrice(rule({ minimumPence: 0, model: { kind: 'MILEAGE', pencePerMile: 1 } }), journey(0.5)).grossPence).toBe(1);
        expect(calculateMarketplacePrice(rule({ billableLegs: [], minimumPence: 0, model: { kind: 'HOURLY', pencePerHour: 1001 } }), journey(0, { durationMinutes: 30 })).grossPence).toBe(501);
    });
    it('allows inspection packages without a destination or route', () => {
        const quote = calculateMarketplacePrice(rule({ billableLegs: [], model: { kind: 'FIXED', pricePence: 15000 } }), { routeLegs: [], chargeIds: [], discountIds: [] });
        expect(quote).toMatchObject({ routeMillimetres: null, billableMillimetres: 0, grossPence: 15000 });
    });
    it('applies inside and outside minimum supplements explicitly', () => {
        const charges = [
            { id: 'callout', label: 'Emergency call-out', amountPence: 1000, minimumIncludes: true },
            { id: 'nonrunner', label: 'Non-running vehicle', amountPence: 2000, minimumIncludes: false },
        ];
        expect(calculateMarketplacePrice(rule({ charges }), journey(10, { chargeIds: ['callout', 'nonrunner'] })))
            .toMatchObject({ servicePence: 1250, minimumAdjustmentPence: 2750, grossPence: 7000 });
    });
    it('distinguishes discounts applied before or after the minimum', () => {
        const discounts = [{ id: 'return', label: 'Return journey discount', kind: 'PERCENT' as const, basisPoints: 1000 }];
        expect(calculateMarketplacePrice(rule({ discounts }), journey(10, { discountIds: ['return'] })).grossPence).toBe(4500);
        expect(calculateMarketplacePrice(rule({ discounts, discountTiming: 'BEFORE_MINIMUM' }), journey(10, { discountIds: ['return'] })).grossPence).toBe(5000);
    });
    it('adds or extracts explicitly configured provider VAT without reducing the 91% gross allocation', () => {
        const fixed = { kind: 'FIXED' as const, pricePence: 20000 };
        const exclusive = calculateMarketplacePrice(rule({ model: fixed, billableLegs: [], tax: { mode: 'EXCLUSIVE', basisPoints: 2000 } }), journey(0));
        expect(exclusive).toMatchObject({ grossPence: 24000, netPence: 20000, taxPence: 4000, platformFeePence: 2160, contractorPence: 21840 });
        const inclusive = calculateMarketplacePrice(rule({ model: { ...fixed, pricePence: 24000 }, billableLegs: [], tax: { mode: 'INCLUSIVE', basisPoints: 2000 } }), journey(0));
        expect(inclusive).toMatchObject({ grossPence: 24000, netPence: 20000, taxPence: 4000, platformFeePence: 2160, contractorPence: 21840 });
    });
    it.each([-1, 0.1, NaN, Infinity, MAX_MONEY_PENCE + 1])('rejects invalid money %s', pricePence => {
        expect(() => calculateMarketplacePrice(rule({ model: { kind: 'FIXED', pricePence }, billableLegs: [] }), journey(0))).toThrow();
    });
    it.each([-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER])('rejects invalid road distance %s', distanceMillimetres => {
        expect(() => calculateMarketplacePrice(rule(), journey(0, { routeLegs: [{ leg: 'COLLECTION_TO_DESTINATION', distanceMillimetres }] }))).toThrow();
    });
    it('rejects missing or duplicated routing rather than inventing chargeable miles', () => {
        expect(() => calculateMarketplacePrice(rule(), journey(0, { routeLegs: [] }))).toThrow('Verified road distance missing');
        expect(() => calculateMarketplacePrice(rule(), journey(0, { routeLegs: [...journey(1).routeLegs, ...journey(1).routeLegs] }))).toThrow('duplicate');
        expect(() => calculateMarketplacePrice(rule({ billableLegs: ['COLLECTION_TO_DESTINATION', 'COLLECTION_TO_DESTINATION'] }), journey(1))).toThrow('duplicate');
    });
    it('rejects unsupported models, incomplete bands and unordered tiers', () => {
        expect(() => calculateMarketplacePrice(rule({ model: { kind: 'UNKNOWN' } as any }), journey(1))).toThrow();
        expect(() => calculateMarketplacePrice(rule({ model: { kind: 'TIERED_MILEAGE', tiers: [{ upToMiles: 10, pencePerMile: 100 }] } }), journey(1))).toThrow();
        expect(() => calculateMarketplacePrice(rule({ model: { kind: 'TIERED_MILEAGE', tiers: [{ upToMiles: 20, pencePerMile: 100 }, { upToMiles: 10, pencePerMile: 100 }, { upToMiles: null, pencePerMile: 100 }] } }), journey(1))).toThrow();
    });
    it('rejects invented, repeated and excessive discounts and charge selection', () => {
        expect(() => calculateMarketplacePrice(rule(), journey(1, { chargeIds: ['invented'] }))).toThrow();
        expect(() => calculateMarketplacePrice(rule(), journey(1, { discountIds: ['x', 'x'] }))).toThrow();
        const discount = { id: 'x', label: 'Offer', kind: 'FIXED' as const, amountPence: 5001 };
        expect(() => calculateMarketplacePrice(rule({ discounts: [discount] }), journey(1, { discountIds: ['x'] }))).toThrow('exceed');
        expect(() => calculateMarketplacePrice(rule({ discounts: [discount, discount] }), journey(1))).toThrow('duplicate');
    });
    it('fails on arithmetic overflow instead of truncating a payable amount', () => {
        expect(() => calculateMarketplacePrice(rule({ model: { kind: 'FIXED', pricePence: MAX_MONEY_PENCE }, billableLegs: [], basePence: 1 }), journey(0))).toThrow();
    });
});

describe('Exact commission allocation', () => {
    it('gives the provider £182 from £200 and conserves every penny across boundary amounts', () => {
        expect(splitMarketplaceGross(20000)).toEqual({ platformFeePence: 1800, contractorPence: 18200 });
        for (const gross of [...Array.from({ length: 10001 }, (_, i) => i), MAX_MONEY_PENCE]) {
            const split = splitMarketplaceGross(gross);
            expect(split.platformFeePence + split.contractorPence).toBe(gross);
            expect(split.platformFeePence).toBe(Number((BigInt(gross) * 9n + 50n) / 100n));
        }
    });
});

describe('Immutable quotation snapshots', () => {
    const input = () => ({ id: 'quote-1', businessUserId: 'existing-user', capabilityId: 'existing-capability', serviceCategory: 'delivery',
        createdAt: new Date('2026-12-02T12:00:00Z'), expiresAt: new Date('2026-12-02T12:15:00Z'), rule: rule(), context: journey(100) });
    it('retains the accepted price and rule after provider changes and serialises without BigInt', () => {
        const data = input(), snapshot = createQuotationSnapshot(data);
        data.rule.basePence = 10000;
        data.context.routeLegs[0].distanceMillimetres = 0;
        expect(snapshot.price.grossPence).toBe(12500);
        expect(snapshot.rule.basePence).toBe(0);
        expect(Object.isFrozen(snapshot.rule.model)).toBe(true);
        expect(JSON.parse(JSON.stringify(snapshot)).price.grossPence).toBe(12500);
    });
    it('rejects expired, future and invalid quotation intervals including the exact expiry', () => {
        const snapshot = createQuotationSnapshot(input());
        expect(() => assertQuotationCurrent(snapshot, new Date('2026-12-02T12:14:59Z'))).not.toThrow();
        for (const time of ['2026-12-02T12:15:00Z', '2026-12-02T11:59:59Z', 'invalid']) {
            expect(() => assertQuotationCurrent(snapshot, new Date(time))).toThrow();
        }
        expect(() => createQuotationSnapshot({ ...input(), expiresAt: new Date('2026-12-02T12:00:00Z') })).toThrow();
        expect(() => createQuotationSnapshot({ ...input(), expiresAt: new Date('2026-12-04T12:00:00Z') })).toThrow();
    });
});
