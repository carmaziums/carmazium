import { requireReservationDate } from './marketplace-reservation-calendar';
import { comparisonWindows } from './marketplace-comparison-windows';
import { CUSTOMER_CHARGE_PREVIEW, CUSTOMER_CHARGE_POLICY, customerChargeSplit, hasCustomerCharge, storedCustomerCharge } from './marketplace-customer-charge';
import { assertSandboxDatabase, PROVIDER_FEE_SNAPSHOTS_FLAG, quotationProviderFeePolicy, hasQuotationProviderFeePolicy, assertSandboxQuotation, providerFeeSandbox } from './marketplace-fee-policy-snapshot';
import { ServiceCustomerPermissionsService } from './service-customer-permissions.service';
import { assertServiceAcceptingNewRequests } from './service-availability';
import { BadRequestException, ConflictException, Injectable, NotFoundException, Optional, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import axios from 'axios';
import { PrismaService } from '../prisma/prisma.service';
import { OfferingCategory, OfferingConfiguration, OFFERING_CATEGORIES, offeringMissingFields, parseOfferingConfiguration } from './marketplace-offering-config';
import { calculateMarketplacePrice, createQuotationSnapshot, MILLIMETRES_PER_MILE, PriceContext } from './marketplace-pricing';
import { ApplicablePricingRule, resolveMarketplacePricingAdjustments, validateAdjustmentApplicability } from './marketplace-pricing-context';
import { BusinessOperatingBaseService, type ApprovedOperatingBase } from './business-operating-base.service';
import { assertQuotationOperatingBase, baseLegPricingSupported, coversOfferingLocation, operatingBaseStamp, providerBaseLegs, publicQuotationDetails, requiresOperatingBase, validApprovedOperatingBase } from './marketplace-operating-base-coverage';
import { MarketplaceDiscovery, DISCOVERY_KEYS, DISCOVERY_ATTRIBUTION, type DiscoveryQuery } from './marketplace-discovery';
import { indexedDiscoveryRows } from './marketplace-discovery-index';
import { catalogueCoveragePredicate, catalogueVehiclePredicate, catalogueVehicleConditionPredicate } from './marketplace-catalogue-filters';
import { MarketplaceRoutingBudgetService } from './marketplace-routing-budget.service';
import { MarketplaceRoadRouting, type MarketplaceBasePostcodeRequest, type MarketplaceRoutingRequest } from './marketplace-road-routing';
import { requireUkPostcode } from './service-validation';
import { requireMarketplaceAddress } from './marketplace-address';
import { effectiveTransportVehicleConditions, isTransportVehicleCondition, supportsTransportVehicleCondition, validTransportConditionConfiguration } from './marketplace-vehicle-conditions';

export type CatalogueRow = {
    /** Internal authority only; public cards and quotation details use explicit allowlists. */
    operatingBase?: ApprovedOperatingBase; radiusCoverageEnabled?: boolean; baseLegPricingEnabled?: boolean;
    discoveryDistanceMiles?: number | null; discoveryRegion?: string | null; discoveryCounty?: string | null; discoveryDistrict?: string | null;
    accountRating?: number | null; accountReviewCount?: number; completedJobs?: number;
    id: string; capabilityId: string; category: OfferingCategory; revision: number; configuration: OfferingConfiguration;
    businessUserId: string; businessId: string; companyName: string; logo: string | null; businessAddress: string | null;
    capabilityStatus: string; verificationStatus: string; verificationExpiresAt: Date | null;
    businessVerified: boolean; kycStatus: string | null; emailVerified: boolean; serviceEnabled: boolean; publicProfileVisible: boolean;
};
function automaticAdjustmentsSupported(rule: ApplicablePricingRule, category: OfferingCategory): boolean {
    if (rule.adjustmentApplicability === undefined) return !rule.charges.length && !rule.discounts.length;
    try {
        validateAdjustmentApplicability(rule, rule.adjustmentApplicability);
        // Inspection requests have no condition fact. Never omit a conditional adjustment.
        return category !== 'inspection' || [...rule.adjustmentApplicability.charges, ...rule.adjustmentApplicability.discounts]
            .every(binding => binding.when.kind === 'ALWAYS' || binding.when.vehicleConditions === undefined);
    } catch { return false; }
}

/** One context builder for comparison and saved quotes; no caller-selected adjustments. */
function quotationPricingContext(rule: ApplicablePricingRule, category: OfferingCategory, details: Record<string, string>,
    route: { distanceMillimetres: number } | null, baseLegs: PriceContext['routeLegs'] = []): PriceContext {
    if (!automaticAdjustmentsSupported(rule, category)) throw new BadRequestException('Automatic pricing adjustments are not configured for this service.');
    const adjustments = rule.adjustmentApplicability === undefined ? { chargeIds: [], discountIds: [] }
        : resolveMarketplacePricingAdjustments(rule, { vehicleType: details.vehicleType,
            ...(category === 'inspection' ? {} : { vehicleCondition: details.vehicleCondition }) });
    return { routeLegs: [...(route ? [{ leg: 'COLLECTION_TO_DESTINATION' as const, distanceMillimetres: route.distanceMillimetres }] : []), ...baseLegs], ...adjustments };
}

/** Fixed rules can be checked without a paid route. Mileage rules are checked against
 * the actual route in comparison/quote; no minimum, discount or overflow is clamped.
 */
function fixedPricingAvailable(rule: ApplicablePricingRule, category: OfferingCategory, vehicleTypes: string[], conditions: readonly string[]): boolean {
    if (rule.model.kind !== 'FIXED' || !automaticAdjustmentsSupported(rule, category)) return true;
    try {
        for (const vehicleType of vehicleTypes) for (const vehicleCondition of conditions) calculateMarketplacePrice(rule,
            quotationPricingContext(rule, category, { vehicleType, vehicleCondition }, null));
        return true;
    } catch { return false; }
}

/** Listing and quoting apply the same current eligibility gate. Historical jobs are unaffected. */
export function marketplaceEligibility(row: CatalogueRow, now = new Date(), requireOperatingBase = true, requirePublicProfile = true): string[] {
    const reasons = offeringMissingFields(row.category, row.configuration);
    if (requirePublicProfile && row.publicProfileVisible !== true) reasons.push('publicProfileVisibility');
    const conditionsValid = validTransportConditionConfiguration(row.category, row.configuration);
    if (!conditionsValid) reasons.push('transportVehicleConditions');
    const conditions = conditionsValid && row.category !== 'inspection'
        ? effectiveTransportVehicleConditions(row.configuration).supported : ['RUNNING'];
    if (!row.businessVerified || row.kycStatus !== 'APPROVED' || !row.emailVerified) reasons.push('businessVerification');
    if (row.capabilityStatus !== 'APPROVED' || row.verificationStatus !== 'VERIFIED' || !row.verificationExpiresAt || !(new Date(row.verificationExpiresAt).getTime() > now.getTime())) reasons.push('serviceVerification');
    if (!row.serviceEnabled) reasons.push('servicePaused');
    if (requireOperatingBase && (
        (requiresOperatingBase(row.category, row.configuration) && !row.radiusCoverageEnabled) ||
        (requiresOperatingBase(row.category, row.configuration, row.baseLegPricingEnabled) &&
            (!validApprovedOperatingBase(row.operatingBase) || row.operatingBase.businessId !== row.businessId)))) reasons.push('verifiedOperatingCoordinates');
    if (!publicOperatingArea(row.businessAddress)) reasons.push('operatingPostcode');
    const rules = row.category === 'inspection' ? row.configuration.inspectionPackages.map(p => p.pricing) : row.configuration.pricing ? [row.configuration.pricing] : [];
    if (rules.some(p => p.model.kind === 'HOURLY' || (providerBaseLegs(p).length > 0 &&
        (!baseLegPricingSupported(row.category, p) || (requireOperatingBase && !row.baseLegPricingEnabled))) ||
        !automaticAdjustmentsSupported(p, row.category))) reasons.push('advancedPricingAutomation');
    const fixedRules = row.category === 'inspection' ? row.configuration.inspectionPackages : row.configuration.pricing
        ? [{ pricing: row.configuration.pricing, vehicleTypes: row.configuration.vehicleTypes }] : [];
    if (fixedRules.some(option => !fixedPricingAvailable(option.pricing, row.category, option.vehicleTypes, conditions))) reasons.push('invalidAutomaticPrice');
    return reasons;
}
/** Never disclose a registered/residential street address in marketplace cards. */
export function publicOperatingArea(address: string | null): string | null {
    return address?.toUpperCase().match(/\b([A-Z]{1,2}\d[A-Z\d]?)\s*\d[A-Z]{2}\b/)?.[1] ?? null;
}
const selection = Prisma.sql`SELECT r.id, r."capabilityId", r.category, r.revision, r.configuration,
    (SELECT round(avg(sr.rating)::numeric, 1)::double precision FROM seller_reviews sr JOIN seller_profiles sp ON sp.id = sr."sellerId" WHERE sp."userId" = u.id) AS "accountRating",
    (SELECT count(*)::integer FROM seller_reviews sr JOIN seller_profiles sp ON sp.id = sr."sellerId" WHERE sp."userId" = u.id) AS "accountReviewCount",
    -- Count settled real-money service jobs once across this shared account.
    -- Checkout mode is server-recorded; absent/unknown/sandbox modes earn no count.
    (SELECT count(*)::integer FROM service_jobs sj
      JOIN service_payments pay ON pay."jobId" = sj.id
      WHERE sj."contractorId" = p.id AND sj."customerId" <> u.id
        AND sj.status::text = 'RELEASED' AND sj."completedAt" IS NOT NULL AND sj."confirmedAt" IS NOT NULL
        AND sj."cancelledAt" IS NULL AND pay.status::text = 'RELEASED'
        AND pay."contractorId" = p.id AND pay."customerId" = sj."customerId"
        AND pay."grossPence" > 0 AND pay."grossPence" = sj."agreedAmountPence"
        AND pay."paidAt" IS NOT NULL AND pay."releasedAt" IS NOT NULL
        AND LEFT(pay."stripeCheckoutSessionId", 8) = 'cs_live_' AND LENGTH(pay."stripeCheckoutSessionId") > 8
        AND LEFT(pay."stripePaymentIntentId", 3) = 'pi_' AND LENGTH(pay."stripePaymentIntentId") > 3
        AND LEFT(pay."stripeTransferId", 3) = 'tr_' AND LENGTH(pay."stripeTransferId") > 3
        AND pay."refundAmountPence" = 0 AND pay."stripeRefundId" IS NULL
        AND pay."stripeRefundStatus" IS NULL AND pay."externalDisputeId" IS NULL AND pay."externalDisputeStatus" IS NULL) AS "completedJobs",
    u.id AS "businessUserId", b.id AS "businessId", b."companyName", b.logo, b."businessAddress",
    c.status::text AS "capabilityStatus", c."verificationStatus", c."verificationExpiresAt",
    b."isVerified" AS "businessVerified", k.status::text AS "kycStatus", u."isEmailVerified" AS "emailVerified",
    u."showPublicProfile" AS "publicProfileVisible",
    CASE WHEN r.category = 'inspection' THEN b."inspectionServicesEnabled" ELSE b."deliveryServicesEnabled" END AS "serviceEnabled"`;
const catalogueFrom = Prisma.sql`FROM service_offering_revisions r
    JOIN contractor_capabilities c ON c.id = r."capabilityId"
    JOIN contractor_profiles p ON p.id = c."contractorId"
    JOIN users u ON u.id = p."userId"
    JOIN dealer_profiles b ON b."userId" = u.id
    LEFT JOIN dealer_kycs k ON k."dealerProfileId" = b.id`;
const undeleted = Prisma.sql`p."deletedAt" IS NULL AND u."deletedAt" IS NULL AND b."deletedAt" IS NULL`;
const published = Prisma.sql`EXISTS (SELECT 1 FROM service_offering_publications e
    WHERE e."revisionId" = r.id AND e.action = 'PUBLISH' AND e.sequence = (
        SELECT MAX(e2.sequence) FROM service_offering_publications e2
        JOIN service_offering_revisions r2 ON r2.id = e2."revisionId"
        WHERE r2."capabilityId" = r."capabilityId" AND r2.category = r.category))`;

@Injectable()
export class MarketplaceCatalogueService {
    private readonly routing: MarketplaceRoadRouting;
    private readonly discovery: MarketplaceDiscovery;
    constructor(private readonly prisma: PrismaService, private readonly config: ConfigService,
        @Optional() budget?: MarketplaceRoutingBudgetService,
        @Optional() private readonly bases?: BusinessOperatingBaseService) {
        this.discovery = new MarketplaceDiscovery(config.get('TRADEXCHANGE_DISCOVERY_GEOGRAPHY_ENABLED') === 'true');
        this.routing = new MarketplaceRoadRouting(axios, { enabled: config.get('TRADEXCHANGE_ROAD_ROUTING_ENABLED') === 'true', googleMapsApiKey: config.get('GOOGLE_MAPS_API_KEY'), routingApi: config.get('TRADEXCHANGE_GOOGLE_ROUTING_API') }, { consume: async () => {
            // Missing DI in an isolated host never bypasses the paid-call ceiling.
            if (!budget) throw new ServiceUnavailableException('Automatic road quotations are temporarily unavailable. No booking or payment has been made.');
            await budget.consume();
        }, assertMatrixConfigured: () => {
            if (!budget) throw new ServiceUnavailableException('Provider road pricing is temporarily unavailable.');
            budget.assertMatrixConfigured();
        }, reserveMatrixElements: async total => {
            if (!budget) throw new ServiceUnavailableException('Provider road pricing is temporarily unavailable.');
            await budget.reserveMatrixElements(total);
        } });
    }
    private radiusEnabled() { return this.config.get('TRADEXCHANGE_BASE_RADIUS_COVERAGE_ENABLED') === 'true'; }
    private basePricingEnabled() { return this.config.get('TRADEXCHANGE_BASE_LEG_PRICING_ENABLED') === 'true'; }
    private assertBasePricingReady(row: CatalogueRow) {
        if (this.basePricingEnabled() && row.category !== 'inspection' && providerBaseLegs(row.configuration.pricing).length) {
            if (!this.bases) throw new ServiceUnavailableException('Provider operating-base pricing is temporarily unavailable.');
            this.routing.assertBaseMatrixReady();
        }
    }
    private async withOperatingBases(rows: CatalogueRow[], client: PrismaService | Prisma.TransactionClient = this.prisma): Promise<CatalogueRow[]> {
        const enabled = this.radiusEnabled(), pricingEnabled = this.basePricingEnabled(), bases = new Map<string, ApprovedOperatingBase>();
        if ((enabled || pricingEnabled) && this.bases) {
            const ids = [...new Set(rows.filter(row => requiresOperatingBase(row.category, row.configuration, pricingEnabled)).map(row => row.businessId))];
            // Existing candidate cap is 500. Resolve at most five bounded batches,
            // before pagination; no per-offer queries or provider geocoding.
            for (let offset = 0; offset < ids.length; offset += 100) {
                const batch = await this.bases.resolveApprovedBases(ids.slice(offset, offset + 100), client);
                for (const [id, base] of batch) bases.set(id, base);
            }
        }
        return rows.map(row => ({ ...row, radiusCoverageEnabled: enabled, baseLegPricingEnabled: pricingEnabled, operatingBase: bases.get(row.businessId) }));
    }
    private enabled() { if (this.config.get('TRADEXCHANGE_MARKETPLACE_ENABLED') !== 'true') throw new NotFoundException('Service marketplace is not available.'); }
    private async row(id: string, userId?: string, db: PrismaService | Prisma.TransactionClient = this.prisma, hydrateBase = true): Promise<CatalogueRow> {
        const rows = await db.$queryRaw<CatalogueRow[]>(Prisma.sql`${selection} ${catalogueFrom} WHERE r.id = ${id} AND ${undeleted} AND ${userId ? Prisma.sql`u.id = ${userId}` : published}`);
        if (!rows[0]) throw new NotFoundException('Service not found.');
        return hydrateBase ? (await this.withOperatingBases(rows, db))[0] : rows[0];
    }
    /** Lock all eligibility authority through commit; no external calls here.
     * KYC invalidation locks KYC then the business. Other writers and booking
     * callers can already own user/provider/capability rows, so every acquisition
     * is NOWAIT: a concurrent edit intentionally returns 409 instead of creating
     * a wait cycle while holding a partial authority set. Never retry inside tx.
     */
    private async lockedRow(tx: Prisma.TransactionClient, id: string, ownerId?: string, exclusive = false, hydrateBase = true): Promise<CatalogueRow> {
        type Binding = { capabilityId: string; contractorId: string; businessUserId: string; businessId: string; kycId: string | null };
        const identity = Prisma.sql`SELECT c.id AS "capabilityId", p.id AS "contractorId", u.id AS "businessUserId",
            b.id AS "businessId", k.id AS "kycId"`;
        const scope = Prisma.sql`${catalogueFrom} WHERE r.id = ${id} AND ${undeleted}
            ${ownerId ? Prisma.sql`AND u.id = ${ownerId}` : Prisma.empty}`;
        const [candidate] = await tx.$queryRaw<Binding[]>(Prisma.sql`${identity} ${scope}`);
        if (!candidate) throw new NotFoundException('Service not found.');
        const changed = () => new ConflictException('The provider’s details are changing. Refresh and try again.');
        let locked: Binding | undefined;
        try {
            // The nullable KYC join cannot be locked by the outer SELECT. Lock
            // this exact candidate first; replacement/absence is checked below.
            const kycs = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT id FROM dealer_kycs WHERE id = ${candidate.kycId ?? null}
                AND "dealerProfileId" = ${candidate.businessId} FOR SHARE NOWAIT`);
            if (candidate.kycId != null && (kycs.length !== 1 || kycs[0].id !== candidate.kycId)) throw changed();
            [locked] = await tx.$queryRaw<Binding[]>(Prisma.sql`${identity} ${scope}
                ${ownerId || exclusive ? Prisma.sql`FOR UPDATE OF c NOWAIT` : Prisma.sql`FOR SHARE OF c NOWAIT`}
                FOR SHARE OF p, u, b NOWAIT`);
        } catch (error) {
            // Prisma wraps raw SQL lock_not_available in P2010/meta.code.
            // Propagate immediately so every caller rolls back its entire tx.
            const code = (error as { code?: string; meta?: { code?: string } })?.code;
            if (code === '55P03' || (code === 'P2010' && (error as { meta?: { code?: string } }).meta?.code === '55P03')) throw changed();
            throw error;
        }
        const sameBinding = (value: Binding | undefined) => !!value &&
            (['capabilityId', 'contractorId', 'businessUserId', 'businessId', 'kycId'] as const)
                .every(key => candidate[key] === value[key]);
        if (!sameBinding(locked)) throw changed();
        // A locking join can re-evaluate tuples changed after its statement
        // snapshot. Independently recapture the canonical graph under the locks.
        const [current] = await tx.$queryRaw<Binding[]>(Prisma.sql`${identity} ${scope}`);
        if (!sameBinding(current)) throw changed();
        // The pre-lock candidate is never eligibility authority. All canonical
        // rows (including whole-KYC status) are stable for this fresh read.
        return this.row(id, ownerId, tx, hydrateBase);
    }
    /** Bookmarks store a business, never a revision or private provider snapshot. */
    async lockSaveableBusiness(tx: Prisma.TransactionClient, businessId: string): Promise<void> {
        this.enabled();
        const candidates = await tx.$queryRaw<CatalogueRow[]>(Prisma.sql`${selection} ${catalogueFrom}
            WHERE b.id = ${businessId} AND ${undeleted} AND ${published} ORDER BY r.id LIMIT 501`);
        if (candidates.length > 500) throw new NotFoundException('Provider not available.');
        const eligible = (await this.withOperatingBases(candidates, tx)).filter(row => !marketplaceEligibility(row).length);
        if (!eligible.length) throw new NotFoundException('Provider not available.');
        const current = await this.lockedRow(tx, eligible[0].id);
        if (current.businessId !== businessId || marketplaceEligibility(current).length)
            throw new NotFoundException('Provider not available.');
    }
    private savedScope(actorId?: string): Prisma.Sql {
        if (actorId === undefined) return Prisma.empty;
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(actorId))
            throw new BadRequestException('Invalid saved provider scope.');
        return Prisma.sql`AND EXISTS (SELECT 1 FROM saved_marketplace_providers saved
            WHERE saved."userId" = ${actorId} AND saved."businessId" = b.id)`;
    }
    /** Capacity operations share publication/insurance/KYC locks; no external calls here. */
    async lockReservationRevision(tx: Prisma.TransactionClient, id: string, exclusive = false, quotationDetails?: unknown, snapshot?: unknown) {
        this.enabled();
        const row = await this.lockedRow(tx, id, undefined, exclusive);
        assertServiceAcceptingNewRequests(row.category === 'inspection' ? 'INSPECTION' : 'DELIVERY');
        if (marketplaceEligibility(row).length) throw new ConflictException('This provider is not eligible for new reservations.');
        assertQuotationOperatingBase(row, quotationDetails);
        this.assertQuotedCondition(row, quotationDetails);
        if (this.customerChargePreview() || hasCustomerCharge(quotationDetails)) {
            if (!this.customerBookingTest())
                throw new ConflictException('Customer service charge quotations are estimates only. Booking is not available.');
            await assertSandboxDatabase(tx,this.config);
            const details=quotationDetails as Record<string,unknown>;
            const proof=details?.customerChargeConsent as Record<string,unknown>;
            // This is a stored quote. New quotes always require the current version.
            const version=typeof proof?.termsVersion==='string' ? proof.termsVersion : undefined;
            const expected=await quotationProviderFeePolicy(tx,row,new Date(),true,version);
            if (details?.customerChargePolicy!==CUSTOMER_CHARGE_POLICY || hasQuotationProviderFeePolicy(details) ||
                !proof || Object.keys(proof).length!==Object.keys(expected).length ||
                Object.entries(expected).some(([key,value])=>proof[key]!==value))
                throw new ConflictException('Calculate a new quotation with the current supplier agreement.');
            try { storedCustomerCharge(snapshot); }
            catch { throw new ConflictException('The customer price needs review.'); }
            return row;
        }
        await assertSandboxQuotation(tx, this.config, quotationDetails, row, this.config.get(PROVIDER_FEE_SNAPSHOTS_FLAG) === 'true');
        return row;
    }
    private assertQuotedCondition(row: CatalogueRow, details: unknown) {
        if (row.category === 'inspection') return;
        const condition = details && typeof details === 'object' && !Array.isArray(details)
            ? (details as Record<string, unknown>).vehicleCondition : undefined;
        if (!supportsTransportVehicleCondition(row.configuration, condition))
            throw new ConflictException('This provider does not support the quoted vehicle condition. Calculate a new quotation.');
    }
    async lockExistingBookingRevision(tx: Prisma.TransactionClient, id: string, providerUserId: string) {
        // Existing obligations do not depend on later profile visibility, base withdrawal
        // or radius activation flags. Preserve every other eligibility check.
        const row = await this.lockedRow(tx, id, providerUserId, false, false);
        if (marketplaceEligibility(row, undefined, false, false).length) throw new ConflictException('The provider is not eligible to confirm this booking.');
        return row;
    }
    private customerChargePreview() {
        return this.config.get(CUSTOMER_CHARGE_PREVIEW) === 'true';
    }

    private customerBookingTest() {
        return this.customerChargePreview() && providerFeeSandbox(this.config) &&
            this.config.get('TRADEXCHANGE_CUSTOMER_CHARGE_BOOKING_TEST') === 'true';
    }

    private customerPrice<T extends { grossPence: number }>(price: T) {
        return this.customerChargePreview() ? { ...price, ...customerChargeSplit(price.grossPence) } : price;
    }

    private card(row: CatalogueRow) {
        const c = row.configuration;
        return { ...(this.customerChargePreview() ? { customerServiceChargePercent: 3 } : {}), id: row.id, category: row.category, businessUserId: row.businessUserId, businessId: row.businessId,
            discoveryDistanceMiles: row.discoveryDistanceMiles === undefined ? undefined : row.discoveryDistanceMiles === null ? null : Math.round(row.discoveryDistanceMiles * 10) / 10,
            discoveryRegion: row.discoveryRegion, discoveryCounty: row.discoveryCounty, discoveryDistrict: row.discoveryDistrict,
            completedJobs: Number.isSafeInteger(row.completedJobs) && row.completedJobs! >= 0 ? row.completedJobs! : null,
            rating: { average: row.accountReviewCount ? row.accountRating : null, count: row.accountReviewCount ?? 0 },
            businessName: row.companyName, logo: row.logo, operatingArea: publicOperatingArea(row.businessAddress),
            profileHref: `/profile/${row.businessUserId}#service-${row.category}`,
            title: c.title, description: c.description, vehicleTypes: c.vehicleTypes,
            ...(row.category !== 'inspection' ? { transportVehicleConditions: effectiveTransportVehicleConditions(c) } : {}),
            collectionCoverage: c.collectionCoverage, destinationCoverage: c.destinationCoverage,
            coverageRequiresAddress: requiresOperatingBase(row.category, c),
            pricing: c.pricing, inspectionPackages: c.inspectionPackages,
            workingHours: c.availability?.weekly ?? [], timeZone: 'Europe/London',
            verified: true, instantBookingAvailable: false };
    }
    async readiness(userId: string, id: string) {
        this.enabled(); const row = await this.row(id, userId);
        this.assertBasePricingReady(row);
        return { revisionId: row.id, reasons: marketplaceEligibility(row), eligible: marketplaceEligibility(row).length === 0 };
    }
    async publish(userId: string, id: string, action: unknown) {
        this.enabled();
        if (action !== 'PUBLISH' && action !== 'PAUSE') throw new BadRequestException('Choose publish or pause.');
        return this.prisma.$transaction(async tx => {
            // Lock the capability to serialize with draft saves; require the latest revision for publication.
            const row = await this.lockedRow(tx, id, userId);
            if (action === 'PUBLISH') {
                this.assertBasePricingReady(row);
                const newer = await tx.$queryRaw<any[]>(Prisma.sql`SELECT id FROM service_offering_revisions WHERE "capabilityId" = ${row.capabilityId} AND category = ${row.category} AND revision > ${row.revision} LIMIT 1`);
                if (newer.length) throw new ConflictException('Reload the latest settings before publishing.');
                const reasons = marketplaceEligibility(row);
                if (reasons.length) throw new BadRequestException(`Complete publication requirements: ${reasons.join(', ')}.`);
            }
            await tx.$executeRaw(Prisma.sql`INSERT INTO service_offering_publications ("revisionId", "actorUserId", action) VALUES (${id}, ${userId}, ${action})`);
            return { revisionId: id, published: action === 'PUBLISH' };
        });
    }
    private async eligibleRows(query: DiscoveryQuery & { category?: string; businessUserId?: string; name?: string; collectionPostcode?: string; destinationPostcode?: string; vehicleType?: string; vehicleCondition?: string; page?: string }, savedByActorId?: string) {
        this.enabled();
        if (Object.entries(query).some(([key, value]) => !['category', 'businessUserId', 'name', 'collectionPostcode', 'destinationPostcode', 'vehicleType', 'vehicleCondition', 'page', ...DISCOVERY_KEYS].includes(key) || typeof value !== 'string' || value.length > 120)) throw new BadRequestException('Invalid search filters.');
        this.discovery.parse(query);
        if (query.category && !OFFERING_CATEGORIES.includes(query.category as OfferingCategory)) throw new BadRequestException('Unsupported category.');
        if (query.vehicleCondition !== undefined && (!isTransportVehicleCondition(query.vehicleCondition) || query.category === 'inspection'))
            throw new BadRequestException('Choose a valid transport vehicle condition.');
        const page = Number(query.page ?? 1);
        if (!Number.isInteger(page) || page < 1 || page > 1000) throw new BadRequestException('Invalid page.');
        const collection = query.collectionPostcode ? requireUkPostcode(query.collectionPostcode, 'Collection postcode') : null;
        const destination = query.destinationPostcode ? requireUkPostcode(query.destinationPostcode, 'Destination postcode') : null;
        // Indexed coverage and vehicle candidates are filtered before the safety cap.
        // Final eligibility remains checked below; booking-radius coverage still requires a verified base.
        const where = Prisma.sql`${undeleted} AND ${published}
            ${this.savedScope(savedByActorId)}
            AND c.status::text = 'APPROVED' AND c."verificationStatus" = 'VERIFIED' AND c."verificationExpiresAt" > CURRENT_TIMESTAMP
            AND b."isVerified" AND k.status::text = 'APPROVED' AND u."isEmailVerified" AND u."showPublicProfile" = true
            ${query.category ? Prisma.sql`AND r.category = ${query.category}` : Prisma.empty}
            ${query.businessUserId ? Prisma.sql`AND u.id = ${query.businessUserId}` : Prisma.empty}
            ${query.name ? Prisma.sql`AND POSITION(lower(${query.name.slice(0, 120)}) IN lower(b."companyName")) > 0` : Prisma.empty}
            AND CASE WHEN r.category = 'inspection' THEN b."inspectionServicesEnabled" ELSE b."deliveryServicesEnabled" END
            ${collection ? Prisma.sql`AND ${catalogueCoveragePredicate('collectionCoverage', collection, this.radiusEnabled())}` : Prisma.empty}
            ${destination ? Prisma.sql`AND (r.category = 'inspection' OR ${catalogueCoveragePredicate('destinationCoverage', destination, this.radiusEnabled())})` : Prisma.empty}
            ${query.vehicleType ? Prisma.sql`AND ${catalogueVehiclePredicate(query.vehicleType)}` : Prisma.empty}
            ${query.vehicleCondition ? Prisma.sql`AND ${catalogueVehicleConditionPredicate(query.vehicleCondition)}` : Prisma.empty}
            `;
        const indexed = this.config.get('TRADEXCHANGE_DISCOVERY_INDEX_ENABLED') === 'true' && this.discovery.parse(query).active;
        const rows = indexed
            ? await indexedDiscoveryRows<CatalogueRow>(this.prisma, this.discovery, query, selection, catalogueFrom, where)
            : await this.prisma.$queryRaw<CatalogueRow[]>(Prisma.sql`${selection} ${catalogueFrom} WHERE ${where}
                ORDER BY b."companyName", u.id, r.category LIMIT 501`);
        if (rows.length > 500) throw new BadRequestException('Narrow your service or business search.');
        const hydrated = await this.withOperatingBases(rows);
        const eligible = hydrated.filter(r => !marketplaceEligibility(r).length &&
            (!query.vehicleType || r.configuration.vehicleTypes.includes(query.vehicleType)) &&
            (!query.vehicleCondition || (r.category !== 'inspection' && supportsTransportVehicleCondition(r.configuration, query.vehicleCondition))) &&
            (!collection || this.covered(r.configuration.collectionCoverage, collection, r.operatingBase)) &&
            (!destination || r.category === 'inspection' || this.covered(r.configuration.destinationCoverage, destination, r.operatingBase)));
        if (indexed && this.discovery.parse(query).nearest) eligible.sort((a, b) => a.discoveryDistanceMiles! - b.discoveryDistanceMiles! ||
            a.companyName.localeCompare(b.companyName) || a.businessUserId.localeCompare(b.businessUserId) || a.category.localeCompare(b.category));
        return { eligible: indexed ? eligible : await this.discovery.filter(eligible, query), page };
    }
    async list(query: Parameters<MarketplaceCatalogueService['eligibleRows']>[0], savedByActorId?: string) {
        const { eligible, page } = await this.eligibleRows(query, savedByActorId);
        return { items: eligible.slice((page - 1) * 20, page * 20).map(r => this.card(r)), total: eligible.length, page, pageSize: 20, discoveryAttribution: this.discovery.parse(query).active ? DISCOVERY_ATTRIBUTION : null };
    }

    /** Read-only comparison: one route, every eligible offer, global price order.
     * Selection still obtains an immutable quotation and checks capacity.
     */
    async compare(input: unknown, savedByActorId?: string) {
        this.enabled();
        const allowed = ['category', 'name', 'collectionPostcode', 'destinationPostcode', 'vehicleType', 'vehicleCondition', 'preferredDate', 'page', 'comparisonVersion', 'comparisonOrder', ...DISCOVERY_KEYS];
        if (!input || typeof input !== 'object' || Array.isArray(input) ||
            Object.entries(input).some(([key, value]) => !allowed.includes(key) || typeof value !== 'string' || value.length > 120)) {
            throw new BadRequestException('Invalid comparison fields.');
        }
        const body = input as Record<string, string>;
        if (!OFFERING_CATEGORIES.includes(body.category as OfferingCategory)) throw new BadRequestException('Choose a service category.');
        if (body.comparisonVersion !== undefined && !/^[a-f0-9]{64}$/.test(body.comparisonVersion)) {
            throw new BadRequestException('Invalid comparison version. Please compare again.');
        }
        const order=body.comparisonOrder ?? 'price';
        if (!['price','nearest','earliest'].includes(order)) throw new BadRequestException('Choose a supported comparison order.');
        if (order==='earliest' && this.config.get('TRADEXCHANGE_CAPACITY_HOLDS_ENABLED')!=='true')
            throw new BadRequestException('Calendar comparison is unavailable. Choose lowest total or nearest instead.');
        const category = body.category as OfferingCategory;
        // Directory/profile reads and offline inspection package comparisons remain available.
        // Transport comparison consumes routing credits even though it creates no quotation.
        if (category !== 'inspection') assertServiceAcceptingNewRequests('DELIVERY');
        // A broken enabled matrix configuration must fail the whole comparison,
        // never make provider-leg offers silently disappear from price ordering.
        if (category !== 'inspection' && this.basePricingEnabled()) {
            if (!this.bases) throw new ServiceUnavailableException('Provider operating-base pricing is temporarily unavailable.');
            this.routing.assertBaseMatrixReady();
        }
        const collectionPostcode = requireUkPostcode(body.collectionPostcode, 'Collection postcode');
        const destinationPostcode = category === 'inspection' ? null : requireUkPostcode(body.destinationPostcode, 'Destination postcode');
        if (!body.vehicleType) throw new BadRequestException('Choose a vehicle type.');
        if (category === 'inspection' && (body.destinationPostcode !== undefined || body.vehicleCondition !== undefined)) throw new BadRequestException('An inspection only needs the vehicle location and type.');
        if (category !== 'inspection' && !isTransportVehicleCondition(body.vehicleCondition)) throw new BadRequestException('Choose a valid vehicle condition.');
        this.validateDate(body.preferredDate);
        const filters: Parameters<MarketplaceCatalogueService['eligibleRows']>[0] = { ...Object.fromEntries(DISCOVERY_KEYS.filter(key => body[key] !== undefined).map(key => [key, body[key]])), category, collectionPostcode, ...(destinationPostcode ? { destinationPostcode } : {}), vehicleType: body.vehicleType, ...(category !== 'inspection' ? { vehicleCondition: body.vehicleCondition } : {}), ...(body.name ? { name: body.name } : {}), ...(body.page ? { page: body.page } : {}) };
        // Only an explicit nearest comparison can reuse the journey postcode.
        // Preserve supplied centres and let discovery reject incomplete coordinates.
        const useJourneyCentre = order === 'nearest' && !filters.nearPostcode &&
            filters.latitude === undefined && filters.longitude === undefined;
        if (order === 'nearest') filters.sort = 'nearest';
        if (useJourneyCentre) filters.nearPostcode = collectionPostcode;
        if (order==='earliest' && body.preferredDate) requireReservationDate(body.preferredDate);
        const first = await this.eligibleRows(filters, savedByActorId);
        const works = (row: CatalogueRow) => this.worksOn(row.configuration, body.preferredDate);
        // Avoid chargeable journey and depot lookups for fully occupied transport
        // providers. Re-read all candidates after routing so a newly available
        // provider is included or triggers a retry if its private legs are missing.
        const availableTransport = async (rows: CatalogueRow[], now: Date) => {
            if (order !== 'earliest' || !destinationPostcode) return rows;
            const window = await comparisonWindows(this.prisma, rows, body.preferredDate, now);
            return rows.filter(row => window(row) !== null);
        };
        const candidates = await availableTransport(first.eligible.filter(works), new Date());
        if (destinationPostcode && candidates.length && this.config.get('TRADEXCHANGE_ROUTE_SNAPSHOT_APPROVED') !== 'true') throw new ServiceUnavailableException('Automatic road quotations are awaiting routing activation. No booking or payment has been made.');
        const baseBindings = new Map(candidates.filter(row => row.baseLegPricingEnabled &&
            providerBaseLegs(row.configuration.pricing).length).map(row => {
            if (!row.operatingBase) throw new ConflictException('A provider operating base changed. Please compare again.');
            return [row.id, operatingBaseStamp(row.operatingBase)] as const;
        }));
        let baseDistances = new Map<string, PriceContext['routeLegs']>();
        let route: Awaited<ReturnType<MarketplaceRoadRouting['postcodeRoute']>> | null = null;
        if (destinationPostcode && candidates.length) {
            assertServiceAcceptingNewRequests('DELIVERY');
            if (baseBindings.size) {
                const scope = this.routing.createRequestContext();
                try {
                    baseDistances = await this.postcodeBasePricing(scope, candidates, collectionPostcode, destinationPostcode);
                    assertServiceAcceptingNewRequests('DELIVERY');
                    route = await scope.postcodeRoute(collectionPostcode, destinationPostcode);
                } finally { scope.dispose(); }
            } else route = await this.routing.postcodeRoute(collectionPostcode, destinationPostcode);
            if (!route || route.collectionPostcode !== collectionPostcode || route.destinationPostcode !== destinationPostcode ||
                route.precision !== 'POSTCODE_ESTIMATE' || !Number.isSafeInteger(route.distanceMillimetres) ||
                route.distanceMillimetres < 0 || route.distanceMillimetres > 100_000_000_000) {
                throw new ServiceUnavailableException('The shared road route could not be verified. Please compare again.');
            }
        }
        // Recheck the full candidate set after routing, before any price order.
        const refreshed = route ? (await this.eligibleRows(filters, savedByActorId)).eligible.filter(works) : candidates;
        const checkedAt = new Date();
        const findWindow = order === 'earliest' ? await comparisonWindows(this.prisma, refreshed, body.preferredDate, checkedAt) : null;
        const current = findWindow && destinationPostcode ? refreshed.filter(row => findWindow(row) !== null) : refreshed;
        const currentById = new Map(current.map(row => [row.id, row]));
        for (const [id, authority] of baseBindings) {
            const row = currentById.get(id);
            if (!row) throw new ConflictException('A provider operating base or eligibility changed. Please compare again.');
            assertQuotationOperatingBase(row, { operatingBaseAuthority: authority });
        }
        // The shared journey is valid for every currently eligible revision, including
        // offers published while routing. Private mileage belongs only to the revision
        // checked above. Never omit a new competitor or reuse another provider's legs.
        for (const row of current) {
            if (row.category !== 'inspection' && providerBaseLegs(row.configuration.pricing).length &&
                (!baseBindings.has(row.id) || !baseDistances.has(row.id))) {
                throw new ConflictException('Provider prices changed while we calculated mileage. Please compare again for updated prices.');
            }
        }
        let unavailablePriceCount = 0;
        const items = current.flatMap(row => {
            const configuration = parseOfferingConfiguration(row.category, row.configuration);
            const options = row.category === 'inspection'
                ? configuration.inspectionPackages.filter(pkg => pkg.vehicleTypes.includes(body.vehicleType)).map(pkg => ({ rule: pkg.pricing, package: { id: pkg.id, name: pkg.name, description: pkg.description, includedChecks: pkg.includedChecks, durationMinutes: pkg.durationMinutes } }))
                : [{ rule: configuration.pricing!, package: null }];
            return options.flatMap(option => {
                const window=findWindow?.(row,option.package?.durationMinutes);
                if (findWindow && !window) return [];
                let price: ReturnType<typeof calculateMarketplacePrice>;
                try {
                    // Only pure per-offer pricing is isolated. Database, auth and routing
                    // failures still abort the request instead of returning partial results.
                    price = this.customerPrice(calculateMarketplacePrice(option.rule, quotationPricingContext(option.rule, row.category, body, route, baseDistances.get(row.id))));
                } catch { unavailablePriceCount++; return []; }
                return [{ provider: this.card(row), package: option.package, price, ...(window ? {window} : {}) }];
            });
        }).sort((a, b) =>
            (order==='nearest' ? currentById.get(a.provider.id)!.discoveryDistanceMiles! - currentById.get(b.provider.id)!.discoveryDistanceMiles! : 0) ||
            (a.window?.startsAt ?? '').localeCompare(b.window?.startsAt ?? '') ||
            a.price.grossPence - b.price.grossPence ||
            a.provider.businessName.localeCompare(b.provider.businessName, 'en-GB') ||
            a.provider.id.localeCompare(b.provider.id) || (a.package?.id ?? '').localeCompare(b.package?.id ?? ''));
        // Compare the complete public price order, including off-page offers. This
        // is a consistency check only. Always recompute eligibility and prices.
        const comparisonVersion = createHash('sha256').update(JSON.stringify([
            route?.distanceMillimetres ?? null, unavailablePriceCount,
            ...(order==='price' ? [] : [order]),
            items.map(item => [item.provider.id, item.package?.id ?? null, item.price,
                ...(item.window ? [item.window] : []), ...(order==='nearest' ? [item.provider.discoveryDistanceMiles] : [])]),
        ])).digest('hex');
        if (body.comparisonVersion !== undefined && body.comparisonVersion !== comparisonVersion) {
            throw new ConflictException('The available offers or prices changed. Compare again to see the latest results from page one.');
        }
        if (category !== 'inspection') assertServiceAcceptingNewRequests('DELIVERY');
        const calculatedAt = new Date();
        const expires=Math.min(calculatedAt.getTime()+15*60_000,items[0]?.window ? Date.parse(items[0].window.startsAt) : Infinity);
        if (expires<=calculatedAt.getTime()) throw new ConflictException('Availability changed. Please compare again.');
        return {
            comparisonVersion,comparisonOrder:order,
            discoveryAttribution: this.discovery.parse(filters).active ? DISCOVERY_ATTRIBUTION : null,
            items: items.slice((first.page - 1) * 20, first.page * 20), total: items.length, page: first.page, pageSize: 20, unavailablePriceCount,
            details: { category, collectionPostcode, destinationPostcode, vehicleType: body.vehicleType, vehicleCondition: category === 'inspection' ? null : body.vehicleCondition, preferredDate: body.preferredDate ?? null },
            calculatedAt: calculatedAt.toISOString(), expiresAt: new Date(expires).toISOString(),
            routeMiles: route ? route.distanceMillimetres / MILLIMETRES_PER_MILE : null, attribution: route?.attribution ?? null,
            precision: 'POSTCODE_ESTIMATE', bookingAvailable: false, reservationAvailable: false,
            availability: order === 'earliest' ? 'PROVISIONAL_WINDOWS' : body.preferredDate ? 'WORKING_DAY_ONLY' : 'DATE_REQUIRED',
            message: (order==='earliest' ? 'Earliest provisional start first '+(body.preferredDate?'on the selected date.':'over the next 30 days including today.')+' Only options with a matching window are shown. No time is reserved.'
                : order==='nearest' ? 'Nearest provider base first by straight-line distance from ' + (useJourneyCentre ? 'the vehicle postcode (' + collectionPostcode + ').' : 'your chosen search location.')
                : 'Published prices for the same service details, lowest total first.') +
                ' Full addresses, a fresh quotation and confirmed capacity are required before booking.' +
                (items.some(item => item.provider.coverageRequiresAddress) ? ' Radius coverage requires full addresses and is not confirmed by this postcode comparison.' : '') +
                (unavailablePriceCount ? ` ${unavailablePriceCount} offer(s) could not calculate a price for these details and are excluded.` : ''),
        };
    }
    /** One complete matrix plan for every eligible priced base, before pagination. */
    private async postcodeBasePricing(scope: MarketplaceRoutingRequest, rows: CatalogueRow[], collection: string, destination: string) {
        const plans = new Map<string, MarketplaceBasePostcodeRequest>();
        const bindings = new Map<string, string>();
        for (const row of rows) {
            const legs = row.baseLegPricingEnabled && row.category !== 'inspection' ? providerBaseLegs(row.configuration.pricing) : [];
            if (!legs.length) continue;
            if (!row.operatingBase) throw new ConflictException('A provider operating base changed. Please compare again.');
            const key = JSON.stringify(operatingBaseStamp(row.operatingBase));
            const previous = plans.get(key);
            plans.set(key, { base: row.operatingBase, legs: [...new Set([...(previous?.legs ?? []), ...legs])] });
            bindings.set(row.id, key);
        }
        const entries = [...plans.entries()], requests = entries.map(([, request]) => request);
        if (!requests.length) return new Map<string, PriceContext['routeLegs']>();
        const results = await scope.approvedBasePostcodeRoutes(requests, collection, destination);
        const invalid = () => new ServiceUnavailableException('Provider road prices could not be verified. Please compare again.');
        if (!Array.isArray(results) || results.length !== requests.length) throw invalid();
        const distances = new Map<string, PriceContext['routeLegs']>();
        const seen = new Set<number>();
        for (const result of results) {
            if (!result || !Number.isInteger(result.index) || result.index < 0 || result.index >= requests.length || seen.has(result.index)) throw invalid();
            seen.add(result.index);
            const expected = new Set(requests[result.index].legs);
            if (!Array.isArray(result.legs) || result.legs.length !== expected.size) throw invalid();
            const legs: PriceContext['routeLegs'] = [];
            for (const leg of result.legs) {
                if (!leg || !expected.delete(leg.leg) || leg.precision !== 'POSTCODE_ESTIMATE' ||
                    !Number.isSafeInteger(leg.distanceMillimetres) || leg.distanceMillimetres < 0 || leg.distanceMillimetres > 100_000_000_000) throw invalid();
                legs.push({ leg: leg.leg, distanceMillimetres: leg.distanceMillimetres });
            }
            if (expected.size) throw invalid();
            distances.set(entries[result.index][0], legs);
        }
        return new Map([...bindings].map(([id, key]) => [id, distances.get(key)!]));
    }
    private validateDate(value?: string) {
        if (value === undefined) return;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) throw new BadRequestException('Choose a valid service date.');
        const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
        if (value < today) throw new BadRequestException('Choose a current or future service date.');
    }
    private worksOn(configuration: OfferingConfiguration, date?: string) {
        return date === undefined || !!configuration.availability && !configuration.availability.unavailableDates.includes(date) &&
            configuration.availability.weekly.some(window => window.day === new Date(date + 'T12:00:00Z').getUTCDay());
    }

    private covered(coverage: OfferingConfiguration['collectionCoverage'], postcode: string, base?: ApprovedOperatingBase) {
        return coversOfferingLocation(coverage, { postcode }, base, true);
    }
    private async operatingBaseAddressRoute(row: CatalogueRow, collection: string, destination: string | null,
        collectionAddress: string, destinationAddress: string | null) {
        const scope = this.routing.createRequestContext();
        try {
            const c = row.configuration;
            const wanted = row.baseLegPricingEnabled && row.category !== 'inspection' ? providerBaseLegs(c.pricing) : [];
            const collectionEndpoint = c.collectionCoverage?.kind === 'BASE_RADIUS' || wanted.includes('BASE_TO_COLLECTION')
                ? await scope.verifyProperty(collection, collectionAddress) : undefined;
            const destinationEndpoint = destination && (c.destinationCoverage?.kind === 'BASE_RADIUS' || wanted.includes('DESTINATION_TO_BASE'))
                ? await scope.verifyProperty(destination, destinationAddress!) : undefined;
            if (!coversOfferingLocation(c.collectionCoverage, { postcode: collection, point: collectionEndpoint?.point }, row.operatingBase) ||
                (destination && !coversOfferingLocation(c.destinationCoverage, { postcode: destination, point: destinationEndpoint?.point }, row.operatingBase))) {
                throw new BadRequestException('This journey is outside the provider’s configured coverage.');
            }
            const baseLegs: PriceContext['routeLegs'] = [];
            for (const leg of wanted) {
                const measured = await scope.approvedBaseRoute(row.operatingBase!,
                    leg === 'BASE_TO_COLLECTION' ? collectionEndpoint! : destinationEndpoint!, leg);
                if (!measured || measured.leg !== leg || measured.precision !== 'ADDRESS_ESTIMATE' ||
                    !Number.isSafeInteger(measured.distanceMillimetres) || measured.distanceMillimetres < 0 ||
                    measured.distanceMillimetres > 100_000_000_000) {
                    throw new ServiceUnavailableException('The provider road leg could not be verified. Please calculate a fresh quotation.');
                }
                baseLegs.push({ leg: measured.leg, distanceMillimetres: measured.distanceMillimetres });
            }
            const route = destination ? await scope.addressRoute(collection, destination, collectionAddress, destinationAddress!) : null;
            if (destination && (!route || route.collectionPostcode !== collection || route.destinationPostcode !== destination ||
                route.precision !== 'ADDRESS_ESTIMATE' || !Number.isSafeInteger(route.distanceMillimetres) ||
                route.distanceMillimetres < 0 || route.distanceMillimetres > 100_000_000_000)) {
                throw new ServiceUnavailableException('The address-specific road route could not be verified. Please calculate a fresh quotation.');
            }
            return {
                route,
                inspectionAddress: destination ? null : { attribution: 'Address verification by Google Maps' },
                baseLegs,
            };
        } finally { scope.dispose(); }
    }
    async quote(userId: string, id: string, input: unknown) {
        this.enabled();
        const permissions = new ServiceCustomerPermissionsService(this.prisma, this.config);
        const { customerId } = await permissions.runtime(userId, 'BOOK');
        if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(k => !['collectionPostcode', 'destinationPostcode', 'vehicleType', 'vehicleCondition', 'packageId', 'preferredDate', 'collectionAddress', 'destinationAddress'].includes(k))) throw new BadRequestException('Invalid quotation fields.');
        if (Object.entries(input).some(([key, v]) => typeof v !== 'string' || v.length > (key.endsWith('Address') ? 300 : 120))) throw new BadRequestException('Invalid quotation values.');
        const body = input as Record<string, string>;
        const row = await this.row(id);
        assertServiceAcceptingNewRequests(row.category === 'inspection' ? 'INSPECTION' : 'DELIVERY');
        this.assertBasePricingReady(row);
        if (marketplaceEligibility(row).length) throw new ConflictException('This service is not currently eligible for new quotations.');
        const c = parseOfferingConfiguration(row.category, row.configuration);
        const baseRequired = requiresOperatingBase(row.category, c, row.baseLegPricingEnabled);
        const baseAuthority = baseRequired ? operatingBaseStamp(row.operatingBase!) : undefined;
        const collection = requireUkPostcode(body.collectionPostcode, 'Collection postcode');
        const destination = row.category === 'inspection' ? null : requireUkPostcode(body.destinationPostcode, 'Destination postcode');
        const addressRequested = body.collectionAddress !== undefined || body.destinationAddress !== undefined;
        if (baseRequired && !addressRequested) throw new BadRequestException('Full service addresses are required to verify the provider’s coverage and calculate this quotation.');
        if (row.category === 'inspection' && body.destinationAddress !== undefined) throw new BadRequestException('An inspection only needs the vehicle location address.');
        const collectionAddress = addressRequested ? requireMarketplaceAddress(body.collectionAddress, collection, row.category === 'inspection' ? 'Vehicle location address' : 'Collection address') : null;
        const destinationAddress = addressRequested && destination ? requireMarketplaceAddress(body.destinationAddress, destination, 'Destination address') : null;
        if (!this.covered(c.collectionCoverage, collection, row.operatingBase) || (destination && !this.covered(c.destinationCoverage, destination, row.operatingBase))) throw new BadRequestException('This journey is outside the provider’s configured coverage.');
        if (!c.vehicleTypes.includes(body.vehicleType)) throw new BadRequestException('This provider does not support the selected vehicle type.');
        if (row.category !== 'inspection' && !isTransportVehicleCondition(body.vehicleCondition)) throw new BadRequestException('Choose a valid vehicle condition.');
        if (row.category !== 'inspection' && !supportsTransportVehicleCondition(c, body.vehicleCondition))
            throw new BadRequestException('This provider does not support the selected vehicle condition.');
        if (row.category === 'inspection' && body.vehicleCondition !== undefined) throw new BadRequestException('An inspection does not use a transport vehicle condition.');
        // A date is optional for price comparison. This does not reserve capacity.
        this.validateDate(body.preferredDate);
        if (!this.worksOn(c, body.preferredDate)) throw new BadRequestException('The provider does not work on the selected date.');
        const pkg = row.category === 'inspection' ? c.inspectionPackages.find(p => p.id === body.packageId && p.vehicleTypes.includes(body.vehicleType)) : null;
        const rule = row.category === 'inspection' ? pkg?.pricing : c.pricing;
        if (!rule) throw new BadRequestException('Choose an available inspection package.');
        // Durable route snapshots require explicit retention/contract approval before using a paid adapter.
        if (destination && this.config.get('TRADEXCHANGE_ROUTE_SNAPSHOT_APPROVED') !== 'true') throw new ServiceUnavailableException('Automatic road quotations are awaiting routing activation. No booking or payment has been made.');
        const baseResult = baseRequired ? await this.operatingBaseAddressRoute(row, collection, destination, collectionAddress!, destinationAddress) : null;
        const route = baseResult ? baseResult.route : destination ? (collectionAddress && destinationAddress
            ? await this.routing.addressRoute(collection, destination, collectionAddress, destinationAddress)
            : await this.routing.postcodeRoute(collection, destination)) : null;
        if (destination && (!route || route.collectionPostcode !== collection || route.destinationPostcode !== destination ||
            route.precision !== (addressRequested ? 'ADDRESS_ESTIMATE' : 'POSTCODE_ESTIMATE') ||
            !Number.isSafeInteger(route.distanceMillimetres) || route.distanceMillimetres < 0 || route.distanceMillimetres > 100_000_000_000)) {
            throw new ServiceUnavailableException('The road route could not be verified. Please calculate a fresh quotation.');
        }
        // Fixed inspection prices still need a verified property before capacity can be held.
        // Postcode-only package comparisons remain available without a geocoding call.
        const inspectionAddress = baseResult ? baseResult.inspectionAddress : row.category === 'inspection' && collectionAddress
            ? await this.routing.verifyAddress(collection, collectionAddress) : null;
        const now = new Date();
        let snapshot: ReturnType<typeof createQuotationSnapshot>;
        try {
            snapshot = createQuotationSnapshot({ id: randomUUID(), businessUserId: row.businessUserId, capabilityId: row.capabilityId,
                serviceCategory: row.category, createdAt: now, expiresAt: new Date(now.getTime() + 15 * 60_000), rule,
                context: quotationPricingContext(rule, row.category, body, route, baseResult?.baseLegs) });
            if (this.customerChargePreview()) snapshot = { ...snapshot, price: this.customerPrice(snapshot.price) };
        } catch {
            throw new ConflictException('This provider cannot calculate an automatic price for these details. Choose another service or ask the provider to update their pricing.');
        }
        const details: Record<string, unknown> = { collectionPostcode: collection, destinationPostcode: destination, vehicleType: body.vehicleType, vehicleCondition: body.vehicleCondition ?? null, packageId: pkg?.id ?? null, preferredDate: body.preferredDate ?? null, collectionAddress, destinationAddress, precision: addressRequested ? 'ADDRESS_ESTIMATE' : 'POSTCODE_ESTIMATE', purchaseWorkspace: permissions.purchaseWorkspace(userId),
            ...(baseAuthority ? { operatingBaseAuthority: baseAuthority } : {}) };
        await this.prisma.$transaction(async tx => {
            const actor = await permissions.runtime(userId, 'BOOK', tx, customerId);
            const current = await this.lockedRow(tx, id);
            if (marketplaceEligibility(current).length) throw new ConflictException('The provider’s eligibility changed. Please search again.');
            assertQuotationOperatingBase(current, details);
            this.assertQuotedCondition(current, details);
            if (this.customerChargePreview()) {
                details.customerChargePolicy = CUSTOMER_CHARGE_POLICY;
                if (providerFeeSandbox(this.config)) {
                    await assertSandboxDatabase(tx,this.config);
                    details.customerChargeConsent = await quotationProviderFeePolicy(tx,current,new Date(),true);
                }
            } else if (this.config.get(PROVIDER_FEE_SNAPSHOTS_FLAG) === 'true')
                details.providerFeePolicy = await quotationProviderFeePolicy(tx, current);
            // The service may have been paused during route or consent verification.
            assertServiceAcceptingNewRequests(current.category === 'inspection' ? 'INSPECTION' : 'DELIVERY');
            if (Date.now() >= new Date(snapshot.expiresAt).getTime()) throw new ConflictException('This quotation expired. Please calculate the price again.');
            await tx.$executeRaw(Prisma.sql`INSERT INTO marketplace_quotation_snapshots (id, "customerId", "revisionId", snapshot, details, "expiresAt") VALUES (${snapshot.id}, ${customerId}, ${id}, ${JSON.stringify(snapshot)}::jsonb, ${JSON.stringify(details)}::jsonb, ${new Date(snapshot.expiresAt)})`);
            await permissions.audit(tx, actor, 'QUOTATION_CREATED', snapshot.id);
        });
        return { ...snapshot, details: publicQuotationDetails(details), precision: details.precision, routeMiles: route ? route.distanceMillimetres / MILLIMETRES_PER_MILE : null,
            attribution: route?.attribution ?? inspectionAddress?.attribution ?? null, bookingAvailable: false,
            reservationAvailable: (!this.customerChargePreview() || this.customerBookingTest()) && (!hasQuotationProviderFeePolicy(details) || providerFeeSandbox(this.config)) && addressRequested && this.config.get('TRADEXCHANGE_CAPACITY_HOLDS_ENABLED') === 'true', availability: body.preferredDate ? 'WORKING_DAY_ONLY' : 'DATE_REQUIRED',
            message: this.customerBookingTest() ? 'Local test booking only. The total includes the 3% customer service charge. Checkout is disabled.' : this.customerChargePreview() ? 'The total includes the 3% customer service charge. This estimate cannot be booked yet.' : addressRequested ? 'Address-specific estimate saved for 15 minutes. Review this price. Availability and booking acceptance are still required; checkout is not active.' : 'Price estimate saved for 15 minutes. Full addresses, capacity and final price must be confirmed before booking. Checkout is not active.' };
    }
}
