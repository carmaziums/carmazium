import { ConflictException } from '@nestjs/common';
import type { ApprovedOperatingBase } from './business-operating-base.service';
import { coversLocation, type ServiceLocation } from './marketplace-coverage';
import { normaliseUkPostcode } from './service-validation';
import type { OfferingCategory, OfferingConfiguration } from './marketplace-offering-config';
import type { PricingRule, RouteLeg } from './marketplace-pricing';

export type OperatingBaseStamp = Pick<ApprovedOperatingBase, 'businessId' | 'submissionId' | 'revision'>;
export type ProviderBaseLeg = Exclude<RouteLeg, 'COLLECTION_TO_DESTINATION'>;
export function providerBaseLegs(rule?: Pick<PricingRule, 'billableLegs'> | null): ProviderBaseLeg[] {
    return (rule?.billableLegs ?? []).filter((leg): leg is ProviderBaseLeg =>
        leg === 'BASE_TO_COLLECTION' || leg === 'DESTINATION_TO_BASE');
}
export function baseLegPricingSupported(category: OfferingCategory, rule: PricingRule): boolean {
    return category !== 'inspection' && ['MILEAGE', 'TIERED_MILEAGE', 'BANDED_MILEAGE'].includes(rule.model.kind);
}
export function requiresOperatingBase(category: OfferingCategory, configuration: OfferingConfiguration,
    baseLegPricingEnabled = false): boolean {
    return configuration.collectionCoverage?.kind === 'BASE_RADIUS' ||
        (category !== 'inspection' && configuration.destinationCoverage?.kind === 'BASE_RADIUS') ||
        (baseLegPricingEnabled && category !== 'inspection' && providerBaseLegs(configuration.pricing).length > 0);
}

/** Postcode browsing is provisional. Only a checked property point can establish radius coverage. */
export function coversOfferingLocation(coverage: OfferingConfiguration['collectionCoverage'], location: ServiceLocation,
    base?: ApprovedOperatingBase, provisional = false): boolean {
    if (!coverage) return false;
    if (coverage.kind !== 'BASE_RADIUS') return coversLocation(coverage, location);
    // Provisional means only the property location is unverified, not that the
    // provider's authority, configured radius or customer postcode may be invalid.
    if (!validApprovedOperatingBase(base) || !normaliseUkPostcode(location.postcode) ||
        !Number.isSafeInteger(coverage.miles) || coverage.miles < 1 || coverage.miles > 1000) return false;
    if (provisional) return true;
    return coversLocation({ kind: 'RADIUS', centre: base.point, miles: coverage.miles }, location);
}

/** No point, private address, evidence metadata or geocoder content belongs in this stamp. */
export function operatingBaseStamp(base: ApprovedOperatingBase): OperatingBaseStamp {
    return { businessId: base.businessId, submissionId: base.submissionId, revision: base.revision };
}
function validStamp(value: unknown): value is OperatingBaseStamp {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const stamp = value as Record<string, unknown>;
    return Object.keys(stamp).length === 3 && Object.keys(stamp).every(key => ['businessId', 'submissionId', 'revision'].includes(key)) &&
        ['businessId', 'submissionId'].every(key => typeof stamp[key] === 'string' && stamp[key].length > 0 &&
            stamp[key].length <= 128 && stamp[key].trim() === stamp[key]) &&
        Number.isSafeInteger(stamp.revision) && (stamp.revision as number) > 0 && (stamp.revision as number) <= 2147483647;
}

/** Recheck the transient snapshot against the same bounds as the approved-base
 * capture and stamp contracts; a matching stamp alone cannot validate its point. */
export function validApprovedOperatingBase(base?: ApprovedOperatingBase): base is ApprovedOperatingBase {
    if (!base || !validStamp(operatingBaseStamp(base)) || !base.point) return false;
    const { latitude, longitude, accuracyMetres } = base.point;
    return Number.isFinite(latitude) && latitude >= 49 && latitude <= 61 &&
        Number.isFinite(longitude) && longitude >= -9 && longitude <= 2.5 &&
        Number.isFinite(accuracyMetres) && accuracyMetres >= 1 && accuracyMetres <= 100;
}

/** Only new admissions require a matching approved base. Accepted obligations are independent. */
export function assertQuotationOperatingBase(input: {
    category: OfferingCategory; configuration: OfferingConfiguration; businessId: string; operatingBase?: ApprovedOperatingBase;
    baseLegPricingEnabled?: boolean;
}, details: unknown): void {
    if (!requiresOperatingBase(input.category, input.configuration, input.baseLegPricingEnabled)) return;
    const saved = details && typeof details === 'object' && !Array.isArray(details)
        ? (details as Record<string, unknown>).operatingBaseAuthority : undefined;
    const base = input.operatingBase;
    if (!validApprovedOperatingBase(base) || !validStamp(saved) || saved.businessId !== input.businessId || saved.businessId !== base.businessId ||
        saved.submissionId !== base.submissionId || saved.revision !== base.revision) {
        throw new ConflictException('The provider’s operating base changed. Calculate a new quotation before reserving or booking.');
    }
}

/** Explicit public contract. Keep existing customer fields; omit private admission authority and unknown keys. */
export function publicQuotationDetails(details: Record<string, unknown>): Record<string, unknown> {
    const keys = ['collectionPostcode', 'destinationPostcode', 'vehicleType', 'vehicleCondition', 'packageId',
        'preferredDate', 'collectionAddress', 'destinationAddress', 'precision', 'purchaseWorkspace'] as const;
    return Object.fromEntries(keys.filter(key => Object.prototype.hasOwnProperty.call(details, key)).map(key => [key, details[key]]));
}
