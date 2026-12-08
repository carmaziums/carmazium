import { BadRequestException } from '@nestjs/common';
import { parseTransportVehicleConditions, type TransportVehicleConditions } from './marketplace-vehicle-conditions';
import { validatePricingRule } from './marketplace-pricing';
import { ApplicablePricingRule, PRICING_VEHICLE_TYPES, validateAdjustmentApplicability } from './marketplace-pricing-context';

export const OFFERING_CATEGORIES = ['delivery', 'collection', 'recovery', 'inspection'] as const;
export type OfferingCategory = typeof OFFERING_CATEGORIES[number];
const VEHICLES = [...PRICING_VEHICLE_TYPES];
type DraftCoverage = { kind: 'UK_NATIONWIDE' } | { kind: 'POSTCODE_AREAS'; areas: string[] }
    | { kind: 'BASE_RADIUS'; miles: number };
export const TRANSPORT_CATEGORIES = ['delivery', 'collection', 'recovery'] as const;
export type TransportCategory = typeof TRANSPORT_CATEGORIES[number];
export const TRANSPORT_OVERRIDE_FIELDS = ['pricing', 'collectionCoverage', 'destinationCoverage', 'vehicleTypes', 'transportVehicleConditions', 'availability', 'description'] as const;
export type TransportSettings = { defaults: OfferingConfiguration; overrides: Partial<Record<TransportCategory, Partial<Pick<OfferingConfiguration, typeof TRANSPORT_OVERRIDE_FIELDS[number]>>>> };
export interface OfferingConfiguration {
    // Only the delivery draft stores the shared editing recipe. All categories retain
    // complete, versioned effective configurations for publication and historical quotes.
    transportSettings?: TransportSettings;
    schemaVersion: 1;
    title: string;
    description: string;
    vehicleTypes: string[];
    transportVehicleConditions?: TransportVehicleConditions;
    collectionCoverage: DraftCoverage | null;
    destinationCoverage: DraftCoverage | null;
    pricing: ApplicablePricingRule | null;
    inspectionPackages: {
        id: string; name: string; description: string; includedChecks: string[];
        durationMinutes: number; vehicleTypes: string[]; pricing: ApplicablePricingRule;
    }[];
    availability: {
        timeZone: 'Europe/London';
        weekly: { day: number; startMinute: number; endMinute: number; capacity: number }[];
        unavailableDates: string[];
        bookingMode: 'PROVIDER_CONFIRMED' | 'INSTANT';
    } | null;
}

function invalid(message: string): never { throw new BadRequestException(message); }
function object(value: any, fields: string[], name: string) {
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
        Object.keys(value).some(key => !fields.includes(key)) || fields.some(key => !(key in value))) {
        invalid(`Invalid ${name} fields.`);
    }
}
function text(value: any, name: string, max: number, empty = false) {
    if (typeof value !== 'string' || value.length > max || (!empty && !value.trim())) invalid(`Invalid ${name}.`);
}
function integer(value: any, min: number, max: number, name: string) {
    if (!Number.isSafeInteger(value) || value < min || value > max) invalid(`Invalid ${name}.`);
}
function strings(values: any, name: string, max: number, allowed?: string[]) {
    if (!Array.isArray(values) || values.length > max || new Set(values).size !== values.length) invalid(`Invalid ${name}.`);
    values.forEach(value => {
        text(value, name, 200);
        if (allowed && !allowed.includes(value)) invalid(`Unsupported ${name}.`);
    });
}
function coverage(value: any) {
    if (value === null) return;
    switch (value?.kind) {
        case 'UK_NATIONWIDE': object(value, ['kind'], 'coverage'); break;
        case 'BASE_RADIUS':
            object(value, ['kind', 'miles'], 'coverage');
            integer(value.miles, 1, 1000, 'collection radius');
            break;
        case 'POSTCODE_AREAS':
            object(value, ['kind', 'areas'], 'coverage');
            strings(value.areas, 'postcode areas', 150);
            if (!value.areas.length || value.areas.some((a: string) => !/^(?:[A-Z]{1,2}|GIR)$/.test(a))) invalid('Invalid postcode areas.');
            break;
        default: invalid('Unsupported coverage.');
    }
}
function pricing(value: any) {
    const fields = ['version', 'model', 'billableLegs', 'basePence', 'minimumPence', 'discountTiming', 'charges', 'discounts', 'tax'];
    // Opt-in only: absence keeps existing draft JSON and publication semantics unchanged.
    if (value && Object.prototype.hasOwnProperty.call(value, 'adjustmentApplicability')) fields.push('adjustmentApplicability');
    object(value, fields, 'pricing');
    const modelFields: Record<string, string[]> = {
        FIXED: ['kind', 'pricePence'], HOURLY: ['kind', 'pencePerHour'], MILEAGE: ['kind', 'pencePerMile'],
        TIERED_MILEAGE: ['kind', 'tiers'], BANDED_MILEAGE: ['kind', 'bands'],
    };
    object(value.model, modelFields[value.model?.kind] ?? [], 'pricing model');
    for (const band of value.model?.tiers ?? value.model?.bands ?? []) object(band, ['upToMiles', 'pencePerMile'], 'mileage band');
    if (!Array.isArray(value.charges) || !Array.isArray(value.discounts)) invalid('Invalid price adjustments.');
    value.charges.forEach((c: any) => object(c, ['id', 'label', 'amountPence', 'minimumIncludes'], 'supplement'));
    value.discounts.forEach((d: any) => object(d, ['id', 'label', 'kind', d?.kind === 'FIXED' ? 'amountPence' : 'basisPoints'], 'discount'));
    object(value.tax, value.tax?.mode === 'NONE' ? ['mode'] : ['mode', 'basisPoints'], 'tax');
    validatePricingRule(value);
    if (Object.prototype.hasOwnProperty.call(value, 'adjustmentApplicability')) validateAdjustmentApplicability(value, value.adjustmentApplicability);
}

