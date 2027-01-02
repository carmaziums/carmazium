import type { DamageModelProvenance, DamageVehicleType } from '../lib/damageModelContract';

// Carmazium – Shared listing types & formatting helpers
//
// NOTE: This file used to also export hardcoded mock arrays (LISTINGS,
// AUCTION_LISTINGS, CATEGORIES) seeded with fake demo cars. They were never
// imported anywhere — every screen now sources real data from the backend
// (see lib/listingsApi.ts, lib/auctionApi.ts) — so the dead mock data was
// removed during the pre-launch dummy-data audit. Only the shared types and
// formatting helpers (still used across the app) remain here.

export type FuelType = 'Petrol' | 'Diesel' | 'Electric' | 'Hybrid' | 'Plug-in Hybrid' | 'Not specified';
export type Transmission = 'Automatic' | 'Manual' | 'Semi-Automatic' | 'CVT' | 'Not specified';
export type Category = 'Sports' | 'SUV' | 'Saloon' | 'Convertible' | 'Supercar' | 'Estate' | 'Hatchback' | 'Crossover' | 'MPV' | 'Van' | 'Caravan' | 'Campervan' | 'Motorhome' | 'Pickup' | 'Motorcycle' | 'HGV' | 'Not specified';
export type Condition = 'New' | 'Used' | 'Certified Pre-Owned';

export interface OfficialVehicleData {
  dvla?: {
    monthOfFirstDvlaRegistration?: string;
    artEndDate?: string;
    revenueWeight?: number;
    realDrivingEmissions?: string;
    automatedVehicle?: boolean;
    rawFuelType?: string;
    rawEuroStatus?: string;
    manufactureDate?: string;
  };
  mot?: {
    registrationDate?: string;
    manufactureDate?: string;
    secondaryColour?: string;
    lastMotTestDate?: string;
    motTestDueDate?: string;
    primaryColour?: string;
    dataSource?: string;
  };
}

export interface NativeMotTest {
  completedDate: string;
  testResult: 'PASSED' | 'FAILED' | string;
  expiryDate?: string;
  odometerValue?: string;
  odometerUnit?: string;
  odometerResultType?: string;
  motTestNumber?: string;
  defects?: Array<{ text: string; type: string; dangerous?: boolean }>;
}

export interface CarListing extends DamageModelProvenance {
  vehicleType?: DamageVehicleType | null;
  id: string;
  title?: string;
  make: string;
  model: string;
  variant: string;
  year: number;
  price: number;
  mileage: number;
  fuelType: FuelType;
  transmission: Transmission;
  category: Category;
  condition: Condition;
  colour: string;
  bhp: number;
  zeroToSixty: number;
  topSpeed: number;
  // Present on ApiListing/the backend response but previously dropped by the
  // mapper — Search/Compare/VehicleDetail couldn't show or filter on these
  // as a result (mobile-audit.md finding).
  engineSize?: number | null;
  doors?: number | null;
  seats?: number | null;
  co2Emissions?: number | null;
  // Performance fields — real columns on ApiListing/the backend response,
  // same class of "typed but dropped by the mapper" gap as the ones above
  // (mobile-audit.md M2 finding: VehicleDetailScreen's spec grid never had
  // these to show, not because the data doesn't exist).
  torqueNm?: number | null;
  combinedMpg?: number | null;
  extraUrbanMpg?: number | null;
  location: string;
  latitude?: number | null;
  longitude?: number | null;
  dealer: string;
  rating?: number;
  images: string[];
  isFeatured: boolean;
  isNew: boolean;
  isPremium?: boolean;
  monthlyPayment?: string;
  description?: string;
  features?: string[];
  /**
   * Richer seller detail. `seller` stayed `{ id }` for a long time, which is
   * why the vehicle page could only ever show a name and a location — the
   * backend has been returning the dealer's description, website, logo, active
   * listing count and account age on every listing fetch, and all of it was
   * dropped at the mapper.
   */
  seller?: {
    financeOffered?: boolean;
    warrantyOffered?: boolean;
    id: string;
    profileImage?: string | null;
    memberSince?: string | null;
    isVerifiedDealer?: boolean;
    companyName?: string | null;
    description?: string | null;
    website?: string | null;
    businessAddress?: string | null;
    activeListings?: number | null;
    /** Weighted composite, not a star average — label it accordingly. */
    reliabilityScore?: number | null;
    /** Percentage (0-100) of enquiries answered within 48h. */
    responseRate?: number | null;
    /** Up to 5 most recent seller reviews, already returned with the listing. */
    reviews?: {
      id: string;
      rating: number;
      comment: string | null;
      createdAt: string;
      reviewerName: string;
      reviewerImage: string | null;
    }[];
  };
  isDepartedSale?: boolean;
  // Auto-computed server-side from DamageRecord count on every damage save —
  // never seller-set, no mobile picker exists or should exist for this.
  exteriorGrade?: number | null;
  /**
   * Registration mark. Web shows this free on the vehicle page; mobile only
   * ever surfaced it after a £9.99 HPI purchase because it was never a typed
   * field — it was reachable only via `as any`.
   */
  vrm?: string | null;
  /**
   * ULEZ compliance and Euro emissions standard. Both are real backend columns
   * and were already declared on `ApiListing`, but the mapper never assigned
   * them because `CarListing` had nowhere to put them — so they were silently
   * dropped on every listing. For a UK marketplace ULEZ status is a buying
   * decision, not a detail.
   */
  ulezCompliant?: boolean | null;
  euroStandard?: string | null;
  /**
   * The raw backend enums, preserved alongside the lossy display buckets.
   * `category` collapses a 13-value bodyType into 6, and `condition` collapses
   * a 6-value enum (which includes CAT_S / CAT_N write-off categories) into 2 —
   * detail a buyer needs and mobile was throwing away.
   */
  bodyTypeRaw?: string | null;
  fuelTypeRaw?: string | null;
  transmissionRaw?: string | null;
  conditionRaw?: string | null;
  /** True when the vehicle itself is an import (separate from a listing imported from another marketplace). */
  isImported?: boolean | null;
  importedFromUrl?: string | null;
  importedSource?: string | null;
  linkedListingId?: string | null;
  linkedListing?: {
    id: string;
    type: string;
    auction?: {
    id: string; status: string; endTime: string;
    startingBid?: number | string | null;
    currentBid?: number | string | null;
    hasBids?: boolean;
    reserveMet?: boolean;
    buyItNowPrice?: number | string | null;
  } | null;
  } | null;
  deliveryAvailable?: boolean;
  deliveryMaxMiles?: number | null;
  deliveryPricePerMile?: number | null;
  bannerLabel?: string | null;
  videoUrls?: string[] | null;
  badgeTier?: 'FREE' | 'BASIC' | 'STANDARD' | 'PREMIUM' | null;
  // Real DVLA / seller-declared history fields (see mobile-audit.md W1) — null/undefined means
  // "not disclosed", never assume a positive value as a fallback.
  motHistory?: NativeMotTest[] | null;
  officialVehicleData?: OfficialVehicleData | null;
  firstUsedDate?: string | null;
  dateOfLastV5CIssued?: string | null;
  markedForExport?: boolean | null;
  numberOfKeys?: number | null;
  driveType?: string | null;
  motStatus?: string | null;
  motExpiry?: string | null;
  taxStatus?: string | null;
  taxDueDate?: string | null;
  owners?: number | null;
  serviceHistory?: string | null;
  mechanicalIssues?: string | null;
  electricalIssues?: string | null;
  writeOffCategory?: string | null;
  stolenRecovered?: boolean | null;
  hasOutstandingFinance?: boolean | null;
  wheelplan?: string | null;
  typeApproval?: string | null;
  monthOfFirstRegistration?: string | null;
  /** 'CLASSIFIED' | 'AUCTION'. Present on every listing response; used to route
   *  an auction result to the auction screen rather than retail detail (BUY-017). */
  listingType?: string | null;
  /** The listing's own auction, when it has one — not to be confused with
   *  `linkedListing.auction`, which is the *other* half of a retail/auction pair. */
  auction?: {
    id: string; status: string; endTime: string;
    startingBid?: number | string | null;
    currentBid?: number | string | null;
    hasBids?: boolean;
    reserveMet?: boolean;
    buyItNowPrice?: number | string | null;
  } | null;
  isSellerVerified?: boolean;
  totalSales?: number | null;
  viewCount?: number;
  status?: string;
}

