import { draftFixture } from './marketplace-offering.test-fixture';
import { BadRequestException } from '@nestjs/common';
import { offeringMissingFields, parseOfferingConfiguration, parseTransportSettings } from './marketplace-offering-config';

describe('Private provider service configuration validation', () => {
    it('keeps collection and destination separate without accepting arbitrary coordinates', () => {
        const input = draftFixture();
        expect(offeringMissingFields('delivery', parseOfferingConfiguration('delivery', input))).toEqual([]);
        (input.collectionCoverage as any).centre = { latitude: 1, longitude: 1 };
        expect(() => parseOfferingConfiguration('delivery', input)).toThrow(BadRequestException);
    });
    it('allows incomplete drafts but reports missing fields without inferring prices or coverage', () => {
        const input = draftFixture();
        Object.assign(input, { title: '', description: '', vehicleTypes: [], pricing: null, collectionCoverage: null, destinationCoverage: null, availability: null });
        expect(offeringMissingFields('delivery', parseOfferingConfiguration('delivery', input))).toEqual([
            'title', 'description', 'vehicleTypes', 'collectionCoverage', 'destinationCoverage', 'pricing', 'availability',
        ]);
    });
    it.each(['published', 'businessName', 'logo', 'verificationStatus', 'commissionBasisPoints', 'userId'])(
        'rejects injected %s fields instead of writing shared identity or approval', key => {
            expect(() => parseOfferingConfiguration('delivery', { ...draftFixture(), [key]: true })).toThrow(BadRequestException);
        });
    it.each([null, undefined, [], 'string', { schemaVersion: 2 }])('rejects malformed configuration %p', input => {
        expect(() => parseOfferingConfiguration('delivery', input)).toThrow(BadRequestException);
    });
    it.each([
        (c: any) => { c.pricing.model.pencePerMile = -1; },
        (c: any) => { c.pricing.charges = [{ id: 'x' }]; },
        (c: any) => { c.pricing.billableLegs.push('COLLECTION_TO_DESTINATION'); },
        (c: any) => { c.pricing.tax = { mode: 'EXCLUSIVE', basisPoints: 20.5 }; },
        (c: any) => { c.pricing.model = { kind: 'TIERED_MILEAGE', tiers: 5 }; },
        (c: any) => { c.availability.weekly.push({ day: 1, startMinute: 1000, endMinute: 1100, capacity: 1 }); },
        (c: any) => { c.availability.weekly[0].capacity = 0; },
        (c: any) => { c.availability.unavailableDates = ['2027-02-29']; },
        (c: any) => { c.availability.timeZone = 'UTC'; },
        (c: any) => { c.vehicleTypes = ['CAR', 'CAR']; },
        (c: any) => { c.collectionCoverage = { kind: 'POSTCODE_AREAS', areas: [] }; },
    ])('rejects invalid prices, capacity and geography', change => {
        const input = draftFixture(); change(input);
        expect(() => parseOfferingConfiguration('delivery', input)).toThrow(BadRequestException);
    });
    it('accepts adjacent working periods and a valid leap date', () => {
        const input = draftFixture();
        input.availability!.weekly.push({ day: 1, startMinute: 1020, endMinute: 1100, capacity: 1 });
        input.availability!.unavailableDates.push('2028-02-29');
        expect(parseOfferingConfiguration('delivery', input).availability!.weekly).toHaveLength(2);
    });
    it('supports independent inspection packages with one service location', () => {
        const input = draftFixture();
        input.inspectionPackages = [{ id: 'comprehensive', name: 'Comprehensive inspection', description: '', includedChecks: ['Mechanical checks'],
            durationMinutes: 90, vehicleTypes: ['CAR'], pricing: { ...input.pricing!, model: { kind: 'FIXED', pricePence: 15000 }, billableLegs: [] } }];
        input.pricing = null; input.destinationCoverage = null;
        expect(offeringMissingFields('inspection', parseOfferingConfiguration('inspection', input))).toEqual([]);
        expect(() => parseOfferingConfiguration('delivery', input)).toThrow(BadRequestException);
        input.inspectionPackages.push(input.inspectionPackages[0]);
        expect(() => parseOfferingConfiguration('inspection', input)).toThrow(BadRequestException);
    });
    it('returns a detached configuration and bounds input size', () => {
        const input = draftFixture(); const copy = parseOfferingConfiguration('delivery', input);
        input.pricing!.minimumPence = 1;
        expect(copy.pricing!.minimumPence).toBe(5000);
        expect(() => parseOfferingConfiguration('delivery', { ...input, description: 'x'.repeat(65537) })).toThrow(BadRequestException);
    });
});

