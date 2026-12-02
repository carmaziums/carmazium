import { BadRequestException } from '@nestjs/common';
import { PricingRule, validatePricingRule } from './marketplace-pricing';

export const OFFERING_CATEGORIES = ['delivery', 'collection', 'recovery', 'inspection'] as const;
export type OfferingCategory = typeof OFFERING_CATEGORIES[number];
const VEHICLES = ['CAR', 'SUV', 'VAN', 'MOTORCYCLE', 'MOTORHOME', 'LIGHT_COMMERCIAL', 'OTHER'];
type DraftCoverage = { kind: 'UK_NATIONWIDE' } | { kind: 'POSTCODE_AREAS'; areas: string[] }
    | { kind: 'BASE_RADIUS'; miles: number };
export interface OfferingConfiguration {
    schemaVersion: 1;
    title: string;
    description: string;
    vehicleTypes: string[];
    collectionCoverage: DraftCoverage | null;
    destinationCoverage: DraftCoverage | null;
    pricing: PricingRule | null;
    inspectionPackages: {
        id: string; name: string; description: string; includedChecks: string[];
        durationMinutes: number; vehicleTypes: string[]; pricing: PricingRule;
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
    object(value, ['version', 'model', 'billableLegs', 'basePence', 'minimumPence', 'discountTiming', 'charges', 'discounts', 'tax'], 'pricing');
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
}

/** Private owner drafts only. A saved configuration never grants marketplace eligibility. */
export function parseOfferingConfiguration(category: OfferingCategory, input: unknown): OfferingConfiguration {
    if (!OFFERING_CATEGORIES.includes(category)) invalid('Unsupported service category.');
    try {
        // Bound work and detach from the caller. Request middleware also caps the HTTP body.
        const json = JSON.stringify(input);
        if (!json || Buffer.byteLength(json, 'utf8') > 65_536) invalid('Service configuration exceeds 64 KiB.');
        const value = JSON.parse(json);
        object(value, ['schemaVersion', 'title', 'description', 'vehicleTypes', 'collectionCoverage', 'destinationCoverage', 'pricing', 'inspectionPackages', 'availability'], 'service configuration');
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
