import { apiClient } from './apiClient';
import { CarListing } from '../data/listings';
import { mapTransmission, mapCategory } from './listingsApi';
import type { DamageModelProvenance, DamageVehicleType } from './damageModelContract';

/**
 * Grace period a declared auction winner has to pay the £125 buyer fee before
 * the win auto-reverts. Mirrors the backend's `BUYER_FEE_GRACE_MS`
 * (`backend/src/auctions/auctions.service.ts:23`), enforced hourly by
 * `revertUnpaidWins` (`:618-626`).
 *
 * Three different numbers used to be shown for this, none of them the real one:
 * `AuctionCompleteScreen` counted 24h from *mount*, `BuyerBidsScreen` computed
 * `endTime + 24h`, and the socket win path passed no deadline at all so the
 * mount-time fallback always won (AUC-022). A winner could be told they had
 * hours left when they had days.
 *
 * The backend exposes buyerFeeDeadlineAt derived from wonAt. Callers must
 * use that canonical value, not device time or the scheduled auction end.
 */
export const AUCTION_PAYMENT_GRACE_MS = 72 * 60 * 60 * 1000;

export interface AuctionBid {
  id: string;
  listingId: string;
  bidderId: string;
  amount: number;
  timestamp: string;
  createdAt: string;
  updatedAt: string;
  bidder: {
    id: string;
    firstName: string;
    lastName: string;
  };
}

export interface AuctionListingDetail extends DamageModelProvenance {
  vehicleType?: DamageVehicleType | null;
  videoUrls?: string[] | null;
  officialVehicleData?: import('../data/listings').OfficialVehicleData | null;
  motHistory?: import('../data/listings').NativeMotTest[] | null;
  vin?: string | null;
  vrm?: string | null;
  monthOfFirstRegistration?: string | null;
  firstUsedDate?: string | null;
  dateOfLastV5CIssued?: string | null;
  motStatus?: string | null;
  motExpiryDate?: string | null;
  taxStatus?: string | null;
  taxDueDate?: string | null;
  markedForExport?: boolean | null;
  wheelplan?: string | null;
  typeApproval?: string | null;
  co2Emissions?: number | null;
  numberOfKeys?: number | null;
  serviceHistory?: string | null;
  mechanicalIssues?: string | null;
  electricalIssues?: string | null;
  stolenRecovered?: boolean | null;
  hasOutstandingFinance?: boolean | null;
  isLegalRegisteredKeeper?: boolean | null;
  writeOffCategory?: string | null;
  notOwnerRelationship?: string | null;
  departedRelationship?: string | null;
  deliveryPricePerMile?: number | string | null;
  deliveryMaxMiles?: number | null;
  id: string;
  vehicleId?: string | null;
  sellerId?: string | null;
  type: 'AUCTION' | 'CLASSIFIED';
  status: 'DRAFT' | 'ACTIVE' | 'OFFER_ACCEPTED' | 'SOLD' | 'WITHDRAWN';
  title: string;
  description?: string | null;
  price: number;
  images: string[];
  slug: string;
  viewCount: number;
  make: string;
  model: string;
  year: number;
  mileage: number;
  fuelType: string;
  transmission: string;
  category?: string | null;
  bodyType?: string | null;
  condition?: string | null;
  colour?: string | null;
  // Card-parity fields (Buy Cars ↔ Auction card parity) — all real fields
  // already returned on the listing payload, just not previously typed here.
  deliveryAvailable?: boolean | null;
  isDepartedSale?: boolean | null;
  badgeTier?: 'FREE' | 'BASIC' | 'STANDARD' | 'PREMIUM' | null;
  isFeatured?: boolean | null;
  isImported?: boolean | null;
  // Auto-computed server-side from DamageRecord count — never seller-set.
  exteriorGrade?: number | null;
  bhp?: number | null;
  zeroToSixty?: number | null;
  topSpeed?: number | null;
  topSpeedMph?: number | null;
  torqueNm?: number | null;
  combinedMpg?: number | null;
  extraUrbanMpg?: number | null;
  engineSize?: number | null;
  doors?: number | null;
  seats?: number | null;
  location?: string | null;
  variant?: string | null;
  owners?: string | null;
  features?: string[] | any;
  seller?: {
    id: string;
    firstName: string;
    lastName: string;
    dealerProfile?: {
      financeOffered?: boolean;
      warrantyOffered?: boolean;
      companyName: string;
      logo?: string | null;
    } | null;
    sellerProfile?: {
      reliabilityScore: number;
    } | null;
  } | null;
  bids?: AuctionBid[];
  _count?: {
    bids: number;
  };
  linkedListingId?: string | null;
  linkedListing?: {
    id: string;
    type: string;
    auction?: { id: string; status: string; endTime: string } | null;
  } | null;
}