describe('Opt-in adjustment applicability in immutable provider configuration', () => {
    function configured() {
        const input = draftFixture(), pricing = input.pricing!;
        pricing.charges = [{ id: 'van', label: 'Van supplement', amountPence: 1000, minimumIncludes: true }];
        pricing.discounts = [{ id: 'running', label: 'Running vehicle discount', kind: 'FIXED', amountPence: 100 }];
        pricing.adjustmentApplicability = {
            schemaVersion: 1,
            charges: [{ id: 'van', when: { kind: 'MATCH', vehicleTypes: ['VAN'] } }],
            discounts: [{ id: 'running', when: { kind: 'MATCH', vehicleConditions: ['RUNNING'] } }],
        };
        return input;
    }
    it('keeps both legacy unadjusted and legacy adjusted draft JSON unchanged', () => {
        for (const input of [draftFixture(), configured()]) {
            delete input.pricing!.adjustmentApplicability;
            const parsed = parseOfferingConfiguration('delivery', input);
            expect(parsed).toEqual(input);
            expect(parsed.pricing).not.toHaveProperty('adjustmentApplicability');
        }
    });
    it('preserves explicit policies without retaining caller references', () => {
        const input = configured(), parsed = parseOfferingConfiguration('delivery', input);
        expect(parsed).toEqual(input);
        input.pricing!.adjustmentApplicability!.charges[0].when = { kind: 'ALWAYS' };
        expect(parsed.pricing!.adjustmentApplicability!.charges[0].when).toEqual({ kind: 'MATCH', vehicleTypes: ['VAN'] });
    });
    it.each([
        null, { schemaVersion: 2, charges: [], discounts: [] },
        { schemaVersion: 1, charges: [], discounts: [] },
        { schemaVersion: 1, charges: [{ id: 'van', when: { kind: 'MATCH', vehicleTypes: [] } }], discounts: [] },
    ])('rejects invalid opt-in policies through the HTTP configuration parser', policy => {
        const input = configured();
        (input.pricing as any).adjustmentApplicability = policy;
        expect(() => parseOfferingConfiguration('delivery', input)).toThrow(BadRequestException);
    });
    it('preserves per-rule applicability through shared defaults and explicit category overrides', () => {
        const defaults = configured(), replacement = configured().pricing!;
        replacement.adjustmentApplicability!.charges[0].when = { kind: 'ALWAYS' };
        const settings = parseTransportSettings({ defaults, overrides: { recovery: { pricing: replacement } } });
        expect(settings.defaults.pricing!.adjustmentApplicability!.charges[0].when.kind).toBe('MATCH');
        expect(settings.overrides.recovery!.pricing!.adjustmentApplicability!.charges[0].when.kind).toBe('ALWAYS');
        replacement.adjustmentApplicability!.charges[0].when = { kind: 'MATCH', vehicleTypes: ['CAR'] };
        expect(settings.overrides.recovery!.pricing!.adjustmentApplicability!.charges[0].when.kind).toBe('ALWAYS');
    });
    it('stores applicability separately for each fixed-price inspection package', () => {
        const input = configured(), pricing = input.pricing!;
        pricing.model = { kind: 'FIXED', pricePence: 15000 }; pricing.billableLegs = [];
        input.inspectionPackages = [{ id: 'standard', name: 'Standard', description: '', includedChecks: ['Mechanical checks'],
            durationMinutes: 90, vehicleTypes: ['CAR'], pricing }];
        input.pricing = null; input.destinationCoverage = null;
        expect(parseOfferingConfiguration('inspection', input).inspectionPackages[0].pricing.adjustmentApplicability)
            .toEqual(pricing.adjustmentApplicability);
    });
});