export interface AuctionListing extends CarListing {
  auctionId: string;
  currentBid: number;
  startingBid: number;
  totalBids: number;
  endsAt: Date;
  isLive: boolean;
  viewers: number;
  // reserve/reserveMet are kept for internal gating only (e.g. hiding the Buy
  // It Now card once reserve is met) — never render their value directly to
  // a buyer. Buyer-facing UI shows buyItNowPrice instead. See Ground Rules:
  // "Reserve Price" is hidden from all buyer-facing UI.
  reserve: number;
  reserveMet: boolean;
  buyItNowPrice?: number | null;
}

export const formatPrice = (price: number | string): string => {
  const value = typeof price === "number" || (typeof price === "string" && price.trim()) ? Number(price) : NaN;
  return Number.isFinite(value) ? `£${value.toLocaleString("en-GB")}` : "Price unavailable";
};

export const formatMileage = (miles: number): string =>
  `${miles.toLocaleString('en-GB')} mi`;


/** Auction cards must not display the separate retail/valuation listing price. */
export function getNativeListingPrice(listing: Pick<CarListing, 'price' | 'listingType' | 'auction'>): {
  amount: string; label: string; reserveLabel: string | null; buyItNowLabel: string | null;
} {
  if (listing.listingType !== 'AUCTION') {
    return { amount: formatPrice(listing.price), label: 'Retail asking price', reserveLabel: null, buyItNowLabel: null };
  }
  const auction = listing.auction;
  const raw = auction?.hasBids ? auction?.currentBid : auction?.startingBid;
  const value = raw == null ? NaN : Number(raw);
  const buyNow = auction?.buyItNowPrice == null ? NaN : Number(auction.buyItNowPrice);
  return {
    amount: Number.isFinite(value) && value > 0 ? formatPrice(value) : 'View auction',
    label: auction?.hasBids ? 'Current bid' : 'Starting bid',
    reserveLabel: Number.isFinite(value) && value > 0 && auction?.reserveMet != null
      ? (auction.reserveMet ? 'Reserve met' : 'Reserve not met') : null,
    buyItNowLabel: auction?.status === 'ACTIVE' && Number.isFinite(buyNow) && buyNow > 0
      ? 'Buy It Now ' + formatPrice(buyNow) : null,
  };
}
