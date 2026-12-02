import { moneyPence, roundRatio, splitMarketplaceGross, unsignedInteger } from './marketplace-money';

/** Road providers return metres; store millimetres to represent whole miles exactly. */
export const MILLIMETRES_PER_MILE = 1_609_344;
export type RouteLeg = 'BASE_TO_COLLECTION' | 'COLLECTION_TO_DESTINATION' | 'DESTINATION_TO_BASE';
export type TransportCategory = 'delivery' | 'collection' | 'recovery';
type Tier = { upToMiles: number | null; pencePerMile: number };
export type PriceModel =
    | { kind: 'FIXED'; pricePence: number }
    | { kind: 'HOURLY'; pencePerHour: number }
    | { kind: 'MILEAGE'; pencePerMile: number }
    | { kind: 'TIERED_MILEAGE'; tiers: Tier[] }
    | { kind: 'BANDED_MILEAGE'; bands: Tier[] };
export type Charge = { id: string; label: string; amountPence: number; minimumIncludes: boolean };
export type Discount = { id: string; label: string } & (
    { kind: 'FIXED'; amountPence: number } | { kind: 'PERCENT'; basisPoints: number }
);
export type Tax = { mode: 'NONE' } | { mode: 'INCLUSIVE' | 'EXCLUSIVE'; basisPoints: number };
export interface PricingRule {
    version: string;
    model: PriceModel;
    billableLegs: RouteLeg[];
    basePence: number;
    minimumPence: number;
    /** Explicit order; discounts may reduce a minimum only when AFTER_MINIMUM is chosen. */
    discountTiming: 'BEFORE_MINIMUM' | 'AFTER_MINIMUM';
    charges: Charge[];
    discounts: Discount[];
    tax: Tax;
}
export interface PriceContext {
    /** Server-derived routes only. Each leg occurs once; never accept client mileage. */
    routeLegs: { leg: RouteLeg; distanceMillimetres: number }[];
    durationMinutes?: number;
    /** Server determines applicable configured charges/discounts from service details. */
    chargeIds: string[];
    discountIds: string[];
}
const LEG_NAMES: RouteLeg[] = ['BASE_TO_COLLECTION', 'COLLECTION_TO_DESTINATION', 'DESTINATION_TO_BASE'];
const MAX_DISTANCE_MM = 100_000_000_000;
const MAX_ITEMS = 100;

function label(value: string, name: string) {
    if (typeof value !== 'string' || !value.trim() || value.length > 200) throw new Error(`Invalid ${name}.`);
}
function unique(values: string[], name: string) {
    if (!Array.isArray(values) || values.length > MAX_ITEMS || new Set(values).size !== values.length) {
        throw new Error(`Invalid or duplicate ${name}.`);
    }
    values.forEach(value => label(value, name));
}
function add(a: number, b: number): number { return moneyPence(a + b); }
function validateTiers(tiers: Tier[]) {
    if (!Array.isArray(tiers) || tiers.length < 1 || tiers.length > MAX_ITEMS) throw new Error('Invalid mileage bands.');
    let previous = 0;
    tiers.forEach((tier, index) => {
        moneyPence(tier.pencePerMile, 'Mileage rate');
        if (tier.upToMiles === null) {
            if (index !== tiers.length - 1) throw new Error('Only the last mileage band may be unbounded.');
        } else {
            unsignedInteger(tier.upToMiles, 'Band upper miles', 50_000);
            if (tier.upToMiles <= previous) throw new Error('Mileage bands must be strictly increasing.');
            previous = tier.upToMiles;
        }
    });
    if (tiers[tiers.length - 1].upToMiles !== null) throw new Error('The last mileage band must cover longer journeys.');
}

