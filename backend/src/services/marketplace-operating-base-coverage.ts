import { ConflictException } from '@nestjs/common';
import type { ApprovedOperatingBase } from './business-operating-base.service';
import { coversLocation, type ServiceLocation } from './marketplace-coverage';
import type { OfferingCategory, OfferingConfiguration } from './marketplace-offering-config';

export type OperatingBaseStamp = Pick<ApprovedOperatingBase, 'businessId' | 'submissionId' | 'revision'>;
export function requiresOperatingBase(category: OfferingCategory, configuration: OfferingConfiguration): boolean {
    return configuration.collectionCoverage?.kind === 'BASE_RADIUS' ||
        (category !== 'inspection' && configuration.destinationCoverage?.kind === 'BASE_RADIUS');
}

/** Postcode browsing is provisional. Only a checked property point can establish radius coverage. */
export function coversOfferingLocation(coverage: OfferingConfiguration['collectionCoverage'], location: ServiceLocation,
    base?: ApprovedOperatingBase, provisional = false): boolean {
    if (!coverage) return false;
    if (coverage.kind !== 'BASE_RADIUS') return coversLocation(coverage, location);
    if (!base) return false;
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

/** Only new admissions require a matching approved base. Accepted obligations are independent. */
export function assertQuotationOperatingBase(input: {
    category: OfferingCategory; configuration: OfferingConfiguration; businessId: string; operatingBase?: ApprovedOperatingBase;
}, details: unknown): void {
    if (!requiresOperatingBase(input.category, input.configuration)) return;
    const saved = details && typeof details === 'object' && !Array.isArray(details)
        ? (details as Record<string, unknown>).operatingBaseAuthority : undefined;
    const base = input.operatingBase;
    if (!base || !validStamp(saved) || saved.businessId !== input.businessId || saved.businessId !== base.businessId ||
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
