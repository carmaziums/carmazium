import { PricingRule, validatePricingRule } from './marketplace-pricing';

export const PRICING_VEHICLE_TYPES = ['CAR', 'SUV', 'VAN', 'MOTORCYCLE', 'MOTORHOME', 'LIGHT_COMMERCIAL', 'OTHER'] as const;
export const PRICING_VEHICLE_CONDITIONS = ['RUNNING', 'NON_RUNNING', 'DAMAGED'] as const;
export type PricingVehicleType = typeof PRICING_VEHICLE_TYPES[number];
export type PricingVehicleCondition = typeof PRICING_VEHICLE_CONDITIONS[number];

/** MATCH is an AND across supplied facts, with OR within each nonempty value list. */
export type AdjustmentPredicate = { kind: 'ALWAYS' } | {
    kind: 'MATCH';
    vehicleTypes?: PricingVehicleType[];
    vehicleConditions?: PricingVehicleCondition[];
};
export type AdjustmentApplicability = {
    schemaVersion: 1;
    charges: { id: string; when: AdjustmentPredicate }[];
    discounts: { id: string; when: AdjustmentPredicate }[];
};
export type ApplicablePricingRule = PricingRule & { adjustmentApplicability?: AdjustmentApplicability };
export type PricingServiceFacts = { vehicleType: PricingVehicleType; vehicleCondition?: PricingVehicleCondition };

function fields(value: unknown, required: string[], optional: string[] = []): asserts value is Record<string, any> {
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
        ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
        Object.keys(value).some(key => !required.includes(key) && !optional.includes(key)) ||
        required.some(key => !Object.prototype.hasOwnProperty.call(value, key))) {
        throw new Error('Invalid adjustment applicability fields.');
    }
}
function values(value: unknown, allowed: readonly string[]) {
    if (!Array.isArray(value) || !value.length || value.length > allowed.length ||
        new Set(value).size !== value.length || value.some(item => typeof item !== 'string' || !allowed.includes(item))) {
        throw new Error('Invalid adjustment applicability values.');
    }
}
function predicate(value: unknown): asserts value is AdjustmentPredicate {
    fields(value, ['kind'], ['vehicleTypes', 'vehicleConditions']);
    if (value.kind === 'ALWAYS') {
        fields(value, ['kind']);
    } else if (value.kind === 'MATCH') {
        if (!Object.prototype.hasOwnProperty.call(value, 'vehicleTypes') &&
            !Object.prototype.hasOwnProperty.call(value, 'vehicleConditions')) throw new Error('Adjustment matching needs a service fact.');
        if (Object.prototype.hasOwnProperty.call(value, 'vehicleTypes')) values(value.vehicleTypes, PRICING_VEHICLE_TYPES);
        if (Object.prototype.hasOwnProperty.call(value, 'vehicleConditions')) values(value.vehicleConditions, PRICING_VEHICLE_CONDITIONS);
    } else throw new Error('Unsupported adjustment predicate.');
}

/** Every configured adjustment needs one explicit binding. Legacy drafts are never inferred. */
export function validateAdjustmentApplicability(rule: PricingRule, value: unknown): asserts value is AdjustmentApplicability {
    fields(value, ['schemaVersion', 'charges', 'discounts']);
    if (value.schemaVersion !== 1) throw new Error('Unsupported adjustment applicability version.');
    for (const kind of ['charges', 'discounts'] as const) {
        const bindings = value[kind];
        if (!Array.isArray(bindings) || bindings.length > 100 || bindings.length !== rule[kind].length) {
            throw new Error('Each adjustment requires an explicit applicability rule.');
        }
        const configured = new Set(rule[kind].map(item => item.id));
        const seen = new Set<string>();
        for (const binding of bindings) {
            fields(binding, ['id', 'when']);
            if (typeof binding.id !== 'string' || !configured.has(binding.id) || seen.has(binding.id)) {
                throw new Error('Unknown or duplicate adjustment applicability ID.');
            }
            seen.add(binding.id);
            predicate(binding.when);
        }
    }
}

/** Pure server-side selection only. Call with service facts validated by the owning service,
 * never a request body or caller-selected adjustment IDs. Does not enable publication,
 * verify facts against a vehicle record, obtain routes/duration, or calculate money.
 * Missing required facts fail the entire selection even if another predicate would not match.
 */
export function resolveMarketplacePricingAdjustments(rule: ApplicablePricingRule, input: unknown): { chargeIds: string[]; discountIds: string[] } {
    validatePricingRule(rule);
    if (rule.adjustmentApplicability === undefined) throw new Error('Explicit adjustment applicability is required.');
    validateAdjustmentApplicability(rule, rule.adjustmentApplicability);
    fields(input, ['vehicleType'], ['vehicleCondition']);
    if (!PRICING_VEHICLE_TYPES.includes(input.vehicleType)) throw new Error('Invalid pricing vehicle type.');
    if (Object.prototype.hasOwnProperty.call(input, 'vehicleCondition') &&
        !PRICING_VEHICLE_CONDITIONS.includes(input.vehicleCondition)) throw new Error('Invalid pricing vehicle condition.');
    const matches = (when: AdjustmentPredicate) => {
        if (when.kind === 'ALWAYS') return true;
        if (when.vehicleConditions && input.vehicleCondition === undefined) throw new Error('A vehicle condition is required for this pricing rule.');
        return (!when.vehicleTypes || when.vehicleTypes.includes(input.vehicleType)) &&
            (!when.vehicleConditions || when.vehicleConditions.includes(input.vehicleCondition));
    };
    const selected = (kind: 'charges' | 'discounts') => {
        const bindings = rule.adjustmentApplicability![kind];
        const applicable = new Set(bindings.filter(binding => matches(binding.when)).map(binding => binding.id));
        // Preserve the immutable pricing-rule order, independent of binding order.
        return rule[kind].filter(item => applicable.has(item.id)).map(item => item.id);
    };
    return { chargeIds: selected('charges'), discountIds: selected('discounts') };
}
