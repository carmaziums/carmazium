import { collectHistory } from "./completeHistory";
import { apiClient } from './apiClient';
import type { OfficialVehicleData } from './dvlaApi';
import type { DamageModelProvenance } from './damageModelContract';

const API = '';

// ─── Types ────────────────────────────────────────────────────────────────────

export type AuctionStatus = 'SCHEDULED' | 'ACTIVE' | 'ENDED' | 'CANCELLED';

export interface AuctionBid {
    id: string;
    amount: string | number;
    bidderId: string;
    bidder?: { id: string; firstName: string | null; lastName: string | null };
    timestamp: string;
    createdAt: string;
}

export interface AuctionSeller {
    id: string;
    firstName: string | null;
    lastName: string | null;
    // Real values are only present once this viewer has won this specific
    // auction AND paid the buyer fee — everyone else gets null + the
    // *Available flag so the frontend can render a locked/blurred placeholder
    // instead of silently hiding the field.
    phone?: string | null;
    phoneAvailable?: boolean;
    email?: string | null;
    emailAvailable?: boolean;
    dealerProfile?: {
            financeOffered?: boolean
            warrantyOffered?: boolean
        companyName: string;
        logo: string | null;
        businessAddress?: string | null;
        businessAddressAvailable?: boolean;
        website?: string | null;
        websiteAvailable?: boolean;
        phone?: string | null;
        phoneAvailable?: boolean;
    } | null;
}

export interface AuctionListing extends DamageModelProvenance {
    id: string;
    title: string;
    slug: string;
    images: string[];
    make: string | null;
    model: string | null;
    year: number | null;
    mileage: number | null;
    price: number | null;
    description: string | null;
    // Specs
    fuelType: string | null;
    transmission: string | null;
    bodyType: string | null;
    color: string | null;
    doors: number | null;
    seats: number | null;
    engineSize: number | null;
    bhp: number | null;
    // Compliance
    condition: string | null;
    ulezCompliant: boolean | null;
    euroStandard: string | null;
    co2Emissions: number | null;
    // Exterior grade (1 best → 5 worst) — Motorway-style
    exteriorGrade: number | null;
    owners: string | null;
    serviceHistory: string | null;
    // Additional non-sensitive listing details already stored on the vehicle.
    officialVehicleData?: OfficialVehicleData | null;
    notOwnerRelationship?: string | null;
    departedRelationship?: string | null;
    deliveryPricePerMile?: number | string | null;
    deliveryMaxMiles?: number | null;
    videoUrls?: string[] | null;
    variant?: string | null;
    driveType?: string | null;
    numberOfKeys?: number | null;
    stolenRecovered?: boolean | null;
    hasOutstandingFinance?: boolean | null;
    isLegalRegisteredKeeper?: boolean | null;
    firstUsedDate?: string | null;
    dateOfLastV5CIssued?: string | null;
    markedForExport?: boolean | null;
    typeApproval?: string | null;
    wheelplan?: string | null;
    torqueNm?: number | null;
    topSpeedMph?: number | null;
    zeroTo60Mph?: number | null;
    combinedMpg?: number | null;
    extraUrbanMpg?: number | null;
    motHistory?: Array<{
        completedDate?: string;
        testResult?: string;
        odometerValue?: string;
        odometerUnit?: string;
        expiryDate?: string;
        motTestNumber?: string;
        defects?: Array<unknown>;
    }> | null;
    mechanicalIssues?: string | null;
    electricalIssues?: string | null;
    // Only present if the seller purchased an HPI report
    hpiReport?: { status: 'PENDING' | 'COMPLETED'; isClear: boolean } | null;
    // Trust/promo — same fields the Buy Cars card reads
    badgeTier?: string | null;
    isFeatured?: boolean;
    deliveryAvailable?: boolean;
    isDepartedSale?: boolean | null;
    // Identity
    vrm: string | null;
    vin: string | null;
    writeOffCategory: string | null;
    // History
    motStatus: string | null;
    motExpiryDate: string | null;
    taxStatus: string | null;
    taxDueDate: string | null;
    monthOfFirstRegistration: string | null;
    // Features & location
    features: string[] | null;
    location: string | null;
    latitude?: number | null;
    longitude?: number | null;
    vehicleType?: 'CAR' | 'MOTORCYCLE' | 'HGV';
    isImported?: boolean;
    type: 'AUCTION' | 'CLASSIFIED';
    status: string;
    linkedListingId?: string | null;
    sellerId: string | null;
    seller?: AuctionSeller | null;
    bids?: AuctionBid[];
    _count?: { bids: number };
}

