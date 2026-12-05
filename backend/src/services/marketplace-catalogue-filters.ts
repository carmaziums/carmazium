import { Prisma } from '@prisma/client';
import { postcodeArea } from './service-validation';

/** Indexed candidates only; full eligibility is rechecked before pagination.
 * Exact area membership (B is not BA/BR); no coordinates or road miles inferred.
 * All values are bound parameters, never SQL identifiers.
 */
export function catalogueCoveragePredicate(field: 'collectionCoverage' | 'destinationCoverage', postcode: string, includeBaseRadius = false): Prisma.Sql {
    const area = postcodeArea(postcode);
    if (!area) throw new Error('Validated UK postcode required for catalogue coverage.');
    return Prisma.sql`(r.configuration @> ${JSON.stringify({ [field]: { kind: 'UK_NATIONWIDE' } })}::jsonb
        OR r.configuration @> ${JSON.stringify({ [field]: { kind: 'POSTCODE_AREAS', areas: [area] } })}::jsonb
        ${includeBaseRadius ? Prisma.sql`OR r.configuration @> ${JSON.stringify({ [field]: { kind: 'BASE_RADIUS' } })}::jsonb` : Prisma.empty})`;
}
export function catalogueVehiclePredicate(vehicleType: string): Prisma.Sql {
    return Prisma.sql`r.configuration @> ${JSON.stringify({ vehicleTypes: [vehicleType] })}::jsonb`;
}