export interface AuctionDetail {
  id: string;
  listingId: string;
  startTime: string;
  endTime: string;
  reservePrice: number;
  startingBid: number;
  minIncrement: number;
  status: 'SCHEDULED' | 'ACTIVE' | 'ENDED' | 'CANCELLED';
  winnerId?: string | null;
  winningBidAmount?: number | null;
  provisionalOfferBidId?: string | null;
  provisionalOfferedAt?: string | null;
  buyItNowPrice?: number | null;
  buyItNowPendingBuyerId?: string | null;
  buyItNowPendingAt?: string | null;
  // Canonical backend deadline: earlier of request+24h or auction endTime.
  buyItNowResponseDeadline?: string | null;
  buyerFeePaid?: boolean;
  /** Backend-authoritative 72h deadline, absent for paid or grant-covered fees. */
  buyerFeeDeadlineAt?: string | null;
  handoverProofUrl?: string | null;
  handoverSubmittedAt?: string | null;
  sellerBonusReleased?: boolean;
  stripePayoutError?: string | null;
  buyerRefusedAt?: string | null;
  buyerRefusedById?: string | null;
  buyerRefusalReason?: string | null;
  buyerRefusalInspectionJobId?: string | null;
  createdAt: string;
  updatedAt: string;
  listing: AuctionListingDetail;
  winner?: {
    id: string;
    firstName: string;
    lastName: string;
  } | null;
  customTags?: string[] | null;
  sellerSelfRating?: number | null;
}

