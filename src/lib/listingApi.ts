import { collectHistory } from "./completeHistory";
import type { VehicleSearchOption } from './vehicleSearchOptions';
import { captureApprovedAuctionAttribution } from './approvedAuctionAttribution';
import { buildDamageSavePayload, withoutDamageCreateIntent, type DamageModelIntent, type DamageModelProvenance, type DamageSaveContext } from './damageModelContract';
/**
 * API Client for Listing Operations
 */

export type BodyTypeValue = 'SEDAN' | 'SUV' | 'HATCHBACK' | 'COUPE' | 'CONVERTIBLE' | 'ESTATE' | 'CROSSOVER' | 'SPORTS_CAR' | 'MINIVAN' | 'PICKUP_TRUCK' | 'STATION_WAGON' | 'MPV' | 'VAN' | 'CARAVAN' | 'CAMPERVAN' | 'MOTORHOME' | 'HGV_TRACTOR_UNIT' | 'HGV_BOX' | 'HGV_CURTAIN_SIDER' | 'HGV_FLATBED' | 'HGV_TIPPER' | 'HGV_DROPSIDE' | 'HGV_TANKER' | 'HGV_REFRIGERATED' | 'HGV_CAR_TRANSPORTER'
export type VehicleConditionValue = 'EXCELLENT' | 'GOOD' | 'FAIR' | 'POOR' | 'CAT_S' | 'CAT_N' | 'CAT_C' | 'CAT_D'
export type WriteOffSearchValue = 'NONE' | 'CAT_S' | 'CAT_N' | 'CAT_A' | 'CAT_B' | 'CAT_C' | 'CAT_D'
export type EuroStandardValue = 'EURO_4' | 'EURO_5' | 'EURO_6' | 'EURO_6D'
export type VehicleTypeValue = 'CAR' | 'HGV' | 'MOTORCYCLE'

export interface ListingMotHistoryEntry {
    completedDate: string
    testResult: 'PASSED' | 'FAILED' | string
    expiryDate?: string
    odometerValue?: string
    odometerUnit?: string
    odometerResultType?: string
    motTestNumber?: string
    defects?: Array<{
        text: string
        type: 'ADVISORY' | 'MINOR' | 'MAJOR' | 'DANGEROUS' | string
        dangerous?: boolean
    }>
}

import type { OfficialVehicleData } from './dvlaApi'

export interface CreateListingRequest {
    /** Creation provenance only; never send this field on updates. */
    damageModelIntent?: DamageModelIntent
    title: string
    price: number
    mileage: number | null
    year: number | null
    vrm: string
    images: string[]
    listingType: 'AUCTION' | 'CLASSIFIED'
    /** Seller acknowledged live distribution through approved automotive partners under current Terms/Privacy. */
    partnerDisclosureVersion?: string;
  partnerDisclosureSha256?: string;
  partnerDisclosureChannel?: 'WEB' | 'ANDROID' | 'IOS';
  partnerDistributionAccepted?: boolean
    // Initial auction schedule. When supplied for a new AUCTION listing the
    // backend creates Listing + Auction atomically in one Prisma transaction.
    auctionStartTime?: string
    auctionReservePrice?: number
    auctionMinIncrement?: number
    auctionBuyItNowPrice?: number
    auctionStartingBid?: number
    // Offer price range (enables offer system)
    priceMin?: number
    priceMax?: number
    // Vehicle identity
    make?: string
    model?: string
    vin?: string
    // Condition & compliance
    condition?: VehicleConditionValue
    ulezCompliant?: boolean
    euroStandard?: EuroStandardValue
    // Technical specs
    description?: string
    fuelType?: 'PETROL' | 'DIESEL' | 'ELECTRIC' | 'HYBRID' | 'PLUGIN_HYBRID' | 'LPG' | 'HYDROGEN_CELL'
    transmission?: 'MANUAL' | 'AUTOMATIC' | 'SEMI_AUTOMATIC' | 'CVT'
    bodyType?: BodyTypeValue
    color?: string
    doors?: number
    seats?: number
    engineSize?: number
    bhp?: number
    features?: string[]
    location?: string
    co2Emissions?: number
    // DVLA extended fields
    motStatus?: string
    taxStatus?: string
    motExpiryDate?: string
    taxDueDate?: string
    markedForExport?: boolean
    monthOfFirstRegistration?: string
    firstUsedDate?: string
    dateOfLastV5CIssued?: string
    wheelplan?: string
    typeApproval?: string
    motHistory?: ListingMotHistoryEntry[]
    officialVehicleData?: OfficialVehicleData
    status?: 'DRAFT' | 'ACTIVE' | 'SOLD'
    badgeTier?: 'FREE' | 'BASIC' | 'STANDARD' | 'PREMIUM'
    vehicleType?: VehicleTypeValue
    isImported?: boolean
    stolenRecovered?: boolean
    hasOutstandingFinance?: boolean
    isLegalRegisteredKeeper?: boolean
    writeOffCategory?: 'NONE' | 'CAT_S' | 'CAT_N' | 'CAT_A' | 'CAT_B'
    // Extended vehicle details
    variant?: string
    driveType?: string
    numberOfKeys?: number
    serviceHistory?: string
    mechanicalIssues?: string
    electricalIssues?: string
    owners?: string
    torqueNm?: number
    topSpeedMph?: number
    zeroTo60Mph?: number
    combinedMpg?: number
    extraUrbanMpg?: number
    bannerLabel?: string
    videoUrls?: string[]
    isDepartedSale?: boolean
    departedRelationship?: string
    notOwnerRelationship?: string
    deliveryAvailable?: boolean
    deliveryPricePerMile?: number | null
    deliveryMaxMiles?: number | null
}

export interface CreateListingResponse {
    success: boolean
    data: {
        id: string
        slug: string
        title: string
        price: number
        createdAt: string
        damageSchemaVersion?: number | null
        damageModelId?: string | null
        /** Absent on older servers; true means resume the saved draft before replacing evidence. */
        reusedExistingDraft?: boolean
    }
    timestamp: string
}

/**
 * Create a new listing
 */
import { apiClient, type ApiRequestScope } from './apiClient'
import { normalizeMotHistorySnapshot } from './listingMotHistory'

// Keep every caller of the shared listing API compatible with restored MOT
// snapshots, not just the main web wizard. The backend validates independently.
function withValidMotHistory<T extends object>(data: T): T {
    if (!('motHistory' in data) || (data as { motHistory?: unknown }).motHistory === undefined) return data
    return { ...data, motHistory: normalizeMotHistorySnapshot((data as { motHistory?: unknown }).motHistory) }
}

