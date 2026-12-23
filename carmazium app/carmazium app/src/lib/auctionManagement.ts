import { apiClient } from './apiClient';

/** Capabilities returned for the authenticated seller and selected workspace. */
export type SellerAuctionManagement = {
  canEditVehicle: boolean;
  canEditAuction: boolean;
  canRelist: boolean;
  canArchive: boolean;
  archived: boolean;
  relistReason: string | null;
};

export type ManagedAuction = {
  id: string;
  listingId?: string;
  status?: string;
  winnerId?: string | null;
  provisionalOfferBidId?: string | null;
  provisionalOfferedAt?: string | null;
  provisionalExpiredAt?: string | null;
  sellerManagement?: SellerAuctionManagement;
};

export function auctionHistoryRows<T extends ManagedAuction>(items: T[], archived: boolean): T[] {
  return items.filter(item => (item.sellerManagement?.archived === true) === archived);
}

export function canUpdateAuctionArchive(policy: SellerAuctionManagement | undefined, canManage: boolean): boolean {
  return canManage && !!policy && (policy.canArchive || policy.archived);
}

type OwnedListing = { id: string; status?: string; type?: string; linkedListingId?: string | null };

/** Same eligibility as the website, using the complete current inventory. */
export function eligibleAuctionListings<T extends OwnedListing>(
  listings: T[], auctions: ManagedAuction[], now = Date.now(),
): T[] {
  return listings.filter(listing => {
    if (['SOLD', 'OFFER_ACCEPTED', 'WITHDRAWN'].includes(listing.status || '')) return false;
    const previous = auctions.find(auction => auction.listingId === listing.id);
    if (previous && ['SCHEDULED', 'ACTIVE'].includes(previous.status || '')) return false;
    if (previous?.winnerId) return false;
    const pending = previous?.provisionalOfferBidId && !previous.provisionalExpiredAt
      && previous.provisionalOfferedAt
      && Date.parse(previous.provisionalOfferedAt) + 72 * 60 * 60 * 1000 > now;
    if (pending) return false;
    if (listing.type === 'CLASSIFIED' && listing.status === 'ACTIVE' && !listing.linkedListingId) return true;
    if (previous && ['ENDED', 'CANCELLED'].includes(previous.status || '')) {
      return listing.type === 'AUCTION' || (listing.type === 'CLASSIFIED' && listing.status === 'DRAFT');
    }
    return listing.type === 'AUCTION' && ['ACTIVE', 'DRAFT', 'PENDING_REVIEW'].includes(listing.status || '');
  });
}

export function scheduledAuctionEdit(input: {
  reserve: string; increment: string; buyItNow: string; start: Date;
}, now = Date.now()) {
  const reservePrice = Number(input.reserve.trim());
  const minIncrement = Number(input.increment.trim());
  const buyItNowPrice = input.buyItNow.trim() ? Number(input.buyItNow.trim()) : null;
  if (!Number.isFinite(reservePrice) || reservePrice <= 0) throw new Error('Enter a positive reserve price.');
  if (!Number.isFinite(minIncrement) || minIncrement <= 0) throw new Error('Enter a positive bid increment.');
  if (!Number.isFinite(input.start.getTime()) || input.start.getTime() <= now) {
    throw new Error('Choose a future auction start date and time.');
  }
  if (buyItNowPrice !== null && (!Number.isFinite(buyItNowPrice) || buyItNowPrice < reservePrice)) {
    throw new Error('Buy It Now must be at least the reserve price, or leave it blank.');
  }
  return { reservePrice, minIncrement, buyItNowPrice, startTime: input.start.toISOString() };
}

export async function updateAuctionArchive(id: string, archived: boolean) {
  const result = await apiClient<{ success: boolean; data: { id: string; archived: boolean } }>(
    `/auctions/${encodeURIComponent(id)}/archive`,
    { method: 'PATCH', body: JSON.stringify({ archived }) },
  );
  if (result?.success !== true || result.data?.id !== id || result.data.archived !== archived) {
    throw new Error('Could not confirm the archive change. Refresh your auctions before retrying.');
  }
  return result.data;
}

export async function updateScheduledAuction(id: string, input: Parameters<typeof scheduledAuctionEdit>[0]) {
  const changes = scheduledAuctionEdit(input);
  const result = await apiClient<{ success: boolean; data: { id: string } }>(
    `/auctions/${encodeURIComponent(id)}`,
    { method: 'PATCH', body: JSON.stringify(changes) },
  );
  if (result?.success !== true || result.data?.id !== id) {
    throw new Error('Could not confirm the auction update. Refresh your auctions before retrying.');
  }
  return result.data;
}
