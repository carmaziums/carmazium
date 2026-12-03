import type { Auction } from './auctionApi';
import type { Listing } from './listingApi';

export function eligibleAuctionListings(listings: Listing[], auctions: Auction[]): Listing[] {
    return listings.filter(listing => {
        if (['SOLD', 'OFFER_ACCEPTED', 'WITHDRAWN'].includes(listing.status)) return false;
        const previous = auctions.find(auction => auction.listingId === listing.id);
        if (previous && ['SCHEDULED', 'ACTIVE'].includes(previous.status)) return false;
        if (previous?.winnerId) return false;
        const pending = previous?.provisionalOfferBidId && !previous.provisionalExpiredAt
            && previous.provisionalOfferedAt
            && Date.parse(previous.provisionalOfferedAt) + 72 * 60 * 60 * 1000 > Date.now();
        if (pending) return false;
        if (listing.type === 'CLASSIFIED' && listing.status === 'ACTIVE' && !listing.linkedListingId) return true;
        if (previous && ['ENDED', 'CANCELLED'].includes(previous.status)) {
            return listing.type === 'AUCTION' || (listing.type === 'CLASSIFIED' && listing.status === 'DRAFT');
        }
        return listing.type === 'AUCTION' && ['ACTIVE', 'DRAFT', 'PENDING_REVIEW'].includes(listing.status);
    });
}