export async function createListing(data: CreateListingRequest, requestScope?: ApiRequestScope): Promise<CreateListingResponse> {
    return apiClient<CreateListingResponse>('/listings', {
        method: 'POST',
        body: JSON.stringify(withValidMotHistory(data)),
    }, requestScope)
}

export interface VehicleCoverRecommendation {
    recommendedIndex: number | null
    confidence: number
    view: 'front' | 'front_three_quarter' | 'side' | 'rear' | 'interior' | 'detail' | 'damage' | 'other' | 'unknown'
    reason: string
}

/**
 * Ask the backend vision service to choose the strongest front-facing vehicle
 * photo for the listing cover. Failure is intentionally non-destructive: the
 * uploader keeps the customer's existing photo order.
 */
export async function recommendVehicleCoverPhoto(imageUrls: string[]): Promise<VehicleCoverRecommendation> {
    const result = await apiClient<{ data: VehicleCoverRecommendation }>('/listings/photo-cover-recommendation', {
        method: 'POST',
        body: JSON.stringify({ imageUrls }),
    })
    return result.data
}

// ─── DVLA Lookup ────────────────────────────────────────────────────────────

export interface DvlaLookupResult {
    vrm: string
    make?: string
    colour?: string
    year?: number
    engineSize?: number
    co2Emissions?: number
    fuelType?: string
    euroStandard?: string
    motStatus?: string
    motExpiryDate?: string
    taxStatus?: string
    taxDueDate?: string
    wheelplan?: string
    typeApproval?: string
    revenueWeight?: number
    markedForExport?: boolean
    monthOfFirstRegistration?: string
    dateOfLastV5CIssued?: string
    realDrivingEmissions?: string
    dataSource: 'DVLA'
}

export async function dvlaLookup(vrm: string): Promise<DvlaLookupResult> {
    return apiClient<DvlaLookupResult>('/dvla/lookup', {
        method: 'POST',
        body: JSON.stringify({ vrm }),
    })
}

/**
 * Listing type returned from API
 */
export interface Listing extends DamageModelProvenance {
    id: string
    slug: string
    title: string
    description: string | null
    price: string | number
    images: string[]
    videoUrls?: string[]
    make: string | null
    model: string | null
    year: number | null
    mileage: number | null
    vrm: string | null
    vin: string | null
    fuelType: string | null
    transmission: string | null
    bodyType: string | null
    type: 'AUCTION' | 'CLASSIFIED'
    vehicleType?: 'CAR' | 'HGV' | 'MOTORCYCLE' | null
    status: 'DRAFT' | 'PENDING_REVIEW' | 'ACTIVE' | 'OFFER_ACCEPTED' | 'SOLD' | 'WITHDRAWN' | 'REJECTED'
    rejectionReason?: string | null
    viewCount: number
    color: string | null
    doors: number | null
    seats: number | null
    engineSize: number | null
    bhp: number | null
    features: string | string[] | null
    location: string | null
    latitude: number | null
    longitude: number | null
    condition: VehicleConditionValue | null
    ulezCompliant: boolean | null
    euroStandard: EuroStandardValue | null
    isImported?: boolean | null
    co2Emissions: number | null
    // DVLA extended fields
    motStatus: string | null
    taxStatus: string | null
    motExpiryDate: string | null
    taxDueDate: string | null
    markedForExport: boolean | null
    monthOfFirstRegistration: string | null
    firstUsedDate: string | null
    dateOfLastV5CIssued: string | null
    wheelplan: string | null
    typeApproval: string | null
    motHistory?: ListingMotHistoryEntry[] | null
    officialVehicleData?: OfficialVehicleData | null
    // Extended vehicle details
    variant: string | null
    driveType: string | null
    numberOfKeys: number | null
    serviceHistory: string | null
    mechanicalIssues?: string | null
    electricalIssues?: string | null
    owners: string | null
    torqueNm: number | null
    topSpeedMph: number | null
    zeroTo60Mph: number | null
    combinedMpg: number | null
    extraUrbanMpg: number | null
    exteriorGrade: number | null
    writeOffCategory?: 'NONE' | 'CAT_S' | 'CAT_N' | 'CAT_A' | 'CAT_B' | null
    stolenRecovered?: boolean | null
    hasOutstandingFinance?: boolean | null
    isLegalRegisteredKeeper?: boolean | null
    bannerLabel: string | null
    isDepartedSale?: boolean | null
    departedRelationship?: string | null
    notOwnerRelationship?: string | null
    // Delivery fields (Phase 15)
    deliveryAvailable?: boolean | null
    deliveryPricePerMile?: number | string | null
    deliveryMaxMiles?: number | null
    sellerId: string | null
    // Present only when the seller actually requested/paid for an HPI report
    // — null/undefined means none exists yet, not that one is empty.
    hpiReport?: { status: 'PENDING' | 'COMPLETED'; isClear: boolean; purchasedAt: string } | null
    isFeatured: boolean
    featuredUntil: string | null
    badgeTier: string | null
    priceMin?: string | number | null
    priceMax?: string | number | null
    createdAt: string
    updatedAt: string
    linkedListingId?: string | null
    linkedListing?: {
        id: string
        type: string
        auction?: { id: string; status: string; endTime: string } | null
    } | null
    importedFromUrl?: string | null
    importedSource?: string | null
    // Latest offer on this listing (populated in detail view)
    offers?: LatestOffer[]
    // Auction relation (populated in detail view for AUCTION type listings)
    auction?: {
        id: string
        status: 'SCHEDULED' | 'ACTIVE' | 'ENDED' | 'CANCELLED'
        reservePrice?: string | number
        startingBid?: string | number
        currentBid?: string | number
        hasBids?: boolean
        reserveMet?: boolean
        startTime: string
        endTime: string
        winnerId: string | null
        winningBidAmount: string | number | null
        buyItNowPrice?: number | null
        buyItNowPendingBuyerId?: string | null
    } | null
    // Bids on this listing (populated in detail view)
    bids?: { amount: string | number; bidderId: string }[]
    // Added seller relation details
    seller?: {
        id: string
        role?: string
        /**
         * Set by the backend for admin-created listings, which are presented as
         * CarMazium's own rather than under the staff member's name. Drives the
         * "CarMazium Official" badge — see components/listing/SellerVerificationBadge.
         */
        isOfficial?: boolean
        firstName: string | null
        lastName: string | null
        profileImage: string | null
        listingCount?: number
        // `phone` is null for anonymous viewers even if the seller has one on
        // file — check `phoneAvailable` to distinguish "hidden" from "unset"
        phone?: string | null
        phoneAvailable?: boolean
        dealerProfile?: {
            financeOffered?: boolean
            warrantyOffered?: boolean
            id: string
            companyName: string
            logo: string | null
            description: string | null
            phone: string | null
            phoneAvailable?: boolean
            website: string | null
        } | null
    } | null
}