/** Private owner drafts only. A saved configuration never grants marketplace eligibility. */
export function parseOfferingConfiguration(category: OfferingCategory, input: unknown): OfferingConfiguration {
    if (!OFFERING_CATEGORIES.includes(category)) invalid('Unsupported service category.');
    try {
        // Bound work and detach from the caller. Request middleware also caps the HTTP body.
        const json = JSON.stringify(input);
        if (!json || Buffer.byteLength(json, 'utf8') > 65_536) invalid('Service configuration exceeds 64 KiB.');
        const value = JSON.parse(json);
        const settings = value.transportSettings;
        if (settings !== undefined) { if (category !== 'delivery') invalid('Shared settings belong to transportation.'); delete value.transportSettings; }
        const fields = ['schemaVersion', 'title', 'description', 'vehicleTypes', 'collectionCoverage', 'destinationCoverage', 'pricing', 'inspectionPackages', 'availability'];
        if (Object.prototype.hasOwnProperty.call(value, 'transportVehicleConditions')) {
            if (category === 'inspection') invalid('Transport vehicle conditions do not apply to inspections.');
            fields.push('transportVehicleConditions');
            value.transportVehicleConditions = parseTransportVehicleConditions(value.transportVehicleConditions);
        }
        object(value, fields, 'service configuration');
        if (value.schemaVersion !== 1) invalid('Unsupported service configuration version.');
        text(value.title, 'service title', 120, true);
        text(value.description, 'service description', 5000, true);
        strings(value.vehicleTypes, 'vehicle types', VEHICLES.length, VEHICLES);
        coverage(value.collectionCoverage);
        coverage(value.destinationCoverage);
        if (value.pricing !== null) pricing(value.pricing);
        if (!Array.isArray(value.inspectionPackages) || value.inspectionPackages.length > 20) invalid('Invalid inspection packages.');
        const ids = new Set<string>();
        value.inspectionPackages.forEach((pkg: any) => {
            object(pkg, ['id', 'name', 'description', 'includedChecks', 'durationMinutes', 'vehicleTypes', 'pricing'], 'inspection package');
            text(pkg.id, 'package ID', 80); text(pkg.name, 'package name', 120); text(pkg.description, 'package description', 3000, true);
            if (!/^[a-zA-Z0-9_-]+$/.test(pkg.id) || ids.has(pkg.id)) invalid('Invalid or duplicate package ID.');
            ids.add(pkg.id);
            strings(pkg.includedChecks, 'included checks', 80);
            if (!pkg.includedChecks.length) invalid('Describe the checks included in each inspection package.');
            strings(pkg.vehicleTypes, 'package vehicle types', VEHICLES.length, VEHICLES);
            if (!pkg.vehicleTypes.length || pkg.vehicleTypes.some((t: string) => !value.vehicleTypes.includes(t))) invalid('Package vehicle types must be supported by this service.');
            integer(pkg.durationMinutes, 1, 1440, 'inspection duration');
            pricing(pkg.pricing);
            if (pkg.pricing.model.kind !== 'FIXED') invalid('Inspection packages require a fixed package price.');
        });
        if (category === 'inspection') {
            if (value.destinationCoverage !== null || value.pricing !== null) invalid('Inspection uses one location and package pricing.');
        } else if (value.inspectionPackages.length) invalid('Inspection packages belong to the inspection service.');
        if (value.availability !== null) {
            const a = value.availability;
            object(a, ['timeZone', 'weekly', 'unavailableDates', 'bookingMode'], 'availability');
            if (a.timeZone !== 'Europe/London' || !['PROVIDER_CONFIRMED', 'INSTANT'].includes(a.bookingMode)) invalid('Invalid availability settings.');
            if (!Array.isArray(a.weekly) || a.weekly.length > 28) invalid('Invalid working hours.');
            const previous: { day: number; startMinute: number; endMinute: number }[] = [];
            for (const slot of a.weekly) {
                object(slot, ['day', 'startMinute', 'endMinute', 'capacity'], 'working hours');
                integer(slot.day, 0, 6, 'weekday'); integer(slot.startMinute, 0, 1439, 'start time');
                integer(slot.endMinute, 1, 1440, 'end time'); integer(slot.capacity, 1, 100, 'capacity');
                if (slot.startMinute >= slot.endMinute || previous.some(p => p.day === slot.day && p.startMinute < slot.endMinute && slot.startMinute < p.endMinute)) invalid('Working hours overlap or end before they start.');
                previous.push(slot);
            }
            strings(a.unavailableDates, 'unavailable dates', 366);
            if (a.unavailableDates.some((d: string) => !/^\d{4}-\d{2}-\d{2}$/.test(d) || !Number.isFinite(Date.parse(d)) || new Date(d).toISOString().slice(0, 10) !== d)) invalid('Invalid unavailable date.');
        }
        if (settings !== undefined) value.transportSettings = parseTransportSettings(settings);
        return value;
    } catch (error) {
        if (error instanceof BadRequestException) throw error;
        // Never expose raw parser/type errors or submitted data.
        invalid('Invalid service configuration or pricing rules.');
    }
}

