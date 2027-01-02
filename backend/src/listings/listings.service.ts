import { relistingAccountNoticePermission, accountPartnerPermission, validListingPartnerReceipt, withdrawnPartnerPermission, PARTNER_PERMISSION_WITHDRAWN } from './account-partner-permission';
import { capturePurchaseSnapshot } from '../dealers/purchase-listing-record';
import {
    assertCompatibleDamageRead,
    assertDamageModelClassificationEdit,
    damageCompatibleListingWhere,
    freshDamageModelBinding,
    inheritedDamageModelBinding,
    omitUnsupportedDamageRecords,
    resolveDamageModelId,
    type DamageReadCapability,
} from '../damage/damage-model-version';
import { applyHistoryFilters } from './history-search';
import { modelSearchWhere, makeSearchWhere } from './model-search';
import { buildFeatureConditions } from './feature-search';
import { buildGradeSearchWhere } from './grade-search';
import { summariseHistoricalQuotes, ArchivedValuationObservation, QUOTE_HISTORY_MONTHS } from './valuation-quote-history';
import { hasOtherActiveRetailRegistration } from './retail-uniqueness';
import { geoBounds, haversineMiles } from './search-geo';
import {
    Injectable,
    Logger,
    NotFoundException,
    ForbiddenException,
    BadRequestException,
    ConflictException,
    Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';
import { PrismaService } from '../prisma/prisma.service';
import {
    CreateListingDto,
    FuelType as DtoFuelType,
    Transmission as DtoTransmission,
    BodyType as DtoBodyType,
} from './dto/create-listing.dto';
import { UpdateListingDto } from './dto/update-listing.dto';
import { ImportListingDto } from './dto/import-listing.dto';
import { VehicleValuationDto } from './dto/vehicle-valuation.dto';
import { ListingFilterDto } from './dto/listing-filter.dto';
import { AlsoAuctionDto } from './dto/also-auction.dto';
import { ConvertAuctionToRetailDto } from './dto/convert-auction-to-retail.dto';
// These types come from @prisma/client and are available once `prisma generate` has run.
// VehicleCondition and EuroStandard are new — resolve after the migration is applied.
import {
    Listing,
    FuelType,
    TransmissionType,
    BodyType,
    ListingType,
    ListingStatus,
    Prisma,
} from '@prisma/client';
import { createHash, randomBytes, randomUUID } from 'crypto';
import { createClient } from '@supabase/supabase-js';
import { SellersService } from '../sellers/sellers.service';
import { ScraperService } from '../scraper/scraper.service';
import { NotificationsService } from '../notifications/notifications.service';
import { DealersService } from '../dealers/dealers.service';
import { DvlaService } from '../dvla/dvla.service';
import { motEnrichmentUpdate } from './mot-backfill';
import { normalizeOfficialVehicleData, mergeOfficialVehicleData } from './official-vehicle-data';
import { buildListingActivationData } from './listing-activation';
import { queueTrustpilotListingPublication } from '../email/trustpilot-invitations';
import { brandAdminSeller, brandListingSeller } from './admin-seller-branding';
import {
    AUCTION_DURATION_MS,
    BUY_IT_NOW_BELOW_RESERVE_MESSAGE,
    buyItNowViolatesReserve,
    calculatePlatformOpeningBid,
} from '../auctions/auction-pricing';
import { canRevealListingContact } from '../core/listing-contact-visibility';
import {
    downloadExternalImage,
    ImportedListingPlatform,
} from './external-image-import';
import {
    getListingSubmissionReadiness,
} from './listing-readiness';
import {
    alignVehicleValuationPrices,
    applyVehicleSpecificationAdjustments,
    calculateVehicleValuation,
    VehicleValuationComparable,
    VehicleValuationInput,
    VehicleValuationResult,
} from './vehicle-valuation';
import {
    searchLiveUkVehicleMarket,
    LiveUkMarketSearchResult,
} from './live-market-search';
import {
    assertDealerPermission,
    DealerPermission,
    resolveDealerActor,
} from '../dealers/dealer-access';

/** Response-only origin; clients must resume reused drafts before replacing evidence. */
export type ListingCreationResult = Listing & { reusedExistingDraft: boolean };

// ─── Enum mappers ─────────────────────────────────────────────────────────────

// Map DTO enums to Prisma enums
const mapFuelType = (fuel?: DtoFuelType): FuelType | null => {
    if (!fuel) return null;
    const map: Record<DtoFuelType, FuelType> = {
        [DtoFuelType.PETROL]: 'PETROL',
        [DtoFuelType.DIESEL]: 'DIESEL',
        [DtoFuelType.ELECTRIC]: 'ELECTRIC',
        [DtoFuelType.HYBRID]: 'HYBRID',
        [DtoFuelType.PLUGIN_HYBRID]: 'PLUGIN_HYBRID',
        [DtoFuelType.LPG]: 'LPG',
        [DtoFuelType.HYDROGEN_CELL]: 'HYDROGEN_CELL',
        [DtoFuelType.BI_FUEL]: 'BI_FUEL',
        [DtoFuelType.NATURAL_GAS]: 'NATURAL_GAS',
        [DtoFuelType.PETROL_HYBRID]: 'PETROL_HYBRID',
        [DtoFuelType.DIESEL_HYBRID]: 'DIESEL_HYBRID',
        [DtoFuelType.PETROL_PLUGIN_HYBRID]: 'PETROL_PLUGIN_HYBRID',
        [DtoFuelType.DIESEL_PLUGIN_HYBRID]: 'DIESEL_PLUGIN_HYBRID',
        [DtoFuelType.UNLISTED]: 'UNLISTED',
    };
    return map[fuel];
};

const mapTransmission = (trans?: DtoTransmission): TransmissionType | null => {
    if (!trans) return null;
    const map: Record<string, TransmissionType> = {
        MANUAL: 'MANUAL',
        AUTOMATIC: 'AUTOMATIC',
        SEMI_AUTOMATIC: 'SEMI_AUTOMATIC',
        CVT: 'CVT',
    };
    return map[trans] ?? null;
};

// A caravan has no motor-vehicle registration, odometer or government record.
const caravanMotorFields = {
    vrm: null, mileage: null, fuelType: null, transmission: null,
    engineSize: null, bhp: null, euroStandard: null, co2Emissions: null, ulezCompliant: null,
    motStatus: null, taxStatus: null, motExpiryDate: null, taxDueDate: null,
    monthOfFirstRegistration: null, firstUsedDate: null, dateOfLastV5CIssued: null,
    wheelplan: null, typeApproval: null, markedForExport: null,
    motHistory: [], officialVehicleData: Prisma.DbNull,
};

const mapBodyType = (body?: DtoBodyType): BodyType | null => {
    if (!body) return null;
    const map: Record<string, BodyType> = {
        SEDAN: 'SEDAN',
        SUV: 'SUV',
        HATCHBACK: 'HATCHBACK',
        COUPE: 'COUPE',
        CONVERTIBLE: 'CONVERTIBLE',
        ESTATE: 'ESTATE',
        CROSSOVER: 'CROSSOVER',
        SPORTS_CAR: 'SPORTS_CAR',
        MINIVAN: 'MINIVAN',
        PICKUP_TRUCK: 'PICKUP_TRUCK',
        STATION_WAGON: 'STATION_WAGON',
        MPV: 'MPV',
        VAN: 'VAN',
        CARAVAN: 'CARAVAN',
        CAMPERVAN: 'CAMPERVAN',
        MOTORHOME: 'MOTORHOME',
        HGV_TRACTOR_UNIT: 'HGV_TRACTOR_UNIT',
        HGV_BOX: 'HGV_BOX',
        HGV_CURTAIN_SIDER: 'HGV_CURTAIN_SIDER',
        HGV_FLATBED: 'HGV_FLATBED',
        HGV_TIPPER: 'HGV_TIPPER',
        HGV_DROPSIDE: 'HGV_DROPSIDE',
        HGV_TANKER: 'HGV_TANKER',
        HGV_REFRIGERATED: 'HGV_REFRIGERATED',
        HGV_CAR_TRANSPORTER: 'HGV_CAR_TRANSPORTER',
    };
    return map[body] ?? null;
};


/**
 * Listing columns that only the seller (and their dealership) may read on the
 * public detail endpoint. Public search strips the same fields (#723/#724).
 * notOwnerRelationship is NOT here: it is the seller's disclosure to buyers
 * of why they are not the registered keeper (owner decision, 31 Oct 2026).
 */
export const PUBLIC_DETAIL_PRIVATE_FIELDS = [
    'rejectionReason',
    'partnerDistributionAcceptedAt',
    'partnerDisclosureVersion',
    'partnerDisclosureSha256',
    'partnerDisclosureChannel',
    'partnerAccountNoticeId',
    'partnerPermissionDerivedAt',
    'partnerPermissionDerivedBy',
    'deletedAt',
] as const;

@Injectable()
export class ListingsService {
    private readonly logger = new Logger(ListingsService.name);
    // An in-process, bounded throttle: no production schema change or background
    // fleet-wide calls; only live retail detail views request official history.
    private readonly motBackfillAttempts = new Map<string, number>();
    private motBackfillActive = 0;
    private motBackfillNextAt = 0;

    constructor(
        private readonly prisma: PrismaService,
        private readonly sellersService: SellersService,
        private readonly config: ConfigService,
        private readonly scraper: ScraperService,
        private readonly notificationsService: NotificationsService,
        private readonly dealersService: DealersService,
        @Optional() private readonly dvlaService?: DvlaService,
    ) { }

    /**
     * CarMazium's first-party vehicle valuation.
     *
     * This intentionally does NOT read market_price_data. That table contains
     * legacy mock-scraper rows with example source URLs from an earlier
     * experiment and must not be presented to customers as real market data.
     *
     * The endpoint always returns a numeric guide for valid vehicle input.
     * The engine prioritises fresh UK market evidence. It makes up to five
     * live-market attempts first, then up to five blended-market attempts, and
     * only after both stages fail does it fall back to CarMazium evidence and
     * finally the conservative age/mileage/transmission model with LOW confidence.
     */
    async estimateVehicleValue(dto: VehicleValuationDto): Promise<VehicleValuationResult> {
        // Every successful public valuation response (including a reused 24-hour
        // quote) gets a server-owned audit receipt. Browser analytics are
        // best-effort and must not be the only way admins see the price.
        const result = await this.computeVehicleValue(dto);
        try {
            await this.prisma.analyticsEvent.create({
                data: {
                    type: 'valuation_quote_issued',
                    sessionId: dto.valuationId || undefined,
                    payload: {
                        valuation_id: dto.valuationId || null,
                        identity: this.valuationIdentity(dto),
                        valuation: JSON.parse(JSON.stringify(result)),
                        audit_source: 'backend_response',
                    } as Prisma.InputJsonValue,
                },
            });
        } catch (error) {
            // The canonical price-lock remains available for reconciliation.
            this.logger.warn(`Valuation audit receipt failed: ${error}`);
        }
        return result;
    }

    private async computeVehicleValue(dto: VehicleValuationDto): Promise<VehicleValuationResult> {
        const make = dto.make.trim();
        const model = dto.model.trim();

        const baseValuationInput: VehicleValuationInput = {
            make,
            model,
            year: dto.year,
            mileage: dto.mileage,
        };

        const specificationInput: VehicleValuationInput = {
            ...baseValuationInput,
            variant: dto.variant,
            fuelType: dto.fuelType,
            transmission: dto.transmission,
            condition: dto.condition,
            exteriorGrade: dto.exteriorGrade,
            serviceHistory: dto.serviceHistory,
            owners: dto.owners,
            numberOfKeys: dto.numberOfKeys,
            ulezCompliant: dto.ulezCompliant,
            euroStandard: dto.euroStandard,
            doors: dto.doors,
            seats: dto.seats,
            features: dto.features,
            writeOffCategory: dto.writeOffCategory,
            isImported: dto.isImported,
        };

        // One authoritative customer-facing quote is shared by all website/app
        // journeys for the same registration for 24 hours. Look this up before
        // searching the market or applying customer-specific adjustments.
        const lockedQuote = await this.findLockedVehicleQuote(dto);
        if (lockedQuote) return lockedQuote;

        // Preserve existing journeys that began before the quote-lock rollout.
        const frozenBase = await this.findFrozenValuationBase(dto);
        if (frozenBase) {
            return this.freezeCustomerQuote(dto,
                applyVehicleSpecificationAdjustments(frozenBase, specificationInput),
            );
        }

        const mileageFloor = Math.max(0, dto.mileage - 50_000);
        const mileageCeiling = dto.mileage + 50_000;

        const select = {
            id: true,
            type: true,
            status: true,
            price: true,
            make: true,
            model: true,
            variant: true,
            year: true,
            mileage: true,
            fuelType: true,
            transmission: true,
            writeOffCategory: true,
            condition: true,
            exteriorGrade: true,
            serviceHistory: true,
            owners: true,
            numberOfKeys: true,
            ulezCompliant: true,
            euroStandard: true,
            doors: true,
            seats: true,
            features: true,
            isImported: true,
            sale: {
                select: {
                    soldPrice: true,
                    createdAt: true,
                },
            },
            auction: {
                select: {
                    status: true,
                    winningBidAmount: true,
                    updatedAt: true,
                },
            },
            offers: {
                where: { status: 'ACCEPTED' as const },
                orderBy: { updatedAt: 'desc' as const },
                take: 1,
                select: {
                    amount: true,
                    finalAmount: true,
                    updatedAt: true,
                },
            },
        } as const;

        let rows = await this.prisma.listing.findMany({
            where: {
                deletedAt: null,
                vehicleType: 'CAR',
                ...(dto.excludeListingId ? { id: { not: dto.excludeListingId } } : {}),
                make: { equals: make, mode: 'insensitive' },
                model: { equals: model, mode: 'insensitive' },
                year: { gte: dto.year - 3, lte: dto.year + 3 },
                status: { in: ['ACTIVE', 'OFFER_ACCEPTED', 'SOLD'] },
                OR: [
                    { mileage: null },
                    { mileage: { gte: mileageFloor, lte: mileageCeiling } },
                ],
            },
            select,
            orderBy: { updatedAt: 'desc' },
            take: 100,
        });

        // Sparse marketplace: widen only the year/mileage window while keeping
        // make + model exact. Comparing a Fiesta with an Explorer merely because
        // both are Fords would create misleading precision.
        if (rows.length < 4) {
            rows = await this.prisma.listing.findMany({
                where: {
                    deletedAt: null,
                    vehicleType: 'CAR',
                    ...(dto.excludeListingId ? { id: { not: dto.excludeListingId } } : {}),
                    make: { equals: make, mode: 'insensitive' },
                    model: { equals: model, mode: 'insensitive' },
                    year: { gte: dto.year - 8, lte: dto.year + 8 },
                    status: { in: ['ACTIVE', 'OFFER_ACCEPTED', 'SOLD'] },
                },
                select,
                orderBy: { updatedAt: 'desc' },
                take: 120,
            });
        }

        const comparables: VehicleValuationComparable[] = [];

        for (const row of rows) {
            const common = {
                year: row.year,
                mileage: row.mileage,
                variant: row.variant,
                fuelType: row.fuelType ? String(row.fuelType) : null,
                transmission: row.transmission ? String(row.transmission) : null,
                writeOffCategory: row.writeOffCategory ? String(row.writeOffCategory) : null,
                condition: row.condition ? String(row.condition) : null,
                exteriorGrade: row.exteriorGrade,
                serviceHistory: row.serviceHistory ? String(row.serviceHistory) : null,
                owners: row.owners != null ? String(row.owners) : null,
                numberOfKeys: row.numberOfKeys,
                ulezCompliant: row.ulezCompliant,
                euroStandard: row.euroStandard ? String(row.euroStandard) : null,
                doors: row.doors,
                seats: row.seats,
                features: Array.isArray(row.features)
                    ? row.features.filter((feature): feature is string => typeof feature === 'string')
                    : null,
                isImported: row.isImported,
            };

            if (row.type === 'AUCTION' && row.auction?.winningBidAmount != null) {
                comparables.push({
                    ...common,
                    price: Number(row.auction.winningBidAmount),
                    kind: 'AUCTION_RESULT',
                });
                continue;
            }

            const acceptedOffer = row.offers?.[0];
            if (acceptedOffer) {
                comparables.push({
                    ...common,
                    price: Number(acceptedOffer.finalAmount ?? acceptedOffer.amount),
                    kind: 'ACCEPTED_OFFER',
                });
                continue;
            }

            if (row.sale?.soldPrice != null) {
                comparables.push({
                    ...common,
                    price: Number(row.sale.soldPrice),
                    kind: 'SALE',
                });
                continue;
            }

            if (row.type === 'CLASSIFIED' && row.status === 'ACTIVE') {
                comparables.push({
                    ...common,
                    price: Number(row.price),
                    kind: 'ACTIVE_ASK',
                });
            }
        }

        const carmaziumComparableCount = comparables.length;

        // Valuation source priority is deliberate:
        //   1) live UK market, up to five attempts;
        //   2) blended market, up to five attempts;
        //   3) only then CarMazium/internal model fallbacks.
        //
        // The first live attempt is run on its own so the common successful path
        // remains cheap. If it is too sparse, the remaining four attempts run in
        // parallel and their sanitized comparables are deduplicated. This keeps
        // the five-attempt policy inside a practical customer-facing time budget.
        const liveComparableMap = new Map<string, VehicleValuationComparable>();
        let latestLiveMarketCheckedAt: string | undefined;
        let sawLiveMarketResponse = false;
        let rawLiveUkComparables = 0;
        const liveSourceDomains = new Set<string>();
        let liveUkAttempts = 0;
        let blendedMarketAttempts = 0;

        const mergeLiveMarketResult = (result: LiveUkMarketSearchResult | null) => {
            if (!result) return;

            sawLiveMarketResponse = true;
            latestLiveMarketCheckedAt = result.checkedAt;
            rawLiveUkComparables = Math.max(
                rawLiveUkComparables,
                result.rawComparableCount ?? 0,
            );
            for (const domain of result.sourceDomains ?? []) {
                if (domain) liveSourceDomains.add(domain);
            }

            for (const comparable of result.comparables ?? []) {
                const key = [
                    Math.round(Number(comparable.price) || 0),
                    comparable.year ?? '',
                    comparable.mileage ?? '',
                    (comparable.variant ?? '').trim().toUpperCase(),
                    (comparable.fuelType ?? '').trim().toUpperCase(),
                    (comparable.transmission ?? '').trim().toUpperCase(),
                ].join('|');

                if (!liveComparableMap.has(key)) {
                    liveComparableMap.set(key, comparable);
                }
            }
        };

        const runMarketSearchAttempt = async (phase: 'LIVE' | 'BLENDED') => {
            const attempt = phase === 'LIVE'
                ? (liveUkAttempts += 1)
                : (blendedMarketAttempts += 1);

            // Search with the full first-request vehicle description so the web
            // search can locate the right stock (variant/fuel/transmission), but
            // calculate/freeze the market base separately. Later seller edits
            // still adjust the frozen base deterministically and do not trigger
            // a new market search.
            const result = await this.getLiveUkMarketComparables(
                specificationInput,
                { phase, attempt },
            );
            mergeLiveMarketResult(result);
            return result;
        };

        await runMarketSearchAttempt('LIVE');

        if (liveComparableMap.size < 3) {
            const remainingLiveAttempts = 5 - liveUkAttempts;
            if (remainingLiveAttempts > 0) {
                await Promise.all(
                    Array.from(
                        { length: remainingLiveAttempts },
                        () => runMarketSearchAttempt('LIVE'),
                    ),
                );
            }
        }

        let usableLiveComparables = [...liveComparableMap.values()];
        let calculatedBase: VehicleValuationResult;

        // Prefer live UK evidence whenever the five-attempt live phase found
        // anything usable. Three or more comparables may allow an early exit;
        // one or two comparables remain a valid LOW-confidence live valuation
        // after all five live attempts have been exhausted.
        if (usableLiveComparables.length > 0) {
            calculatedBase = calculateVehicleValuation(
                baseValuationInput,
                usableLiveComparables,
            );
            calculatedBase.source = 'LIVE_UK_MARKET';
            calculatedBase.explanation =
                `Based on ${usableLiveComparables.length} similar vehicle${usableLiveComparables.length === 1 ? '' : 's'} currently advertised in the UK after ${liveUkAttempts} live-market attempt${liveUkAttempts === 1 ? '' : 's'}.`;
            calculatedBase.marketEvidence = {
                carmaziumComparables: carmaziumComparableCount,
                liveUkComparables: usableLiveComparables.length,
                checkedAt: latestLiveMarketCheckedAt,
                liveUkSearchStatus: 'USED',
                rawLiveUkComparables: Math.max(
                    rawLiveUkComparables,
                    usableLiveComparables.length,
                ),
                liveUkAttempts,
                blendedMarketAttempts: 0,
                liveSources: [...liveSourceDomains].sort(),
                    valuationStrategy: 'LIVE',
            };
        } else {
            // Only after all five live attempts return no usable current-market
            // comparables do we enter blended mode. Blended mode gets its own
            // five attempts to recover live UK evidence which can be combined
            // with CarMazium marketplace signals when those exist.
            await runMarketSearchAttempt('BLENDED');

            if (liveComparableMap.size === 0) {
                const remainingBlendedAttempts = 5 - blendedMarketAttempts;
                if (remainingBlendedAttempts > 0) {
                    await Promise.all(
                        Array.from(
                            { length: remainingBlendedAttempts },
                            () => runMarketSearchAttempt('BLENDED'),
                        ),
                    );
                }
            }

            usableLiveComparables = [...liveComparableMap.values()];

            if (usableLiveComparables.length > 0 && carmaziumComparableCount > 0) {
                calculatedBase = calculateVehicleValuation(
                    baseValuationInput,
                    [...comparables, ...usableLiveComparables],
                );
                calculatedBase.source = 'BLENDED_MARKET';
                calculatedBase.explanation =
                    `After five live-market attempts returned no usable result, the blended stage recovered ${usableLiveComparables.length} current UK advert${usableLiveComparables.length === 1 ? '' : 's'} and combined ${usableLiveComparables.length === 1 ? 'it' : 'them'} with ${carmaziumComparableCount} CarMazium market signal${carmaziumComparableCount === 1 ? '' : 's'}.`;
                calculatedBase.marketEvidence = {
                    carmaziumComparables: carmaziumComparableCount,
                    liveUkComparables: usableLiveComparables.length,
                    checkedAt: latestLiveMarketCheckedAt,
                    liveUkSearchStatus: 'USED',
                    rawLiveUkComparables: Math.max(
                        rawLiveUkComparables,
                        usableLiveComparables.length,
                    ),
                    liveUkAttempts,
                    blendedMarketAttempts,
                    liveSources: [...liveSourceDomains].sort(),
                    valuationStrategy: 'BLENDED',
                };
            } else if (usableLiveComparables.length > 0) {
                // There are no CarMazium marketplace signals to blend with, so
                // do not mislabel a recovered live-only valuation as blended.
                calculatedBase = calculateVehicleValuation(
                    baseValuationInput,
                    usableLiveComparables,
                );
                calculatedBase.source = 'LIVE_UK_MARKET';
                calculatedBase.explanation =
                    `The initial five live-market attempts returned no usable result, but the blended-stage search recovered ${usableLiveComparables.length} current UK advert${usableLiveComparables.length === 1 ? '' : 's'}. With no CarMazium market signals available to blend, the result remains a live-market valuation.`;
                calculatedBase.marketEvidence = {
                    carmaziumComparables: 0,
                    liveUkComparables: usableLiveComparables.length,
                    checkedAt: latestLiveMarketCheckedAt,
                    liveUkSearchStatus: 'USED',
                    rawLiveUkComparables: Math.max(
                        rawLiveUkComparables,
                        usableLiveComparables.length,
                    ),
                    liveUkAttempts,
                    blendedMarketAttempts,
                    liveSources: [...liveSourceDomains].sort(),
                    valuationStrategy: 'LIVE',
                };
            } else {
                // Only after five live attempts AND five blended attempts have
                // failed do we allow the existing CarMazium market/model fallback.
                calculatedBase = calculateVehicleValuation(
                    baseValuationInput,
                    comparables,
                );
                calculatedBase.marketEvidence = {
                    carmaziumComparables: carmaziumComparableCount,
                    liveUkComparables: 0,
                    checkedAt: latestLiveMarketCheckedAt,
                    liveUkSearchStatus: sawLiveMarketResponse
                        ? 'INSUFFICIENT'
                        : 'UNAVAILABLE',
                    rawLiveUkComparables,
                    liveUkAttempts,
                    blendedMarketAttempts,
                    liveSources: [...liveSourceDomains].sort(),
                    valuationStrategy: 'FALLBACK',
                };
                // Read historical *quoted* figures only as a diagnostic benchmark.
                // Never turn past estimates into market comparables or change the
                // quote based on them: model-generated quotes can be circular.
                try {
                    const historical = await this.compareArchivedVehicleQuotes(dto);
                    if (historical.vehicleCount > 0) {
                        calculatedBase.marketEvidence.historicalQuotes = historical;
                    }
                } catch (error) {
                    this.logger.warn(`Historical quote comparison unavailable: ${error}`);
                }
            }
        }

        // A concurrent duplicate request can finish a different live search.
        // The valuationId is also the AnalyticsEvent primary key, so exactly one
        // base wins. Losers read the winning snapshot and return that same base.
        const stableBase = await this.freezeValuationBase(dto, calculatedBase);

        return this.freezeCustomerQuote(dto,
            applyVehicleSpecificationAdjustments(stableBase, specificationInput),
        );
    }


    /**
     * Internal 12-month trend check when current live UK sources are empty.
     * The 24-hour customer quote is not extended, and historical estimates do
     * not count as actual sales or newly scraped external market evidence.
     */
    private async compareArchivedVehicleQuotes(dto: VehicleValuationDto) {
        const cutoff = new Date();
        cutoff.setUTCMonth(cutoff.getUTCMonth() - QUOTE_HISTORY_MONTHS);
        const make = dto.make.trim().replace(/\s+/g, ' ').toUpperCase();
        const model = dto.model.trim().replace(/\s+/g, ' ').toUpperCase();
        const rows = await this.prisma.$queryRaw<Array<{
            createdAt: Date;
            type: string;
            payload: Record<string, any>;
        }>>(Prisma.sql`
            SELECT "createdAt", type, payload
            FROM analytics_events
            WHERE type IN ('valuation_quote_issued', 'valuation_requested')
              AND "createdAt" >= ${cutoff}
              AND UPPER(TRIM(COALESCE(payload#>>'{identity,make}', payload->>'make', ''))) = ${make}
              AND UPPER(TRIM(COALESCE(payload#>>'{identity,model}', payload->>'model', ''))) = ${model}
            ORDER BY "createdAt" DESC
            LIMIT 400
        `);

        const observations: ArchivedValuationObservation[] = rows.map(row => {
            const payload = row.payload ?? {};
            const vehicle = payload.identity ?? payload;
            const quote = payload.valuation ?? {};
            return {
                createdAt: row.createdAt,
                registration: vehicle.registration ?? null,
                make: String(vehicle.make ?? ''),
                model: String(vehicle.model ?? ''),
                year: Number(vehicle.year),
                mileage: Number(vehicle.mileage),
                auctionPrice: Number(quote.auction?.marketValue ?? payload.market_value),
                retailPrice: Number(quote.retail?.suggestedAsking ?? payload.retail_suggested_asking),
                source: String(quote.source ?? payload.valuation_source ?? ''),
                liveComparableCount: Number(
                    quote.marketEvidence?.liveUkComparables
                    ?? (['LIVE_UK_MARKET', 'BLENDED_MARKET'].includes(payload.valuation_source)
                        ? payload.valuation_comparables : 0)
                    ?? 0
                ),
            };
        });
        return summariseHistoricalQuotes(observations, dto);
    }

    /**
     * A normalized UK registration is the primary vehicle identity.
     * Model, year, mileage and formatting can be corrected without defeating
     * the 24-hour quote lock. Vehicles without a VRM use a specification key.
     */
    private valuationPriceLockId(dto: VehicleValuationDto): string {
        const vrm = (dto.registration ?? '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
        const identity = vrm
            ? `VRM|${vrm}`
            : [
                dto.make.trim().toUpperCase(),
                dto.model.trim().toUpperCase(),
                dto.year,
                dto.mileage,
            ].join('|');
        return `valuation-price-lock:${createHash('sha256').update(identity).digest('hex')}`;
    }

    private parseActivePriceLock(
        event: { type: string; payload: unknown; createdAt: Date } | null,
        now = new Date(),
    ): VehicleValuationResult | null {
        if (!event || event.type !== 'valuation_price_lock') return null;
        const payload = (event.payload ?? {}) as any;
        const lockedAt = new Date(payload.lockedAt ?? event.createdAt).getTime();
        if (!Number.isFinite(lockedAt)
            || lockedAt > now.getTime()
            || lockedAt + 24 * 60 * 60 * 1000 <= now.getTime()
        ) return null;

        const quote = payload.valuation as VehicleValuationResult | undefined;
        if (!quote
            || !Number.isFinite(Number(quote.retail?.suggestedAsking))
            || Number(quote.retail.suggestedAsking) <= 0
            || !Number.isFinite(Number(quote.auction?.marketValue))
            || Number(quote.auction.marketValue) <= 0
        ) return null;
        // Preserve the underlying 24h market quote and its expiry. Pricing
        // policy changes only how the original low band is displayed; it must
        // not trigger another live search, extend a lock or change past sales.
        return alignVehicleValuationPrices(quote);
    }

    private async findLockedVehicleQuote(dto: VehicleValuationDto): Promise<VehicleValuationResult | null> {
        const event = await this.prisma.analyticsEvent.findUnique({
            where: { id: this.valuationPriceLockId(dto) },
            select: { type: true, payload: true, createdAt: true },
        });
        return this.parseActivePriceLock(event);
    }

    /**
     * Persist the complete retail + auction quote, including fallback results.
     * The unique AnalyticsEvent ID is a per-vehicle concurrency gate. Only an
     * expired lock can be replaced; a parallel caller receives the winner.
     */
    private async freezeCustomerQuote(
        dto: VehicleValuationDto,
        quote: VehicleValuationResult,
    ): Promise<VehicleValuationResult> {
        const existing = await this.findLockedVehicleQuote(dto);
        if (existing) return existing;

        const now = new Date();
        const key = this.valuationPriceLockId(dto);
        const payload = {
            identity: this.valuationIdentity(dto),
            valuation: JSON.parse(JSON.stringify(quote)),
            lockedAt: now.toISOString(),
            expiresAt: new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString(),
        };

        // Atomic compare-and-replace for a quote whose 24h window ended.
        const expired = await this.prisma.analyticsEvent.updateMany({
            where: {
                id: key,
                type: 'valuation_price_lock',
                createdAt: { lte: new Date(now.getTime() - 24 * 60 * 60 * 1000) },
            },
            data: { payload: payload as any, createdAt: now },
        });
        if (expired.count === 1) return quote;

        try {
            await this.prisma.analyticsEvent.create({
                data: {
                    id: key,
                    type: 'valuation_price_lock',
                    sessionId: key,
                    payload: payload as any,
                    createdAt: now,
                },
            });
            return quote;
        } catch (error: any) {
            if (error?.code !== 'P2002') throw error;
            // A competing request already inserted/refreshed this lock.
            const winner = await this.findLockedVehicleQuote(dto);
            if (winner) return winner;
            throw new BadRequestException('The saved vehicle valuation could not be read. Please retry.');
        }
    }

    private valuationIdentity(dto: VehicleValuationDto) {
        return {
            registration: (dto.registration ?? '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase(),
            make: dto.make.trim().toUpperCase(),
            model: dto.model.trim().toUpperCase(),
            year: dto.year,
            mileage: dto.mileage,
        };
    }

    /**
     * Legacy snapshot identity for diagnostics. Customer-facing price
     * locking is handled by valuationPriceLockId, not this session key.
     */
    private valuationIdentityKey(dto: VehicleValuationDto): string {
        const identity = this.valuationIdentity(dto);
        const raw = identity.registration
            ? ['VRM', identity.registration].join('|')
            : [identity.make, identity.model, identity.year, identity.mileage].join('|');

        return `valuation-base:${createHash('sha256').update(raw).digest('hex')}`;
    }

    private parseFrozenValuationBase(
        event: { id: string; type: string; payload: unknown } | null,
        dto: VehicleValuationDto,
    ): VehicleValuationResult | null {
        if (!event) return null;

        if (event.type !== 'valuation_base_snapshot') {
            throw new BadRequestException(
                'This valuation journey ID is already in use. Start a new valuation.',
            );
        }

        const payload = (event.payload ?? {}) as any;
        const identity = payload.identity ?? {};
        const expected = this.valuationIdentity(dto);

        const sameIdentity = expected.registration
            ? String(identity.registration ?? '') === expected.registration
            : !identity.registration
                && String(identity.make ?? '') === expected.make
                && String(identity.model ?? '') === expected.model
                && Number(identity.year) === expected.year
                && Number(identity.mileage) === expected.mileage;

        if (!sameIdentity) {
            throw new BadRequestException(
                'Vehicle registration or mileage changed. Start a new valuation journey.',
            );
        }

        const baseValuation = payload.baseValuation as VehicleValuationResult | undefined;
        if (
            !baseValuation
            || !Number.isFinite(Number(baseValuation?.auction?.marketValue))
            || Number(baseValuation.auction.marketValue) <= 0
        ) {
            throw new BadRequestException(
                'The saved valuation base is invalid. Start a new valuation journey.',
            );
        }

        return baseValuation;
    }

    private async findFrozenValuationBase(
        dto: VehicleValuationDto,
    ): Promise<VehicleValuationResult | null> {
        if (!dto.valuationId) return null;

        const select = {
            id: true,
            type: true,
            payload: true,
            createdAt: true,
        } as const;

        // Do not resurrect an expired journey's base simply because an open
        // browser retained its ID; regenerate its internal snapshot ID.
        const exactJourney = await this.prisma.analyticsEvent.findUnique({
            where: { id: dto.valuationId },
            select,
        });

        const journeyCreatedAt = exactJourney?.createdAt
            ? new Date(exactJourney.createdAt).getTime()
            : NaN;
        if (Number.isFinite(journeyCreatedAt)
            && journeyCreatedAt <= Date.now() - 24 * 60 * 60 * 1000
        ) {
            dto.valuationId = randomUUID();
        } else {
            const exact = this.parseFrozenValuationBase(exactJourney, dto);
            if (exact) return exact;
        }

        // Cross-journey consistency now comes exclusively from the canonical
        // valuation_price_lock record, which has an absolute 24-hour expiry.
        // Do not chain old per-journey snapshots: each alias would otherwise
        // extend the previous market base's life indefinitely.
        return null;
    }

    private async freezeValuationBase(
        dto: VehicleValuationDto,
        calculatedBase: VehicleValuationResult,
    ): Promise<VehicleValuationResult> {
        if (!dto.valuationId) return calculatedBase;

        // This snapshot is only for idempotency within one valuation journey.
        // All cross-journey lookup and TTL enforcement is done by the
        // authoritative 24-hour valuation_price_lock record.
        // Prisma JSON fields must contain plain JSON values; strip optional
        // undefined properties before persisting the immutable base snapshot.
        const serializableBase = JSON.parse(
            JSON.stringify(calculatedBase),
        ) as VehicleValuationResult;

        const data = {
            id: dto.valuationId,
            type: 'valuation_base_snapshot',
            sessionId: this.valuationIdentityKey(dto),
            payload: {
                valuation_id: dto.valuationId,
                identity: this.valuationIdentity(dto),
                baseValuation: serializableBase,
                lockedAt: new Date().toISOString(),
            } as any,
        };

        try {
            await this.prisma.analyticsEvent.create({ data });
            return serializableBase;
        } catch (error: any) {
            // P2002 means another request with the same valuationId won the
            // race. Never return our independently-calculated result; re-read
            // the winner so both callers see the exact same market base.
            if (error?.code !== 'P2002') throw error;

            const winner = await this.prisma.analyticsEvent.findUnique({
                where: { id: dto.valuationId },
                select: {
                    id: true,
                    type: true,
                    payload: true,
                },
            });

            const frozen = this.parseFrozenValuationBase(winner, dto);
            if (!frozen) {
                throw new BadRequestException(
                    'The valuation base could not be locked. Start a new valuation.',
                );
            }
            return frozen;
        }
    }

    private async getLiveUkMarketComparables(
        input: VehicleValuationInput,
        context: {
            phase: 'LIVE' | 'BLENDED';
            attempt: number;
        },
    ): Promise<LiveUkMarketSearchResult | null> {
        const apiKey = this.config.get<string>('OPENAI_API_KEY');

        if (!apiKey) {
            this.logger.error(
                'OPENAI_API_KEY is missing; continuing valuation with first-party/model fallback',
            );
            return null;
        }

        try {
            return await searchLiveUkVehicleMarket(input, {
                apiKey,
                model:
                    this.config.get<string>('OPENAI_WEB_VALUATION_MODEL')
                    || 'gpt-5.6-luna',
                timeoutMs: 18_000,
                phase: context.phase,
                attempt: context.attempt,
            });
        } catch (error: any) {
            this.logger.warn(
                `Live UK valuation search failed for ${input.make} ${input.model} (${context.phase} attempt ${context.attempt}); continuing with fallback: ${error?.message || error}`,
            );
            return null;
        }
    }

    /**
     * Notify a seller in-app + by email that their listing was submitted and is
     * awaiting admin review. Best-effort — failures here must never block the
     * status transition that triggered them.
     */
    private async notifySubmittedForReview(listing: { id: string; title: string; sellerId?: string | null }) {
        if (!listing.sellerId) return;
        try {
            const seller = await this.prisma.user.findUnique({
                where: { id: listing.sellerId },
                select: { email: true, firstName: true },
            });
            const notification = await this.notificationsService.create({
                userId: listing.sellerId,
                type: 'LISTING_SUBMITTED',
                title: 'Listing Submitted for Review',
                message: `"${listing.title}" has been submitted and is awaiting admin review before it goes live.`,
                link: '/dashboard/seller/listings',
                entityType: 'Listing',
                entityId: listing.id,
                actionType: 'SUBMITTED',
            }).catch(() => null);
        } catch {
            // best-effort only
        }
    }

    /**
     * Generate a URL-friendly slug from title + short UUID
     * Example: "Audi Q7 2015" -> "audi-q7-2015-x8d2"
     */
    private generateSlug(title: string): string {
        const baseSlug = title
            .toLowerCase()
            .trim()
            .replace(/[^\w\s-]/g, '') // Remove special chars
            .replace(/\s+/g, '-') // Replace spaces with hyphens
            .replace(/-+/g, '-'); // Replace multiple hyphens with single

        const uniqueSuffix = randomBytes(2).toString('hex'); // 4 char hex
        return `${baseSlug}-${uniqueSuffix}`;
    }

    private normalizeVrm(vrm: string | null | undefined): string {
        return (vrm ?? '').replace(/\s+/g, '').trim().toUpperCase();
    }

    /**
     * Dealer staff operate one dealership inventory. Private sellers keep their
     * own identity; dealer staff resolve to DealerProfile.userId.
     */
    private async resolveInventorySellerId(
        userId: string,
        permission: Extract<DealerPermission, 'VIEW_INVENTORY' | 'MANAGE_INVENTORY'>,
    ): Promise<string> {
        const actor = await resolveDealerActor(this.prisma, userId);
        if (!actor) return userId;

        assertDealerPermission(
            actor,
            permission,
            permission === 'VIEW_INVENTORY'
                ? 'Your dealership role does not allow inventory access.'
                : 'Your dealership role does not allow inventory changes.',
        );
        return actor.ownerUserId;
    }

    private async assertListingManagement(
        userId: string,
        sellerId: string | null | undefined,
        message: string,
    ): Promise<string> {
        if (!sellerId || sellerId === userId) return sellerId ?? userId;

        const actor = await resolveDealerActor(this.prisma, userId);
        if (!actor || actor.ownerUserId !== sellerId) {
            throw new ForbiddenException(message);
        }
        assertDealerPermission(
            actor,
            'MANAGE_INVENTORY',
            'Your dealership role does not allow inventory changes.',
        );
        return actor.ownerUserId;
    }

    /**
     * Serialize listing creation for one seller + normalized VRM across every
     * backend instance. The existing pre-create lookup alone is race-prone:
     * two requests can both observe "no listing" before either insert commits.
     */
    private async lockVehicleCreation(
        tx: any,
        userId: string,
        normalizedVrm: string,
    ): Promise<void> {
        // pg_advisory_xact_lock() returns PostgreSQL `void`. Prisma cannot
        // deserialize a raw-query column of type void and turns an otherwise
        // successful lock into a 500. Cast the lock result to text so Prisma
        // receives a supported scalar while the transaction-scoped lock keeps
        // exactly the same semantics.
        await tx.$queryRaw`
            SELECT pg_advisory_xact_lock(
                hashtext(${userId}),
                hashtext(${normalizedVrm})
            )::text AS lock_result
        `;
    }

    private async findCurrentListingsForVrm(
        db: any,
        userId: string,
        normalizedVrm: string,
    ): Promise<Array<{
        id: string;
        slug: string;
        vrm: string | null;
        type: ListingType;
        status: ListingStatus;
        title: string;
        price: any;
        year: number | null;
        mileage: number | null;
        linkedListingId: string | null;
        importedFromUrl: string | null;
        writeOffCategory: any;
        damageSchemaVersion: number | null;
        damageModelId: string | null;
    }>> {
        const candidates = await db.listing.findMany({
            where: {
                sellerId: userId,
                deletedAt: null,
                status: { not: 'SOLD' },
            },
            select: {
                id: true,
                slug: true,
                vrm: true,
                type: true,
                status: true,
                title: true,
                price: true,
                year: true,
                mileage: true,
                linkedListingId: true,
                importedFromUrl: true,
                writeOffCategory: true,
                damageSchemaVersion: true,
                damageModelId: true,
            },
            orderBy: { updatedAt: 'desc' },
        });

        return candidates.filter(
            (candidate: { vrm: string | null }) => this.normalizeVrm(candidate.vrm) === normalizedVrm,
        );
    }

    /**
     * Resolve an existing same-vehicle row while holding the seller+VRM lock.
     * Only an exact retry signature is idempotently reused. A different draft
     * is surfaced as a conflict so fresh input can never be silently replaced
     * by stale listing data.
     */
    private async resolveExistingCreate(
        db: any,
        userId: string,
        normalizedVrm: string,
        requested: {
            type: ListingType;
            title: string;
            price: number;
            year?: number | null;
            mileage?: number | null;
            importedFromUrl?: string | null;
        },
    ): Promise<Listing | null> {
        const matches = await this.findCurrentListingsForVrm(db, userId, normalizedVrm);
        if (matches.length === 0) return null;

        const reusable = matches.find((candidate) =>
            candidate.type === requested.type
            && ['DRAFT', 'REJECTED'].includes(candidate.status)
            && !candidate.linkedListingId
            && candidate.title.trim() === requested.title.trim()
            && Number(candidate.price) === Number(requested.price)
            && (requested.year === undefined || candidate.year === requested.year)
            && (requested.mileage === undefined || candidate.mileage === requested.mileage)
            && (
                requested.importedFromUrl === undefined
                || candidate.importedFromUrl === requested.importedFromUrl
            )
        );

        if (reusable) {
            return db.listing.findUnique({ where: { id: reusable.id } });
        }

        const existing = matches[0];
        // Clear, channel- and status-specific instructions are important for
        // older website and native clients that display this API error as text.
        // Never suggest adding a new row to bypass review/payment/auction rules.
        const existingIsRetail = existing.type === 'CLASSIFIED';
        const nextStep = existingIsRetail
            ? existing.status === 'ACTIVE'
                ? 'To add an Auction as well: open My Listings, find this vehicle, choose More options > Put to Auction, set the schedule and reserve, and submit for review. Your Retail listing stays in place.'
                : existing.status === 'PENDING_REVIEW'
                    ? 'Your Retail listing is already Under Review. Open My Listings to track it. Once approved and Live, choose More options > Put to Auction to add an Auction without uploading again.'
                    : existing.status === 'DRAFT' || existing.status === 'REJECTED'
                        ? 'Open My Listings to finish, edit or resubmit this existing Retail listing. When it is approved and Live, use More options > Put to Auction.'
                        : 'Open My Listings and check the existing sale or listing status. Do not create a second vehicle listing while a sale or restriction is unresolved.'
            : existing.status === 'ACTIVE' || existing.status === 'PENDING_REVIEW'
                ? 'Open My Auctions and find this vehicle. When Also Retail is available, select it, enter the Retail asking price, choose your Retail package (Basic £1), and complete payment and review. To replace an eligible Auction rather than keep both channels, use the Retail selling flow and confirm the cancellation warning.'
                : existing.status === 'DRAFT' || existing.status === 'REJECTED'
                    ? 'Open My Listings to complete or correct this Auction first. Once it is approved and available in My Auctions, choose Also Retail to advertise in Retail too.'
                    : 'Open My Auctions to review the auction result. Use only the available post-auction Retail options; a winning bid or completed sale cannot be bypassed.';
        throw new BadRequestException(
            `This vehicle already has an existing ${existing.type.toLowerCase()} listing (${existing.status.toLowerCase()}). ${nextStep}`,
        );
    }

    /**
     * Find a same-seller vehicle that originated in the auction flow and can be
     * reused as Retail instead of forcing the seller to create a duplicate.
     *
     * This is intentionally read-only. The frontend uses it to show the seller
     * an explicit cancellation warning before any auction state is changed.
     */
    async getRetailConversionCandidate(userId: string, vrm: string, capability?: DamageReadCapability) {
        const sellerId = await this.resolveInventorySellerId(userId, 'MANAGE_INVENTORY');
        const normalizedVrm = this.normalizeVrm(vrm);
        if (!normalizedVrm) return { candidate: null };

        const matches = await this.findCurrentListingsForVrm(this.prisma, sellerId, normalizedVrm);
        for (const listing of matches) {
            const auction = await this.prisma.auction.findUnique({
                where: { listingId: listing.id },
                select: {
                    id: true,
                    status: true,
                    reservePrice: true,
                    winnerId: true,
                    winningBidAmount: true,
                    buyerFeePaid: true,
                    deletedAt: true,
                },
            });

            // Legacy/orphan AUCTION drafts can exist without an Auction row.
            // They are still valid conversion candidates: switching them to
            // Retail is safer than forcing a duplicate vehicle row. A plain
            // CLASSIFIED listing with no Auction row is not an auction-history
            // candidate and stays on the normal duplicate/edit flow.
            if ((!auction || auction.deletedAt) && listing.type !== 'AUCTION') continue;
            assertCompatibleDamageRead(listing, capability);
            const liveAuction = auction && !auction.deletedAt ? auction : null;

            let existingRetail: { id: string; slug: string; status: ListingStatus } | null = null;
            if (listing.linkedListingId) {
                existingRetail = await this.prisma.listing.findUnique({
                    where: { id: listing.linkedListingId },
                    select: { id: true, slug: true, status: true, type: true, deletedAt: true },
                }).then((row: any) =>
                    row && !row.deletedAt && row.type === 'CLASSIFIED'
                        ? { id: row.id, slug: row.slug, status: row.status }
                        : null,
                );
            }

            const highestBid = await this.prisma.bid.findFirst({
                where: {
                    listingId: listing.id,
                    deletedAt: null,
                    cancelledAt: null,
                    archivedAt: null,
                },
                orderBy: { amount: 'desc' },
                select: { amount: true },
            });
            const reserveMet = !!liveAuction
                && !!highestBid
                && Number(highestBid.amount) >= Number(liveAuction.reservePrice);

            const sourceAlreadyRetail = listing.type === 'CLASSIFIED'
                && !['DRAFT', 'REJECTED'].includes(listing.status);

            let blockedReason: string | null = null;
            if (sourceAlreadyRetail) {
                blockedReason = `This vehicle already has a Retail listing (${listing.status.toLowerCase()}). Open that listing instead.`;
            } else if (existingRetail) {
                blockedReason = 'This auction already has a linked retail listing. Open the existing retail listing instead.';
            } else if (listing.status === 'SOLD' || listing.status === 'OFFER_ACCEPTED') {
                blockedReason = 'This vehicle already has a completed or sale-pending transaction and cannot be switched to Retail.';
            } else if (liveAuction?.winnerId || liveAuction?.buyerFeePaid || liveAuction?.winningBidAmount) {
                blockedReason = 'This auction already has a winner and cannot be converted to a retail listing.';
            } else if (liveAuction?.status === 'ACTIVE' && reserveMet) {
                blockedReason = 'The auction reserve has been met, so the auction must finish normally before the vehicle can be listed elsewhere.';
            } else if (listing.writeOffCategory === 'CAT_A' || listing.writeOffCategory === 'CAT_B') {
                blockedReason = 'Cat A and Cat B vehicles cannot be listed for retail sale.';
            }

            return {
                candidate: {
                    listingId: listing.id,
                    title: listing.title,
                    listingStatus: listing.status,
                    listingType: listing.type,
                    auctionId: liveAuction?.id ?? null,
                    auctionStatus: liveAuction?.status ?? 'DRAFT',
                    hasActiveBids: !!highestBid,
                    reserveMet,
                    canConvert: !blockedReason,
                    blockedReason,
                    existingRetailListingId: sourceAlreadyRetail ? listing.id : (existingRetail?.id ?? null),
                    existingRetailSlug: sourceAlreadyRetail ? listing.slug : (existingRetail?.slug ?? null),
                },
            };
        }

        return { candidate: null };
    }

    /**
     * Replace an existing auction-channel listing with Retail using the same
     * Listing row. The seller must explicitly confirm the cancellation.
     *
     * The vehicle remains DRAFT after conversion. Normal listing-fee checkout
     * and admin review still apply, so switching channels can never bypass the
     * £1/£10/£25 retail fee or the listing review gate.
     */
    async convertAuctionToRetail(
        listingId: string,
        userId: string,
        dto: ConvertAuctionToRetailDto,
        capability?: DamageReadCapability,
    ) {
        const sellerId = await this.resolveInventorySellerId(userId, 'MANAGE_INVENTORY');
        if (dto.confirmAuctionCancellation !== true) {
            throw new BadRequestException('Confirm that the existing auction will be cancelled before switching to Retail.');
        }
        if (dto.listingType !== 'CLASSIFIED') {
            throw new BadRequestException('Auction conversion can only create a CLASSIFIED retail listing.');
        }
        if ([
            dto.auctionStartTime,
            dto.auctionReservePrice,
            dto.auctionMinIncrement,
            dto.auctionBuyItNowPrice,
            dto.auctionStartingBid,
        ].some((value) => value !== undefined)) {
            throw new BadRequestException('Auction schedule fields are not valid when switching to Retail.');
        }

        const badgeTier = dto.badgeTier === 'FREE' ? 'BASIC' : dto.badgeTier;
        if (!badgeTier || !['BASIC', 'STANDARD', 'PREMIUM'].includes(badgeTier)) {
            throw new BadRequestException('Choose Basic, Standard or Premium for the retail listing.');
        }
        if (dto.writeOffCategory === 'CAT_A' || dto.writeOffCategory === 'CAT_B') {
            throw new BadRequestException('Cat A and Cat B vehicles cannot be listed for retail sale.');
        }

        const normalizedVrm = this.normalizeVrm(dto.vrm);
        if (!normalizedVrm) throw new BadRequestException('A vehicle registration is required.');
        this.assertListingImageUrls(dto.images ?? [], userId);

        const archivedAt = new Date();
        const result = await this.prisma.$transaction(async (tx) => {
            await this.lockVehicleCreation(tx, sellerId, normalizedVrm);
            // Conversion must serialize with auction acceptance and re-auction.
            await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${listingId}, 0))::text`;

            const source = await tx.listing.findUnique({
                where: { id: listingId },
                include: { auction: true },
            });
            if (!source || source.deletedAt) throw new NotFoundException('Auction listing not found');
            if (source.sellerId !== sellerId) throw new ForbiddenException('You do not own this listing');
            assertCompatibleDamageRead(source, capability);
            if (this.normalizeVrm(source.vrm) !== normalizedVrm) {
                throw new BadRequestException('The retail form registration does not match the existing auction vehicle.');
            }
            // Conversion updates the same row. Validate its effective classification
            // before cancelling an auction, retiring notifications or archiving bids.
            // Legacy reports derive their geometry from the saved body. Keep it
            // on omission. The schema-2 full-payload validation stays strict.
            const conversionBody = (source.damageSchemaVersion ?? 1) === 1 && dto.bodyType === undefined
                ? source.bodyType : mapBodyType(dto.bodyType);
            assertDamageModelClassificationEdit(source, {
                vehicleType: dto.vehicleType ?? source.vehicleType,
                bodyType: conversionBody,
            });
            if (source.status === 'SOLD' || source.status === 'OFFER_ACCEPTED') {
                throw new BadRequestException('This vehicle is already sold or sale pending and cannot be switched to Retail.');
            }
            if (source.writeOffCategory === 'CAT_A' || source.writeOffCategory === 'CAT_B') {
                throw new BadRequestException('Cat A and Cat B vehicles cannot be listed for retail sale.');
            }

            const auction = source.auction;
            if (!auction && source.type !== 'AUCTION') {
                throw new BadRequestException('This vehicle is not an auction listing that can be converted.');
            }
            if (
                source.type === 'CLASSIFIED'
                && !['DRAFT', 'REJECTED'].includes(source.status)
            ) {
                throw new BadRequestException(
                    `This vehicle already has a Retail listing (${source.status.toLowerCase()}). Open that listing instead.`,
                );
            }
            if (
                source.type === 'CLASSIFIED'
                && auction
                && !['ENDED', 'CANCELLED'].includes(auction.status)
            ) {
                throw new BadRequestException(
                    'The auction is still open. Refresh the vehicle before switching this Retail draft.',
                );
            }
            if (auction?.winnerId || auction?.buyerFeePaid || auction?.winningBidAmount) {
                throw new BadRequestException('This auction already has a winner and cannot be converted to Retail.');
            }

            if (source.linkedListingId) {
                const linked = await tx.listing.findUnique({
                    where: { id: source.linkedListingId },
                    select: { id: true, type: true, deletedAt: true },
                });
                if (linked && !linked.deletedAt && linked.type === 'CLASSIFIED') {
                    throw new BadRequestException(
                        'This auction already has a linked retail listing. Open the existing retail listing instead.',
                    );
                }
            }

            const highestBid = auction
                ? await tx.bid.findFirst({
                    where: {
                        listingId: source.id,
                        deletedAt: null,
                        cancelledAt: null,
                        archivedAt: null,
                    },
                    orderBy: { amount: 'desc' },
                    select: { amount: true },
                })
                : null;
            if (
                auction?.status === 'ACTIVE'
                && highestBid
                && Number(highestBid.amount) >= Number(auction.reservePrice)
            ) {
                throw new BadRequestException(
                    'The auction reserve has been met. The auction must finish normally and cannot be cancelled for a retail conversion.',
                );
            }

            const bidderRows = await tx.bid.findMany({
                where: {
                    listingId: source.id,
                    deletedAt: null,
                    cancelledAt: null,
                    archivedAt: null,
                },
                distinct: ['bidderId'],
                select: { bidderId: true },
            });

            if (auction && ['ACTIVE', 'SCHEDULED'].includes(auction.status)) {
                await tx.auction.update({
                    where: { id: auction.id },
                    data: {
                        status: 'CANCELLED',
                        provisionalOfferBidId: null,
                        provisionalOfferedAt: null,
                        buyItNowPendingBuyerId: null,
                        buyItNowPendingAt: null,
                    },
                });
            } else if (auction?.provisionalOfferBidId) {
                // Choosing Retail explicitly retires the recorded provisional bid;
                // seller cannot both convert and accept it after the conversion.
                await tx.auction.update({
                    where: { id: auction.id },
                    data: { provisionalOfferBidId: null, provisionalOfferedAt: null },
                });
            }

            // Once the seller explicitly switches to Retail, an older
            // provisional acceptance notification must no longer appear as
            // actionable. Retire it in the SAME transaction as the auction
            // marker change; retain the notification as an audit record.
            if (auction && source.sellerId) {
                await tx.notification.updateMany({
                    where: {
                        userId: source.sellerId, entityId: auction.id, isRead: false,
                        OR: [
                            { actionType: 'ACCEPT_OR_RELIST' },
                            { type: 'AUCTION_PROVISIONAL_REMINDER' },
                        ],
                    },
                    data: { isRead: true },
                });
            }

            // Preserve bid history, but remove old auction bids from all current
            // bid queries immediately after the seller confirms conversion.
            await tx.bid.updateMany({
                where: {
                    listingId: source.id,
                    deletedAt: null,
                    archivedAt: null,
                },
                data: { archivedAt },
            });

            const updated = await tx.listing.update({
                where: { id: source.id },
                data: {
                    title: dto.title,
                    ...await accountPartnerPermission(tx, source.sellerId, userId, dto, source),
                    price: dto.price,
                    priceMin: dto.priceMin ?? dto.price,
                    priceMax: dto.priceMax ?? dto.price,
                    images: dto.images ?? [],
                    videoUrls: dto.videoUrls ?? [],
                    type: 'CLASSIFIED',
                    status: 'DRAFT',
                    description: dto.description ?? null,
                    make: dto.make ?? null,
                    model: dto.model ?? null,
                    year: dto.year,
                    mileage: dto.mileage,
                    vrm: normalizedVrm,
                    vin: dto.vin ?? null,
                    fuelType: mapFuelType(dto.fuelType),
                    transmission: mapTransmission(dto.transmission),
                    color: dto.color ?? null,
                    doors: dto.doors ?? null,
                    seats: dto.seats ?? null,
                    engineSize: dto.engineSize ?? null,
                    bhp: dto.bhp ?? null,
                    bodyType: conversionBody,
                    features: dto.features ?? undefined,
                    location: dto.location ?? null,
                    condition: dto.condition ?? null,
                    ulezCompliant: dto.ulezCompliant ?? null,
                    euroStandard: dto.euroStandard ?? null,
                    co2Emissions: dto.co2Emissions ?? null,
                    motStatus: dto.motStatus ?? null,
                    taxStatus: dto.taxStatus ?? null,
                    motExpiryDate: dto.motExpiryDate ?? null,
                    taxDueDate: dto.taxDueDate ?? null,
                    markedForExport: dto.markedForExport ?? null,
                    monthOfFirstRegistration: dto.monthOfFirstRegistration ?? null,
                    firstUsedDate: dto.firstUsedDate ?? null,
                    dateOfLastV5CIssued: dto.dateOfLastV5CIssued ?? null,
                    wheelplan: dto.wheelplan ?? null,
                    typeApproval: dto.typeApproval ?? null,
                    motHistory: dto.motHistory ? (dto.motHistory as Prisma.InputJsonValue) : undefined,
                    officialVehicleData: normalizeOfficialVehicleData(dto.officialVehicleData) as Prisma.InputJsonValue | undefined,
                    badgeTier,
                    isFeatured: false,
                    featuredUntil: null,
                    vehicleType: dto.vehicleType ?? source.vehicleType,
                    isImported: dto.isImported ?? source.isImported,
                    stolenRecovered: dto.stolenRecovered ?? null,
                    hasOutstandingFinance: dto.hasOutstandingFinance ?? null,
                    isLegalRegisteredKeeper: dto.isLegalRegisteredKeeper ?? null,
                    writeOffCategory: dto.writeOffCategory ?? source.writeOffCategory ?? 'NONE',
                    variant: dto.variant ?? null,
                    driveType: dto.driveType ?? null,
                    numberOfKeys: dto.numberOfKeys ?? null,
                    serviceHistory: dto.serviceHistory ?? null,
                    mechanicalIssues: dto.mechanicalIssues ?? null,
                    electricalIssues: dto.electricalIssues ?? null,
                    owners: dto.owners ?? null,
                    torqueNm: dto.torqueNm ?? null,
                    topSpeedMph: dto.topSpeedMph ?? null,
                    zeroTo60Mph: dto.zeroTo60Mph ?? null,
                    combinedMpg: dto.combinedMpg ?? null,
                    extraUrbanMpg: dto.extraUrbanMpg ?? null,
                    bannerLabel: dto.bannerLabel ?? null,
                    isDepartedSale: dto.isDepartedSale ?? false,
                    departedRelationship: dto.departedRelationship ?? null,
                    notOwnerRelationship: dto.notOwnerRelationship ?? null,
                    deliveryAvailable: dto.deliveryAvailable ?? false,
                    deliveryPricePerMile: dto.deliveryPricePerMile ?? null,
                    deliveryMaxMiles: dto.deliveryMaxMiles ?? null,
                    linkedListingId: null,
                    rejectionReason: null,
                    reviewedAt: null,
                    deletedAt: null,
                } as any,
            });

            return {
                listing: updated,
                auctionId: auction?.id ?? null,
                auctionWasCancelled: !!auction && ['ACTIVE', 'SCHEDULED'].includes(auction.status),
                provisionalWithdrawn: !!auction?.provisionalOfferBidId,
                bidderIds: bidderRows.map((row: any) => row.bidderId),
                legacyAuctionDraftReplaced: !auction && source.type === 'AUCTION',
            };
        });

        // Best-effort bidder notice after the transaction commits. Payment and
        // conversion must never depend on push delivery succeeding.
        if ((result.auctionWasCancelled || result.legacyAuctionDraftReplaced || result.provisionalWithdrawn) && result.bidderIds.length > 0) {
            for (const bidderId of result.bidderIds) {
                try {
                    const notification = await this.notificationsService.create({
                        userId: bidderId,
                        type: 'AUCTION_CANCELLED',
                        title: 'Auction Closed',
                        message: `The seller moved "${result.listing.title}" from auction to a retail listing. Your auction bid is no longer active.`,
                        link: '/dashboard/dealer/auctions',
                        entityType: 'AUCTION',
                        entityId: result.auctionId ?? result.listing.id,
                        actionType: 'CANCELLED',
                    });
                } catch (error) {
                    this.logger.warn(`Could not notify bidder ${bidderId} about retail conversion: ${error}`);
                }
            }
        }

        if (dto.location) {
            this.geocodeLocation(dto.location)
                .then((coords) => coords
                    ? this.prisma.listing.update({
                        where: { id: result.listing.id },
                        data: { latitude: coords.lat, longitude: coords.lng },
                    })
                    : undefined)
                .catch(() => undefined);
        }

        return {
            listingId: result.listing.id,
            slug: result.listing.slug,
            auctionCancelled: result.auctionWasCancelled,
            bidderCount: result.bidderIds.length,
        };
    }

    private assertListingImageUrls(imageUrls: string[], userId?: string): void {
        if (imageUrls.length > 100) {
            throw new BadRequestException('A maximum of 100 listing photos is allowed');
        }

        const supabaseBase = this.config.get<string>('SUPABASE_URL')
            || this.config.get<string>('NEXT_PUBLIC_SUPABASE_URL');
        if (!supabaseBase) {
            throw new BadRequestException('Vehicle photo storage is not configured');
        }

        let allowedOrigin = '';
        try {
            allowedOrigin = new URL(supabaseBase).origin;
        } catch {
            throw new BadRequestException('Vehicle photo storage is not configured');
        }

        const prefix = '/storage/v1/object/public/listings/';
        const uuidLike = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

        for (const value of imageUrls) {
            const clean = value?.split('#')[0] ?? '';
            let parsed: URL;
            try {
                parsed = new URL(clean);
            } catch {
                throw new BadRequestException('Every listing photo must be a valid CarMazium storage URL');
            }

            if (parsed.protocol !== 'https:' || parsed.origin !== allowedOrigin || !parsed.pathname.startsWith(prefix)) {
                throw new BadRequestException('Only CarMazium listing photos may be attached to a listing');
            }

            const objectKey = decodeURIComponent(parsed.pathname.slice(prefix.length));
            if (!objectKey || objectKey.includes('..')) {
                throw new BadRequestException('Invalid listing photo path');
            }

            const firstSegment = objectKey.split('/')[0];
            if (userId && uuidLike.test(firstSegment) && firstSegment !== userId) {
                throw new ForbiddenException('The listing contains a photo outside your upload area');
            }
        }
    }

    private getImportImageAllowedHosts(): string[] {
        return (this.config.get<string>('IMPORT_IMAGE_HOST_ALLOWLIST') ?? '')
            .split(',')
            .map((host) => host.trim().toLowerCase())
            .filter(Boolean);
    }

    /**
     * Download one image from a supported marketplace through the hardened
     * importer and write it into the seller's CarMazium-owned Storage namespace.
     *
     * External URLs are never returned as a fallback: callers either receive a
     * CarMazium Storage URL or null.
     */
    private async rehostImportedImage(
        url: string,
        userId: string,
        platform: ImportedListingPlatform,
    ): Promise<string | null> {
        const supabaseUrl = this.config.get<string>('SUPABASE_URL')
            || this.config.get<string>('NEXT_PUBLIC_SUPABASE_URL');
        const serviceRoleKey = this.config.get<string>('SUPABASE_SERVICE_ROLE_KEY')
            || this.config.get<string>('SUPABASE_SERVICE_KEY');

        // Do not fetch remote content if we cannot safely persist it afterward.
        if (!supabaseUrl || !serviceRoleKey) {
            this.logger.warn('Skipping imported image: secure Storage credentials are not configured');
            return null;
        }

        try {
            const downloaded = await downloadExternalImage(url, platform, {
                maxBytes: 8 * 1024 * 1024,
                timeoutMs: 8_000,
                maxRedirects: 3,
                extraAllowedHosts: this.getImportImageAllowedHosts(),
            });

            const storage = createClient(supabaseUrl, serviceRoleKey, {
                auth: {
                    persistSession: false,
                    autoRefreshToken: false,
                },
            });

            const objectPath = `${userId}/vehicle/import-${randomUUID()}.${downloaded.extension}`;
            const { error } = await storage.storage
                .from('listings')
                .upload(objectPath, downloaded.buffer, {
                    contentType: downloaded.mimeType,
                    upsert: false,
                });

            if (error) throw error;

            return storage.storage.from('listings').getPublicUrl(objectPath).data.publicUrl;
        } catch (error: any) {
            this.logger.warn(`Rejected/failed imported image ${url}: ${error?.message || error}`);
            return null;
        }
    }

    /**
     * Keep import memory/connections bounded. At most three external images are
     * downloaded at once, each with its own byte and time limit.
     */
    private async rehostImportedImages(
        urls: string[],
        userId: string,
        platform: ImportedListingPlatform,
    ): Promise<string[]> {
        const inputs = [...new Set(urls.filter(Boolean))].slice(0, 20);
        if (inputs.length === 0) return [];

        const results: Array<string | null> = new Array(inputs.length).fill(null);
        let cursor = 0;

        const worker = async () => {
            while (true) {
                const index = cursor++;
                if (index >= inputs.length) return;
                results[index] = await this.rehostImportedImage(inputs[index], userId, platform);
            }
        };

        await Promise.all(
            Array.from({ length: Math.min(3, inputs.length) }, () => worker()),
        );

        return results.filter((value): value is string => Boolean(value));
    }

    /**
     * Geocode a UK location string to lat/lng via OpenStreetMap Nominatim.
     * Returns null silently on any failure — never blocks listing creation.
     */
    private async geocodeLocation(location: string): Promise<{ lat: number; lng: number } | null> {
        try {
            const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(location)}&countrycodes=gb&format=json&limit=1`;
            const res = await fetch(url, {
                headers: { 'User-Agent': 'Carmazium/1.0 (contact@carmazium.com)' },
                signal: AbortSignal.timeout(5000),
            });
            const data = await res.json();
            if (data[0]) return { lat: parseFloat(data[0].lat), lng: parseFloat(data[0].lon) };
        } catch { /* silent */ }
        return null;
    }

    /**
     * Create a new listing
     * Auto-generates slug and saves Supabase image URLs
     */
    async create(createListingDto: CreateListingDto, userId?: string, capability?: DamageReadCapability): Promise<ListingCreationResult> {
        const slug = this.generateSlug(createListingDto.title);
        const isTouringCaravan = createListingDto.bodyType === DtoBodyType.CARAVAN;
        if (isTouringCaravan && createListingDto.vrm?.trim()) {
            throw new BadRequestException('A touring caravan uses its VIN/CRiS identifier, not a separate DVLA registration.');
        }
        const normalizedVrm = isTouringCaravan ? '' : this.normalizeVrm(createListingDto.vrm);
        const originalImages = createListingDto.images ?? [];
        const sellerId = userId
            ? await this.resolveInventorySellerId(userId, 'MANAGE_INVENTORY')
            : undefined;

        this.assertListingImageUrls(originalImages, userId);

        const listingType: ListingType = createListingDto.listingType === 'AUCTION' ? 'AUCTION' : 'CLASSIFIED';

        const hasInitialAuctionSchedule = [
            createListingDto.auctionStartTime,
            createListingDto.auctionReservePrice,
            createListingDto.auctionMinIncrement,
            createListingDto.auctionBuyItNowPrice,
            createListingDto.auctionStartingBid,
        ].some((value) => value !== undefined);

        if (listingType !== 'AUCTION' && hasInitialAuctionSchedule) {
            throw new BadRequestException('Auction schedule fields are only valid for AUCTION listings');
        }

        let initialAuctionCreate: {
            startTime: Date;
            endTime: Date;
            reservePrice: number;
            startingBid: number;
            minIncrement: number;
            buyItNowPrice: number | null;
            status: 'SCHEDULED';
        } | null = null;

        if (listingType === 'AUCTION' && hasInitialAuctionSchedule) {
            if (
                !createListingDto.auctionStartTime
                || createListingDto.auctionReservePrice === undefined
                || createListingDto.auctionMinIncrement === undefined
            ) {
                throw new BadRequestException(
                    'Initial auction creation requires start time, reserve price and minimum increment together',
                );
            }

            const minimumPhotos = isTouringCaravan ? 1 : 10;
            if (originalImages.length < minimumPhotos) {
                throw new BadRequestException(
                    `Auctions require at least ${minimumPhotos} photo(s) before scheduling. You have ${originalImages.length}.`,
                );
            }

            const now = new Date();
            const startTime = new Date(createListingDto.auctionStartTime);
            if (
                Number.isNaN(startTime.getTime())
                || startTime.getTime() < now.getTime() - 60 * 1000
            ) {
                throw new BadRequestException('Start time cannot be in the past');
            }

            const marketValue = Number(createListingDto.price);
            if (!Number.isFinite(marketValue) || marketValue <= 0) {
                throw new BadRequestException(
                    'A valid Estimated Market Value is required before this vehicle can be auctioned',
                );
            }

            if (buyItNowViolatesReserve(
                createListingDto.auctionReservePrice,
                createListingDto.auctionBuyItNowPrice,
            )) {
                throw new BadRequestException(BUY_IT_NOW_BELOW_RESERVE_MESSAGE);
            }

            initialAuctionCreate = {
                startTime,
                endTime: new Date(startTime.getTime() + AUCTION_DURATION_MS),
                reservePrice: createListingDto.auctionReservePrice,
                startingBid: calculatePlatformOpeningBid(marketValue),
                minIncrement: createListingDto.auctionMinIncrement,
                buyItNowPrice: createListingDto.auctionBuyItNowPrice ?? null,
                status: 'SCHEDULED',
            };
        }

        // Auction sellers pay £0 regardless of a stale BASIC tier sent by a
        // native/web client. Only Retail can carry paid listing tiers.
        const rawBadgeTier = createListingDto.badgeTier ?? 'BASIC';
        const badgeTier = listingType === 'AUCTION'
            ? 'FREE'
            : rawBadgeTier === 'FREE' ? 'BASIC' : rawBadgeTier;

        // Every new listing must pass admin review before it can go live — nothing
        // is ever created directly as ACTIVE. Retail paid tiers start DRAFT and
        // auctions also always start DRAFT, even when their Auction row is created
        // atomically. publishListing() owns the listing-completeness review gate.
        // HPI is optional and never participates in submission readiness.
        const listingStatus: ListingStatus = listingType === 'AUCTION'
            ? 'DRAFT'
            : createListingDto.status === 'DRAFT'
                ? 'DRAFT'
                : badgeTier !== 'FREE'
                    ? 'DRAFT'
                    : 'PENDING_REVIEW';

        // Cat A and Cat B are total-loss / body-salvage write-offs that cannot be
        // re-registered. They may only be listed for auction (parts/scrapping).
        const writeOff = createListingDto.writeOffCategory;
        if ((writeOff === 'CAT_A' || writeOff === 'CAT_B') && listingType === 'CLASSIFIED') {
            throw new BadRequestException(
                'Cat A and Cat B write-offs cannot be listed for retail sale. Switch to an Auction listing to proceed.',
            );
        }

        // Create under a seller+VRM transaction lock. This makes retries safe
        // across multiple Fly instances instead of relying on a race-prone
        // pre-insert lookup.
        const createResult = await this.prisma.$transaction(async (tx) => {
            if (userId && normalizedVrm) {
                await this.lockVehicleCreation(tx, sellerId!, normalizedVrm);
                const existing = await this.resolveExistingCreate(
                    tx,
                    sellerId!,
                    normalizedVrm,
                    {
                        type: listingType,
                        title: createListingDto.title,
                        price: createListingDto.price,
                        year: createListingDto.year,
                        mileage: createListingDto.mileage,
                    },
                );
                if (existing) {
                    assertCompatibleDamageRead(existing, capability);
                    return { listing: existing, created: false };
                }
            }

            const binding = freshDamageModelBinding(createListingDto.damageModelIntent, createListingDto.vehicleType, mapBodyType(createListingDto.bodyType));
            assertCompatibleDamageRead(binding, capability);
            const created = await tx.listing.create({
                data: {
                ...binding,
                title: createListingDto.title,
                price: createListingDto.price,
                priceMin: createListingDto.priceMin ?? null,
                priceMax: createListingDto.priceMax ?? null,
                images: originalImages,
                videoUrls: createListingDto.videoUrls ?? [],
                type: listingType,
                status: listingStatus,
                description: createListingDto.description ?? null,
                slug,
                ...await accountPartnerPermission(tx, sellerId, userId, createListingDto),
                // Vehicle identity
                make: createListingDto.make ?? null,
                model: createListingDto.model ?? null,
                year: createListingDto.year ?? null,
                // Unpowered touring caravans have neither an engine odometer nor an independent DVLA VRM.
                mileage: isTouringCaravan ? null : createListingDto.mileage,
                vrm: normalizedVrm || null,
                vin: createListingDto.vin ?? null,
                // Technical specs
                fuelType: isTouringCaravan ? null : mapFuelType(createListingDto.fuelType),
                transmission: isTouringCaravan ? null : mapTransmission(createListingDto.transmission),
                color: createListingDto.color ?? null,
                doors: createListingDto.doors ?? null,
                seats: createListingDto.seats ?? null,
                engineSize: createListingDto.engineSize ?? null,
                bhp: createListingDto.bhp ?? null,
                bodyType: mapBodyType(createListingDto.bodyType),
                features: createListingDto.features ?? undefined,
                location: createListingDto.location ?? null,
                // Phase 3: condition & UK compliance
                condition: createListingDto.condition ?? null,
                ulezCompliant: createListingDto.ulezCompliant ?? null,
                euroStandard: createListingDto.euroStandard ?? null,
                // Phase 4: CO2 emissions (from DVLA)
                co2Emissions: createListingDto.co2Emissions ?? null,
                // DVLA extended fields
                motStatus: createListingDto.motStatus ?? null,
                taxStatus: createListingDto.taxStatus ?? null,
                motExpiryDate: createListingDto.motExpiryDate ?? null,
                taxDueDate: createListingDto.taxDueDate ?? null,
                markedForExport: createListingDto.markedForExport ?? null,
                monthOfFirstRegistration: createListingDto.monthOfFirstRegistration ?? null,
                firstUsedDate: createListingDto.firstUsedDate ?? null,
                dateOfLastV5CIssued: createListingDto.dateOfLastV5CIssued ?? null,
                wheelplan: createListingDto.wheelplan ?? null,
                typeApproval: createListingDto.typeApproval ?? null,
                motHistory: createListingDto.motHistory ? (createListingDto.motHistory as Prisma.InputJsonValue) : undefined,
                officialVehicleData: normalizeOfficialVehicleData(createListingDto.officialVehicleData) as Prisma.InputJsonValue | undefined,
                // Retail package tier. PREMIUM receives its included 28-day
                // Featured Boost only when the listing is approved and goes live,
                // so draft/review time never consumes the customer's boost.
                badgeTier,
                isFeatured: false,
                featuredUntil: null,
                // Seller
                sellerId: sellerId ?? null,
                // Vehicle type & import status
                vehicleType: createListingDto.vehicleType ?? 'CAR',
                isImported: createListingDto.isImported ?? false,
                // Legal declarations
                stolenRecovered: createListingDto.stolenRecovered ?? null,
                hasOutstandingFinance: createListingDto.hasOutstandingFinance ?? null,
                isLegalRegisteredKeeper: createListingDto.isLegalRegisteredKeeper ?? null,
                writeOffCategory: createListingDto.writeOffCategory ?? 'NONE',
                // Extended vehicle details
                variant: createListingDto.variant ?? null,
                driveType: createListingDto.driveType ?? null,
                numberOfKeys: createListingDto.numberOfKeys ?? null,
                serviceHistory: createListingDto.serviceHistory ?? null,
                mechanicalIssues: createListingDto.mechanicalIssues ?? null,
                electricalIssues: createListingDto.electricalIssues ?? null,
                owners: createListingDto.owners ?? null,
                torqueNm: createListingDto.torqueNm ?? null,
                topSpeedMph: createListingDto.topSpeedMph ?? null,
                zeroTo60Mph: createListingDto.zeroTo60Mph ?? null,
                combinedMpg: createListingDto.combinedMpg ?? null,
                extraUrbanMpg: createListingDto.extraUrbanMpg ?? null,
                // Exterior grade is never seller-set — it's computed automatically from
                // marked damage zones (see DamageAnalysisService.saveDamageRecords). A
                // fresh listing with no damage reported yet starts at the best grade.
                exteriorGrade: isTouringCaravan ? null : 1,
                bannerLabel: createListingDto.bannerLabel ?? null,
                // Phase 13: departed/estate sale
                isDepartedSale: createListingDto.isDepartedSale ?? false,
                departedRelationship: createListingDto.departedRelationship ?? null,
                notOwnerRelationship: createListingDto.notOwnerRelationship ?? null,
                // Phase 15: delivery options
                deliveryAvailable: createListingDto.deliveryAvailable ?? false,
                deliveryPricePerMile: createListingDto.deliveryPricePerMile ?? null,
                deliveryMaxMiles: createListingDto.deliveryMaxMiles ?? null,
                ...(isTouringCaravan ? caravanMotorFields : {}),
            },
            });

            // Keep initial auction creation atomic, but create the Auction row
            // explicitly inside this same transaction rather than relying on a
            // nested relation write. This is easier to diagnose in production
            // and uses the same proven create path as AuctionsService.
            if (initialAuctionCreate) {
                await tx.auction.create({
                    data: {
                        listingId: created.id,
                        ...initialAuctionCreate,
                    },
                });
            }

            return { listing: created, created: true };
        });

        const listing = createResult.listing;
        this.backfillRetailMotOnView(listing);
        if (!createResult.created) {
            return { ...listing, reusedExistingDraft: true };
        }

        // Geocode location in background — non-blocking
        if (createListingDto.location) {
            this.geocodeLocation(createListingDto.location)
                .then(coords => {
                    if (coords) return this.prisma.listing.update({
                        where: { id: listing.id },
                        data: { latitude: coords.lat, longitude: coords.lng },
                    });
                })
                .catch(() => { /* silent */ });
        }

        // A create() call alone never submits an auction for review. Auctions are
        // DRAFT until publishListing() passes readiness/HPI checks. This branch is
        // retained for any non-auction create flow that legitimately starts in
        // PENDING_REVIEW.
        if (listingStatus === 'PENDING_REVIEW') {
            this.notifySubmittedForReview({ id: listing.id, title: listing.title, sellerId: sellerId ?? listing.sellerId }).catch(() => { });
        }

        return { ...listing, reusedExistingDraft: false };
    }

    /**
     * Find all listings with filtering and pagination
     * Automatically excludes soft-deleted items
     */
    /**
     * Live retail listing counts per make, for the search make picker.
     * Same base visibility as the public catalogue (ACTIVE, not deleted,
     * CLASSIFIED only). Aggregate counts only — no listing data is exposed.
     */
    async getSearchOptions(vehicleType?: string, capability?: DamageReadCapability) {
        return this.prisma.listing.findMany({
            where: { deletedAt: null, status: 'ACTIVE', type: 'CLASSIFIED', AND: [damageCompatibleListingWhere(capability)], ...(vehicleType ? { vehicleType: vehicleType as any } : {}) },
            distinct: ['make', 'model', 'variant', 'vehicleType'],
            select: { make: true, model: true, variant: true, vehicleType: true },
            orderBy: [{ make: 'asc' }, { model: 'asc' }],
        });
    }

    async getMakeCounts(capability?: DamageReadCapability): Promise<{ make: string; count: number }[]> {
        const rows = await this.prisma.listing.groupBy({
            by: ['make'],
            where: { deletedAt: null, status: 'ACTIVE', type: 'CLASSIFIED', make: { not: null }, AND: [damageCompatibleListingWhere(capability)] },
            _count: { _all: true },
        });
        return rows
            .filter((r) => !!r.make)
            .map((r) => ({ make: r.make as string, count: r._count._all }))
            .sort((a, b) => a.make.localeCompare(b.make, 'en-GB'));
    }

    async findAll(filterDto: ListingFilterDto, capability?: DamageReadCapability): Promise<{ data: Listing[]; total: number }> {
        const {
            minPrice, maxPrice,
            make, makes, model, variant,
            minYear, maxYear, year,  // year is deprecated alias for minYear
            minMileage, maxMileage,
            fuelType, fuelTypes, transmission, transmissions, bodyType,
            color, minDoors, minSeats,
            minEngine, maxEngine, maxCo2,
            minCombinedMpg, maxZeroTo60Mph, driveType,
            conditions, exteriorGrades, writeOffCategories, ulezCompliant, euroStandard,
            maxDistanceMi, originLatitude, originLongitude,
            isImported, markedForExport,
            vehicleType,
            minBhp, maxBhp,
            sellerType, location, listingType,
            sortBy, search, features,
            page = 1, limit = 20,
        } = filterDto;
        // Public retail catalogue contains only vehicles still for sale.
        // Never broaden this with client-supplied status/includeSold flags:
        // completed and accepted offers stay available in owner dashboards,
        // deal history and direct detail links, but not buyer search.
        const where: any = { deletedAt: null, status: 'ACTIVE', AND: [damageCompatibleListingWhere(capability)] };

        // ─── Price range ────────────────────────────────────────────────────
        if (minPrice !== undefined || maxPrice !== undefined) {
            where.price = {};
            if (minPrice !== undefined) where.price.gte = minPrice;
            if (maxPrice !== undefined) where.price.lte = maxPrice;
        }

        // ─── Make / Model ───────────────────────────────────────────────────
        if (makes?.length) {
            // An AND-nested OR means text searching cannot overwrite the selected makes.
            where.AND = [...(where.AND || []), { OR: makes.map(m => makeSearchWhere(m)) }];
        } else if (make) where.AND = [...(where.AND || []), makeSearchWhere(make)];
        if (model?.trim()) where.AND = [...(where.AND || []), modelSearchWhere(model, make || (makes?.length === 1 ? makes[0] : undefined))];
        if (variant) where.variant = { contains: variant, mode: 'insensitive' };

        // ─── Year range ─────────────────────────────────────────────────────
        const effectiveMinYear = minYear ?? year; // backwards-compat alias
        if (effectiveMinYear !== undefined || maxYear !== undefined) {
            where.year = {};
            if (effectiveMinYear !== undefined) where.year.gte = effectiveMinYear;
            if (maxYear !== undefined) where.year.lte = maxYear;
        }

        // ─── Mileage range ──────────────────────────────────────────────────
        if (minMileage !== undefined || maxMileage !== undefined) {
            where.mileage = {};
            if (minMileage !== undefined) where.mileage.gte = minMileage;
            if (maxMileage !== undefined) where.mileage.lte = maxMileage;
        }

        // ─── Enum filters ───────────────────────────────────────────────────
        // fuelTypes (array) takes precedence over single fuelType for multi-select support
        if (fuelTypes?.length) where.fuelType = { in: fuelTypes };
        else if (fuelType) where.fuelType = fuelType;
        if (transmissions?.length) where.transmission = { in: transmissions };
        else if (transmission) where.transmission = transmission;
        if (bodyType) where.bodyType = bodyType;
        if (conditions?.length) where.condition = { in: conditions };
        // Search the saved automatic Grade 1–5, not seller-declared condition.
        const gradeSearch = buildGradeSearchWhere(exteriorGrades, writeOffCategories);
        if (gradeSearch.exteriorGrade) where.exteriorGrade = gradeSearch.exteriorGrade;
        if (gradeSearch.writeOffMatch) where.AND = [...(where.AND || []), gradeSearch.writeOffMatch];
        if (euroStandard) where.euroStandard = euroStandard;
        if (vehicleType) where.vehicleType = vehicleType;
        if (vehicleType === 'CAR' && !bodyType) {
            where.AND = [...(where.AND || []), { OR: [
                { bodyType: null }, { bodyType: { notIn: ['CARAVAN', 'CAMPERVAN'] } },
            ] }];
        }

        // ─── Features (legacy-aware, all selected options required) ──────────
        // Imported listings and older seller forms use equivalent labels (e.g.
        // "Sat Nav" vs "Navigation"). Preserve AND across selected requirements,
        // and OR only within genuine equivalent labels for each requirement.
        if (features?.length) {
            where.AND = [...(where.AND || []), ...buildFeatureConditions(features)];
        }

        // ─── Colour (case-insensitive) ──────────────────────────────────────
        if (color) where.color = { contains: color, mode: 'insensitive' };

        // ─── Door / Seat minimums ────────────────────────────────────────────
        if (minDoors !== undefined) where.doors = { gte: minDoors };
        if (minSeats !== undefined) where.seats = { gte: minSeats };

        // Door/seat maximums, saved MOT/tax snapshot, seller-declared history.
        applyHistoryFilters(where, filterDto);

        // ─── Engine capacity (cc) ────────────────────────────────────────────
        if (minEngine !== undefined || maxEngine !== undefined) {
            where.engineSize = {};
            if (minEngine !== undefined) where.engineSize.gte = minEngine;
            if (maxEngine !== undefined) where.engineSize.lte = maxEngine;
        }

        // ─── CO₂ ceiling ─────────────────────────────────────────────────────
        if (maxCo2 !== undefined) where.co2Emissions = { lte: maxCo2 };

        // ─── Recorded performance / economy ────────────────────────────────
        if (minCombinedMpg !== undefined) where.combinedMpg = { gte: minCombinedMpg };
        if (maxZeroTo60Mph !== undefined) where.zeroTo60Mph = { lte: maxZeroTo60Mph };
        if (driveType) where.driveType = { equals: driveType, mode: 'insensitive' };

        // ─── Boolean compliance filter ───────────────────────────────────────
        if (ulezCompliant !== undefined) where.ulezCompliant = ulezCompliant;

        // ─── Imported / Export status ────────────────────────────────────────
        if (isImported !== undefined) where.isImported = isImported;
        if (markedForExport !== undefined) where.markedForExport = markedForExport;

        // ─── Delivery availability ────────────────────────────────────────────
        if (filterDto.deliveryAvailable !== undefined) {
            where.deliveryAvailable = filterDto.deliveryAvailable;
        }

        // ─── BHP / Power range ───────────────────────────────────────────────
        if (minBhp !== undefined || maxBhp !== undefined) {
            where.bhp = {};
            if (minBhp !== undefined) where.bhp.gte = minBhp;
            if (maxBhp !== undefined) where.bhp.lte = maxBhp;
        }

        // ─── Seller type ─────────────────────────────────────────────────────
        if (sellerType === 'DEALER') {
            where.seller = { role: 'DEALER' };
        } else if (sellerType === 'PRIVATE') {
            where.seller = { role: { in: ['BUYER', 'SELLER'] } };
        }

        // ─── Location text search ────────────────────────────────────────────
        if (location) where.location = { contains: location, mode: 'insensitive' };

        // ─── Listing type ────────────────────────────────────────────────────
        // Auction listings must never appear in the public retail search.
        // They live exclusively in /auctions. Only return CLASSIFIED listings
        // unless the caller explicitly requests AUCTION type.
        if (listingType) {
            where.type = listingType;
        } else {
            where.type = 'CLASSIFIED';
        }

        // ─── Full-text search ────────────────────────────────────────────────
        if (search) {
            where.OR = [
                { title: { contains: search, mode: 'insensitive' } },
                { make: { contains: search, mode: 'insensitive' } },
                { model: { contains: search, mode: 'insensitive' } },
            ];
        }

        // ─── Sort ────────────────────────────────────────────────────────────
        // Default featured priority applies only to ACTIVE retail cars; honour
        // explicitly selected sort orders first. A £30k featured car must not
        // precede a £5k ordinary car in price-low-to-high results.
        // Stable tie-breakers keep pagination deterministic.
        let orderBy: any[] = [{ isFeatured: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }];
        const sortFields: Record<string, { field: string; direction: 'asc' | 'desc' }> = {
            newest: { field: 'createdAt', direction: 'desc' },
            price_asc: { field: 'price', direction: 'asc' },
            price_desc: { field: 'price', direction: 'desc' },
            mileage_asc: { field: 'mileage', direction: 'asc' },
            mileage_desc: { field: 'mileage', direction: 'desc' },
            year_asc: { field: 'year', direction: 'asc' },
            year_desc: { field: 'year', direction: 'desc' },
        };
        const chosenSort = sortBy ? sortFields[sortBy] : undefined;
        if (chosenSort) orderBy = [
            { [chosenSort.field]: chosenSort.direction },
            { isFeatured: 'desc' },
            { createdAt: 'desc' },
            { id: 'asc' },
        ];

        // Filter the COMPLETE matching inventory before pagination and counting.
        // Client-side per-page filtering loses nearby cars on later pages.
        if (maxDistanceMi !== undefined) {
            if (originLatitude === undefined || originLongitude === undefined) {
                throw new BadRequestException('Distance filter requires a postcode or location coordinates.');
            }
            const bounds = geoBounds(originLatitude, originLongitude, maxDistanceMi);
            const candidateWhere: any = { ...where, latitude: bounds.latitude };
            if (bounds.longitudeConstraint) {
                candidateWhere.AND = [...(candidateWhere.AND || []), bounds.longitudeConstraint];
            }
            const candidates = await this.prisma.listing.findMany({
                where: candidateWhere,
                select: { id: true, latitude: true, longitude: true },
            });
            where.id = { in: candidates
                .filter(item => item.latitude != null && item.longitude != null
                    && haversineMiles(originLatitude, originLongitude, item.latitude, item.longitude) <= maxDistanceMi)
                .map(item => item.id) };
        }

        const skip = (page - 1) * limit;

        // Execute query with count
        const [data, total] = await Promise.all([
            this.prisma.listing.findMany({
                where,
                skip,
                take: limit,
                orderBy,
                include: {
                    seller: {
                        select: {
                            id: true,
                            role: true,
                            firstName: true,
                            lastName: true,
                            profileImage: true,
                            createdAt: true,
                            // These are public display fields. Never return dealer
                            // contact phone or private KYC details from search.
                            dealerProfile: {
                                select: {
                                    id: true,
                                    companyName: true,
                                    financeOffered: true,
                                    warrantyOffered: true,
                                    logo: true,
                                    isVerified: true,
                                    description: true,
                                    website: true,
                                    businessAddress: true,
                                },
                            },
                            sellerProfile: {
                                select: {
                                    reliabilityScore: true,
                                    responseRate: true,
                                    totalSales: true,
                                },
                            }
                        }
                    },
                    // A result row carries `type: 'AUCTION'` but previously nothing
                    // that identified *which* auction, so no client could route an
                    // auction result to its auction — mobile opened every result in
                    // the retail detail screen, and web links every result to
                    // /buy-cars/[slug] for the same reason (BUY-017). There is no
                    // by-listing auction endpoint to look it up with either.
                    // Read just the highest *valid* bid; no bidder identity
                    // or confidential reserve amount reaches the catalogue.
                    bids: {
                        where: { deletedAt: null, cancelledAt: null, archivedAt: null },
                        orderBy: { amount: 'desc' },
                        take: 1,
                        select: { amount: true },
                    },
                    auction: {
                        select: {
                            id: true, status: true, startTime: true, endTime: true,
                            startingBid: true, reservePrice: true, buyItNowPrice: true,
                        },
                    },
                }
            }),
            this.prisma.listing.count({ where }),
        ]);

        // Admin-created listings are presented as CarMazium's own rather than
        // under the staff member's personal name — see admin-seller-branding.ts.
        // priceMin/priceMax are seller-private negotiation controls and must
        // never be exposed by public marketplace search responses.
        // The same applies to moderation notes and internal timestamps. The
        // seller's keeper-relationship disclosure stays: it is for buyers.
        // Owners edit through GET /listings/:id, not search (issue #723).
        const publicData = data.map((row: any) => {
            const {
                priceMin: _priceMin,
                priceMax: _priceMax,
                rejectionReason: _rejectionReason,
                partnerDistributionAcceptedAt: _partnerDistributionAcceptedAt,
                partnerDisclosureVersion: _partnerDisclosureVersion,
                partnerDisclosureSha256: _partnerDisclosureSha256,
                partnerDisclosureChannel: _partnerDisclosureChannel,
                partnerAccountNoticeId: _partnerAccountNoticeId,
                partnerPermissionDerivedAt: _partnerPermissionDerivedAt,
                partnerPermissionDerivedBy: _partnerPermissionDerivedBy,
                deletedAt: _deletedAt,
                bids: validBids,
                ...safe
            } = row;
            if (safe.type === 'AUCTION' && safe.auction) {
                const { reservePrice, ...auctionPublic } = safe.auction;
                const highest = validBids?.[0]?.amount != null ? Number(validBids[0].amount) : null;
                safe.auction = {
                    ...auctionPublic,
                    startingBid: Number(auctionPublic.startingBid),
                    currentBid: highest ?? Number(auctionPublic.startingBid),
                    hasBids: highest !== null,
                    reserveMet: highest !== null && highest >= Number(reservePrice),
                };
            }
            // A stale relationship explanation is not public when the seller
            // has said they ARE the registered keeper.
            if (safe.isLegalRegisteredKeeper !== false) delete safe.notOwnerRelationship;
            return brandListingSeller(safe);
        });
        return { data: publicData as Listing[], total };
    }

    /**
     * Get currently featured listings (isFeatured = true, not expired)
     * Used for homepage carousel and "Featured" sections
     */
    async getFeaturedListings(limit = 8, capability?: DamageReadCapability): Promise<Listing[]> {
        const listings = await this.prisma.listing.findMany({
            where: {
                deletedAt: null,
                status: 'ACTIVE',
                type: 'CLASSIFIED', // Auction listings never appear in featured retail sections
                isFeatured: true,
                featuredUntil: { gt: new Date() },
                AND: [damageCompatibleListingWhere(capability)],
            },
            orderBy: { featuredUntil: 'desc' },
            take: limit,
            include: {
                seller: {
                    select: {
                        id: true,
                        role: true,
                        firstName: true,
                        lastName: true,
                        profileImage: true,
                        dealerProfile: {
                            select: { id: true, companyName: true, logo: true, isVerified: true, financeOffered: true, warrantyOffered: true },
                        },
                        sellerProfile: {
                            select: { reliabilityScore: true },
                        },
                    },
                },
                hpiReport: {
                    select: { isClear: true }
                },
            },
        });
        return listings.map((row: any) => {
            const { priceMin: _priceMin, priceMax: _priceMax, ...safe } = row;
            // Featured retail results use the same admin->CarMazium branding
            // as general search. Never expose a staff member's real name.
            return brandListingSeller(safe) as Listing;
        });
    }


    /**
     * Recover missing official history after creation or when a listing is viewed.
     * Only the official DVLA + DVSA lookup is used: no AI inference, no estimated
     * transmission/MPG/performance. First page view stays fast; a later refresh
     * can display recovered MOT tests.
     *
     * Bounded to 2 concurrent requests and 1 start per 5 seconds, with a
     * five-minute retry budget for outages; only confirmed empty results wait a day.
     * All writes guard vehicle identity, lifecycle and the unchanged empty history.
     */
    private backfillRetailMotOnView(listing: any): void {
        if (!this.dvlaService
            || !this.config.get<string>('DVLA_API_KEY')
            || !this.config.get<string>('MOT_HISTORY_API_KEY')
            || !['CLASSIFIED', 'AUCTION'].includes(listing?.type)
            || !['ACTIVE', 'PENDING_REVIEW', 'DRAFT'].includes(listing?.status)
            || listing.deletedAt
            || !listing?.id || !listing?.vrm
            || (Array.isArray(listing.motHistory) && listing.motHistory.length > 0)
            || !/^[A-Z0-9]{2,7}$/.test(String(listing.vrm).replace(/\s+/g, '').toUpperCase())) return;

        const now = Date.now();
        const last = this.motBackfillAttempts.get(listing.id) || 0;
        if (now < last
            || this.motBackfillActive >= 2
            || now < this.motBackfillNextAt) return;

        if (this.motBackfillAttempts.size >= 2000) this.motBackfillAttempts.clear();
        this.motBackfillAttempts.set(listing.id, now + 5 * 60_000);
        this.motBackfillNextAt = now + 5000;
        this.motBackfillActive++;

        void (async () => {
            try {
                const official = await this.dvlaService!.lookupVrm(listing.vrm, false);
                if (official.motHistoryStatus === 'NO_TESTS') {
                    this.motBackfillAttempts.set(listing.id, Date.now() + 24 * 60 * 60_000);
                }
                const update = motEnrichmentUpdate(listing, official);
                if (!update) return;
                // Exact original empty-value guard prevents overwriting history
                // supplied concurrently by a seller or updated by another call.
                const saved = await this.prisma.listing.updateMany({
                    where: {
                        id: listing.id, type: listing.type, status: listing.status, deletedAt: null,
                        vrm: listing.vrm, make: listing.make, year: listing.year,
                        OR: [
                            { motHistory: { equals: Prisma.DbNull } },
                            { motHistory: { equals: Prisma.JsonNull } },
                            { motHistory: { equals: [] } },
                        ],
                    },
                    data: { motHistory: update.motHistory as unknown as Prisma.InputJsonValue },
                });
                // Protect a model edited concurrently by the seller.
                if (saved.count > 0 && update.model) {
                    await this.prisma.listing.updateMany({
                        where: { id: listing.id, model: null, type: listing.type, status: listing.status, deletedAt: null,
                            vrm: listing.vrm, make: listing.make, year: listing.year },
                        data: { model: update.model },
                    });
                }
            } catch (error) {
                this.logger.warn('Official MOT history backfill was unavailable for a retail listing');
            } finally {
                this.motBackfillActive--;
            }
        })();
    }

    /**
     * Find a single listing by slug (SEO-friendly) or ID.
     * `viewerId` is only present when the caller is authenticated (via
     * OptionalSessionAuthGuard) — used to gate the seller's phone number so
     * anonymous visitors never receive it in the response payload.
     */
    async findBySlug(slugOrId: string, viewerId?: string, damageCapability?: DamageReadCapability): Promise<Listing> {
        const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(slugOrId);

        const listing = await this.prisma.listing.findFirst({
            where: {
                ...(isUuid ? { id: slugOrId } : { slug: slugOrId }),
                deletedAt: null,
            },
            include: {
                seller: {
                    // NOTE: explicit `select` (not `include`) — this is a public
                    // endpoint and must never leak passwordHash or other
                    // sensitive User columns to anonymous callers.
                    select: {
                        id: true,
                        firstName: true,
                        lastName: true,
                        profileImage: true,
                        role: true,
                        phone: true,
                        createdAt: true,
                        sellerProfile: {
                            include: {
                                reviews: {
                                    take: 5,
                                    orderBy: { createdAt: 'desc' },
                                    include: {
                                        reviewer: {
                                            select: {
                                                firstName: true,
                                                lastName: true,
                                                profileImage: true
                                            }
                                        }
                                    }
                                }
                            }
                        },
                        dealerProfile: true,
                        _count: {
                            select: {
                                listings: {
                                    where: { status: 'ACTIVE', deletedAt: null }
                                }
                            }
                        }
                    }
                },
                hpiReport: {
                    // `status` lets the buyer-facing page only show the "View
                    // Report" entry point once one has actually been requested
                    // — without it every listing showed the button regardless
                    // of whether the seller ever paid for a report at all.
                    select: { status: true, isClear: true, purchasedAt: true }
                },
                damageRecords: {
                    orderBy: { createdAt: 'asc' },
                },
                // This listing's own auction (not to be confused with linkedListing.auction
                // below, which is a *different* listing's auction for dual-channel cross-
                // linking) — needed for the auction-buyer-fee checkout page (winning bid,
                // auction reference).
                bids: {
                    where: { deletedAt: null, cancelledAt: null, archivedAt: null },
                    orderBy: { amount: 'desc' },
                    take: 1,
                    select: { amount: true },
                },
                auction: {
                    select: {
                        id: true,
                        status: true,
                        reservePrice: true,
                        startingBid: true,
                        minIncrement: true,
                        startTime: true,
                        endTime: true,
                        winnerId: true,
                        winningBidAmount: true,
                        buyItNowPrice: true,
                        buyItNowPendingBuyerId: true,
                    },
                },
                linkedListing: {
                    select: {
                        id: true,
                        type: true,
                        auction: {
                            select: { id: true, status: true, endTime: true },
                        },
                    },
                },
            }
        });

        if (!listing) {
            throw new NotFoundException(`Listing with slug/id "${slugOrId}" not found`);
        }

        // The HTTP route's existing auth/trade guards run first. Do not expose
        // an advert older renderers can preload, or write view/backfill data.
        assertCompatibleDamageRead(listing, damageCapability);

        // Non-blocking official-record repair for older retail inventory.
        this.backfillRetailMotOnView(listing);

        // Fire-and-forget strictly incrementing the viewCount logic
        this.prisma.listing.update({
            where: { id: listing.id },
            data: { viewCount: { increment: 1 } },
        }).catch(err => console.error(`Failed to increment views for ${slugOrId}:`, err));

        // Map _count to listingCount on seller
        let sellerWithCount: any = listing.seller
            ? { ...listing.seller, listingCount: (listing.seller as any)._count?.listings ?? 0 }
            : listing.seller

        // One contact-visibility rule is shared by web and mobile:
        // authenticated viewers may see the number, and all ACTIVE retail
        // listings deliberately expose contact publicly without login.
        // Auction contact is never unlocked by the Premium retail rule.
        if (sellerWithCount) {
            const hasPersonalPhone = !!sellerWithCount.phone;
            const hasDealerPhone = !!sellerWithCount.dealerProfile?.phone;
            const revealContact = canRevealListingContact({
                viewerAuthenticated: !!viewerId,
                listingType: listing.type,
                listingStatus: listing.status,
                badgeTier: listing.badgeTier,
            });

            sellerWithCount = {
                ...sellerWithCount,
                phone: revealContact ? sellerWithCount.phone : null,
                phoneAvailable: hasPersonalPhone,
                ...(sellerWithCount.dealerProfile ? {
                    dealerProfile: {
                        ...sellerWithCount.dealerProfile,
                        phone: revealContact ? sellerWithCount.dealerProfile.phone : null,
                        phoneAvailable: hasDealerPhone,
                    },
                } : {}),
            };
        }

        const listingWithCount: any = {
            ...listing,
            seller: brandAdminSeller(sellerWithCount as any),
        };

        // The detail page and catalogue must use identical auction pricing.
        // Public viewers receive a reserve-met boolean, not the confidential
        // reserve figure or any bidder IDs. Cancelled/archived bids are excluded.
        if (listingWithCount.type === 'AUCTION' && listingWithCount.auction) {
            const a = listingWithCount.auction;
            const highest = listingWithCount.bids?.[0]?.amount != null
                ? Number(listingWithCount.bids[0].amount) : null;
            listingWithCount.auction = {
                ...a,
                startingBid: Number(a.startingBid),
                currentBid: highest ?? Number(a.startingBid),
                hasBids: highest !== null,
                reserveMet: highest !== null && highest >= Number(a.reservePrice),
            };
        }
        delete listingWithCount.bids;

        // Seller and their authorised dealership may view private listing
        // management fields; an unrelated dealer or buyer cannot.
        const managesListing = await this.viewerManagesListing(viewerId, listing.sellerId);
        if (!managesListing) {
            if (listingWithCount.auction) delete listingWithCount.auction.reservePrice;
            delete listingWithCount.priceMin;
            delete listingWithCount.priceMax;
            for (const field of PUBLIC_DETAIL_PRIVATE_FIELDS) delete listingWithCount[field];
            if (listing.isLegalRegisteredKeeper !== false) delete listingWithCount.notOwnerRelationship;
        }

        return omitUnsupportedDamageRecords(listingWithCount, damageCapability) as any;
    }

    /** Seller, or any member of the seller's dealership. Never throws. */
    private async viewerManagesListing(viewerId: string | undefined, sellerId: string | null | undefined): Promise<boolean> {
        if (!viewerId || !sellerId) return false;
        if (viewerId === sellerId) return true;
        try {
            const actor = await resolveDealerActor(this.prisma, viewerId);
            return !!actor && actor.ownerUserId === sellerId;
        } catch {
            return false;
        }
    }

    /**
     * Find a single listing by ID (for updates/deletes)
     */
    async findById(id: string): Promise<Listing> {
        const listing = await this.prisma.listing.findUnique({
            where: { id },
        });

        if (!listing || listing.deletedAt) {
            throw new NotFoundException(`Listing with ID "${id}" not found`);
        }

        return listing;
    }

    /**
     * Update a listing
     * Includes ownership check - only the seller can update
     */
    async update(
        id: string,
        userId: string,
        updateListingDto: UpdateListingDto,
        capability?: DamageReadCapability,
    ): Promise<Listing> {
        // First, fetch the listing to verify ownership
        const listing = await this.findById(id);

        await this.assertListingManagement(
            userId,
            listing.sellerId,
            'You do not have permission to update this listing',
        );

        assertCompatibleDamageRead(listing, capability);
        assertDamageModelClassificationEdit(listing, updateListingDto);

        // Build update data with proper type mapping
        const updateData: any = {};

        if (updateListingDto.title) updateData.title = updateListingDto.title;
        if (updateListingDto.price) updateData.price = updateListingDto.price;
        if (updateListingDto.priceMin !== undefined) updateData.priceMin = updateListingDto.priceMin ?? null;
        if (updateListingDto.priceMax !== undefined) updateData.priceMax = updateListingDto.priceMax ?? null;
        if (updateListingDto.description !== undefined) updateData.description = updateListingDto.description;
        if (updateListingDto.images) updateData.images = updateListingDto.images;
        if (updateListingDto.videoUrls !== undefined) updateData.videoUrls = updateListingDto.videoUrls;
        if (updateListingDto.make) updateData.make = updateListingDto.make;
        if (updateListingDto.model) updateData.model = updateListingDto.model;
        if (updateListingDto.year) updateData.year = updateListingDto.year;
        if (updateListingDto.mileage) updateData.mileage = updateListingDto.mileage;
        if (updateListingDto.vrm) updateData.vrm = updateListingDto.vrm;
        if (updateListingDto.vin !== undefined) updateData.vin = updateListingDto.vin;
        if (updateListingDto.color !== undefined) updateData.color = updateListingDto.color;
        if (updateListingDto.doors !== undefined) updateData.doors = updateListingDto.doors;
        if (updateListingDto.seats !== undefined) updateData.seats = updateListingDto.seats;
        if (updateListingDto.engineSize !== undefined) updateData.engineSize = updateListingDto.engineSize;
        if (updateListingDto.bhp !== undefined) updateData.bhp = updateListingDto.bhp;
        if (updateListingDto.bodyType !== undefined) updateData.bodyType = mapBodyType(updateListingDto.bodyType);
        if (updateListingDto.features !== undefined) updateData.features = updateListingDto.features;
        if (updateListingDto.location !== undefined) updateData.location = updateListingDto.location;
        if (updateListingDto.condition !== undefined) updateData.condition = updateListingDto.condition;
        if (updateListingDto.ulezCompliant !== undefined) updateData.ulezCompliant = updateListingDto.ulezCompliant;
        if (updateListingDto.euroStandard !== undefined) updateData.euroStandard = updateListingDto.euroStandard;
        if (updateListingDto.co2Emissions !== undefined) updateData.co2Emissions = updateListingDto.co2Emissions;
        if (updateListingDto.isImported !== undefined) updateData.isImported = updateListingDto.isImported;
        if (updateListingDto.fuelType) updateData.fuelType = mapFuelType(updateListingDto.fuelType);
        if (updateListingDto.transmission) updateData.transmission = mapTransmission(updateListingDto.transmission);
        // status, listing type and badge tier are intentionally not editable here.
        // Those fields drive payment, review and auction lifecycle rules and must
        // go through their dedicated server-side endpoints.
        // DVLA extended fields
        if (updateListingDto.motStatus !== undefined) updateData.motStatus = updateListingDto.motStatus;
        if (updateListingDto.taxStatus !== undefined) updateData.taxStatus = updateListingDto.taxStatus;
        if (updateListingDto.motExpiryDate !== undefined) updateData.motExpiryDate = updateListingDto.motExpiryDate;
        if (updateListingDto.taxDueDate !== undefined) updateData.taxDueDate = updateListingDto.taxDueDate;
        if (updateListingDto.markedForExport !== undefined) updateData.markedForExport = updateListingDto.markedForExport;
        if (updateListingDto.monthOfFirstRegistration !== undefined) updateData.monthOfFirstRegistration = updateListingDto.monthOfFirstRegistration;
        if (updateListingDto.firstUsedDate !== undefined) updateData.firstUsedDate = updateListingDto.firstUsedDate;
        if (updateListingDto.dateOfLastV5CIssued !== undefined) updateData.dateOfLastV5CIssued = updateListingDto.dateOfLastV5CIssued;
        if (updateListingDto.wheelplan !== undefined) updateData.wheelplan = updateListingDto.wheelplan;
        if (updateListingDto.typeApproval !== undefined) updateData.typeApproval = updateListingDto.typeApproval;
        if (updateListingDto.motHistory !== undefined) updateData.motHistory = updateListingDto.motHistory;
        if (updateListingDto.officialVehicleData !== undefined) {
            updateData.officialVehicleData = mergeOfficialVehicleData(listing.officialVehicleData, updateListingDto.officialVehicleData);
        }
        if (updateListingDto.stolenRecovered !== undefined) updateData.stolenRecovered = updateListingDto.stolenRecovered;
        if (updateListingDto.hasOutstandingFinance !== undefined) updateData.hasOutstandingFinance = updateListingDto.hasOutstandingFinance;
        if (updateListingDto.isLegalRegisteredKeeper !== undefined) updateData.isLegalRegisteredKeeper = updateListingDto.isLegalRegisteredKeeper;
        if (updateListingDto.writeOffCategory !== undefined) {
            // Listing type is immutable through the generic seller edit route.
            // Enforce the auction-only rule against the persisted listing type.
            if ((updateListingDto.writeOffCategory === 'CAT_A' || updateListingDto.writeOffCategory === 'CAT_B') && listing.type === 'CLASSIFIED') {
                throw new BadRequestException(
                    'Cat A and Cat B write-offs cannot be listed for retail sale. Switch to an Auction listing to proceed.',
                );
            }
            updateData.writeOffCategory = updateListingDto.writeOffCategory;
        }
        // Extended vehicle details
        if (updateListingDto.variant !== undefined) updateData.variant = updateListingDto.variant;
        if (updateListingDto.driveType !== undefined) updateData.driveType = updateListingDto.driveType;
        if (updateListingDto.numberOfKeys !== undefined) updateData.numberOfKeys = updateListingDto.numberOfKeys;
        if (updateListingDto.serviceHistory !== undefined) updateData.serviceHistory = updateListingDto.serviceHistory;
        if (updateListingDto.mechanicalIssues !== undefined) updateData.mechanicalIssues = updateListingDto.mechanicalIssues || null;
        if (updateListingDto.electricalIssues !== undefined) updateData.electricalIssues = updateListingDto.electricalIssues || null;
        if (updateListingDto.owners !== undefined) updateData.owners = updateListingDto.owners;
        if (updateListingDto.torqueNm !== undefined) updateData.torqueNm = updateListingDto.torqueNm;
        if (updateListingDto.topSpeedMph !== undefined) updateData.topSpeedMph = updateListingDto.topSpeedMph;
        if (updateListingDto.zeroTo60Mph !== undefined) updateData.zeroTo60Mph = updateListingDto.zeroTo60Mph;
        if (updateListingDto.combinedMpg !== undefined) updateData.combinedMpg = updateListingDto.combinedMpg;
        if (updateListingDto.extraUrbanMpg !== undefined) updateData.extraUrbanMpg = updateListingDto.extraUrbanMpg;
        // exteriorGrade is intentionally not settable here — it's computed automatically
        // from damage records (see DamageAnalysisService.saveDamageRecords).
        if (updateListingDto.bannerLabel !== undefined) updateData.bannerLabel = updateListingDto.bannerLabel;
        // Phase 13: departed/estate sale
        if (updateListingDto.isDepartedSale !== undefined) updateData.isDepartedSale = updateListingDto.isDepartedSale;
        if (updateListingDto.departedRelationship !== undefined) updateData.departedRelationship = updateListingDto.departedRelationship ?? null;
        if (updateListingDto.notOwnerRelationship !== undefined) updateData.notOwnerRelationship = updateListingDto.notOwnerRelationship ?? null;
        // Phase 15: delivery options
        if (updateListingDto.deliveryAvailable !== undefined) updateData.deliveryAvailable = updateListingDto.deliveryAvailable;
        if (updateListingDto.deliveryPricePerMile !== undefined) updateData.deliveryPricePerMile = updateListingDto.deliveryPricePerMile ?? null;
        if (updateListingDto.deliveryMaxMiles !== undefined) updateData.deliveryMaxMiles = updateListingDto.deliveryMaxMiles ?? null;
        if (updateListingDto.partnerDistributionAccepted !== undefined || updateListingDto.images !== undefined) {
            Object.assign(updateData, await accountPartnerPermission(
                this.prisma, listing.sellerId, userId, updateListingDto, listing,
            ));
        }

        if ((updateListingDto.bodyType ?? listing.bodyType) === 'CARAVAN') {
            Object.assign(updateData, caravanMotorFields);
            if (updateListingDto.year !== undefined) updateData.year = updateListingDto.year ?? null;
            // Clearing an optional VIN must not retain a previous vehicle's identity.
            if (updateListingDto.vin !== undefined) updateData.vin = updateListingDto.vin || null;
        }

        // A linked auction and retail listing describe the same physical car.
        // Mirror seller-edited VEHICLE facts atomically, never channel-specific
        // prices, review/status, badges, boosting or partner permissions.
        // Keep each channel's title as its own seller-authored marketing text.
        const vehicleFields = new Set([
            'description', 'images', 'videoUrls', 'make', 'model', 'year', 'mileage',
            'vrm', 'vin', 'fuelType', 'transmission', 'color', 'doors', 'seats',
            'engineSize', 'bhp', 'bodyType', 'features', 'location', 'condition',
            'ulezCompliant', 'euroStandard', 'co2Emissions', 'motStatus', 'taxStatus',
            'motExpiryDate', 'taxDueDate', 'markedForExport',
            'monthOfFirstRegistration', 'firstUsedDate', 'dateOfLastV5CIssued',
            'wheelplan', 'typeApproval', 'motHistory', 'officialVehicleData',
            'stolenRecovered', 'hasOutstandingFinance', 'isLegalRegisteredKeeper',
            'writeOffCategory', 'variant', 'driveType', 'numberOfKeys',
            'serviceHistory', 'mechanicalIssues', 'electricalIssues', 'owners',
            'torqueNm', 'topSpeedMph', 'zeroTo60Mph', 'combinedMpg', 'extraUrbanMpg',
            'isDepartedSale', 'departedRelationship', 'notOwnerRelationship',
            'deliveryAvailable', 'deliveryPricePerMile', 'deliveryMaxMiles',
            'isImported',
        ]);
        const sharedData = Object.fromEntries(
            Object.entries(updateData).filter(([key]) => vehicleFields.has(key)),
        );
        const normalizePlate = (plate: string | null | undefined) =>
            String(plate ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (listing.linkedListingId && updateData.vrm
            && normalizePlate(updateData.vrm) !== normalizePlate(listing.vrm)) {
            throw new BadRequestException(
                'Change a vehicle registration through controlled admin correction before editing two linked listings.',
            );
        }
        // Compare the evidence observed before deriving permission. A concurrent
        // objection or photograph update must win over a stale edit request.
        const permissionWriteGuard = updateData.partnerDisclosureVersion !== undefined
            ? { updatedAt: listing.updatedAt, partnerDisclosureVersion: listing.partnerDisclosureVersion }
            : {};
        const updatedListing = listing.linkedListingId
            ? await this.prisma.$transaction(async tx => {
                const current = await tx.listing.findUnique({ where: { id } });
                if (!current || current.deletedAt || current.sellerId !== listing.sellerId) {
                    throw new BadRequestException('Vehicle listing changed; reload before editing.');
                }
                const counterpart = current.linkedListingId
                    ? await tx.listing.findUnique({ where: { id: current.linkedListingId } })
                    : null;
                const sameVehicle = !!counterpart && !counterpart.deletedAt
                    && counterpart.status !== 'SOLD'
                    && counterpart.linkedListingId === current.id
                    && counterpart.sellerId === current.sellerId
                    && counterpart.type !== current.type
                    && !!normalizePlate(current.vrm)
                    && normalizePlate(current.vrm) === normalizePlate(counterpart.vrm);
                if (sameVehicle && sharedData.writeOffCategory
                    && ['CAT_A', 'CAT_B'].includes(String(sharedData.writeOffCategory))
                    && counterpart!.type === 'CLASSIFIED') {
                    throw new BadRequestException(
                        'Cat A/B vehicle declarations cannot be mirrored into a Retail listing. Withdraw the linked Retail listing first.',
                    );
                }
                assertCompatibleDamageRead(current, capability);
                assertDamageModelClassificationEdit(current, updateListingDto);
                if (sameVehicle) {
                    assertCompatibleDamageRead(counterpart!, capability);
                    assertDamageModelClassificationEdit(counterpart!, sharedData);
                }
                const saved = await tx.listing.update({ where: { id, ...permissionWriteGuard }, data: updateData });
                if (sameVehicle && (Object.keys(sharedData).length || updateListingDto.partnerDistributionAccepted === false)) {
                    const mirrored: any = { ...sharedData };
                    if (updateListingDto.partnerDistributionAccepted === false ||
                        (sharedData.images !== undefined && counterpart!.partnerDisclosureVersion === PARTNER_PERMISSION_WITHDRAWN)) {
                        Object.assign(mirrored, withdrawnPartnerPermission());
                    } else if (sharedData.images !== undefined) {
                        Object.assign(mirrored, await accountPartnerPermission(
                            tx, counterpart!.sellerId, userId, {}, counterpart!,
                        ));
                    }
                    if (mirrored.officialVehicleData !== undefined) {
                        mirrored.officialVehicleData = mergeOfficialVehicleData(
                            counterpart!.officialVehicleData, mirrored.officialVehicleData,
                        );
                    }
                    const written = await tx.listing.updateMany({
                        where: {
                            id: counterpart!.id,
                            linkedListingId: current.id,
                            sellerId: current.sellerId,
                            updatedAt: counterpart!.updatedAt,
                            deletedAt: null,
                        },
                        data: mirrored,
                    });
                    if (written.count !== 1) {
                        throw new BadRequestException(
                            'Linked vehicle listing changed during editing; reload and try again.',
                        );
                    }
                }
                return saved;
            })
            : await this.prisma.listing.update({ where: { id, ...permissionWriteGuard }, data: updateData });

        // Location changes must refresh map/search coordinates on both genuine
        // linked rows. Constrain each late geocode write to the latest saved
        // location so an older slow response cannot overwrite a newer edit.
        if (updateListingDto.location && updateListingDto.location !== listing.location) {
            this.geocodeLocation(updateListingDto.location)
                .then(async coords => {
                    if (!coords) return;
                    const data = { latitude: coords.lat, longitude: coords.lng };
                    await this.prisma.listing.updateMany({
                        where: { id, sellerId: listing.sellerId, location: updateListingDto.location, deletedAt: null },
                        data,
                    });
                    if (!updatedListing.linkedListingId) return;
                    const counterpart = await this.prisma.listing.findUnique({
                        where: { id: updatedListing.linkedListingId },
                    });
                    const plate = (value?: string | null) =>
                        String(value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
                    if (counterpart && !counterpart.deletedAt && counterpart.status !== 'SOLD'
                        && counterpart.linkedListingId === id
                        && counterpart.sellerId === listing.sellerId
                        && counterpart.type !== listing.type
                        && !!plate(listing.vrm)
                        && plate(counterpart.vrm) === plate(listing.vrm)) {
                        await this.prisma.listing.updateMany({
                            where: {
                                id: counterpart.id, sellerId: listing.sellerId,
                                linkedListingId: id, location: updateListingDto.location,
                                deletedAt: null, status: { not: 'SOLD' },
                            },
                            data,
                        });
                    }
                })
                .catch(() => { /* Location text remains saved; admin can retry geocoding. */ });
        }

        // Phase 2: If status changed to ACTIVE, increment seller's listing count
        if (updateData.status === 'ACTIVE' && updatedListing.sellerId && listing.status !== 'ACTIVE') {
            await this.sellersService.incrementListings(updatedListing.sellerId);
        }

        return updatedListing;
    }

    /**
     * Update listing status
     * Allows specific transitions (Draft -> Active -> Sold/Withdrawn)
     *
     * NOTE: When transitioning to SOLD via this endpoint we ALSO record a Sale row
     * (using listing.price as the sold price) so the earnings/dashboard metrics stay
     * consistent. Sellers wanting to record a different sold price + buyer should
     * use the dedicated `recordSale` endpoint, which is idempotent against this one.
     */
    async updateStatus(
        id: string,
        userId: string,
        status: ListingStatus,
        buyerPostcode?: string,
    ): Promise<Listing> {
        const listing = await this.findById(id);

        await this.assertListingManagement(
            userId,
            listing.sellerId,
            'You do not have permission to update this listing',
        );

        // SOLD and OFFER_ACCEPTED are controlled deal states. They cannot be
        // reopened or withdrawn through the generic status endpoint because that
        // would bypass Sale cleanup, accepted-offer cancellation and evidence-backed
        // sale cancellation.
        if (listing.status === 'SOLD' && status !== 'SOLD') {
            throw new BadRequestException(
                'A sold vehicle cannot be relisted directly. Use the sale cancellation workflow first.',
            );
        }
        if (
            listing.status === 'OFFER_ACCEPTED'
            && status !== 'OFFER_ACCEPTED'
            && status !== 'SOLD'
        ) {
            throw new BadRequestException(
                'This vehicle has an accepted deal. Use the sale cancellation workflow to cancel or relist it.',
            );
        }
        if (status === 'OFFER_ACCEPTED' && listing.status !== 'OFFER_ACCEPTED') {
            throw new BadRequestException(
                'Sale Pending can only be created by accepting a valid retail offer.',
            );
        }

        // The generic SOLD transition is only a compatibility entry point for
        // approved retail inventory. Route it through recordSale() so accepted
        // buyer/price data, Sale persistence and concurrency protection are identical
        // to PATCH /listings/:id/sold.
        if (status === 'SOLD') {
            if (listing.status === 'SOLD') {
                throw new BadRequestException('This listing is already marked as sold');
            }
            if (listing.type !== 'CLASSIFIED') {
                throw new BadRequestException(
                    'Auction sales are completed by the auction lifecycle and cannot be marked sold manually.',
                );
            }
            if (!['ACTIVE', 'OFFER_ACCEPTED'].includes(listing.status)) {
                throw new BadRequestException(
                    'Only an active or sale-pending retail listing can be marked sold.',
                );
            }
            return this.recordSale(id, userId, {
                soldPrice: Number(listing.price),
                buyerPostcode,
            });
        }

        // Going live must always go through payment + admin review (publishListing()
        // then an admin approval) — this generic status endpoint may only relist a
        // listing that has already been through that gate once (ACTIVE/WITHDRAWN).
        // SOLD and OFFER_ACCEPTED are controlled above and may not be reopened here.
        // It may never be used to skip
        // review for a brand-new, still-DRAFT, still-PENDING_REVIEW, or REJECTED listing.
        if (status === 'ACTIVE' && !['ACTIVE', 'WITHDRAWN'].includes(listing.status)) {
            throw new BadRequestException(
                'This listing has not been approved yet. Submit it for review from the listing editor instead.',
            );
        }
        if (status === 'ACTIVE' && listing.status === 'WITHDRAWN'
            && listing.type === 'CLASSIFIED'
            && await hasOtherActiveRetailRegistration(this.prisma, listing)) {
            throw new BadRequestException(
                'Another active retail advert has this registration. Ask CarMazium support to verify and resolve the duplicate before relisting.',
            );
        }

        // Listing status and auction status are one lifecycle. A seller must
        // never be able to hide an ACTIVE auction by changing only the Listing
        // row. Scheduled auctions may be withdrawn, but cancellation + bid
        // archival + unlinking must commit atomically with the listing change.
        let scheduledAuctionToCancel: { id: string } | null = null;
        if (status === 'WITHDRAWN' && listing.type === 'AUCTION') {
            const auction = await this.prisma.auction.findUnique({
                where: { listingId: id },
                select: { id: true, status: true, deletedAt: true },
            });

            if (auction && !auction.deletedAt && auction.status === 'ACTIVE') {
                throw new BadRequestException(
                    'A live auction cannot be withdrawn. Allow the auction to finish normally.',
                );
            }
            if (auction && !auction.deletedAt && auction.status === 'SCHEDULED') {
                scheduledAuctionToCancel = { id: auction.id };
            }
        }

        // A former auction listing converted to Retail can still have a
        // provisional offer even with linkedListingId=null. Do not let a
        // generic withdrawal strand that bidder without a seller decision.
        const updated = status === 'WITHDRAWN' && listing.type === 'CLASSIFIED'
            ? await this.prisma.$transaction(async tx => {
                await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${id}, 0))::text`;
                const outstanding = await tx.auction.findFirst({
                    where: { listingId: id, deletedAt: null,
                        OR: [
                            { provisionalOfferBidId: { not: null } },
                            { winnerId: { not: null } },
                            { wonAt: { not: null } },
                            { status: { in: ['ACTIVE', 'SCHEDULED'] } },
                        ],
                    },
                    select: { id: true },
                });
                if (outstanding) {
                    throw new BadRequestException(
                        'Resolve the outstanding auction or provisional offer before withdrawing this Retail listing.',
                    );
                }
                if (listing.linkedListingId) {
                    await tx.listing.updateMany({
                        where: { id: listing.linkedListingId, linkedListingId: id },
                        data: { linkedListingId: null },
                    });
                }
                const claimed = await tx.listing.updateMany({
                    where: { id, type: 'CLASSIFIED', status: listing.status,
                        linkedListingId: listing.linkedListingId, deletedAt: null },
                    data: { status: 'WITHDRAWN', linkedListingId: null },
                });
                if (claimed.count !== 1) {
                    throw new ConflictException('This listing changed. Refresh and try again.');
                }
                return tx.listing.findUniqueOrThrow({ where: { id } });
            })
            : scheduledAuctionToCancel
            ? await this.prisma.$transaction(async (tx) => {
                const archivedAt = new Date();
                const cancelled = await tx.auction.updateMany({
                    where: {
                        id: scheduledAuctionToCancel.id,
                        status: 'SCHEDULED',
                        deletedAt: null,
                    },
                    data: {
                        status: 'CANCELLED',
                        buyItNowPendingBuyerId: null,
                        buyItNowPendingAt: null,
                    },
                });
                if (cancelled.count !== 1) {
                    throw new BadRequestException(
                        'The auction changed while it was being withdrawn. Refresh and try again.',
                    );
                }

                await tx.bid.updateMany({
                    where: {
                        listingId: id,
                        deletedAt: null,
                        cancelledAt: null,
                        archivedAt: null,
                    },
                    data: { archivedAt },
                });

                if (listing.linkedListingId) {
                    await tx.listing.updateMany({
                        where: {
                            id: listing.linkedListingId,
                            linkedListingId: id,
                        },
                        data: { linkedListingId: null },
                    });
                }

                return tx.listing.update({
                    where: { id },
                    data: { status, linkedListingId: null },
                });
            })
            : status === 'WITHDRAWN' && listing.linkedListingId
                ? await this.prisma.$transaction(async (tx) => {
                    // Withdrawing one channel must never leave the counterpart
                    // pointing at a non-live listing. The other channel may
                    // continue independently.
                    await tx.listing.updateMany({
                        where: {
                            id: listing.linkedListingId!,
                            linkedListingId: id,
                        },
                        data: { linkedListingId: null },
                    });
                    return tx.listing.update({
                        where: { id },
                        data: { status, linkedListingId: null },
                    });
                })
                : status === 'ACTIVE' && listing.status === 'WITHDRAWN'
                    // The existing seller relist route previously reopened a
                    // withdrawn advert without recording when it was relisted.
                    // Persist the event in the same transaction as the change;
                    // never log a repeat ACTIVE -> ACTIVE update as a relist.
                    ? await this.prisma.$transaction(async tx => {
                        const claimed = await tx.listing.updateMany({
                            where: { id, status: 'WITHDRAWN', deletedAt: null },
                            data: { status: 'ACTIVE', ...await relistingAccountNoticePermission(tx, listing.sellerId, userId, {}, listing, new Date(), true) },
                        });
                        if (claimed.count !== 1) {
                            throw new ConflictException('This listing changed. Refresh and try again.');
                        }
                        await tx.analyticsEvent.create({
                            data: {
                                type: 'seller_listing_relisted',
                                userId,
                                payload: { listingId: id, listingType: listing.type },
                            },
                        });
                        return tx.listing.findUniqueOrThrow({ where: { id } });
                    })
                    : await this.prisma.listing.update({
                        where: { id },
                        data: { status },
                    });

        // Phase 2: Increment listing count if status changed TO Active from something else
        if (status === 'ACTIVE' && updated.sellerId && listing.status !== 'ACTIVE') {
            await this.sellersService.incrementListings(updated.sellerId);
        }

        return updated;
    }

    /**
     * Activate a DRAFT listing after verifying a completed LISTING_FEE payment.
     * Safe to call at any time — idempotent if listing is already ACTIVE.
     *
     * Handles two cases:
     *   1. Transaction is COMPLETED (webhook already ran) — activate immediately.
     *   2. Transaction is PENDING with a stripePaymentId (webhook failed/delayed) —
     *      verify directly with Stripe; if paid, mark COMPLETED and activate.
     *
     * Returns { activated: true } or { activated: false, requiresPayment: true }.
     */
    async publishListing(id: string, userId: string): Promise<{ activated: boolean; requiresPayment?: boolean; pendingReview?: boolean; paymentConfirmationPending?: boolean }> {
        const listing = await this.findById(id);

        if (!listing) {
            throw new NotFoundException('Listing not found');
        }
        await this.assertListingManagement(
            userId,
            listing.sellerId,
            'You do not have permission to publish this listing',
        );

        // HPI is an optional paid add-on for both Retail and Auction listings.
        // Submission readiness is based on listing completeness only.
        const readiness = getListingSubmissionReadiness(listing);
        if (readiness.missingFields.length > 0) {
            throw new BadRequestException(
                `Listing is not ready to submit. Missing: ${readiness.missingFields.join(', ')}.`,
            );
        }

        // An AUCTION listing is only a vehicle shell until its Auction row exists.
        // Never let an orphan listing enter review or become active: this prevents
        // incomplete quick-list/two-request flows from producing invisible auctions.
        if (listing.type === 'AUCTION') {
            const auction = await this.prisma.auction.findUnique({
                where: { listingId: id },
                select: { id: true, deletedAt: true, status: true, startTime: true, endTime: true },
            });
            if (!auction || auction.deletedAt) {
                throw new BadRequestException(
                    'Auction setup is incomplete. Add the auction schedule, reserve and bidding settings before submitting for review.',
                );
            }

            // Admin rejection cancels the pending auction so it can never start
            // accidentally. When the seller fixes and resubmits that rejected
            // listing, re-arm the same Auction row instead of forcing duplicate
            // listing/auction creation. A past schedule restarts from now.
            if (auction.status === 'CANCELLED' && listing.status === 'REJECTED') {
                const now = new Date();
                const startTime = auction.startTime > now ? auction.startTime : now;
                await this.prisma.auction.update({
                    where: { id: auction.id },
                    data: {
                        status: 'SCHEDULED',
                        startTime,
                        endTime: new Date(startTime.getTime() + AUCTION_DURATION_MS),
                    },
                });
            } else if (auction.status !== 'SCHEDULED' && listing.status !== 'ACTIVE' && listing.status !== 'PENDING_REVIEW') {
                throw new BadRequestException(
                    `Auction cannot be submitted while its auction status is ${auction.status}. Create or restart the auction schedule first.`,
                );
            }
        }

        // Auction listing fees are always £0. Repair pre-existing AUCTION/BASIC
        // drafts from native clients before checking the payment gate.
        // Retail FREE must conversely be healed to the normal £1 BASIC tier.
        const effectiveBadgeTier = listing.type === 'AUCTION'
            ? 'FREE'
            : listing.badgeTier === 'FREE' ? 'BASIC' : listing.badgeTier;

        if (effectiveBadgeTier !== listing.badgeTier) {
            const repaired = await this.prisma.listing.update({
                where: { id, updatedAt: listing.updatedAt },
                data: { badgeTier: effectiveBadgeTier },
            });
            // Publication must compare against our own repair, not the stale
            // timestamp read before changing the badge tier.
            listing.updatedAt = repaired.updatedAt;
        }

        // Already active — nothing to do
        if (listing.status === 'ACTIVE') {
            return { activated: true };
        }

        // Already submitted — nothing to do, still waiting on the admin
        if (listing.status === 'PENDING_REVIEW') {
            return { activated: false, pendingReview: true };
        }

        // A REJECTED listing may be resubmitted (the seller has presumably fixed the
        // issue the admin flagged) without paying again, since the fee was already
        // charged the first time.
        if (listing.status !== 'DRAFT' && listing.status !== 'REJECTED') {
            throw new BadRequestException('Only DRAFT or REJECTED listings can be submitted for review');
        }

        const publicationPermission = async () => {
            if (validListingPartnerReceipt(listing)) return {};
            const receipt = await accountPartnerPermission(
                this.prisma, listing.sellerId, userId, {}, listing, new Date(), true,
            );
            return receipt.partnerDistributionAcceptedAt && receipt.partnerDisclosureVersion ? receipt : {};
        };

        // Admins can create any retail package tier without being charged.
        // PREMIUM receives the same included 28-day boost when activated.
        //
        // Enforced here rather than in the wizard on purpose: the frontend calls
        // publishListing() first and only redirects to Stripe when this returns
        // requiresPayment, so returning pendingReview is enough to bypass
        // checkout entirely — and being server-side, a non-admin can't fake it
        // by editing the client.
        const actor = await this.prisma.user.findUnique({
            where: { id: userId },
            select: { role: true },
        });
        const isAdmin = actor?.role === 'ADMIN';

        // Admin listings skip both the fee and the review queue — an admin
        // approving their own listing is a formality, and the review pipeline
        // exists to check other people's submissions.
        //
        // Uses the same activation shape as AdminService.approveListing so
        // PREMIUM starts its included 28-day Featured Boost at go-live.
        //
        // No approval email or notification is sent: those tell a seller that
        // someone reviewed their listing, and here nobody did.
        if (isAdmin) {
            await this.prisma.$transaction(async tx => {
                await tx.listing.update({
                    where: { id },
                    data: buildListingActivationData(effectiveBadgeTier),
                });
                // An administrator may publish for a genuine seller; eligibility
                // checks the listing owner and excludes internal/admin inventory.
                await queueTrustpilotListingPublication(tx, listing);
            });
            if (listing.sellerId) {
                await this.sellersService.incrementListings(listing.sellerId).catch(() => { });
            }
            this.logger.log(
                `Listing ${id} published directly by admin ${userId} on the ${effectiveBadgeTier} tier — no fee, no review`,
            );
            return { activated: true };
        }

        // The server waives seller listing fees for ALL auctions, regardless
        // of the badge tier the original client sent.
        if (listing.type === 'AUCTION') {
            await this.prisma.listing.update({ where: { id, updatedAt: listing.updatedAt }, data: { status: 'PENDING_REVIEW', rejectionReason: null, ...await publicationPermission() } });
            await this.notifySubmittedForReview(listing);
            return { activated: false, pendingReview: true };
        }

        // Find ALL LISTING_FEE transactions for this listing (there may be several if the user
        // attempted payment more than once). Check newest-first — but a newer PENDING session that
        // the user never completed must not shadow an older session they actually paid.
        const transactions = await (this.prisma as any).transaction.findMany({
            where: { listingId: id, type: 'LISTING_FEE' },
            orderBy: { createdAt: 'desc' },
        });

        if (!transactions.length) {
            return { activated: false, requiresPayment: true };
        }

        // Case 1: any transaction already marked COMPLETED
        const completedTx = transactions.find((t: any) => t.status === 'COMPLETED');
        if (completedTx) {
            await this.prisma.listing.update({
                where: { id, updatedAt: listing.updatedAt },
                data: { status: 'PENDING_REVIEW', rejectionReason: null, ...await publicationPermission() },
            });
            await this.notifySubmittedForReview(listing);
            return { activated: false, pendingReview: true };
        }

        // Case 2: no COMPLETED transaction — verify each PENDING one against Stripe
        // until we find one that was actually paid (webhook-missed scenario).
        //
        // Web Checkout stores a Checkout Session id (cs_...) while the native
        // Payment Sheet stores a PaymentIntent id (pi_...). Treat both as first-
        // class payment references so an immediate mobile /publish retry can
        // reconcile a successful payment even if the webhook has not arrived yet.
        let verifiedTxId: string | null = null;
        let paymentConfirmationPending = false;
        try {
            const Stripe = (await import('stripe')).default;
            const stripe = new Stripe(this.config.get<string>('STRIPE_SECRET_KEY')!, {
                apiVersion: '2026-02-25.clover',
            });
            for (const tx of transactions) {
                if (tx.status !== 'PENDING') continue;
                if (!tx.stripePaymentId) {
                    paymentConfirmationPending = true;
                    continue;
                }
                try {
                    if (tx.stripePaymentId.startsWith('pi_')) {
                        const paymentIntent = await stripe.paymentIntents.retrieve(tx.stripePaymentId);
                        if (paymentIntent.status === 'processing') {
                            paymentConfirmationPending = true;
                        }
                        if (paymentIntent.status === 'succeeded') {
                            await (this.prisma as any).transaction.update({
                                where: { id: tx.id },
                                data: {
                                    status: 'COMPLETED',
                                    stripePaymentId: paymentIntent.id,
                                },
                            });
                            verifiedTxId = tx.id;
                            break;
                        }
                        continue;
                    }

                    // Checkout Session ids are the browser/web payment path.
                    // Legacy rows without a recognised prefix are still tried as
                    // sessions for backwards compatibility with existing data.
                    const session = await stripe.checkout.sessions.retrieve(tx.stripePaymentId);
                    if (session.status === 'complete' && session.payment_status !== 'paid') {
                        paymentConfirmationPending = true;
                    }
                    if (session.payment_status === 'paid') {
                        // Heal this transaction so future calls are instant.
                        await (this.prisma as any).transaction.update({
                            where: { id: tx.id },
                            data: {
                                status: 'COMPLETED',
                                stripePaymentId: (session.payment_intent as string) ?? session.id,
                            },
                        });
                        verifiedTxId = tx.id;
                        break;
                    }
                } catch (error) {
                    // Unknown payment state is not the same as a failed payment.
                    // Never encourage a second charge while Stripe verification is unavailable.
                    paymentConfirmationPending = true;
                    this.logger.warn(`Could not verify a pending listing fee for listing ${id}: ${error instanceof Error ? error.message : 'unknown Stripe error'}`);
                }
            }
        } catch (error) {
            paymentConfirmationPending = true;
            this.logger.warn(`Stripe listing-fee verification unavailable for listing ${id}: ${error instanceof Error ? error.message : 'unknown error'}`);
        }

        if (!verifiedTxId) {
            if (paymentConfirmationPending) {
                return { activated: false, paymentConfirmationPending: true };
            }
            return { activated: false, requiresPayment: true };
        }

        await this.prisma.listing.update({
            where: { id, updatedAt: listing.updatedAt },
            data: { status: 'PENDING_REVIEW', rejectionReason: null, ...await publicationPermission() },
        });
        await this.notifySubmittedForReview(listing);

        return { activated: false, pendingReview: true };
    }

    /**
     * Record a final sale for a listing
     * Marks listing as SOLD and creates a Sale record for earnings tracking
     */
    async recordSale(
        id: string,
        userId: string,
        dto: { soldPrice: number; buyerId?: string; buyerName?: string; buyerEmail?: string; buyerPostcode?: string },
    ): Promise<Listing> {
        const listing = await this.findById(id);

        await this.assertListingManagement(
            userId,
            listing.sellerId,
            'You do not have permission to mark this listing as sold',
        );

        return this.completeRetailSale(listing, userId, dto);
    }

    /**
     * Buyer-side completion of an accepted retail offer.
     *
     * Owner rule: either party can complete the sale, so a deal is not left
     * "Sale Pending" forever when a seller stops using CarMazium after selling.
     * Only the buyer of the accepted offer (or their dealership, with offer
     * permission) may do this, only from Sale Pending, and always at the
     * accepted offer's price — the same rules as the seller's Mark as Sold.
     * The seller is notified; a wrong completion is undone through the
     * existing sale-cancellation process, never silently.
     */
    async completeRetailSaleAsBuyer(id: string, userId: string): Promise<Listing> {
        const listing = await this.findById(id);
        if (listing.type !== 'CLASSIFIED' || listing.status !== 'OFFER_ACCEPTED') {
            throw new BadRequestException('Only a Sale Pending retail purchase can be completed by the buyer.');
        }
        const acceptedOffer = await this.prisma.offer.findFirst({
            where: { listingId: id, status: 'ACCEPTED' },
            orderBy: { updatedAt: 'desc' },
            select: { buyerId: true },
        });
        if (!acceptedOffer?.buyerId) {
            throw new BadRequestException('No accepted offer was found for this vehicle.');
        }

        const actor = await resolveDealerActor(this.prisma, userId);
        // Dealership staff act for the dealership and need offer permission,
        // whether or not they made the offer themselves.
        if (actor && !actor.isOwner) {
            assertDealerPermission(actor, 'MANAGE_OFFERS', 'Your dealership role cannot complete purchases.');
        }
        let isBuyer = acceptedOffer.buyerId === userId;
        if (!isBuyer && actor) {
            const offerBuyer = await resolveDealerActor(this.prisma, acceptedOffer.buyerId);
            isBuyer = !!offerBuyer && offerBuyer.dealerProfileId === actor.dealerProfileId;
        }
        if (!isBuyer) {
            throw new ForbiddenException('Only the buyer of the accepted offer can complete this purchase.');
        }

        const completed = await this.completeRetailSale(listing, userId, { soldPrice: 0 }, 'BUYER');

        if (listing.sellerId) {
            this.notificationsService.create({
                userId: listing.sellerId,
                type: 'SALE_COMPLETED_BY_BUYER',
                title: 'Sale completed by the buyer',
                message: `The buyer has confirmed the purchase of "${listing.title}" at the accepted offer price. If this is wrong, open a cancellation request.`,
                entityType: 'LISTING',
                entityId: id,
                link: '/dashboard/cancellations',
            } as any).catch((err: any) => {
                console.error(`completeRetailSaleAsBuyer: seller notification failed for ${id}:`, err?.message);
            });
        }
        return completed;
    }



    /** Private registered buyers' recorded purchases; no other buyer's data. */
    async getMyRecordedPurchaseSales(userId: string) {
        const sales = await this.prisma.sale.findMany({
            where: { buyerId: userId },
            orderBy: { createdAt: 'desc' },
            take: 100,
            select: {
                id: true, listingId: true, soldPrice: true, purchaseStatus: true,
                createdAt: true,
                listing: { select: {
                    title: true, images: true, status: true, type: true,
                    auction: { select: {
                        status: true, winnerId: true,
                        buyerFeePaid: true, buyerFeeTransactionId: true,
                    } },
                } },
            },
        });
        const collectedIds = sales.filter(s => s.purchaseStatus === 'CHECKS_COMPLETE').map(s => s.id);
        const events = collectedIds.length
            ? await this.prisma.analyticsEvent.findMany({
                where: { type: 'buyer_vehicle_collected',
                    OR: collectedIds.map(id => ({ payload: { path: ['saleId'], equals: id } })) },
                orderBy: { createdAt: 'desc' },
                select: { createdAt: true, payload: true },
            }) : [];
        const collection = new Map<string, Date>();
        for (const e of events) {
            const p = e.payload;
            if (p && typeof p === 'object' && !Array.isArray(p)) {
                const id = (p as Record<string, unknown>).saleId;
                if (typeof id === 'string' && !collection.has(id)) collection.set(id,e.createdAt);
            }
        }
        return sales.map(s => ({
            id:s.id, listingId:s.listingId, title:s.listing.title,
            imageUrl:s.listing.images[0] ?? null,
            price:Number(s.soldPrice), purchasedAt:s.createdAt.toISOString(),
            purchaseStatus:s.purchaseStatus,
            buyerCollectedAt:collection.get(s.id)?.toISOString() ?? null,
            canConfirmCollection: s.listing.status === 'SOLD'
                && ['AWAITING_CONFIRMATION','REVIEWING_DOCS'].includes(s.purchaseStatus)
                && (s.listing.type === 'CLASSIFIED'
                    || (s.listing.auction?.status === 'ENDED'
                        && s.listing.auction.winnerId === userId
                        && !!s.listing.auction.buyerFeePaid
                        && !!s.listing.auction.buyerFeeTransactionId)),
        }));
    }

    /**
     * Buyer-reported physical collection, not seller-confirmed funds or a
     * TradeXchange job completion. Never releases bonuses or changes payouts.
     */
    async confirmVehicleCollectedByBuyer(saleId: string, userId: string) {
        const sale = await this.prisma.sale.findUnique({
            where: { id: saleId },
            select: {
                id: true, listingId: true, buyerId: true, purchaseStatus: true,
                listing: { select: {
                    status: true, type: true,
                    auction: { select: {
                        status: true, winnerId: true,
                        buyerFeePaid: true, buyerFeeTransactionId: true,
                    } },
                } },
            },
        });
        if (!sale || !sale.buyerId) throw new NotFoundException('Purchase not found');

        // Directly registered buyers and authorised sales staff only.
        if (sale.buyerId !== userId) {
            const actor = await resolveDealerActor(this.prisma, userId);
            if (!actor || actor.ownerUserId !== sale.buyerId)
                throw new NotFoundException('Purchase not found');
            assertDealerPermission(actor, 'MANAGE_OFFERS');
        }
        const auction = sale.listing.auction;
        const isAuction = sale.listing.type === 'AUCTION'
            || auction?.winnerId === sale.buyerId;
        if (sale.listing.status !== 'SOLD')
            throw new BadRequestException('Only a recorded sold vehicle can be confirmed collected');
        if (isAuction && (!auction || auction.status !== 'ENDED'
            || auction.winnerId !== sale.buyerId
            || !auction.buyerFeePaid || !auction.buyerFeeTransactionId))
            throw new BadRequestException('The auction win and buyer fee must be settled before collection is confirmed');

        const cancellationWhere = {
            listingId: sale.listingId,
            status: { in: ['PENDING_COUNTERPARTY', 'PENDING_ADMIN', 'APPROVED'] as ('PENDING_COUNTERPARTY' | 'PENDING_ADMIN' | 'APPROVED')[] },
        };
        const blocked = await this.prisma.saleCancellationRequest.findFirst({
            where: cancellationWhere, select: { id: true },
        });
        if (blocked) throw new BadRequestException('A cancellation is pending or approved. Resolve it first.');
        if (sale.purchaseStatus === 'CHECKS_COMPLETE' || sale.purchaseStatus === 'DELIVERY_REQUESTED') {
            const recorded = await this.prisma.analyticsEvent.findFirst({
                where: { type: 'buyer_vehicle_collected',
                    payload: { path: ['saleId'], equals: sale.id } },
                select: { createdAt: true },
            });
            if (!recorded)
                throw new BadRequestException('Already in a completed stage, but no buyer collection is recorded');
            return { saleId: sale.id, purchaseStatus: sale.purchaseStatus, buyerCollectedAt: recorded.createdAt };
        }
        if (!['AWAITING_CONFIRMATION', 'REVIEWING_DOCS'].includes(sale.purchaseStatus))
            throw new BadRequestException('Purchase cannot be marked collected from its current stage');

        return this.prisma.$transaction(async tx => {
            await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${sale.id}, 0))::text`;
            const pending = await tx.saleCancellationRequest.findFirst({
                where: cancellationWhere, select: { id: true },
            });
            if (pending) throw new ConflictException('Cancellation changed. Refresh the purchase.');
            const updated = await tx.sale.updateMany({
                where: { id: sale.id, buyerId: sale.buyerId,
                    purchaseStatus: { in: ['AWAITING_CONFIRMATION', 'REVIEWING_DOCS'] } },
                data: { purchaseStatus: 'CHECKS_COMPLETE' },
            });
            if (updated.count !== 1) throw new ConflictException('Purchase status changed. Refresh and retry.');
            const audit = await tx.analyticsEvent.create({
                data: {
                    type: 'buyer_vehicle_collected', userId,
                    payload: { saleId: sale.id, listingId: sale.listingId,
                        buyerId: sale.buyerId,
                        channel: isAuction ? 'AUCTION' : 'RETAIL',
                        attestation: 'buyer_paid_seller_and_physically_collected',
                    },
                }, select: { createdAt: true },
            });
            return { saleId: sale.id, purchaseStatus: 'CHECKS_COMPLETE', buyerCollectedAt: audit.createdAt };
        });
    }

    /** Shared completion used by the seller (Mark as Sold) and the buyer. */
    private async completeRetailSale(
        listing: Awaited<ReturnType<ListingsService['findById']>>,
        userId: string,
        dto: { soldPrice: number; buyerId?: string; buyerName?: string; buyerEmail?: string; buyerPostcode?: string },
        completedBy: 'SELLER' | 'BUYER' = 'SELLER',
    ): Promise<Listing> {
        const id = listing.id;
        if (listing.status === 'SOLD') {
            throw new BadRequestException('This listing is already marked as sold');
        }
        if (listing.type !== 'CLASSIFIED') {
            throw new BadRequestException(
                'Auction sales are completed by the auction lifecycle and cannot be recorded manually.',
            );
        }
        if (!['ACTIVE', 'OFFER_ACCEPTED'].includes(listing.status)) {
            throw new BadRequestException(
                'Only an active or sale-pending retail listing can be recorded as sold.',
            );
        }

        // Only a seller completing their own sale may stand in for a missing
        // sellerId; a buyer completion never records the buyer as the seller.
        const effectiveSellerId = listing.sellerId || (completedBy === 'SELLER' ? userId : null);
        if (!effectiveSellerId) {
            throw new BadRequestException('This listing has no seller on record, so the sale cannot be completed here. Please contact support.');
        }

        // When a retail offer has already been accepted, the accepted negotiation
        // is authoritative for buyer + sold price. The seller must not be able to
        // accidentally type a different buyer or amount while completing the sale.
        const acceptedOffer = listing.status === 'OFFER_ACCEPTED'
            ? await this.prisma.offer.findFirst({
                where: { listingId: id, status: 'ACCEPTED' },
                orderBy: { updatedAt: 'desc' },
                include: {
                    buyer: {
                        select: {
                            firstName: true,
                            lastName: true,
                            email: true,
                        },
                    },
                },
            })
            : null;

        if (listing.status === 'OFFER_ACCEPTED' && !acceptedOffer) {
            throw new BadRequestException(
                'This listing is marked Sale Pending but no accepted offer exists. Cancel/relist the pending deal before recording a sale.',
            );
        }

        const agreedPrice = acceptedOffer
            ? Number(acceptedOffer.finalAmount ?? acceptedOffer.counterAmount ?? acceptedOffer.amount)
            : dto.soldPrice;
        const agreedBuyerId = acceptedOffer?.buyerId ?? dto.buyerId ?? null;
        const agreedBuyerName = acceptedOffer
            ? [acceptedOffer.buyer?.firstName, acceptedOffer.buyer?.lastName].filter(Boolean).join(' ') || null
            : dto.buyerName ?? null;
        const agreedBuyerEmail = acceptedOffer?.buyer?.email ?? dto.buyerEmail ?? null;

        if (!Number.isFinite(agreedPrice) || agreedPrice <= 0) {
            throw new BadRequestException('A valid sold price is required');
        }

        const updated = await this.prisma.$transaction(async (tx) => {
            // Even a reclassified CLASSIFIED listing may retain its own ENDED
            // auction and a valid provisional dealer bid. Check BOTH that
            // auction and any separately linked auction under the same listing
            // advisory locks used by seller acceptance and concurrent Retail sales.
            const auctionListingIds = [...new Set([id, listing.linkedListingId].filter(
                (value): value is string => Boolean(value),
            ))].sort();
            for (const auctionListingId of auctionListingIds) {
                await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${auctionListingId}, 0))::text`;
            }
            const currentListing = await tx.listing.findUnique({
                where: { id }, select: { status: true, type: true, linkedListingId: true, deletedAt: true },
            });
            if (!currentListing || currentListing.deletedAt || currentListing.status !== listing.status
                || currentListing.type !== 'CLASSIFIED' || currentListing.linkedListingId !== listing.linkedListingId) {
                throw new ConflictException('The Retail listing changed. Refresh before completing the sale.');
            }
            const conflictingAuction = await tx.auction.findFirst({
                where: { listingId: { in: auctionListingIds }, deletedAt: null,
                    OR: [
                        { winnerId: { not: null } },
                        { wonAt: { not: null } },
                        { provisionalOfferBidId: { not: null } },
                        { status: { in: ['ACTIVE', 'SCHEDULED'] } },
                    ],
                },
                select: { id: true },
            });
            if (conflictingAuction) {
                throw new BadRequestException(
                    'An auction or provisional dealer offer is still outstanding for this vehicle. The seller must explicitly resolve the auction offer before recording a Retail sale.',
                );
            }
            // A legacy listing can contain two ACCEPTED offers belonging to different
            // buyers. Never silently use the most recently updated offer as the
            // authoritative sale: that could record the wrong buyer or agreed price.
            // Check again *after* the advisory lock and inside the sale transaction,
            // so neither buyer nor seller completion can bypass this ambiguity gate.
            if (listing.status === 'OFFER_ACCEPTED') {
                const acceptedCount = await tx.offer.count({
                    where: { listingId: id, status: 'ACCEPTED' },
                });
                if (acceptedCount !== 1) {
                    throw new ConflictException(
                        'This sale has missing or conflicting accepted offers. Contact CarMazium support before completing the purchase.',
                    );
                }
            }

            // Compare-and-set the listing state. Only one concurrent completion can
            // win, so double-clicks/racing requests cannot create duplicate sale
            // counters or overwrite a cancellation that committed first.
            const claimed = await tx.listing.updateMany({
                where: {
                    id,
                    type: 'CLASSIFIED',
                    status: listing.status,
                    deletedAt: null,
                },
                data: { status: 'SOLD' },
            });
            if (claimed.count !== 1) {
                throw new BadRequestException(
                    'This listing changed while the sale was being recorded. Refresh and try again.',
                );
            }

            const updatedListing = await tx.listing.findUnique({ where: { id } });
            if (!updatedListing) {
                throw new NotFoundException('Listing not found after sale completion');
            }

            // Defensive close: once SOLD, no pending/countered negotiation may
            // remain actionable, including manual/off-platform sales.
            await tx.offer.updateMany({
                where: {
                    listingId: id,
                    status: { in: ['PENDING', 'COUNTERED'] },
                },
                data: {
                    status: 'REJECTED',
                    counterExpiresAt: null,
                },
            });

            await tx.sale.upsert({
                where: { listingId: id },
                create: {
                    listingId: id,
                    sellerId: effectiveSellerId,
                    buyerId: agreedBuyerId,
                    buyerName: agreedBuyerName,
                    buyerEmail: agreedBuyerEmail,
                    buyerPostcode: dto.buyerPostcode ?? null,
                    soldPrice: agreedPrice,
                },
                update: {
                    sellerId: effectiveSellerId,
                    buyerId: agreedBuyerId,
                    buyerName: agreedBuyerName,
                    buyerEmail: agreedBuyerEmail,
                    buyerPostcode: dto.buyerPostcode ?? null,
                    soldPrice: agreedPrice,
                },
            });

            return updatedListing;
        });
        // Post-commit and best-effort: keep the advert the buyer committed to.
        void capturePurchaseSnapshot(this.prisma, { listingId: id, buyerId: agreedBuyerId });

        if (effectiveSellerId) {
            this.sellersService.incrementSales(effectiveSellerId).catch((err) => {
                console.error(`recordSale: incrementSales failed for ${effectiveSellerId}:`, err?.message);
            });
        }

        // A completed retail sale closes the corresponding dealer sales lead.
        // This is deliberately best-effort so CRM bookkeeping can never block
        // the actual sale transaction.
        this.dealersService.markRetailLeadWon({
            listingId: id,
            buyerId: agreedBuyerId,
            buyerEmail: agreedBuyerEmail,
        }).catch((err) => {
            console.error(`recordSale: dealer lead sync failed for ${id}:`, err?.message);
        });

        return updated;
    }

    /**
     * Create a linked CLASSIFIED retail listing alongside an existing AUCTION listing.
     * Copies all vehicle data; the new listing starts as DRAFT pending payment.
     * Returns the new listing's ID so the caller can initiate a Stripe checkout.
     */
    async alsoListRetail(
        listingId: string,
        userId: string,
        dto: { price: number; badgeTier: 'BASIC' | 'STANDARD' | 'PREMIUM' },
        capability?: DamageReadCapability,
    ): Promise<{ linkedListingId: string }> {
        const sellerId = await this.resolveInventorySellerId(userId, 'MANAGE_INVENTORY');
        const newListingId = randomUUID();

        return this.prisma.$transaction(async (tx) => {
            let source = await tx.listing.findUnique({
                where: { id: listingId },
                include: { damageRecords: true },
            });
            if (!source || source.deletedAt) throw new NotFoundException('Listing not found');
            if (source.sellerId !== sellerId) throw new ForbiddenException('You do not own this listing');
            assertCompatibleDamageRead(source, capability);
            if (source.type !== 'AUCTION') throw new BadRequestException('Source listing must be of type AUCTION');

            // A repeated request must resume the existing linked retail DRAFT,
            // not delete it and create a fresh listing/payment target.
            if (source.linkedListingId) {
                const existingLinked = await tx.listing.findUnique({
                    where: { id: source.linkedListingId },
                    select: { id: true, deletedAt: true, damageSchemaVersion: true, damageModelId: true },
                });
                if (existingLinked && !existingLinked.deletedAt) {
                    assertCompatibleDamageRead(existingLinked, capability);
                    return { linkedListingId: existingLinked.id };
                }

                // Heal only a stale pointer to a missing/soft-deleted row.
                await tx.listing.updateMany({
                    where: {
                        id: listingId,
                        linkedListingId: source.linkedListingId,
                    },
                    data: { linkedListingId: null },
                });
                source = { ...source, linkedListingId: null };
            }

            // The linkedListingId column is a self-referencing foreign key.
            // Create the new retail row *before* the auction source points at
            // its ID, as alsoAuction() does for the reverse direction. Claiming
            // the source first triggers a PostgreSQL FK violation and a 500.
            // The transaction rolls this draft back if the later claim loses.
            const slug = this.generateSlug(source.title);
            await tx.listing.create({
                data: {
                    id: newListingId,
                    ...inheritedDamageModelBinding(source),
                    ...await accountPartnerPermission(tx, sellerId, userId, {}, source, new Date(), true),
                    title: source.title,
                    price: dto.price,
                    images: source.images,
                    videoUrls: source.videoUrls,
                    type: 'CLASSIFIED',
                    status: 'DRAFT',
                    description: source.description,
                    slug,
                    make: source.make, model: source.model, year: source.year, mileage: source.mileage,
                    vrm: source.vrm, vin: source.vin,
                    fuelType: source.fuelType, transmission: source.transmission,
                    color: source.color, doors: source.doors, seats: source.seats,
                    engineSize: source.engineSize, bhp: source.bhp, bodyType: source.bodyType,
                    features: source.features ?? undefined,
                    location: source.location, latitude: source.latitude, longitude: source.longitude,
                    condition: source.condition, ulezCompliant: source.ulezCompliant,
                    euroStandard: source.euroStandard, co2Emissions: source.co2Emissions,
                    motStatus: source.motStatus, taxStatus: source.taxStatus,
                    motExpiryDate: source.motExpiryDate, taxDueDate: source.taxDueDate,
                    // Retain persisted official history across Auction ↔ Retail channels.
                    motHistory: source.motHistory ?? undefined,
                    officialVehicleData: source.officialVehicleData ?? undefined,
                    markedForExport: source.markedForExport,
                    monthOfFirstRegistration: source.monthOfFirstRegistration,
                    firstUsedDate: source.firstUsedDate,
                    dateOfLastV5CIssued: source.dateOfLastV5CIssued,
                    wheelplan: source.wheelplan, typeApproval: source.typeApproval,
                    variant: source.variant, driveType: source.driveType,
                    numberOfKeys: source.numberOfKeys, serviceHistory: source.serviceHistory,
                    mechanicalIssues: source.mechanicalIssues,
                    electricalIssues: source.electricalIssues,
                    owners: source.owners, torqueNm: source.torqueNm,
                    topSpeedMph: source.topSpeedMph, zeroTo60Mph: source.zeroTo60Mph,
                    combinedMpg: source.combinedMpg, extraUrbanMpg: source.extraUrbanMpg,
                    exteriorGrade: source.exteriorGrade,
                    // A defect marked on the interactive 3D model is part of the
                    // physical vehicle, not the selling channel. Copy its
                    // original coordinates and evidence photo with fresh IDs.
                    damageRecords: {
                        create: (source.damageRecords ?? []).map(d => ({
                            part: d.part,
                            type: d.type,
                            size: d.size,
                            coords: d.coords as Prisma.InputJsonValue,
                            imageUrl: d.imageUrl,
                        })),
                    },
                    bannerLabel: source.bannerLabel,
                    badgeTier: dto.badgeTier,
                    sellerId,
                    vehicleType: source.vehicleType,
                    isImported: source.isImported,
                    stolenRecovered: source.stolenRecovered,
                    hasOutstandingFinance: source.hasOutstandingFinance,
                    isLegalRegisteredKeeper: source.isLegalRegisteredKeeper,
                    isDepartedSale: source.isDepartedSale,
                    departedRelationship: source.departedRelationship,
                    notOwnerRelationship: source.notOwnerRelationship,
                    writeOffCategory: source.writeOffCategory,
                    // Delivery terms concern the physical car and are retained on both channels.
                    deliveryAvailable: source.deliveryAvailable,
                    deliveryPricePerMile: source.deliveryPricePerMile,
                    deliveryMaxMiles: source.deliveryMaxMiles,
                    linkedListingId: listingId,
                } as any,
            });

            // Compare-and-set after the target row exists, so both foreign-key
            // directions are valid. If two requests race, one claims the source
            // and the other rolls back its unclaimed retail draft completely.
            const claimed = await tx.listing.updateMany({
                where: {
                    id: listingId,
                    sellerId,
                    type: 'AUCTION',
                    linkedListingId: null,
                    deletedAt: null,
                },
                data: { linkedListingId: newListingId },
            });
            if (claimed.count !== 1) {
                throw new BadRequestException(
                    'This auction already has a linked Retail listing or changed during creation. Refresh My Auctions and use the existing Retail draft or Resume Retail Payment.',
                );
            }

            return { linkedListingId: newListingId };
        });
    }

    /**
     * Create a linked AUCTION listing alongside an existing CLASSIFIED retail listing.
     * Copies all vehicle data; the FREE auction listing is created PENDING_REVIEW and goes live only after admin approval.
     * Returns the new auction listing ID and the Auction record ID.
     */
    async alsoAuction(
        listingId: string,
        userId: string,
        dto: AlsoAuctionDto,
        capability?: DamageReadCapability,
    ): Promise<{ linkedListingId: string; auctionId: string }> {
        const sellerId = await this.resolveInventorySellerId(userId, 'MANAGE_INVENTORY');
        const startTime = new Date(dto.startTime);
        if (Number.isNaN(startTime.getTime()) || startTime.getTime() < Date.now() - 60_000) {
            throw new BadRequestException('Invalid or past startTime');
        }
        const endTime = new Date(startTime.getTime() + AUCTION_DURATION_MS);
        const auctionListingId = randomUUID();

        const result = await this.prisma.$transaction(async (tx) => {
            // Re-read the source inside the transaction. Validation done before
            // a transaction can go stale between read and write (sold/withdrawn,
            // deleted, ownership changed, or another alsoAuction request winning
            // the race). This is the authoritative snapshot used for cloning.
            const source = await tx.listing.findUnique({
                where: { id: listingId },
                include: {
                    hpiReport: { select: { id: true } },
                    damageRecords: true,
                },
            });

            if (!source || source.deletedAt) {
                throw new NotFoundException('Listing not found');
            }
            if (source.sellerId !== sellerId) {
                throw new ForbiddenException('You do not own this listing');
            }
            assertCompatibleDamageRead(source, capability);
            if (source.type !== 'CLASSIFIED') {
                throw new BadRequestException('Source listing must be of type CLASSIFIED');
            }
            if (source.status !== 'ACTIVE') {
                throw new BadRequestException('Only an active retail listing can also be placed into auction');
            }
            if (source.linkedListingId) {
                throw new BadRequestException('This listing already has a linked auction listing');
            }
            // A linked auction still has to satisfy the normal listing
            // completeness rules, but HPI remains optional just as it is for the
            // source Retail listing.
            const linkedReadiness = getListingSubmissionReadiness(source);
            if (linkedReadiness.missingFields.length > 0) {
                throw new BadRequestException(
                    `The retail listing is not complete enough to create an auction. Missing: ${linkedReadiness.missingFields.join(', ')}.`,
                );
            }

            const sourceValue = Number(source.price);
            if (!Number.isFinite(sourceValue) || sourceValue <= 0) {
                throw new BadRequestException('A valid vehicle price is required before creating the linked auction');
            }
            if (dto.reservePrice > sourceValue) {
                throw new BadRequestException(
                    `Reserve price (£${dto.reservePrice.toLocaleString('en-GB')}) cannot exceed the retail listing price (£${sourceValue.toLocaleString('en-GB')}). Lower the reserve or raise the retail price first.`,
                );
            }
            if (buyItNowViolatesReserve(dto.reservePrice, dto.buyItNowPrice)) {
                throw new BadRequestException(BUY_IT_NOW_BELOW_RESERVE_MESSAGE);
            }

            const platformStartingBid = calculatePlatformOpeningBid(sourceValue);
            const slug = this.generateSlug(source.title);

            // Create the linked AUCTION row first. The new row can safely point
            // at the already-existing retail source, but the retail source cannot
            // point at auctionListingId until that row exists because linkedListingId
            // is protected by a self-referencing foreign key.
            //
            // The compare-and-set claim is deliberately performed *after* this
            // create. Both operations are in the same database transaction, so if
            // another concurrent request wins the claim the exception below rolls
            // this newly-created auction back as well. This preserves concurrency
            // safety without ever violating listings_linkedListingId_fkey.
            //
            // Nested Auction creation makes the linked AUCTION Listing + Auction
            // row one atomic write. The clone remains PENDING_REVIEW and the
            // Auction remains SCHEDULED; the lifecycle cron cannot activate it
            // until admin approval changes the Listing to ACTIVE.
            const auctionListing = await tx.listing.create({
                data: {
                    id: auctionListingId,
                    ...inheritedDamageModelBinding(source),
                    ...await accountPartnerPermission(tx, sellerId, userId, {}, source, new Date(), true),
                    title: source.title,
                    price: source.price,
                    images: source.images,
                    videoUrls: source.videoUrls,
                    type: 'AUCTION',
                    status: 'PENDING_REVIEW',
                    description: source.description,
                    slug,
                    make: source.make, model: source.model, year: source.year, mileage: source.mileage,
                    vrm: source.vrm, vin: source.vin,
                    fuelType: source.fuelType, transmission: source.transmission,
                    color: source.color, doors: source.doors, seats: source.seats,
                    engineSize: source.engineSize, bhp: source.bhp, bodyType: source.bodyType,
                    features: source.features ?? undefined,
                    location: source.location, latitude: source.latitude, longitude: source.longitude,
                    condition: source.condition, ulezCompliant: source.ulezCompliant,
                    euroStandard: source.euroStandard, co2Emissions: source.co2Emissions,
                    motStatus: source.motStatus, taxStatus: source.taxStatus,
                    motExpiryDate: source.motExpiryDate, taxDueDate: source.taxDueDate,
                    // Retain persisted official history across Auction ↔ Retail channels.
                    motHistory: source.motHistory ?? undefined,
                    officialVehicleData: source.officialVehicleData ?? undefined,
                    markedForExport: source.markedForExport,
                    monthOfFirstRegistration: source.monthOfFirstRegistration,
                    firstUsedDate: source.firstUsedDate,
                    dateOfLastV5CIssued: source.dateOfLastV5CIssued,
                    wheelplan: source.wheelplan, typeApproval: source.typeApproval,
                    variant: source.variant, driveType: source.driveType,
                    numberOfKeys: source.numberOfKeys, serviceHistory: source.serviceHistory,
                    mechanicalIssues: source.mechanicalIssues,
                    electricalIssues: source.electricalIssues,
                    owners: source.owners, torqueNm: source.torqueNm,
                    topSpeedMph: source.topSpeedMph, zeroTo60Mph: source.zeroTo60Mph,
                    combinedMpg: source.combinedMpg, extraUrbanMpg: source.extraUrbanMpg,
                    exteriorGrade: source.exteriorGrade,
                    // A defect marked on the interactive 3D model is part of the
                    // physical vehicle, not the selling channel. Copy its
                    // original coordinates and evidence photo with fresh IDs.
                    damageRecords: {
                        create: (source.damageRecords ?? []).map(d => ({
                            part: d.part,
                            type: d.type,
                            size: d.size,
                            coords: d.coords as Prisma.InputJsonValue,
                            imageUrl: d.imageUrl,
                        })),
                    },
                    bannerLabel: source.bannerLabel,
                    badgeTier: 'FREE',
                    sellerId,
                    vehicleType: source.vehicleType,
                    isImported: source.isImported,
                    stolenRecovered: source.stolenRecovered,
                    hasOutstandingFinance: source.hasOutstandingFinance,
                    isLegalRegisteredKeeper: source.isLegalRegisteredKeeper,
                    isDepartedSale: source.isDepartedSale,
                    departedRelationship: source.departedRelationship,
                    notOwnerRelationship: source.notOwnerRelationship,
                    writeOffCategory: source.writeOffCategory,
                    // Delivery terms concern the physical car and are retained on both channels.
                    deliveryAvailable: source.deliveryAvailable,
                    deliveryPricePerMile: source.deliveryPricePerMile,
                    deliveryMaxMiles: source.deliveryMaxMiles,
                    linkedListingId: listingId,
                    auction: {
                        create: {
                            startTime,
                            endTime,
                            reservePrice: dto.reservePrice,
                            startingBid: platformStartingBid,
                            minIncrement: dto.minIncrement ?? 100,
                            buyItNowPrice: dto.buyItNowPrice ?? null,
                            status: 'SCHEDULED',
                        },
                    },
                } as any,
                include: { auction: true },
            });

            if (!auctionListing.auction) {
                throw new BadRequestException('Linked auction setup could not be completed');
            }

            // Now that auctionListingId exists, atomically claim the retail
            // source and add the reverse link. Two concurrent requests may both
            // create a candidate child row, but only one can satisfy
            // linkedListingId:null. The losing transaction throws here and its
            // candidate child row is rolled back with the transaction.
            const claimed = await tx.listing.updateMany({
                where: {
                    id: listingId,
                    sellerId,
                    type: 'CLASSIFIED',
                    status: 'ACTIVE',
                    linkedListingId: null,
                    deletedAt: null,
                },
                data: { linkedListingId: auctionListingId },
            });

            if (claimed.count !== 1) {
                throw new BadRequestException(
                    'The retail listing changed while the auction was being created. Refresh the listing before trying again.',
                );
            }

            return {
                auctionListing,
                auctionId: auctionListing.auction.id,
            };
        });

        await this.notifySubmittedForReview({
            id: result.auctionListing.id,
            title: result.auctionListing.title,
            sellerId: result.auctionListing.sellerId,
        });

        return {
            linkedListingId: result.auctionListing.id,
            auctionId: result.auctionId,
        };
    }

    /**
     * Soft delete a listing
     * Sets deletedAt to current timestamp
     * Includes ownership check
     */
    async softDelete(id: string, userId: string): Promise<Listing> {
        const listing = await this.findById(id);

        await this.assertListingManagement(
            userId,
            listing.sellerId,
            'You do not have permission to delete this listing',
        );

        const auction = listing.type === 'AUCTION'
            ? await this.prisma.auction.findUnique({
                where: { listingId: id },
                select: { id: true, status: true, deletedAt: true },
            })
            : null;

        if (auction && !auction.deletedAt && auction.status === 'ACTIVE') {
            throw new BadRequestException(
                'A live auction cannot be deleted. Allow the auction to finish normally.',
            );
        }

        const deletedAt = new Date();
        return this.prisma.$transaction(async (tx) => {
            if (auction && !auction.deletedAt && auction.status === 'SCHEDULED') {
                const cancelled = await tx.auction.updateMany({
                    where: {
                        id: auction.id,
                        status: 'SCHEDULED',
                        deletedAt: null,
                    },
                    data: {
                        status: 'CANCELLED',
                        deletedAt,
                        buyItNowPendingBuyerId: null,
                        buyItNowPendingAt: null,
                    },
                });
                if (cancelled.count !== 1) {
                    throw new BadRequestException(
                        'The auction changed while it was being deleted. Refresh and try again.',
                    );
                }

                await tx.bid.updateMany({
                    where: {
                        listingId: id,
                        deletedAt: null,
                        cancelledAt: null,
                        archivedAt: null,
                    },
                    data: { archivedAt: deletedAt },
                });
            }

            if (listing.linkedListingId) {
                await tx.listing.updateMany({
                    where: {
                        id: listing.linkedListingId,
                        linkedListingId: id,
                    },
                    data: { linkedListingId: null },
                });
            }

            return tx.listing.update({
                where: { id },
                data: {
                    deletedAt,
                    linkedListingId: null,
                },
            });
        });
    }

    /**
     * Find all listings belonging to a specific seller
     *
     * By default this excludes SOLD listings so the seller's "Inventory" view stays clean.
     * Pages that need to render offers tied to already-sold listings (e.g. the Offers
     * dashboard, where an accepted offer must remain visible after the sale closes)
     * should pass `includeSold = true`.
     */
    async findMyListings(sellerId: string, filterDto?: ListingFilterDto, capability?: DamageReadCapability): Promise<{ data: Listing[]; total: number }> {
        sellerId = await this.resolveInventorySellerId(sellerId, 'VIEW_INVENTORY');
        const page = filterDto?.page || 1;
        const limit = filterDto?.limit || 20;
        const skip = (page - 1) * limit;

        const where: any = {
            sellerId,
            deletedAt: null,
            AND: [damageCompatibleListingWhere(capability)],
        };
        if (!filterDto?.includeSold) {
            where.status = { not: 'SOLD' };
        }

        // Apply optional filters
        if (filterDto?.minPrice !== undefined || filterDto?.maxPrice !== undefined) {
            where.price = {};
            if (filterDto.minPrice !== undefined) where.price.gte = filterDto.minPrice;
            if (filterDto.maxPrice !== undefined) where.price.lte = filterDto.maxPrice;
        }

        if (filterDto?.make) {
            where.make = { contains: filterDto.make, mode: 'insensitive' };
        }

        const [data, total] = await Promise.all([
            this.prisma.listing.findMany({
                where,
                skip,
                take: limit,
                orderBy: [
                    { offers: { _count: 'desc' } },
                    { createdAt: 'desc' }
                ],
                include: {
                    hpiReport: true,
                    linkedListing: { select: { id: true, status: true, badgeTier: true } },
                    // Dealer inventory (mobile's DealerInventoryScreen, web's
                    // inventory table) needs real per-listing lead/offer
                    // counts — this endpoint previously only used the offers
                    // relation for sort order (below) without ever selecting
                    // it, so consumers always got 0.
                    _count: { select: { offers: true, leads: true } },
                },
            }),
            this.prisma.listing.count({ where }),
        ]);

        return { data, total };
    }

    /**
     * Resolve the effective dealership owner ID for a given user.
     * If the user is active dealer staff, returns the dealership owner's userId
     * so all aggregations (revenue, listings) reflect the dealership as a unit.
     */
    private async resolveOwnerId(userId: string): Promise<string> {
        const actor = await resolveDealerActor(this.prisma, userId);
        if (!actor) return userId;
        assertDealerPermission(actor, 'VIEW_ANALYTICS', 'Your dealership role does not allow business analytics.');
        return actor.ownerUserId;
    }

    /**
     * Get seller dashboard statistics
     *
     * Total revenue is sourced from `Sale.soldPrice` (the canonical earnings table),
     * not from `Listing.price`, so the metric stays consistent with the unified
     * dashboard and the earnings page.
     */
    async getSellerStats(userId: string): Promise<{
        totalListings: number;
        activeListings: number;
        soldListings: number;
        draftListings: number;
        totalViews: number;
        totalRevenue: number;
    }> {
        const sellerId = await this.resolveOwnerId(userId);
        const baseWhere = { sellerId, deletedAt: null };

        const [totalListings, activeListings, soldListings, draftListings, viewsAggregate, salesAggregate] = await Promise.all([
            this.prisma.listing.count({ where: baseWhere }),
            this.prisma.listing.count({ where: { ...baseWhere, status: 'ACTIVE' } }),
            // Sale is the canonical completed-sale ledger. A SOLD listing can
            // be a linked/legacy inventory row without its own completed sale.
            this.prisma.sale.count({ where: { sellerId } }),
            this.prisma.listing.count({ where: { ...baseWhere, status: 'DRAFT' } }),
            this.prisma.listing.aggregate({
                where: baseWhere,
                _sum: { viewCount: true },
            }),
            this.prisma.sale.aggregate({
                where: { sellerId },
                _sum: { soldPrice: true },
            }),
        ]);

        return {
            totalListings,
            activeListings,
            soldListings,
            draftListings,
            totalViews: viewsAggregate._sum.viewCount || 0,
            totalRevenue: Number(salesAggregate._sum.soldPrice || 0),
        };
    }

    /**
     * Get seller performance analytics
     * Returns metrics + per-listing view data for charts
     *
     * Revenue is sourced from the `Sale` table for consistency with other dashboards.
     */
    async getSellerPerformance(userId: string, personal = false) {
        const sellerId = personal ? userId : await this.resolveOwnerId(userId);
        const baseWhere = { sellerId, deletedAt: null };

        const [totalListings, soldCount, viewsAggregate, recentListings, salesAggregate, sellerProfile, reviewAggregate, respondedOffers] = await Promise.all([
            this.prisma.listing.count({ where: baseWhere }),
            this.prisma.sale.count({ where: { sellerId } }),
            this.prisma.listing.aggregate({
                where: baseWhere,
                _sum: { viewCount: true },
            }),
            this.prisma.listing.findMany({
                where: baseWhere,
                select: { id: true, title: true, viewCount: true, createdAt: true },
                orderBy: { createdAt: 'desc' },
                take: 12,
            }),
            this.prisma.sale.aggregate({
                where: { sellerId },
                _sum: { soldPrice: true },
            }),
            this.prisma.sellerProfile.findUnique({
                where: { userId: sellerId },
                select: { reliabilityScore: true, avgResponseHours: true },
            }),
            this.prisma.sellerReview.aggregate({
                where: { sellerProfile: { userId: sellerId } },
                _avg: { rating: true },
                _count: { id: true },
            }),
            // Offers where the seller actually responded — used to compute avg response time
            this.prisma.offer.findMany({
                where: {
                    listing: { sellerId, deletedAt: null },
                    status: { in: ['ACCEPTED', 'REJECTED', 'COUNTERED'] },
                },
                select: { createdAt: true, updatedAt: true },
                orderBy: { updatedAt: 'desc' },
                take: 100,
            }),
        ]);

        const totalViews = viewsAggregate._sum.viewCount || 0;
        const conversionRate = totalViews > 0
            ? ((soldCount / totalViews) * 100).toFixed(1)
            : '0.0';

        // Prefer stored avgResponseHours; calculate live from offer latency as fallback
        let avgResponseHours: number | null = sellerProfile?.avgResponseHours ?? null;
        if (avgResponseHours === null && respondedOffers.length > 0) {
            const totalMs = respondedOffers.reduce(
                (sum, o) => sum + (o.updatedAt.getTime() - o.createdAt.getTime()), 0
            );
            avgResponseHours = parseFloat(
                (totalMs / respondedOffers.length / (1000 * 60 * 60)).toFixed(1)
            );
        }

        const sellerRating = reviewAggregate._avg.rating != null
            ? parseFloat(reviewAggregate._avg.rating.toFixed(1))
            : null;
        const totalReviews = reviewAggregate._count.id ?? 0;

        return {
            totalRevenue: Number(salesAggregate._sum.soldPrice || 0),
            totalViews,
            totalListings,
            conversionRate: parseFloat(conversionRate),
            recentListingViews: recentListings.map(l => ({
                id: l.id,
                title: l.title,
                views: l.viewCount,
                date: l.createdAt,
            })),
            avgResponseHours,
            sellerRating,
            totalReviews,
        };
    }

    /**
     * Get earnings history for a seller or dealer
     */
    async getEarnings(userId: string, page = 1, limit = 20, personal = false) {
        // Personal screens must not silently switch to the staff member's employer.
        // Existing dealer callers retain their dealership scope.
        const targetOwnerId = personal ? userId : await this.resolveOwnerId(userId);

        const skip = (page - 1) * limit;
        const where = { sellerId: targetOwnerId };

        const [sales, totalSales, revenueAgg] = await Promise.all([
            this.prisma.sale.findMany({
                where,
                include: {
                    listing: {
                        select: {
                            id: true,
                            title: true,
                            images: true,
                            vrm: true,
                            price: true,
                            status: true,
                            offers: {
                                orderBy: { createdAt: 'desc' },
                                take: 10,
                                select: {
                                    id: true,
                                    amount: true,
                                    initialAmount: true,
                                    counterAmount: true,
                                    sellerCounterAmount: true,
                                    buyerCounterAmount: true,
                                    finalAmount: true,
                                    status: true,
                                    createdAt: true,
                                    buyer: {
                                        select: {
                                            id: true,
                                            firstName: true,
                                            lastName: true,
                                        }
                                    }
                                }
                            }
                        }
                    },
                    buyer: {
                        select: {
                            id: true,
                            firstName: true,
                            lastName: true,
                            email: true,
                        }
                    }
                },
                orderBy: { createdAt: 'desc' },
                skip,
                take: limit,
            }),
            this.prisma.sale.count({ where }),
            this.prisma.sale.aggregate({ where, _sum: { soldPrice: true } }),
        ]);

        // Auctions the seller has actually been paid out on — sellerBonusReleased is
        // only ever set true once an admin has approved the handover proof, so this
        // can't include auctions that are still mid-handover or were denied/refunded.
        // The vehicle price itself (winningBidAmount) is settled directly between
        // buyer and seller — Carmazium never processes that payment — but retail
        // Sale.soldPrice is the same kind of self-reported figure, so counting both
        // the same way in totalRevenue keeps "how much business have I done here"
        // accurate across both channels. The £100 bonus is the only amount Carmazium
        // itself actually paid out, tracked separately so that distinction stays clear.
        const AUCTION_SELLER_BONUS = 100;
        const auctionWhere = {
            listing: { sellerId: targetOwnerId },
            status: 'ENDED' as const,
            winnerId: { not: null },
            sellerBonusReleased: true,
            deletedAt: null,
        };
        const auctionSalesRaw = await this.prisma.auction.findMany({
            where: auctionWhere,
            include: {
                listing: { select: { id: true, title: true, images: true, vrm: true } },
                winner: { select: { id: true, firstName: true, lastName: true, email: true } },
            },
            orderBy: { sellerBonusReleasedAt: 'desc' },
        });

        const totalAuctionSales = auctionSalesRaw.length;
        const totalAuctionRevenue = auctionSalesRaw.reduce((sum, a) => sum + Number(a.winningBidAmount ?? 0), 0);
        const totalAuctionBonus = totalAuctionSales * AUCTION_SELLER_BONUS;

        const auctionSales = auctionSalesRaw.map(a => ({
            id: a.id,
            listingId: a.listingId,
            winningBidAmount: Number(a.winningBidAmount ?? 0),
            sellerBonus: AUCTION_SELLER_BONUS,
            sellerBonusReleasedAt: a.sellerBonusReleasedAt,
            createdAt: a.sellerBonusReleasedAt ?? a.updatedAt,
            listing: a.listing,
            winner: a.winner,
        }));

        // Every completed auction already has a canonical Sale row. Auction
        // figures below are a channel breakdown only; adding them to Sale totals
        // would double-count the same vehicle and gross proceeds.
        const totalRevenue = Number(revenueAgg._sum.soldPrice ?? 0);

        return {
            sales,
            totalRevenue,
            totalSales,
            auctionSales,
            totalAuctionRevenue,
            totalAuctionSales,
            totalAuctionBonus,
            page,
            totalPages: Math.ceil(totalSales / limit),
        };
    }

    /**
     * Use vision to choose a professional cover photo from customer-uploaded
     * vehicle images. The original image order remains the fallback when AI is
     * unavailable, and callers can always override the recommendation manually.
     */
    async recommendVehicleCoverPhoto(imageUrls: string[]) {
        if (!Array.isArray(imageUrls) || imageUrls.length === 0) {
            throw new BadRequestException('At least one vehicle photo is required');
        }
        if (imageUrls.length > 30) {
            throw new BadRequestException('A maximum of 30 vehicle photos can be analysed at once');
        }

        const supabaseBase = this.config.get<string>('SUPABASE_URL')
            || this.config.get<string>('NEXT_PUBLIC_SUPABASE_URL');
        if (!supabaseBase) {
            throw new BadRequestException('Vehicle photo analysis is not configured');
        }

        let allowedOrigin = '';
        try {
            allowedOrigin = new URL(supabaseBase).origin;
        } catch {
            throw new BadRequestException('Vehicle photo analysis is not configured');
        }

        const safeUrls = imageUrls.map((value) => {
            if (typeof value !== 'string') return null;
            const clean = value.split('#')[0];
            try {
                const parsed = new URL(clean);
                if (parsed.protocol !== 'https:' || parsed.origin !== allowedOrigin) return null;
                if (!parsed.pathname.startsWith('/storage/v1/object/public/listings/')) return null;
                return clean;
            } catch {
                return null;
            }
        });

        if (safeUrls.some((url) => !url)) {
            throw new BadRequestException('Only CarMazium listing photos can be analysed');
        }

        const apiKey = this.config.get<string>('OPENAI_API_KEY');
        if (!apiKey) {
            return {
                recommendedIndex: null,
                confidence: 0,
                view: 'unknown',
                reason: 'Automatic cover selection is not configured.',
            };
        }

        const client = new OpenAI({ apiKey });
        const content: any[] = [
            {
                type: 'input_text',
                text: [
                    'You are selecting the primary cover photo for a UK vehicle marketplace listing.',
                    'Identify which supplied photo shows the FRONT of the vehicle and is the strongest professional cover.',
                    'Prefer, in order: straight-on front, front three-quarter, then another clearly front-biased exterior view.',
                    'The whole vehicle should be visible where possible, sharp, well-lit, unobstructed and reasonably centred.',
                    'Do not choose rear, side-only, interior, detail, damage, document, screenshot or non-vehicle photos.',
                    'If no photo clearly shows the front or front three-quarter of the vehicle, return recommendedIndex null.',
                    'Indexes are zero-based and correspond to the labels immediately before each image.',
                ].join(' '),
            },
        ];

        safeUrls.forEach((url, index) => {
            content.push({ type: 'input_text', text: `Photo index ${index}` });
            content.push({ type: 'input_image', image_url: url, detail: 'low' });
        });

        try {
            const response = await client.responses.create({
                model: this.config.get<string>('OPENAI_VISION_MODEL') || 'gpt-5.6-luna',
                input: [{ role: 'user', content }],
                reasoning: { effort: 'none' },
                max_output_tokens: 300,
                text: {
                    format: {
                        type: 'json_schema',
                        name: 'vehicle_cover_selection',
                        strict: true,
                        schema: {
                            type: 'object',
                            additionalProperties: false,
                            properties: {
                                recommendedIndex: { type: ['integer', 'null'] },
                                confidence: { type: 'number', minimum: 0, maximum: 1 },
                                view: {
                                    type: 'string',
                                    enum: ['front', 'front_three_quarter', 'side', 'rear', 'interior', 'detail', 'damage', 'other', 'unknown'],
                                },
                                reason: { type: 'string' },
                            },
                            required: ['recommendedIndex', 'confidence', 'view', 'reason'],
                        },
                    },
                },
            } as any);

            const parsed = JSON.parse(response.output_text || '{}');
            const recommendedIndex = Number.isInteger(parsed.recommendedIndex)
                && parsed.recommendedIndex >= 0
                && parsed.recommendedIndex < safeUrls.length
                ? parsed.recommendedIndex
                : null;

            return {
                recommendedIndex,
                confidence: typeof parsed.confidence === 'number'
                    ? Math.min(1, Math.max(0, parsed.confidence))
                    : 0,
                view: typeof parsed.view === 'string' ? parsed.view : 'unknown',
                reason: typeof parsed.reason === 'string' ? parsed.reason.slice(0, 240) : '',
            };
        } catch (error: any) {
            this.logger.warn(`Vehicle cover photo analysis failed: ${error?.message || error}`);
            return {
                recommendedIndex: null,
                confidence: 0,
                view: 'unknown',
                reason: 'Automatic cover selection was unavailable. The photo order was left unchanged.',
            };
        }
    }

    /**
     * Scrape an external listing URL and return extracted data for user review.
     * Nothing is saved — this is a preview-only endpoint.
     */
    async previewImport(url: string) {
        return this.scraper.scrape(url);
    }

    /**
     * Import a listing from an external platform URL.
     * Creates a DRAFT CLASSIFIED listing owned by the requesting user.
     * The user must still go through the normal listing payment flow to activate it.
     */
    async importFromUrl(
        url: string,
        userId: string,
        overrides: Omit<ImportListingDto, 'url'>,
        capability?: DamageReadCapability,
    ): Promise<ListingCreationResult> {
        const sellerId = await this.resolveInventorySellerId(userId, 'MANAGE_INVENTORY');
        const scraped = await this.scraper.scrape(url);

        const title = overrides.title ?? scraped.title ?? 'Imported Listing';
        const slug = this.generateSlug(title);

        const fuelMap: Record<string, FuelType> = {
            PETROL: 'PETROL', DIESEL: 'DIESEL', ELECTRIC: 'ELECTRIC',
            HYBRID: 'HYBRID', PLUGIN_HYBRID: 'PLUGIN_HYBRID', LPG: 'LPG', HYDROGEN_CELL: 'HYDROGEN_CELL',
            BI_FUEL: 'BI_FUEL', NATURAL_GAS: 'NATURAL_GAS',
            PETROL_HYBRID: 'PETROL_HYBRID', DIESEL_HYBRID: 'DIESEL_HYBRID',
            PETROL_PLUGIN_HYBRID: 'PETROL_PLUGIN_HYBRID', DIESEL_PLUGIN_HYBRID: 'DIESEL_PLUGIN_HYBRID',
            UNLISTED: 'UNLISTED',
        };
        const transMap: Record<string, TransmissionType> = {
            MANUAL: 'MANUAL', AUTOMATIC: 'AUTOMATIC', SEMI_AUTOMATIC: 'SEMI_AUTOMATIC', CVT: 'CVT',
        };
        const bodyMap: Record<string, BodyType> = {
            SEDAN: 'SEDAN', SUV: 'SUV', HATCHBACK: 'HATCHBACK', COUPE: 'COUPE',
            CONVERTIBLE: 'CONVERTIBLE', ESTATE: 'ESTATE', CROSSOVER: 'CROSSOVER',
            SPORTS_CAR: 'SPORTS_CAR', MINIVAN: 'MINIVAN', PICKUP_TRUCK: 'PICKUP_TRUCK',
            STATION_WAGON: 'STATION_WAGON', MPV: 'MPV', VAN: 'VAN',
            CARAVAN: 'CARAVAN', CAMPERVAN: 'CAMPERVAN', MOTORHOME: 'MOTORHOME',
        };

        const badgeTier = overrides.badgeTier ?? 'BASIC';
        const normalizedVrm = this.normalizeVrm(overrides.vrm);

        const importResult = await this.prisma.$transaction(async (tx) => {
            if (normalizedVrm) {
                await this.lockVehicleCreation(tx, sellerId, normalizedVrm);
                const existing = await this.resolveExistingCreate(
                    tx,
                    sellerId,
                    normalizedVrm,
                    {
                        type: 'CLASSIFIED',
                        title,
                        price: overrides.price,
                        year: scraped.year ?? null,
                        mileage: scraped.mileage ?? null,
                        importedFromUrl: scraped.originalUrl ?? url,
                    },
                );
                if (existing) {
                    assertCompatibleDamageRead(existing, capability);
                    return { listing: existing, created: false };
                }
            }

            // Reused rows above retain their original classification and evidence.
            // For a genuinely new row, the seller's confirmation is authoritative;
            // a second scrape must not permanently bind a bike/motorhome to a car/van.
            let vehicleType: 'CAR' | 'HGV' | 'MOTORCYCLE' = 'CAR';
            let bodyType = scraped.bodyType ? (bodyMap[scraped.bodyType] ?? null) : null;
            if (overrides.damageModelIntent === 'V2_FRESH'
                || overrides.vehicleType !== undefined || overrides.bodyType !== undefined) {
                const confirmedVehicleType = overrides.vehicleType;
                const confirmedBodyType = overrides.bodyType;
                if (!['CAR', 'HGV', 'MOTORCYCLE'].includes(confirmedVehicleType as string)
                    || (confirmedVehicleType === 'MOTORCYCLE'
                        ? confirmedBodyType !== undefined
                        : typeof confirmedBodyType !== 'string'
                            || !Object.values(BodyType).includes(confirmedBodyType))
                    || !resolveDamageModelId(confirmedVehicleType, confirmedBodyType)) {
                    throw new BadRequestException(
                        'Confirm a matching vehicle type and body type before importing. Choose CAR with a car or motorised leisure body, HGV with an HGV body, or MOTORCYCLE without a body type.',
                    );
                }
                vehicleType = confirmedVehicleType!;
                bodyType = confirmedBodyType ?? null;
            }
            if (bodyType === 'CARAVAN') {
                throw new BadRequestException(
                    'Touring caravans cannot use the registration-based URL import. Use the single listing flow with the caravan VIN or CRiS identifier; do not enter a motor-vehicle registration.',
                );
            }

            const binding = freshDamageModelBinding(overrides.damageModelIntent, vehicleType, bodyType);
            assertCompatibleDamageRead(binding, capability);
            const created = await tx.listing.create({
                data: {
                    ...binding,
                    title,
                    price: overrides.price,
                    // Never persist third-party URLs. Imported photos are added only
                    // after the hardened downloader has copied verified image bytes
                    // into CarMazium-owned Storage.
                    images: [],
                    type: 'CLASSIFIED',
                    status: 'DRAFT',
                    slug,
                    description: scraped.description ?? null,
                    make: scraped.make ?? null,
                    model: scraped.model ?? null,
                    year: scraped.year ?? null,
                    mileage: scraped.mileage ?? null,
                    vrm: normalizedVrm || null,
                    vin: scraped.vin ?? null,
                    fuelType: scraped.fuelType ? (fuelMap[scraped.fuelType] ?? null) : null,
                    transmission: scraped.transmission ? (transMap[scraped.transmission] ?? null) : null,
                    color: scraped.color ?? null,
                    doors: scraped.doors ?? null,
                    engineSize: scraped.engineSize ?? null,
                    bhp: scraped.bhp ?? null,
                    vehicleType,
                    bodyType,
                    location: scraped.location ?? null,
                    badgeTier,
                    sellerId,
                    importedFromUrl: scraped.originalUrl,
                    importedSource: scraped.platform,
                } as any,
            });
            return { listing: created, created: true };
        });

        const listing = importResult.listing;
        if (!importResult.created) {
            return { ...listing, reusedExistingDraft: true };
        }

        // External marketplace URLs never become Listing.images. The background
        // importer writes only validated CarMazium Storage URLs.
        if (
            scraped.images.length > 0
            && (scraped.platform === 'AUTOTRADER'
                || scraped.platform === 'CARGURUS'
                || scraped.platform === 'CARWOW')
        ) {
            void this.rehostImportedImages(
                scraped.images,
                userId,
                scraped.platform as ImportedListingPlatform,
            )
                .then((hostedUrls) => {
                    if (hostedUrls.length === 0) return;
                    return this.prisma.listing.update({
                        where: { id: listing.id },
                        data: { images: hostedUrls },
                    });
                })
                .catch((err) => this.logger.warn(
                    `Import image re-host failed for listing ${listing.id}: ${err?.message || err}`,
                ));
        }

        return { ...listing, reusedExistingDraft: false };
    }
}