export interface ListingsResponse {
    success: boolean
    data: Listing[]
    pagination: {
        total: number
        page: number
        limit: number
        totalPages: number
    }
    timestamp: string
}

export interface ListingFilters {
    makes?: string[]
    maxDistanceMi?: number
    originLatitude?: number
    originLongitude?: number
    minPrice?: number
    maxPrice?: number
    make?: string
    model?: string
    variant?: string
    /** @deprecated use minYear */
    year?: number
    minYear?: number
    maxYear?: number
    minMileage?: number
    maxMileage?: number
    fuelType?: string
    fuelTypes?: string[]
    transmission?: string
    transmissions?: string[]
    features?: string[]
    bodyType?: string
    color?: string
    minDoors?: number
    minSeats?: number
    minEngine?: number
    maxEngine?: number
    maxCo2?: number
    minCombinedMpg?: number
    maxZeroTo60Mph?: number
    driveType?: string
    condition?: VehicleConditionValue
    conditions?: VehicleConditionValue[]
    exteriorGrades?: number[]
    writeOffCategories?: WriteOffSearchValue[]
    ulezCompliant?: boolean
    euroStandard?: EuroStandardValue
    isImported?: boolean
    markedForExport?: boolean
    vehicleType?: string
    minBhp?: number
    maxBhp?: number
    sellerType?: string
    location?: string
    listingType?: string
    sortBy?: string
    search?: string
    page?: number
    limit?: number
    deliveryAvailable?: boolean
    /** Saved DVLA snapshot: MOT status Valid / tax status Taxed. */
    motValid?: boolean
    taxedOnly?: boolean
    /** FULL_MAIN_DEALER | FULL_INDEPENDENT | PARTIAL | NONE */
    serviceHistories?: string[]
    /** 1–5 (5 = 5 or more previous keepers). */
    maxOwners?: number
}

/**
 * Fetch all listings with optional filters
 */
export async function getListings(filters?: ListingFilters): Promise<ListingsResponse> {
    const params = new URLSearchParams()

    if (filters) {
        if (filters.minPrice !== undefined) params.append('minPrice', filters.minPrice.toString())
        if (filters.maxPrice !== undefined) params.append('maxPrice', filters.maxPrice.toString())
        if (filters.makes?.length) params.append('makes', filters.makes.join(','))
        else if (filters.make) params.append('make', filters.make)
        if (filters.model) params.append('model', filters.model)
        if (filters.variant) params.append('variant', filters.variant)
        if (filters.minYear !== undefined) params.append('minYear', filters.minYear.toString())
        if (filters.maxYear !== undefined) params.append('maxYear', filters.maxYear.toString())
        if (filters.year !== undefined) params.append('year', filters.year.toString())
        if (filters.minMileage !== undefined) params.append('minMileage', filters.minMileage.toString())
        if (filters.maxMileage !== undefined) params.append('maxMileage', filters.maxMileage.toString())
        if (filters.fuelTypes?.length) params.append('fuelTypes', filters.fuelTypes.join(','))
        else if (filters.fuelType) params.append('fuelType', filters.fuelType)
        if (filters.transmissions?.length) params.append('transmissions', filters.transmissions.join(','))
        else if (filters.transmission) params.append('transmission', filters.transmission)
        if (filters.features?.length) params.append('features', filters.features.join(','))
        if (filters.bodyType) params.append('bodyType', filters.bodyType)
        if (filters.color) params.append('color', filters.color)
        if (filters.minDoors !== undefined) params.append('minDoors', filters.minDoors.toString())
        if (filters.minSeats !== undefined) params.append('minSeats', filters.minSeats.toString())
        if (filters.minEngine !== undefined) params.append('minEngine', filters.minEngine.toString())
        if (filters.maxEngine !== undefined) params.append('maxEngine', filters.maxEngine.toString())
        if (filters.maxCo2 !== undefined) params.append('maxCo2', filters.maxCo2.toString())
        if (filters.exteriorGrades?.length) params.append('exteriorGrades', filters.exteriorGrades.join(','))
        if (filters.writeOffCategories?.length) params.append('writeOffCategories', filters.writeOffCategories.join(','))
        if (filters.conditions?.length) params.append('conditions', filters.conditions.join(','))
        else if (filters.condition) params.append('condition', filters.condition)
        if (filters.ulezCompliant !== undefined) params.append('ulezCompliant', filters.ulezCompliant.toString())
        if (filters.euroStandard) params.append('euroStandard', filters.euroStandard)
        if (filters.isImported !== undefined) params.append('isImported', String(filters.isImported))
        if (filters.markedForExport !== undefined) params.append('markedForExport', String(filters.markedForExport))
        if (filters.vehicleType) params.append('vehicleType', filters.vehicleType)
        if (filters.minBhp !== undefined) params.append('minBhp', filters.minBhp.toString())
        if (filters.maxBhp !== undefined) params.append('maxBhp', filters.maxBhp.toString())
        if (filters.minCombinedMpg !== undefined) params.append('minCombinedMpg', String(filters.minCombinedMpg))
        if (filters.maxZeroTo60Mph !== undefined) params.append('maxZeroTo60Mph', String(filters.maxZeroTo60Mph))
        if (filters.maxDistanceMi !== undefined && filters.originLatitude !== undefined && filters.originLongitude !== undefined) {
            params.append('maxDistanceMi', String(filters.maxDistanceMi))
            params.append('originLatitude', String(filters.originLatitude))
            params.append('originLongitude', String(filters.originLongitude))
        }
        if (filters.driveType) params.append('driveType', filters.driveType)
        if (filters.sellerType) params.append('sellerType', filters.sellerType)
        if (filters.location) params.append('location', filters.location)
        if (filters.listingType) params.append('listingType', filters.listingType)
        if (filters.sortBy) params.append('sortBy', filters.sortBy)
        if (filters.search) params.append('search', filters.search)
        if (filters.page) params.append('page', filters.page.toString())
        if (filters.limit) params.append('limit', filters.limit.toString())
        if (filters.deliveryAvailable !== undefined) params.append('deliveryAvailable', String(filters.deliveryAvailable))
        if (filters.motValid) params.append('motValid', 'true')
        if (filters.taxedOnly) params.append('taxedOnly', 'true')
        if (filters.serviceHistories?.length) params.append('serviceHistories', filters.serviceHistories.join(','))
        if (filters.maxOwners !== undefined) params.append('maxOwners', String(filters.maxOwners))
    }

    return apiClient<ListingsResponse>(`/listings${params.toString() ? `?${params.toString()}` : ''}`, {
        method: 'GET',
        next: { revalidate: 60 },
    })
}