export interface Auction {
    sellerManagement?: { canEditVehicle: boolean; canEditAuction: boolean; canRelist: boolean; canArchive: boolean; archived: boolean; relistReason: string | null };
    id: string;
    listingId: string;
    status: AuctionStatus;
    startTime: string;
    endTime: string;
    reservePrice: string | number;
    startingBid: string | number;
    minIncrement: string | number;
    winnerId: string | null;
    winningBidAmount: string | number | null;
    provisionalOfferBidId?: string | null;
    provisionalOfferedAt?: string | null;
    provisionalExpiredBidId?: string | null;
    provisionalExpiredAt?: string | null;
    buyerFeePaid: boolean;
    /** Canonical backend deadline: 72h after wonAt, only while £125 fee is outstanding. */
    buyerFeeDeadlineAt?: string | null;
    sellerFundsConfirmedAt?: string | null;
    handoverRejectedAt?: string | null;
    handoverRejectionReason?: string | null;
    handoverProofUrl: string | null;
    handoverSubmittedAt: string | null;
    sellerBonusReleased: boolean;
    sellerBonusReleasedAt?: string | null;
    stripePayoutTransferId?: string | null;
    stripePayoutError?: string | null;
    stripeRefundError?: string | null;
    buyerRefusedAt?: string | null;
    buyerRefusedById?: string | null;
    buyerRefusalReason?: string | null;
    buyerRefusalInspectionJobId?: string | null;
    manualPayoutConfirmedAt?: string | null;
    createdAt: string;
    updatedAt: string;
    listing: AuctionListing;
    winner?: { id: string; firstName: string | null; lastName: string | null } | null;
    // Buy It Now fields
    buyItNowPrice?: number | null;
    buyItNowPendingBuyerId?: string | null;
    buyItNowPendingAt?: string | null;  // ISO string from API
    // Canonical deadline calculated by the backend: earlier of request+24h or
    // the auction end time. Clients must count down from this exact value.
    buyItNowResponseDeadline?: string | null;
    // Digest — seller-authored custom tags/batch labels and self-rating
    customTags?: string[];
    sellerSelfRating?: number | null;
}

export interface CreateAuctionRequest {
    listingId: string;
    startTime: string;       // ISO datetime — endTime is always startTime + 24h server-side
    reservePrice: number;
    startingBid?: number;    // legacy client field; server calculates 70% of Estimated Market Value
    minIncrement?: number;   // default 100
    buyItNowPrice?: number;  // optional; when set must be >= reservePrice
}

export interface UpdateAuctionRequest {
    startTime?: string;
    reservePrice?: number;
    startingBid?: number;
    minIncrement?: number;
    buyItNowPrice?: number | null; // null disables BIN; non-null must be >= resultant reserve
}

export interface BidBroadcastPayload {
    bidId: string;
    auctionId: string;
    listingId: string;
    amount: number;
    bidderInitials: string;
    bidderId: string;
    timestamp: string;
    newEndTime?: string;
    buyItNowCancelled?: boolean;
    buyItNowResponseDeadline?: string;
}

export interface AuctionEndPayload {
    auctionId: string;
    winnerId: string | null;
    winningBidAmount: number | null;
    reserveMet: boolean;
}

// ─── API Functions ────────────────────────────────────────────────────────────

export async function getActiveAuctions(): Promise<Auction[]> {
    const res = await apiClient<any>(`${API}/auctions/active`);
    if (Array.isArray(res)) return res;
    if (Array.isArray(res?.data)) return res.data;
    return [];
}