export function offeringMissingFields(category: OfferingCategory, config: OfferingConfiguration): string[] {
    const missing: string[] = [];
    if (!config.title.trim()) missing.push('title');
    if (!config.description.trim()) missing.push('description');
    if (!config.vehicleTypes.length) missing.push('vehicleTypes');
    if (!config.collectionCoverage) missing.push('collectionCoverage');
    if (category === 'inspection') {
        if (!config.inspectionPackages.length) missing.push('inspectionPackages');
    } else {
        if (!config.destinationCoverage) missing.push('destinationCoverage');
        if (!config.pricing) missing.push('pricing');
    }
    if (!config.availability?.weekly.length) missing.push('availability');
    return missing;
}

/** Shared drafts contain configuration only; no approval, identity or publication data. */
export function parseTransportSettings(input: unknown): TransportSettings {
    const value = input as TransportSettings;
    object(value, ['defaults', 'overrides'], 'shared transport settings');
    if (value.defaults && Object.prototype.hasOwnProperty.call(value.defaults, 'transportSettings')) invalid('Nested transport settings are not allowed.');
    const defaults = parseOfferingConfiguration('delivery', value.defaults);
    if (!value.overrides || typeof value.overrides !== 'object' || Array.isArray(value.overrides) || Object.keys(value.overrides).some(k => !TRANSPORT_CATEGORIES.includes(k as TransportCategory))) invalid('Invalid service overrides.');
    const overrides: TransportSettings['overrides'] = {};
    for (const category of TRANSPORT_CATEGORIES) {
        const override = value.overrides[category];
        if (override === undefined) continue;
        if (!override || typeof override !== 'object' || Array.isArray(override) || Object.keys(override).some(k => !(TRANSPORT_OVERRIDE_FIELDS as readonly string[]).includes(k))) invalid('Invalid service override fields.');
        const resolved = parseOfferingConfiguration(category, { ...defaults, ...override });
        overrides[category] = Object.fromEntries(Object.keys(override).map(k => [k, resolved[k as keyof OfferingConfiguration]]));
    }
    return { defaults, overrides };
}