/**
 * Fetch a single listing by slug
 */
export async function getListingBySlug(slug: string): Promise<Listing> {
    const data = await apiClient<{ data: Listing }>(`/listings/${slug}`, {
        method: 'GET',
        cache: 'no-store',
    })
    return data.data
}

/**
 * Format price with commas and 2 decimal places
 */
export function formatPrice(price: number | string): string {
    const numPrice = typeof price === 'string' ? parseFloat(price) : price
    if (isNaN(numPrice)) return '£0.00'
    return `£${numPrice.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

// ============================================================================
// AUTHENTICATED API CALLS (require JWT token)
// ============================================================================

/**
 * Seller stats response type
 */
export interface SellerStats {
    totalListings: number
    activeListings: number
    soldListings: number
    draftListings: number
    totalViews: number
    totalRevenue: number
}

/**
 * Fetch current user's listings (authenticated)
 *
 * Pass `includeSold: true` to include SOLD listings — required for offer dashboards
 * that must display accepted offers after the sale has been recorded.
 */
export async function getMyListings(filters?: ListingFilters & { includeSold?: boolean }): Promise<ListingsResponse> {
    const params = new URLSearchParams()
    if (filters) {
        if (filters.page) params.append('page', filters.page.toString())
        if (filters.limit) params.append('limit', filters.limit.toString())
        if (filters.includeSold) params.append('includeSold', 'true')
    }

    const endpoint = `/listings/my${params.toString() ? `?${params.toString()}` : ''}`
    return apiClient<ListingsResponse>(endpoint, { method: 'GET', cache: 'no-store' })
}

/**
 * Fetch seller dashboard statistics (authenticated)
 */
export async function getSellerStats(): Promise<SellerStats> {
    const data = await apiClient<{ data: SellerStats }>('/listings/stats', { method: 'GET', cache: 'no-store' })
    return data.data
}

/**
 * Create listing with authentication
 */
export async function createAuthenticatedListing(data: CreateListingRequest): Promise<CreateListingResponse> {
    return apiClient<CreateListingResponse>('/listings', {
        method: 'POST',
        body: JSON.stringify(withValidMotHistory(data)),
    })
}

/**
 * Delete a listing (authenticated)
 */
export async function deleteListing(listingId: string): Promise<void> {
    await apiClient(`/listings/${listingId}`, { method: 'DELETE' })
}

/**
 * Partially update a listing's fields (authenticated, must own listing)
 */
export async function updateListing(listingId: string, fields: Partial<Record<string, unknown>>): Promise<Listing> {
    const data = await apiClient<{ data: Listing }>(`/listings/${listingId}`, {
        method: 'PATCH',
        body: JSON.stringify(withoutDamageCreateIntent(withValidMotHistory(fields))),
    })
    return data.data
}

/**
 * Update listing status (authenticated)
 */
export async function updateListingStatus(listingId: string, status: string): Promise<Listing> {
    const data = await apiClient<{ data: Listing }>(`/listings/${listingId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status })
    })
    return data.data
}

/**
 * Boost a listing to Featured status for 28 days (authenticated)
 * In bypass mode: immediately activates. In Stripe mode: returns { url } for redirect.
 */
export interface BoostResult {
    bypassed?: boolean
    boostId?: string
    expiresAt?: string
    url?: string
    message?: string
}

export async function boostListing(listingId: string): Promise<BoostResult> {
    const data = await apiClient<{ data: BoostResult }>(`/featured-boost/${listingId}`, {
        method: 'POST',
    })
    return data.data
}

/**
 * Get featured listings (public)
 */
/**
 * Live retail listing counts per make (GET /listings/facets/makes), keyed by
 * lower-case make. Empty when the backend is not yet updated, so the make
 * picker still works without counts.
 */
export async function getMakeCounts(): Promise<Record<string, number>> {
    try {
        const res = await apiClient<{ data?: { make: string; count: number }[] }>('/listings/facets/makes', {
            method: 'GET',
            next: { revalidate: 300 },
        })
        const out: Record<string, number> = {}
        for (const row of res?.data ?? []) {
            if (row?.make) out[row.make.toLowerCase()] = (out[row.make.toLowerCase()] ?? 0) + Number(row.count || 0)
        }
        return out
    } catch {
        return {}
    }
}

export async function getFeaturedListings(): Promise<Listing[]> {
    try {
        const data = await apiClient<{ data: Listing[] }>('/listings/featured', {
            method: 'GET',
            next: { revalidate: 300 },
        })
        return data.data || []
    } catch {
        return []
    }
}

// ============================================================================
// BUYER API FUNCTIONS
// ============================================================================

export interface Bid {
    id: string
    listingId: string
    amount: string | number
    isWinning: boolean
    isArchived?: boolean
    archivedAt?: string | null
    createdAt: string
    listing: {
        id: string
        title: string
        slug: string
        images: string[]
        price: string | number
        status: string
        make: string | null
        model: string | null
        year: number | null
        sellerId?: string | null
        auction?: {
            id: string
            status: 'SCHEDULED' | 'ACTIVE' | 'ENDED' | 'CANCELLED'
            endTime: string
            winnerId: string | null
            provisionalOfferBidId?: string | null
            provisionalOfferedAt?: string | null
            provisionalExpiredBidId?: string | null
            provisionalExpiredAt?: string | null
            winningBidAmount: string | number | null
        } | null
    }
}

export interface BidsResponse {
    success: boolean
    data: Bid[]
    pagination: {
        total: number
        page: number
        limit: number
        totalPages: number
    }
}