export async function getScheduledAuctions(): Promise<Auction[]> {
    const res = await apiClient<any>(`${API}/auctions/scheduled`);
    // findAllScheduled is paginated: StandardResponse wraps { data: [...], total }
    if (Array.isArray(res?.data?.data)) return res.data.data;
    if (Array.isArray(res?.data)) return res.data;
    if (Array.isArray(res)) return res;
    return [];
}

/** Load complete seller auction history, not just the default 20 records.
 * Pending seller decisions must never disappear from the dashboard when the
 * seller has listed more vehicles. The backend wraps {data,total} inside
 * StandardResponse. Fail visibly if pagination is incomplete or changes
 * during retrieval, rather than silently hiding actionable auctions.
 */
export async function getMyAuctions(): Promise<Auction[]> {
    const pageSize = 50;
    const maxPages = 200;
    const items = new Map<string, Auction>();
    let expectedTotal: number | null = null;

    for (let page = 1; page <= maxPages; page++) {
        const res = await apiClient<any>(`${API}/auctions/my/list?page=${page}&limit=${pageSize}`);
        // Compatibility with older unpaginated API mocks, which return the
        // entire array. Production always supplies a numeric total.
        if (page === 1 && Array.isArray(res)) return res;
        const payload = res?.data;
        if (page === 1 && Array.isArray(payload) && !Number.isInteger(res?.total)) {
            return payload;
        }
        if (!Array.isArray(payload?.data)) {
            throw new Error("Could not load your auction history. Please refresh.");
        }
        const total = Number(payload.total);
        if (!Number.isSafeInteger(total) || total < 0 || total > pageSize * maxPages) {
            throw new Error("Auction history is too large or invalid. Please contact CarMazium support.");
        }
        if (expectedTotal !== null && total !== expectedTotal) {
            throw new Error("Your auctions changed while loading. Refresh to see the latest decisions.");
        }
        expectedTotal = total;
        for (const auction of payload.data as Auction[]) {
            if (!auction?.id) throw new Error("Invalid auction history response.");
            items.set(auction.id, auction);
        }
        if (items.size === total) return [...items.values()];
        if (payload.data.length === 0) {
            throw new Error("Incomplete auction history. Please refresh.");
        }
    }
    throw new Error("Auction history exceeded the safe page limit. Please contact support.");
}

export async function getWonAuctions(page = 1, limit = 50): Promise<Auction[]> {
    const res = await apiClient<unknown>(`${API}/auctions/my/won?page=${page}&limit=${limit}`);
    // Backend wraps in StandardResponse ({data:{data,total}}); older test envs return the array directly.
    const r = res as { data?: { data?: Auction[] } | Auction[] } | Auction[];
    if (Array.isArray(r)) return r;
    if (r?.data && Array.isArray(r.data)) return r.data;
    if (r?.data && "data" in r.data && Array.isArray(r.data.data)) return r.data.data;
    throw new Error("Could not load your auction wins. Please refresh.");
}

export async function getAllWonAuctions(): Promise<Auction[]> {
    return collectHistory<Auction>(async (page, limit) => {
        const res = await apiClient<{ data: { data: Auction[]; total: number } }>(`${API}/auctions/my/won?page=${page}&limit=${limit}`);
        return res.data;
    });
}

// Single-auction lookup through the winner-gated list endpoint rather than the
// public findOne — that's the only query that includes the seller's phone/email
// (safe here because it's filtered to `winnerId = requesting user`).
export async function getWonAuctionById(id: string): Promise<Auction | null> {
    const res = await apiClient<{ data: Auction }>(`${API}/auctions/my/won/${encodeURIComponent(id)}`);
    return res.data;
}

export async function getAuction(id: string): Promise<Auction> {
    const res = await apiClient<{ data: Auction }>(`${API}/auctions/${id}`);
    return res.data;
}

export async function createAuction(dto: CreateAuctionRequest): Promise<Auction> {
    const res = await apiClient<{ data: Auction }>(`${API}/auctions`, {
        method: 'POST',
        body: JSON.stringify(dto),
    });
    return res.data;
}