// Shared AuctionDetail → CarListing adapter, needed anywhere an auction is
// navigated to via LiveAuctionDetailed (route requires a full CarListing,
// not just an id) — was previously duplicated as a HomeScreen-local
// function; extracted here so NotificationsScreen's tap-through (F35) can
// reuse it too.
export function auctionToListingParam(a: AuctionDetail): CarListing & { auctionId: string } {
  const l = a.listing as any;
  return {
    id: l?.id ?? a.id,
    auctionId: a.id,
    listingType: 'AUCTION',
    auction: { id: a.id, status: a.status, endTime: a.endTime },
    make: l?.make ?? '',
    model: l?.model ?? '',
    variant: l?.variant ?? '',
    year: l?.year ?? new Date().getFullYear(),
    price: Number(l?.price ?? 0),
    mileage: l?.mileage ?? 0,
    fuelType: l?.fuelType ?? 'Petrol',
    transmission: mapTransmission(l?.transmission),
    category: mapCategory(l?.bodyType ?? l?.category),
      bodyTypeRaw: l?.bodyType ?? null,
    vehicleType: l?.vehicleType ?? null,
    damageSchemaVersion: l?.damageSchemaVersion ?? null,
    damageModelId: l?.damageModelId ?? null,
    condition: 'Used',
    colour: l?.colour ?? l?.color ?? '',
    bhp: l?.bhp ?? 0,
    zeroToSixty: l?.zeroToSixty ?? l?.zeroTo60Mph ?? 0,
    topSpeed: l?.topSpeed ?? l?.topSpeedMph ?? 0,
    location: l?.location ?? '',
    dealer: l?.seller?.dealerProfile?.companyName
      || `${l?.seller?.firstName || ''} ${l?.seller?.lastName || ''}`.trim()
      || 'Private Seller',
    images: l?.images ?? [],
    isFeatured: l?.isFeatured ?? false,
    isNew: false,
    isImported: l?.isImported ?? false,
    description: l?.description ?? '',
    features: Array.isArray(l?.features) ? l.features : [],
  } as any;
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

export async function getActiveAuctions(): Promise<AuctionDetail[]> {
  const res = await apiClient<{ success: boolean; data: AuctionDetail[] }>('/auctions/active');
  if (!res?.success || !Array.isArray(res.data)) {
    throw new Error('Could not load live auctions.');
  }
  return res.data;
}

export async function getScheduledAuctions(
  page = 1,
  limit = 20
): Promise<{ data: AuctionDetail[]; total: number }> {
  const res = await apiClient<{
    success: boolean;
    data: { data: AuctionDetail[]; total: number };
  }>(`/auctions/scheduled?page=${page}&limit=${limit}`);
  if (!res?.success || !Array.isArray(res.data?.data)) {
    throw new Error('Could not load upcoming auctions.');
  }
  return res.data;
}

/**
 * The public dealer upcoming-auction endpoint is paginated. The live screen
 * must not silently omit every scheduled lot beyond its default first page.
 * Preserve its verified-dealer server guard; do not fall back to retail data.
 */
export async function getAllScheduledAuctions(): Promise<AuctionDetail[]> {
  const pageSize = 50;
  const maxPages = 40;
  const found = new Map<string, AuctionDetail>();
  let expectedTotal: number | null = null;

  for (let page = 1; page <= maxPages; page++) {
    const response = await getScheduledAuctions(page, pageSize);
    if (!response || !Array.isArray(response.data)) {
      throw new Error('Could not load upcoming auctions.');
    }
    const total = Number(response.total);
    if (!Number.isSafeInteger(total) || total < 0 || total > maxPages * pageSize) {
      throw new Error('Upcoming-auction inventory is too large; please view the website.');
    }
    if (expectedTotal != null && expectedTotal !== total) {
      throw new Error('Upcoming auctions changed while loading. Refresh to try again.');
    }
    expectedTotal = total;
    for (const auction of response.data) {
      if (!auction?.id) throw new Error('Invalid auction returned by the server.');
      found.set(auction.id, auction);
    }
    if (found.size === total) return [...found.values()];
    if (response.data.length === 0) {
      throw new Error('Incomplete upcoming-auction results. Refresh to try again.');
    }
  }
  throw new Error('Could not load all upcoming auctions; please use the website.');
}

export async function getAuction(id: string): Promise<AuctionDetail> {
  const res = await apiClient<{ success: boolean; data: AuctionDetail }>(`/auctions/${id}`);
  return res.data;
}

export async function declineProvisionalOffer(auctionId: string): Promise<void> {
  await apiClient(`/auctions/${auctionId}/decline-provisional`, { method: 'POST' });
}

export async function refuseAuctionAfterInspection(
  auctionId: string,
  reason?: string,
): Promise<{ refused: boolean; refundedAmount: number; inspectionJobId: string }> {
  const res = await apiClient<{
    success: boolean;
    data: { refused: boolean; refundedAmount: number; inspectionJobId: string };
  }>(`/auctions/${auctionId}/refuse-after-inspection`, {
    method: 'POST',
    body: JSON.stringify({ reason }),
  });
  return res.data;
}

export async function placeBid(listingId: string, amount: number): Promise<any> {
  const res = await apiClient<{ success: boolean; data: any }>('/bids', {
    method: 'POST',
    body: JSON.stringify({ listingId, amount }),
  });
  return res.data;
}

// ─── Buy It Now ───────────────────────────────────────────────────────────────

export interface BuyItNowRequestResult {
  triggered: boolean;
  created: boolean;
  pendingAt: string;
  responseDeadline: string;
}

export async function triggerBuyItNow(auctionId: string): Promise<BuyItNowRequestResult> {
  const res = await apiClient<{ success: boolean; data: BuyItNowRequestResult }>(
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

// ─── Handover proof ──────────────────────────────────────────────────────────

/**
 * Submit handover proof.
 *
 * The file goes to the backend, which stores it in a PRIVATE bucket and issues
 * short-lived signed URLs on read. It used to be uploaded straight to the
 * public `listings` bucket, which left the proof — and in at least one live
 * case a signed handover document with both parties' names and addresses —
 * readable by anyone holding the URL.
 */
export async function submitHandoverProof(
  auctionId: string,
  file: { uri: string; name: string; type: string },
): Promise<void> {
  const body = new FormData();
  // React Native's FormData takes the {uri,name,type} shape rather than a Blob.
  body.append('file', file as any);
  await apiClient(`/auctions/${auctionId}/handover-proof/document`, {
    method: 'POST',
    body,
  });
}