export interface ActiveAuctionBidPosition {
    listingId: string
    auctionId: string | null
    listing: {
        id: string
        title: string
        slug: string
        images: string[]
        make: string | null
        model: string | null
        year: number | null
        mileage: number | null
        sellerId: string | null
        auction: {
            id: string
            status: 'ACTIVE'
            endTime: string
            minIncrement: string | number
            startingBid: string | number
        } | null
    }
    myHighestBid: number
    myBidId: string
    myBidCreatedAt: string
    currentHighestBid: number
    isLeading: boolean
    nextMinimumBid: number
    bidCount: number
    canCancelCurrentBid: boolean
    cancelDeadline: string
    endTime: string
}

export async function getMyActiveAuctionBids(): Promise<ActiveAuctionBidPosition[]> {
    const data = await apiClient<{ data: ActiveAuctionBidPosition[] }>('/bids/my/active', {
        method: 'GET',
        cache: 'no-store',
    })
    return data.data || []
}

export interface BuyerStats {
    activeBids: number
    wonAuctions: number
    watchlistCount: number
    totalSpent: number
}

/**
 * Get buyer's bids (authenticated)
 */
export async function getMyBids(page = 1, limit = 20): Promise<BidsResponse> {
    return apiClient<BidsResponse>(`/bids/my?page=${page}&limit=${limit}`, {
        method: 'GET',
        cache: 'no-store',
    })
}

export async function getAllMyBids(): Promise<Bid[]> {
    return collectHistory<Bid>(async (page, limit) => {
        const response = await getMyBids(page, limit)
        return { data: response.data, total: response.pagination?.total }
    })
}

/**
 * Get buyer dashboard stats (authenticated)
 */
export async function getBuyerStats(): Promise<BuyerStats> {
    const data = await apiClient<{ data: BuyerStats }>('/bids/stats', {
        method: 'GET',
        cache: 'no-store',
    })
    return data.data
}

export interface UnifiedDashboardData {
    buyer: {
        activeBids: number
        watchlistCount: number
        /** Offers where the seller countered and the buyer must respond (unified dashboard API) */
        counteredOffersPending?: number
    }
    seller: {
        totalListings: number
        activeListings: number
        soldListings: number
        totalViews: number
        totalRevenue: number
        incomingOffers: number
    }
    unreadMessages: number
}

/**
 * Get unified dashboard data (authenticated)
 */
export async function getUnifiedDashboard(): Promise<UnifiedDashboardData> {
    const data = await apiClient<{ data: UnifiedDashboardData }>('/dashboard/unified', {
        method: 'GET',
        cache: 'no-store',
    })
    return data.data
}

/**
 * Place a bid on a listing (authenticated)
 */
export async function placeBid(listingId: string, amount: number): Promise<Bid> {
    const data = await apiClient<{ data: Bid }>('/bids', {
        method: 'POST',
        body: JSON.stringify({ listingId, amount }),
    })
    return data.data
}

// ============================================================================
// WATCHLIST API FUNCTIONS
// ============================================================================

export interface WatchlistItem {
    id: string
    listingId: string
    createdAt: string
    listing: {
        id: string
        title: string
        slug: string
        images: string[]
        price: string | number
        status: string
        type: 'CLASSIFIED' | 'AUCTION'
        sellerId: string | null
        make: string | null
        model: string | null
        year: number | null
        mileage: number | null
        viewCount: number
    }
}

export interface WatchlistResponse {
    success: boolean
    data: WatchlistItem[]
    pagination: {
        total: number
        page: number
        limit: number
        totalPages: number
    }
}

/**
 * Get user's watchlist (authenticated)
 */
export async function getWatchlist(page = 1, limit = 20, type?: 'retail'): Promise<WatchlistResponse> {
    return apiClient<WatchlistResponse>(`/watchlist?page=${page}&limit=${limit}${type === 'retail' ? '&type=retail' : ''}`, {
        method: 'GET',
        cache: 'no-store',
    })
}

/**
 * Add listing to watchlist (authenticated)
 */
export async function addToWatchlist(listingId: string): Promise<WatchlistItem> {
    const data = await apiClient<{ data: WatchlistItem }>(`/watchlist/${listingId}`, {
        method: 'POST',
    })
    return data.data
}

/**
 * Remove listing from watchlist (authenticated)
 */
export async function removeFromWatchlist(listingId: string): Promise<void> {
    await apiClient(`/watchlist/${listingId}`, {
        method: 'DELETE',
    })
}

/**
 * Check if listing is in watchlist (authenticated)
 */
export async function isInWatchlist(listingId: string): Promise<boolean> {
    try {
        const data = await apiClient<{ data: { inWatchlist: boolean } }>(`/watchlist/check/${listingId}`, {
            method: 'GET',
        })
        return data.data?.inWatchlist || false
    } catch (e) {
        return false
    }
}

// ============================================================================
// SERVICE PROVIDER (CONTRACTOR) API FUNCTIONS
// ============================================================================

export interface ServiceRequest {
    id: string
    serviceType: string
    status: 'PENDING' | 'ACCEPTED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED'
    description: string | null
    quotedPrice: string | number | null
    acceptedPrice: string | number | null
    scheduledDate: string | null
    completedDate: string | null
    createdAt: string
    requester: {
        id: string
        firstName: string | null
        lastName: string | null
        email: string
    }
}

export interface ServiceRequestsResponse {
    success: boolean
    data: ServiceRequest[]
    pagination: {
        total: number
        page: number
        limit: number
        totalPages: number
    }
}

export interface ContractorStats {
    pendingJobs: number
    activeJobs: number
    completedJobs: number
    totalEarnings: number
}




// ============================================================================
// PROFILE UPDATE API
// ============================================================================

export interface UpdateProfileRequest {
    firstName?: string
    lastName?: string
    phone?: string
    profileImage?: string
    notifyOnSale?: boolean
    showPublicProfile?: boolean
    location?: string
    postcode?: string
    preferences?: Record<string, any>
}

/**
 * Update current user's profile (authenticated)
 */
export async function updateProfile(data: UpdateProfileRequest): Promise<any> {
    return apiClient('/users/me', {
        method: 'PATCH',
        body: JSON.stringify(data),
    })
}

/**
 * Reset user password (authenticated)
 */
export async function resetPassword(oldPassword: string, newPassword: string): Promise<{ success: boolean; message: string }> {
    return apiClient<{ success: boolean; message: string }>('/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ oldPassword, newPassword }),
    })
}