export function validatePricingRule(rule: PricingRule): void {
    label(rule.version, 'pricing version');
    moneyPence(rule.basePence, 'Base charge');
    moneyPence(rule.minimumPence, 'Minimum charge');
    if (!['BEFORE_MINIMUM', 'AFTER_MINIMUM'].includes(rule.discountTiming)) throw new Error('Invalid discount timing.');
    unique(rule.billableLegs, 'billable legs');
    if (rule.billableLegs.some(leg => !LEG_NAMES.includes(leg))) throw new Error('Unsupported billable leg.');
    switch (rule.model.kind) {
        case 'FIXED': moneyPence(rule.model.pricePence, 'Fixed price'); break;
        case 'HOURLY': moneyPence(rule.model.pencePerHour, 'Hourly price'); break;
        case 'MILEAGE': moneyPence(rule.model.pencePerMile, 'Mileage price'); break;
        case 'TIERED_MILEAGE': validateTiers(rule.model.tiers); break;
        case 'BANDED_MILEAGE': validateTiers(rule.model.bands); break;
        default: throw new Error('Unsupported pricing model.');
    }
    const mileage = ['MILEAGE', 'TIERED_MILEAGE', 'BANDED_MILEAGE'].includes(rule.model.kind);
    if (mileage !== (rule.billableLegs.length > 0)) throw new Error('Billable legs are required only for mileage pricing.');
    unique(rule.charges.map(c => c.id), 'charge IDs');
    unique(rule.discounts.map(d => d.id), 'discount IDs');
    rule.charges.forEach(c => {
        label(c.label, 'charge label'); moneyPence(c.amountPence, 'Supplement');
        if (typeof c.minimumIncludes !== 'boolean') throw new Error('Minimum treatment is required for each supplement.');
    });
    rule.discounts.forEach(d => {
        label(d.label, 'discount label');
        if (d.kind === 'FIXED') moneyPence(d.amountPence, 'Discount');
        else if (d.kind === 'PERCENT') unsignedInteger(d.basisPoints, 'Discount basis points', 10_000);
        else throw new Error('Unsupported discount.');
    });
    if (rule.tax.mode === 'INCLUSIVE' || rule.tax.mode === 'EXCLUSIVE') {
        unsignedInteger(rule.tax.basisPoints, 'Tax basis points', 10_000);
    } else if (rule.tax.mode !== 'NONE') throw new Error('Explicit tax treatment is required.');
}

/** Pure domain calculation. No HTTP endpoint, routing call, payment, or persistence side effects. */
export function calculateMarketplacePrice(rule: PricingRule, context: PriceContext) {
    validatePricingRule(rule);
    unique(context.routeLegs.map(r => r.leg), 'route legs');
    unique(context.chargeIds, 'selected charges');
    unique(context.discountIds, 'selected discounts');
    for (const route of context.routeLegs) {
        if (!LEG_NAMES.includes(route.leg)) throw new Error('Unsupported route leg.');
        unsignedInteger(route.distanceMillimetres, 'Road distance', MAX_DISTANCE_MM);
    }
    if (context.chargeIds.some(id => !rule.charges.some(c => c.id === id)) ||
        context.discountIds.some(id => !rule.discounts.some(d => d.id === id))) throw new Error('Unknown price adjustment.');
    let billableMillimetres = 0;
    for (const leg of rule.billableLegs) {
        const route = context.routeLegs.find(r => r.leg === leg);
        if (!route) throw new Error(`Verified road distance missing for ${leg}.`);
        billableMillimetres += route.distanceMillimetres;
    }
    unsignedInteger(billableMillimetres, 'Billable road distance', MAX_DISTANCE_MM);
    let servicePence = 0;
    const rateFor = (distance: number, rate: number) => roundRatio(BigInt(distance) * BigInt(rate), BigInt(MILLIMETRES_PER_MILE));
    switch (rule.model.kind) {
        case 'FIXED': servicePence = rule.model.pricePence; break;
        case 'HOURLY':
            unsignedInteger(context.durationMinutes!, 'Duration minutes', 525_600);
            servicePence = roundRatio(BigInt(context.durationMinutes!) * BigInt(rule.model.pencePerHour), 60n);
            break;
        case 'MILEAGE': servicePence = rateFor(billableMillimetres, rule.model.pencePerMile); break;
        case 'BANDED_MILEAGE': {
            const band = rule.model.bands.find(b => b.upToMiles === null || billableMillimetres <= b.upToMiles * MILLIMETRES_PER_MILE)!;
            servicePence = rateFor(billableMillimetres, band.pencePerMile); break;
        }
        case 'TIERED_MILEAGE': {
            // Sum exact tier numerators, then round the mileage component once.
            let previous = 0, numerator = 0n;
            for (const tier of rule.model.tiers) {
                const end = tier.upToMiles === null ? billableMillimetres : Math.min(billableMillimetres, tier.upToMiles * MILLIMETRES_PER_MILE);
                numerator += BigInt(Math.max(0, end - previous)) * BigInt(tier.pencePerMile);
                previous = end;
                if (end === billableMillimetres) break;
            }
            servicePence = roundRatio(numerator, BigInt(MILLIMETRES_PER_MILE));
        }
    }
    const charges = rule.charges.filter(c => context.chargeIds.includes(c.id)).map(c => ({ ...c }));
    const included = charges.filter(c => c.minimumIncludes).reduce((sum, c) => add(sum, c.amountPence), 0);
    const excluded = charges.filter(c => !c.minimumIncludes).reduce((sum, c) => add(sum, c.amountPence), 0);
    const beforeMinimumPence = add(add(servicePence, rule.basePence), included);
    const discountBase = rule.discountTiming === 'BEFORE_MINIMUM'
        ? beforeMinimumPence : add(Math.max(rule.minimumPence, beforeMinimumPence), excluded);
    // Percent discounts all use the disclosed same base, never compound by array order.
    const discounts = rule.discounts.filter(d => context.discountIds.includes(d.id)).map(d => ({
        id: d.id, label: d.label,
        amountPence: d.kind === 'FIXED' ? d.amountPence : roundRatio(BigInt(discountBase) * BigInt(d.basisPoints), 10_000n),
    }));
    const discountPence = discounts.reduce((sum, d) => add(sum, d.amountPence), 0);
    if (discountPence > discountBase) throw new Error('Discounts exceed their applicable price.');
    const minimumBase = beforeMinimumPence - (rule.discountTiming === 'BEFORE_MINIMUM' ? discountPence : 0);
    const minimumAdjustmentPence = Math.max(0, rule.minimumPence - minimumBase);
    const subtotalPence = rule.discountTiming === 'BEFORE_MINIMUM'
        ? add(add(minimumBase, minimumAdjustmentPence), excluded)
        : discountBase - discountPence;
    const taxPence = rule.tax.mode === 'NONE' ? 0 : rule.tax.mode === 'EXCLUSIVE'
        ? roundRatio(BigInt(subtotalPence) * BigInt(rule.tax.basisPoints), 10_000n)
        : roundRatio(BigInt(subtotalPence) * BigInt(rule.tax.basisPoints), BigInt(10_000 + rule.tax.basisPoints));
    const grossPence = rule.tax.mode === 'EXCLUSIVE' ? add(subtotalPence, taxPence) : subtotalPence;
    return {
        currency: 'GBP' as const, pricingVersion: rule.version,
        routeMillimetres: context.routeLegs.find(r => r.leg === 'COLLECTION_TO_DESTINATION')?.distanceMillimetres ?? null,
        billableMillimetres, servicePence, basePence: rule.basePence, minimumPence: rule.minimumPence,
        minimumAdjustmentPence, charges, discounts, discountPence, discountTiming: rule.discountTiming,
        subtotalPence, tax: { ...rule.tax }, taxPence, netPence: grossPence - taxPence, grossPence,
        commissionBasisPoints: 900, ...splitMarketplaceGross(grossPence),
    };
}

