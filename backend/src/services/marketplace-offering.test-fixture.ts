import { OfferingConfiguration } from './marketplace-offering-config';

export function draftFixture(): OfferingConfiguration {
    return { schemaVersion: 1, title: 'Vehicle delivery', description: 'Provider description', vehicleTypes: ['CAR'],
        collectionCoverage: { kind: 'BASE_RADIUS', miles: 50 }, destinationCoverage: { kind: 'UK_NATIONWIDE' },
        pricing: { version: 'draft', model: { kind: 'MILEAGE', pencePerMile: 125 },
            billableLegs: ['COLLECTION_TO_DESTINATION'], basePence: 0, minimumPence: 5000,
            discountTiming: 'BEFORE_MINIMUM', charges: [], discounts: [], tax: { mode: 'NONE' } },
        inspectionPackages: [], availability: { timeZone: 'Europe/London', weekly: [
            { day: 1, startMinute: 540, endMinute: 1020, capacity: 2 },
        ], unavailableDates: [], bookingMode: 'PROVIDER_CONFIRMED' } };
}
