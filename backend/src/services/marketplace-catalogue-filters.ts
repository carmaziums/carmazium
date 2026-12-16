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

/** Condition support is filtered before the global safety cap and discovery pagination.
 * CASE guards keep malformed JSON from reaching array/object operators.
 */
export function catalogueVehicleConditionPredicate(condition: string): Prisma.Sql {
    return Prisma.sql`(CASE
        WHEN r.category = 'inspection' THEN FALSE
        WHEN NOT (r.configuration ? 'transportVehicleConditions') THEN ${condition === 'RUNNING'}
        WHEN jsonb_typeof(r.configuration->'transportVehicleConditions') = 'object' THEN
            CASE WHEN ((r.configuration->'transportVehicleConditions') - 'version' - 'supported') = '{}'::jsonb
                AND r.configuration->'transportVehicleConditions'->'version' = '1'::jsonb
                AND jsonb_typeof(r.configuration->'transportVehicleConditions'->'supported') = 'array'
            THEN jsonb_array_length(r.configuration->'transportVehicleConditions'->'supported') BETWEEN 1 AND 3
                AND r.configuration->'transportVehicleConditions'->'supported' @> ${JSON.stringify([condition])}::jsonb
                AND (SELECT count(*) = count(DISTINCT c.value)
                    AND bool_and(jsonb_typeof(c.value) = 'string' AND c.value IN ('"RUNNING"'::jsonb, '"NON_RUNNING"'::jsonb, '"DAMAGED"'::jsonb))
                    FROM jsonb_array_elements(r.configuration->'transportVehicleConditions'->'supported') AS c(value))
            ELSE FALSE END
        ELSE FALSE END)`;
}
