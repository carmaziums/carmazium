import { calculateMarketplacePrice } from './marketplace-pricing';
import { ApplicablePricingRule, resolveMarketplacePricingAdjustments, validateAdjustmentApplicability } from './marketplace-pricing-context';

function rule(): ApplicablePricingRule {
    return {
        version: 'explicit-v1', model: { kind: 'FIXED', pricePence: 10000 }, billableLegs: [],
        basePence: 0, minimumPence: 0, discountTiming: 'AFTER_MINIMUM', tax: { mode: 'NONE' },
        charges: [
            { id: 'handling', label: 'Handling', amountPence: 250, minimumIncludes: true },
            { id: 'lift', label: 'Non-running van loading', amountPence: 1000, minimumIncludes: true },
        ],
        discounts: [{ id: 'running-car', label: 'Running car discount', kind: 'FIXED', amountPence: 500 }],
        adjustmentApplicability: {
            schemaVersion: 1,
            charges: [
                { id: 'lift', when: { kind: 'MATCH', vehicleTypes: ['VAN'], vehicleConditions: ['NON_RUNNING', 'DAMAGED'] } },
                { id: 'handling', when: { kind: 'ALWAYS' } },
            ],
            discounts: [{ id: 'running-car', when: { kind: 'MATCH', vehicleTypes: ['CAR'], vehicleConditions: ['RUNNING'] } }],
        },
    };
}

describe('Explicit server-side pricing adjustment selection', () => {
    it.each([
        ['VAN', 'NON_RUNNING', ['handling', 'lift'], [], 11250],
        ['VAN', 'DAMAGED', ['handling', 'lift'], [], 11250],
        ['VAN', 'RUNNING', ['handling'], [], 10250],
        ['CAR', 'NON_RUNNING', ['handling'], [], 10250],
        ['CAR', 'RUNNING', ['handling'], ['running-car'], 9750],
    ])('derives %s/%s adjustments and feeds unchanged integer pricing', (vehicleType, vehicleCondition, chargeIds, discountIds, grossPence) => {
        const pricing = rule();
        const selected = resolveMarketplacePricingAdjustments(pricing, { vehicleType, vehicleCondition });
        expect(selected).toEqual({ chargeIds, discountIds });
        expect(calculateMarketplacePrice(pricing, { routeLegs: [], ...selected }).grossPence).toBe(grossPence);
    });
    it('fails on missing condition even when a different fact would rule the supplement out', () => {
        expect(() => resolveMarketplacePricingAdjustments(rule(), { vehicleType: 'CAR' })).toThrow('vehicle condition is required');
    });
    it('supports type-only inspection facts without inventing a condition', () => {
        const pricing = rule();
        pricing.charges = [pricing.charges[0]];
        pricing.discounts = [];
        pricing.adjustmentApplicability = { schemaVersion: 1, charges: [
            { id: 'handling', when: { kind: 'MATCH', vehicleTypes: ['CAR', 'SUV'] } },
        ], discounts: [] };
        expect(resolveMarketplacePricingAdjustments(pricing, { vehicleType: 'SUV' })).toEqual({ chargeIds: ['handling'], discountIds: [] });
        expect(resolveMarketplacePricingAdjustments(pricing, { vehicleType: 'VAN' })).toEqual({ chargeIds: [], discountIds: [] });
    });
    it('refuses legacy rules instead of silently guessing adjustment applicability', () => {
        const pricing = rule();
        delete pricing.adjustmentApplicability;
        expect(() => resolveMarketplacePricingAdjustments(pricing, { vehicleType: 'CAR', vehicleCondition: 'RUNNING' })).toThrow('Explicit adjustment applicability');
        // Existing arithmetic still accepts exactly the same explicitly selected context.
        expect(calculateMarketplacePrice(pricing, { routeLegs: [], chargeIds: [], discountIds: [] }).grossPence).toBe(10000);
    });
    it('preserves rule order and does not mutate rules, facts or later results', () => {
        const pricing = rule(), facts = Object.freeze({ vehicleType: 'VAN', vehicleCondition: 'NON_RUNNING' });
        const before = JSON.stringify(pricing);
        const first = resolveMarketplacePricingAdjustments(pricing, facts);
        first.chargeIds.pop();
        expect(resolveMarketplacePricingAdjustments(pricing, facts).chargeIds).toEqual(['handling', 'lift']);
        expect(JSON.stringify(pricing)).toBe(before);
    });
    it.each([
        null, [], {}, { vehicleType: 'LORRY' }, { vehicleType: 'CAR', vehicleCondition: 'UNKNOWN' },
        { vehicleType: 'CAR', vehicleCondition: undefined },
        { vehicleType: 'CAR', vehicleCondition: 'RUNNING', chargeIds: [] },
        { vehicleType: 'CAR', vehicleCondition: 'RUNNING', discountIds: ['running-car'] },
        { vehicleType: 'CAR', vehicleCondition: 'RUNNING', distanceMillimetres: 0 },
        { vehicleType: 'CAR', vehicleCondition: 'RUNNING', grossPence: 1 },
    ])('rejects incomplete, unrecognised or caller-selected pricing facts %p', facts => {
        expect(() => resolveMarketplacePricingAdjustments(rule(), facts)).toThrow();
    });
    it.each([
        (p: any) => { p.schemaVersion = 2; },
        (p: any) => { p.chargeIds = ['lift']; },
        (p: any) => { delete p.discounts; },
        (p: any) => { p.charges.pop(); },
        (p: any) => { p.charges[0].id = 'unknown'; },
        (p: any) => { p.charges[1].id = p.charges[0].id; },
        (p: any) => { p.discounts[0].id = 'handling'; },
        (p: any) => { p.charges[0].amountPence = 0; },
        (p: any) => { p.charges[0].when = { kind: 'COUPON', code: 'FREE' }; },
        (p: any) => { p.charges[0].when = { kind: 'MATCH' }; },
        (p: any) => { p.charges[0].when = { kind: 'ALWAYS', vehicleTypes: ['CAR'] }; },
        (p: any) => { p.charges[0].when = { kind: 'MATCH', vehicleTypes: [] }; },
        (p: any) => { p.charges[0].when = { kind: 'MATCH', vehicleTypes: ['VAN', 'VAN'] }; },
        (p: any) => { p.charges[0].when = { kind: 'MATCH', vehicleTypes: ['LORRY'] }; },
        (p: any) => { p.charges[0].when = { kind: 'MATCH', vehicleConditions: ['UNKNOWN'] }; },
        (p: any) => { p.charges[0].when = { kind: 'MATCH', vehicleTypes: ['CAR'], startMinute: 0 }; },
        (p: any) => { p.charges[0].when = { kind: 'MATCH', vehicleTypes: undefined }; },
        (p: any) => { p.charges = Array(101).fill(p.charges[0]); },
    ])('fails closed on malformed or incomplete versioned policies', change => {
        const pricing = rule();
        change(pricing.adjustmentApplicability);
        expect(() => validateAdjustmentApplicability(pricing, pricing.adjustmentApplicability)).toThrow();
        expect(() => resolveMarketplacePricingAdjustments(pricing, { vehicleType: 'VAN', vehicleCondition: 'NON_RUNNING' })).toThrow();
    });
});