// ============================================================================
// TRANSACTIONS & EARNINGS API
// ============================================================================

export interface Transaction {
    id: string
    listingId: string
    amount: string | number
    type: 'DEPOSIT' | 'FULL_PAYMENT' | 'COMMISSION' | 'REFUND' | 'HPI_REPORT' | 'LISTING_FEE' | 'BOOST'
    status: 'PENDING' | 'COMPLETED' | 'FAILED' | 'REFUNDED'
    stripePaymentId: string | null
    description: string | null
    createdAt: string
    listing?: {
        id: string
        title: string
        slug: string
        images: string[]
        make: string | null
        model: string | null
        year: number | null
    }
}

export interface TransactionsResponse {
    success: boolean
    data: Transaction[]
    pagination: {
        total: number
        page: number
        limit: number
        totalPages: number
    }
}

export interface EarningsStats {
    available: number
    pendingClearance: number
    totalYTD: number
}

/**
 * Get user's transactions (authenticated)
 */
export async function getMyTransactions(page = 1, limit = 20): Promise<TransactionsResponse> {
    return apiClient<TransactionsResponse>(`/transactions/my?page=${page}&limit=${limit}`, {
        method: 'GET',
        cache: 'no-store',
    })
}

/**
 * Get earnings statistics (authenticated)
 */
export async function getEarningsStats(): Promise<EarningsStats> {
    const data = await apiClient<{ data: EarningsStats }>('/transactions/stats', {
        method: 'GET',
        cache: 'no-store',
    })
    return data.data
}

// ============================================================================
// SELLER PERFORMANCE API
// ============================================================================

export interface PerformanceStats {
    totalRevenue: number
    totalViews: number
    totalListings: number
    conversionRate: number
    recentListingViews: Array<{
        id: string
        title: string
        views: number
        date: string
    }>
    avgResponseHours: number | null
    sellerRating: number | null
    totalReviews: number
}

/**
 * Get seller performance analytics (authenticated)
 */
export async function getSellerPerformance(scope?: "personal"): Promise<PerformanceStats> {
    const data = await apiClient<{ data: PerformanceStats }>(`/listings/performance${scope === 'personal' ? '?scope=personal' : ''}`, {
        method: 'GET',
        cache: 'no-store',
    })
    return data.data
}

// ============================================================================
// OFFERS API FUNCTIONS
// ============================================================================

export interface LatestOffer {
    id: string
    amount: string | number
    amountMin: string | number | null
    amountMax: string | number | null
    status: 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'WITHDRAWN' | 'COUNTERED' | 'CANCELLED'
    message: string | null
    buyerId: string
    counterAmount: string | number | null
    sellerCounterAmount?: string | number | null
    buyerCounterAmount?: string | number | null
    finalAmount?: string | number | null
    createdAt: string
    counterAttemptsBuyer?: number
    counterAttemptsSeller?: number
    counterExpiresAt?: string | null
    lastCounteredBy?: 'BUYER' | 'SELLER' | null
}

export interface Offer extends LatestOffer {
    listingId: string
    updatedAt: string
    buyer?: {
        id: string
        firstName: string | null
        lastName: string | null
        email: string
        profileImage: string | null
    }
    listing?: {
        id: string
        title: string
        slug: string
        images: string[]
        price: string | number
        status: string
        make: string | null
        model: string | null
        year: number | null
        sellerId: string
        // Delivery fields (Phase 15)
        deliveryAvailable?: boolean | null
        deliveryPricePerMile?: number | string | null
        deliveryMaxMiles?: number | null
        latitude?: number | null
        longitude?: number | null
    }
}

export interface OffersResponse {
    success: boolean
    data: Offer[]
    timestamp: string
}

/**
 * Buyer: Submit an offer on a listing
 */
export async function makeOffer(
    listingId: string,
    amount: number,
    message?: string,
    amountMin?: number,
    amountMax?: number,
): Promise<Offer> {
    const data = await apiClient<{ data: Offer }>('/offers', {
        method: 'POST',
        body: JSON.stringify({ listingId, amount, amountMin, amountMax, message }),
    })
    return data.data
}

/**
 * Buyer: Get all my submitted offers
 */
export async function getMyOffers(): Promise<Offer[]> {
    const data = await apiClient<OffersResponse>('/offers/my', {
        method: 'GET',
        cache: 'no-store',
    })
    return data.data
}


/**
 * Buyer: Amend an offer while it is still pending.
 * Keeps the same offer/negotiation record rather than creating a replacement.
 */
export async function amendOffer(
    offerId: string,
    amount: number,
    message?: string,
    amountMin?: number,
    amountMax?: number,
): Promise<Offer> {
    const data = await apiClient<{ data: Offer }>(`/offers/${offerId}/amend`, {
        method: 'PATCH',
        body: JSON.stringify({ amount, amountMin, amountMax, message }),
    })
    return data.data
}

/**
 * Buyer: Get MY latest offer for a specific listing
 * Returns null if the user has not made any offer on this listing.
 */
export async function getMyOfferForListing(listingId: string): Promise<LatestOffer | null> {
    try {
        const data = await apiClient<{ data: LatestOffer | null }>(`/offers/my/${listingId}`, {
            method: 'GET',
            cache: 'no-store',
        })
        return data.data
    } catch {
        return null
    }
}

/**
 * Seller: Record a final sale for a listing
 */
export async function recordSale(listingId: string, data: { soldPrice: number; buyerId?: string; buyerName?: string; buyerEmail?: string; buyerPostcode?: string }): Promise<Listing> {
    const res = await apiClient<{ data: Listing }>(`/listings/${listingId}/sold`, {
        method: 'PATCH',
        body: JSON.stringify(data),
    })
    return res.data
}

/**
 * Seller/Dealer: Get earnings history
 */
export interface SaleRecord {
    id: string
    listingId: string
    sellerId: string
    buyerId: string | null
    buyerName: string | null
    buyerEmail: string | null
    listedPrice: string | number
    soldPrice: string | number
    createdAt: string
    listing: {
        title: string
        images: string[]
        vrm: string | null
        price: string | number
    }
    buyer?: {
        firstName: string | null
        lastName: string | null
        email: string
    }
}

export interface AuctionSaleRecord {
    id: string
    listingId: string
    winningBidAmount: number
    sellerBonus: number
    sellerBonusReleasedAt: string | null
    createdAt: string
    listing: {
        id: string
        title: string
        images: string[]
        vrm: string | null
    }
    winner: {
        id: string
        firstName: string | null
        lastName: string | null
        email: string
    } | null
}

