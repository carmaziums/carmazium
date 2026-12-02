import { coversLocation, providerDiscoveryMiles, serviceCoverageEligibility } from './marketplace-coverage';

describe('Independent collection and destination coverage', () => {
    const birmingham = { postcode: 'B19 1ES', point: { latitude: 52.505, longitude: -1.911 } };
    const london = { postcode: 'SW1A 1AA', point: { latitude: 51.501, longitude: -0.142 } };
    const local = { kind: 'RADIUS' as const, centre: birmingham.point, miles: 50 };
    const nationwide = { kind: 'UK_NATIONWIDE' as const };
    it('allows a local Birmingham pickup going to London', () => {
        expect(serviceCoverageEligibility({ category: 'delivery', collectionCoverage: local, destinationCoverage: nationwide, collection: birmingham, destination: london }).eligible).toBe(true);
    });
    it('does not interpret nationwide destination as nationwide collection', () => {
        expect(serviceCoverageEligibility({ category: 'collection', collectionCoverage: local, destinationCoverage: nationwide, collection: london, destination: birmingham }))
            .toEqual({ eligible: false, reason: 'OUTSIDE_COLLECTION_COVERAGE' });
    });
    it('independently rejects destinations outside coverage', () => {
        expect(serviceCoverageEligibility({ category: 'recovery', collectionCoverage: nationwide, destinationCoverage: local, collection: birmingham, destination: london }).reason).toBe('OUTSIDE_DESTINATION_COVERAGE');
    });
    it('needs only the vehicle location for inspection', () => {
        expect(serviceCoverageEligibility({ category: 'inspection', collectionCoverage: local, destinationCoverage: null, collection: birmingham }).eligible).toBe(true);
    });
    it('requires a destination for transport', () => {
        expect(serviceCoverageEligibility({ category: 'delivery', collectionCoverage: local, destinationCoverage: nationwide, collection: birmingham }).eligible).toBe(false);
    });
    it('uses exact postcode area matches instead of ambiguous prefix matches', () => {
        expect(coversLocation({ kind: 'POSTCODE_AREAS', areas: ['B'] }, birmingham)).toBe(true);
        expect(coversLocation({ kind: 'POSTCODE_AREAS', areas: ['B'] }, { postcode: 'BA1 1AA' })).toBe(false);
        expect(coversLocation({ kind: 'POSTCODE_AREAS', areas: ['SW'] }, { postcode: 'sw1a1aa' })).toBe(true);
    });
    it('fails closed for missing/invalid coverage, postcodes and coordinates', () => {
        expect(coversLocation(null, birmingham)).toBe(false);
        expect(coversLocation(nationwide, { postcode: 'not a postcode' })).toBe(false);
        expect(coversLocation(local, { postcode: 'B19 1ES' })).toBe(false);
        expect(coversLocation({ ...local, miles: -1 }, birmingham)).toBe(false);
        expect(coversLocation({ kind: 'POSTCODE_AREAS', areas: [] }, birmingham)).toBe(false);
        expect(() => providerDiscoveryMiles({ latitude: 91, longitude: 0 }, london.point)).toThrow();
    });
    it('supports the requested discovery radii with an explicit unlimited option', () => {
        for (const miles of [5, 10, 25, 50, 100]) expect(coversLocation({ ...local, miles }, birmingham)).toBe(true);
        expect(coversLocation(nationwide, london)).toBe(true);
        expect(providerDiscoveryMiles(birmingham.point, london.point)).toBeGreaterThan(100);
    });
});
