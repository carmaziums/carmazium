import { haversineMiles } from '../listings/search-geo';
import { normaliseUkPostcode, postcodeArea } from './service-validation';

export type GeoPoint = { latitude: number; longitude: number };
export type Coverage =
    | { kind: 'UK_NATIONWIDE' }
    | { kind: 'POSTCODE_AREAS'; areas: string[] }
    | { kind: 'RADIUS'; centre: GeoPoint; miles: number };
export type ServiceLocation = { postcode: string; point?: GeoPoint };

function validPoint(point?: GeoPoint): point is GeoPoint {
    return !!point && Number.isFinite(point.latitude) && Math.abs(point.latitude) <= 90 &&
        Number.isFinite(point.longitude) && Math.abs(point.longitude) <= 180;
}

/** Discovery radius only; never use this distance to price transport. */
export function providerDiscoveryMiles(base: GeoPoint, collection: GeoPoint): number {
    if (!validPoint(base) || !validPoint(collection)) throw new Error('Verified location coordinates are required.');
    return haversineMiles(base.latitude, base.longitude, collection.latitude, collection.longitude);
}

/** Unknown or incomplete coverage is ineligible, not an inferred nationwide service. */
export function coversLocation(coverage: Coverage | null, location: ServiceLocation): boolean {
    if (!coverage || !normaliseUkPostcode(location.postcode)) return false;
    switch (coverage.kind) {
        case 'UK_NATIONWIDE': return true;
        case 'POSTCODE_AREAS': {
            if (!Array.isArray(coverage.areas) || !coverage.areas.length || coverage.areas.length > 150) return false;
            if (coverage.areas.some(area => typeof area !== 'string' || !/^(?:[A-Z]{1,2}|GIR)$/.test(area))) return false;
            return coverage.areas.includes(postcodeArea(location.postcode)!);
        }
        case 'RADIUS':
            if (!validPoint(coverage.centre) || !validPoint(location.point) ||
                !Number.isFinite(coverage.miles) || coverage.miles < 0 || coverage.miles > 1000) return false;
            return providerDiscoveryMiles(coverage.centre, location.point) <= coverage.miles;
        default: return false;
    }
}

export function serviceCoverageEligibility(input: {
    category: 'delivery' | 'collection' | 'recovery' | 'inspection';
    collectionCoverage: Coverage | null;
    destinationCoverage: Coverage | null;
    collection: ServiceLocation;
    destination?: ServiceLocation;
}) {
    if (!['delivery', 'collection', 'recovery', 'inspection'].includes(input.category)) {
        return { eligible: false, reason: 'UNSUPPORTED_CATEGORY' } as const;
    }
    if (!coversLocation(input.collectionCoverage, input.collection)) return { eligible: false, reason: 'OUTSIDE_COLLECTION_COVERAGE' } as const;
    if (input.category !== 'inspection' && (!input.destination || !coversLocation(input.destinationCoverage, input.destination))) {
        return { eligible: false, reason: 'OUTSIDE_DESTINATION_COVERAGE' } as const;
    }
    return { eligible: true, reason: null } as const;
}