export interface EarningsResponse {
    sales: SaleRecord[]
    // Combined across retail + auction channels — the vehicle price in both
    // cases is settled privately (Carmazium never processes it), so both are
    // counted the same way here for an accurate "how much business have I
    // done" total. totalAuctionBonus below is the only amount Carmazium
    // actually paid out.
    totalRevenue: number
    totalSales: number
    auctionSales: AuctionSaleRecord[]
    totalAuctionRevenue: number
    totalAuctionSales: number
    totalAuctionBonus: number
}

export async function getEarnings(scope?: "personal"): Promise<EarningsResponse> {
    const data = await apiClient<{ data: EarningsResponse }>(`/listings/earnings${scope === 'personal' ? '?scope=personal' : ''}`, {
        method: 'GET',
        cache: 'no-store',
    })
    return data.data
}

export async function exportEarningsCsv(scope?: "personal"): Promise<void> {
    const { getAccessToken } = await import('./supabase')
    const token = await getAccessToken()
    const API_URL = process.env.NEXT_PUBLIC_API_URL || 'https://carmazium-hjoh9w.fly.dev'
    const res = await fetch(`${API_URL}/listings/earnings/export${scope === 'personal' ? '?scope=personal' : ''}`, {
        credentials: 'include',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
    if (!res.ok) throw new Error('Export failed')
    const blob = await res.blob()
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'earnings.csv'
    a.click()
    URL.revokeObjectURL(url)
}

/**
 * Seller: Get all offers on a specific listing
 */
export async function getOffersForListing(listingId: string): Promise<Offer[]> {
    const data = await apiClient<OffersResponse>(`/offers/listing/${listingId}`, {
        method: 'GET',
        cache: 'no-store',
    })
    return data.data
}

/**
 * Seller: Accept or reject an offer
 */
export async function respondToOffer(
    offerId: string,
    status: 'ACCEPTED' | 'REJECTED' | 'COUNTERED',
    counterAmount?: number,
): Promise<Offer> {
    const data = await apiClient<{ data: Offer }>(`/offers/${offerId}/respond`, {
        method: 'PATCH',
        body: JSON.stringify({ status, counterAmount }),
    })
    return data.data
}

export async function withdrawOffer(offerId: string): Promise<Offer> {
    const data = await apiClient<{ data: Offer }>(`/offers/${offerId}/withdraw`, {
        method: 'PATCH',
    })
    return data.data
}

export async function respondToCounterOffer(offerId: string, status: 'ACCEPTED' | 'REJECTED' | 'COUNTERED', counterAmount?: number): Promise<Offer> {
    const data = await apiClient<{ data: Offer }>(`/offers/${offerId}/respond-counter`, {
        method: 'PATCH',
        body: JSON.stringify({ status, counterAmount }),
    })
    return data.data
}

/**
 * Seller: Get total count of pending offers across all their listings.
 * Used to drive the pulsating badge on the Offers sidebar tab.
 */
export async function getPendingOffersCount(): Promise<number> {
    try {
        const data = await apiClient<{ data: { count: number } }>('/offers/pending-count', {
            method: 'GET',
            cache: 'no-store',
        })
        return data.data?.count ?? 0
    } catch {
        return 0
    }
}

export async function getBuyerActionCount(): Promise<number> {
    try {
        const data = await apiClient<{ data: { count: number } }>('/offers/buyer-action-count', {
            method: 'GET',
            cache: 'no-store',
        })
        return data.data?.count ?? 0
    } catch {
        return 0
    }
}

/**
 * Payments: Create HPI Checkout Session
 */
export async function createHpiCheckoutSession(vrm: string, listingId: string, requestScope?: ApiRequestScope): Promise<{ url: string }> {
    const data = await apiClient<{ data: { url: string } }>('/payments/hpi-checkout', {
        method: 'POST',
        body: JSON.stringify({ vrm, listingId }),
    }, requestScope)
    return data.data
}

/**
 * Payments: Create Listing Checkout Session
 */
export async function createListingCheckoutSession(listingId: string, badgeTier: string, requestScope?: ApiRequestScope): Promise<{ url: string }> {
    const data = await apiClient<{ data: { url: string } }>('/payments/listing-checkout', {
        method: 'POST',
        body: JSON.stringify({ listingId, badgeTier }),
    }, requestScope)
    return data.data
}

/**
 * Submit a DRAFT (or previously-REJECTED) listing for admin review after verifying payment.
 * Returns { activated: true } if already live (rare — idempotent re-call),
 * { activated: false, pendingReview: true } once submitted and awaiting an admin decision, or
 * { activated: false, requiresPayment: true } if the listing fee hasn't been paid yet, or
 * { activated: false, paymentConfirmationPending: true } while Stripe verification is unresolved.
 */
export async function publishListing(listingId: string, requestScope?: ApiRequestScope): Promise<{ activated: boolean; requiresPayment?: boolean; pendingReview?: boolean; paymentConfirmationPending?: boolean }> {
    await captureApprovedAuctionAttribution(listingId, requestScope)
    const data = await apiClient<{ data: { activated: boolean; requiresPayment?: boolean; pendingReview?: boolean; paymentConfirmationPending?: boolean } }>(`/listings/${listingId}/publish`, {
        method: 'POST',
    }, requestScope)
    return data.data
}

/**
 * Damage Analysis: Save detected damage records
 */
export async function saveDamageRecords(listingId: string, detections: any[], context?: DamageSaveContext): Promise<{ success: boolean }> {
    return apiClient<{ success: boolean }>(`/damage/${listingId}/save`, {
        method: 'POST',
        body: JSON.stringify(buildDamageSavePayload(detections, context)),
    })
}

/**
 * Damage Analysis: Get damage records for a listing
 */
export async function getAuctionDamageRecords(auctionId: string): Promise<any[]> {
    const result = await apiClient<{ success: boolean; data: any[] }>(`/auctions/${auctionId}/damage`, { method: "GET" });
    if (!result?.success || !Array.isArray(result.data)) throw new Error("Invalid auction damage response");
    return result.data;
}

export async function getDamageRecords(listingId: string): Promise<any[]> {
    const data = await apiClient<{ success: boolean; data: any[] }>(`/damage/${listingId}`, {
        method: 'GET',
        cache: 'no-store',
    })
    if (!data?.success || !Array.isArray(data.data)) throw new Error('Invalid listing damage response')
    return data.data
}

// ─── Auction → Retail conversion ─────────────────────────────────────────────

export interface RetailConversionCandidate {
    listingId: string
    title: string
    listingStatus: string
    listingType: 'AUCTION' | 'CLASSIFIED'
    auctionId: string
    auctionStatus: 'SCHEDULED' | 'ACTIVE' | 'ENDED' | 'CANCELLED' | string
    hasActiveBids: boolean
    reserveMet: boolean
    canConvert: boolean
    blockedReason: string | null
    existingRetailListingId: string | null
    existingRetailSlug: string | null
}

export async function getRetailConversionCandidate(
    vrm: string,
    requestScope?: ApiRequestScope,
): Promise<{ candidate: RetailConversionCandidate | null }> {
    const data = await apiClient<{ data: { candidate: RetailConversionCandidate | null } }>(
        `/listings/retail-conversion-candidate?vrm=${encodeURIComponent(vrm)}`,
        { method: 'GET', cache: 'no-store' },
        requestScope,
    )
    return data.data
}

export async function convertAuctionToRetail(
    listingId: string,
    input: CreateListingRequest & { confirmAuctionCancellation: true },
    requestScope?: ApiRequestScope,
): Promise<{ listingId: string; slug: string; auctionCancelled: boolean; bidderCount: number }> {
    const data = await apiClient<{
        data: { listingId: string; slug: string; auctionCancelled: boolean; bidderCount: number }
    }>(`/listings/${listingId}/convert-to-retail`, {
        method: 'POST',
        body: JSON.stringify(withoutDamageCreateIntent(withValidMotHistory(input))),
    }, requestScope)
    return data.data
}

// ─── Dual-channel (auction + retail simultaneously) ───────────────────────────

export async function alsoListRetail(
    listingId: string,
    price: number,
    badgeTier: 'BASIC' | 'STANDARD' | 'PREMIUM',
    requestScope?: ApiRequestScope,
): Promise<{ linkedListingId: string }> {
    const data = await apiClient<{ data: { linkedListingId: string } }>(`/listings/${listingId}/also-list-retail`, {
        method: 'POST',
        body: JSON.stringify({ price, badgeTier }),
    }, requestScope)
    return data.data
}

export async function alsoAuction(
    listingId: string,
    dto: { startTime: string; reservePrice: number; startingBid?: number; minIncrement?: number; buyItNowPrice?: number },
): Promise<{ linkedListingId: string; auctionId: string }> {
    const data = await apiClient<{ data: { linkedListingId: string; auctionId: string } }>(`/listings/${listingId}/also-auction`, {
        method: 'POST',
        body: JSON.stringify(dto),
    })
    return data.data
}

export async function createListingCheckout(
    listingId: string,
    badgeTier: 'BASIC' | 'STANDARD' | 'PREMIUM',
    requestScope?: ApiRequestScope,
): Promise<{ url: string }> {
    const data = await apiClient<{ data: { url: string } }>(`/payments/listing-checkout`, {
        method: 'POST',
        body: JSON.stringify({ listingId, badgeTier }),
    }, requestScope)
    return data.data
}

// ─── Stripe Connect ──────────────────────────────────────────────────────────

export interface StripeConnectStatus {
    connected: boolean
    onboardingComplete: boolean
    accountId?: string
    chargesEnabled?: boolean
    payoutsEnabled?: boolean
}

export async function startStripeConnectOnboarding(returnUrl: string, refreshUrl: string): Promise<{ url: string }> {
    const res = await apiClient<{ data: { url: string } }>('/users/stripe-connect/onboard', {
        method: 'POST',
        body: JSON.stringify({ returnUrl, refreshUrl }),
    })
    return res.data
}

export async function getStripeConnectStatus(): Promise<StripeConnectStatus> {
    const res = await apiClient<{ data: StripeConnectStatus }>('/users/stripe-connect/status')
    return res.data
}

export interface BankDetails {
    bankAccountName: string
    bankSortCode: string
    bankAccountNumber: string
    payoutPreference: string
}

export async function updateBankDetails(data: Partial<BankDetails>): Promise<BankDetails> {
    const res = await apiClient<{ data: BankDetails }>('/users/me/bank-details', {
        method: 'PATCH',
        body: JSON.stringify(data),
    })
    return res.data
}

// ─── Listing Import ──────────────────────────────────────────────────────────

export interface ScrapedListingPreview {
    platform: 'AUTOTRADER' | 'CARGURUS' | 'CARWOW'
    originalUrl: string
    title: string
    price?: number
    make?: string
    model?: string
    year?: number
    mileage?: number
    fuelType?: string
    transmission?: string
    color?: string
    bodyType?: string
    doors?: number
    engineSize?: number
    bhp?: number
    description?: string
    images: string[]
    location?: string
    vrm?: string
    vin?: string
}

export async function previewImport(url: string, requestScope?: ApiRequestScope): Promise<ScrapedListingPreview> {
    const res = await apiClient<{ data: ScrapedListingPreview }>('/listings/preview-import', {
        method: 'POST',
        body: JSON.stringify({ url }),
    }, requestScope)
    return res.data
}

export async function importFromUrl(params: {
    url: string
    price: number
    vrm: string
    title?: string
    badgeTier?: string
    damageModelIntent?: DamageModelIntent
    vehicleType?: VehicleTypeValue
    bodyType?: BodyTypeValue
}, requestScope?: ApiRequestScope): Promise<Listing & { reusedExistingDraft?: boolean }> {
    const res = await apiClient<{ data: Listing & { reusedExistingDraft?: boolean } }>('/listings/import-from-url', {
        method: 'POST',
        body: JSON.stringify(params),
    }, requestScope)
    return res.data
}

/**
 * Buyer completes an accepted retail purchase (either party may complete the
 * sale). Recorded at the accepted offer price; the seller is notified.
 */
export async function completePurchaseAsBuyer(listingId: string): Promise<void> {
    await apiClient(`/listings/${encodeURIComponent(listingId)}/complete-purchase`, { method: 'POST' })
}

/** Add live inventory options without losing the offline manufacturer catalogue. */
export async function getVehicleSearchOptions(): Promise<VehicleSearchOption[]> {
    try {
        const res = await apiClient<{ data?: VehicleSearchOption[] }>('/listings/facets/search-options');
        return Array.isArray(res?.data) ? res.data.filter(row => typeof row.make === 'string') : [];
    } catch { return []; }
}