export async function updateAuction(id: string, dto: UpdateAuctionRequest): Promise<Auction> {
    const res = await apiClient<{ data: Auction }>(`${API}/auctions/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(dto),
    });
    return res.data;
}

export async function cancelAuction(id: string): Promise<Auction> {
    const res = await apiClient<{ data: Auction }>(`${API}/auctions/${id}/cancel`, {
        method: 'PATCH',
    });
    return res.data;
}

export async function refuseAuctionAfterInspection(
    auctionId: string,
    reason?: string,
): Promise<{ refused: boolean; refundedAmount: number; inspectionJobId: string }> {
    const res = await apiClient<{ data: { refused: boolean; refundedAmount: number; inspectionJobId: string } }>(
        `${API}/auctions/${auctionId}/refuse-after-inspection`,
        {
            method: 'POST',
            body: JSON.stringify({ reason }),
        },
    );
    return res.data;
}
export async function closeAuctionEarly(id: string): Promise<void> {
    await apiClient<any>(`${API}/auctions/${id}/close`, { method: 'POST' });
}

export async function acceptBidEarly(auctionId: string, bidId: string): Promise<void> {
    await apiClient<any>(`${API}/auctions/${auctionId}/accept-bid`, {
        method: 'POST',
        body: JSON.stringify({ bidId }),
    });
}

export async function declineProvisionalOffer(auctionId: string): Promise<void> {
    await apiClient<any>(`${API}/auctions/${auctionId}/decline-provisional`, { method: 'POST' });
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

export function getCurrentBid(auction: Auction): number {
    const bids = auction.listing?.bids;
    if (bids && bids.length > 0) {
        return Number(bids[0].amount);
    }
    return Number(auction.startingBid);
}

export function getBidCount(auction: Auction): number {
    return auction.listing?._count?.bids ?? auction.listing?.bids?.length ?? 0;
}

export function isAntiSnipeActive(auction: Auction): boolean {
    if (auction.status !== 'ACTIVE') return false;
    const antiSnipeWindow = 3 * 60 * 1000;
    const remaining = new Date(auction.endTime).getTime() - Date.now();
    return remaining > 0 && remaining <= antiSnipeWindow;
}

// ─── Buy It Now & Cancel Bid API Functions ────────────────────────────────────

export interface BuyItNowRequestResult {
    triggered: boolean;
    created: boolean;
    pendingAt: string;
    responseDeadline: string;
}

export async function triggerBuyItNow(auctionId: string): Promise<BuyItNowRequestResult> {
    const res = await apiClient<{ data: BuyItNowRequestResult }>(
        `/auctions/${auctionId}/bin-trigger`,
        { method: 'POST' },
    );
    return res.data;
}

export async function confirmBuyItNow(auctionId: string): Promise<void> {
    await apiClient(`/auctions/${auctionId}/bin-confirm`, { method: 'POST' });
}

export async function declineBuyItNow(auctionId: string): Promise<void> {
    await apiClient(`/auctions/${auctionId}/bin-decline`, { method: 'POST' });
}

export async function cancelBid(bidId: string): Promise<void> {
    await apiClient(`/bids/${bidId}/cancel`, { method: 'PATCH' });
}

// ─── Digest — custom tags & self-rating ───────────────────────────────────────

export interface UpdateAuctionDigestRequest {
    customTags?: string[];
    sellerSelfRating?: number;
}

export async function updateAuctionDigest(auctionId: string, data: UpdateAuctionDigestRequest): Promise<Auction> {
    const res = await apiClient<{ data: Auction }>(`${API}/auctions/${auctionId}/digest`, {
        method: 'PATCH',
        body: JSON.stringify(data),
    });
    return res.data;
}

// Socket events consumed by live auction page (no API function needed — socket.on() directly):
// 'bin:pending' → { auctionId: string; buyerId: string; responseDeadline: string }
// 'bid:cancelled' → canonical post-cancellation bid position (leader/count/reserve state)