function freezeDeep<T>(value: T): Readonly<T> {
    if (value && typeof value === 'object') {
        Object.values(value).forEach(freezeDeep);
        Object.freeze(value);
    }
    return value;
}

/** Snapshot for later private, append-only persistence. This is NOT a booking authorisation.
 * The orchestration layer must check identity, capability, routes, capacity and payment gates.
 */
export function createQuotationSnapshot(input: {
    id: string; businessUserId: string; capabilityId: string; serviceCategory: string;
    createdAt: Date; expiresAt: Date; rule: PricingRule; context: PriceContext;
}) {
    for (const key of ['id', 'businessUserId', 'capabilityId', 'serviceCategory'] as const) label(input[key], key);
    const ttl = input.expiresAt.getTime() - input.createdAt.getTime();
    if (!Number.isFinite(input.createdAt.getTime()) || !Number.isFinite(ttl) || ttl <= 0 || ttl > 86_400_000) {
        throw new Error('Quotation expiry must be after creation and within 24 hours.');
    }
    // Own every nested value: subsequent provider edits cannot mutate this snapshot.
    const rule = JSON.parse(JSON.stringify(input.rule)) as PricingRule;
    const context = JSON.parse(JSON.stringify(input.context)) as PriceContext;
    return freezeDeep({
        schemaVersion: 1, id: input.id, businessUserId: input.businessUserId,
        capabilityId: input.capabilityId, serviceCategory: input.serviceCategory,
        createdAt: input.createdAt.toISOString(), expiresAt: input.expiresAt.toISOString(),
        rule, context, price: calculateMarketplacePrice(rule, context),
    });
}

export function assertQuotationCurrent(snapshot: { createdAt: string; expiresAt: string }, now = new Date()) {
    const created = Date.parse(snapshot.createdAt), expires = Date.parse(snapshot.expiresAt);
    if (!Number.isFinite(created) || !Number.isFinite(expires) || !Number.isFinite(now.getTime()) ||
        expires <= created || now.getTime() < created || now.getTime() >= expires) throw new Error('Quotation is not current.');
}
