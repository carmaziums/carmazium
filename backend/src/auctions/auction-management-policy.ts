type ManageableAuction = {
    status: string;
    winnerId?: string | null;
    sellerBonusReleased?: boolean;
    provisionalOfferBidId?: string | null;
    provisionalOfferedAt?: Date | string | null;
    provisionalExpiredAt?: Date | string | null;
    listing?: { status?: string; type?: string; deletedAt?: Date | string | null } | null;
};

export function auctionManagementPolicy(auction: ManageableAuction, canManage = true, now = Date.now()) {
    const historical = ['ENDED', 'CANCELLED'].includes(auction.status);
    const pendingOffer = !!auction.provisionalOfferBidId && !auction.provisionalExpiredAt
        && !!auction.provisionalOfferedAt
        && new Date(auction.provisionalOfferedAt).getTime() + 72 * 60 * 60 * 1000 > now;
    const committed = !!auction.winnerId || ['SOLD', 'OFFER_ACCEPTED'].includes(auction.listing?.status || '');
    const vehicleAvailable = !!auction.listing && !auction.listing.deletedAt;
    const unsold = historical && !committed && !pendingOffer;
    const canEditVehicle = canManage && vehicleAvailable && !committed && !pendingOffer
        && (auction.status === 'SCHEDULED' || historical);
    const canRelist = canManage && vehicleAvailable && unsold
        && (auction.listing?.type === 'AUCTION'
            || (auction.listing?.type === 'CLASSIFIED' && auction.listing?.status === 'DRAFT'));
    return {
        canEditVehicle,
        canEditAuction: canManage && auction.status === 'SCHEDULED',
        canRelist,
        canArchive: canManage && historical && !pendingOffer && (!auction.winnerId || !!auction.sellerBonusReleased),
        // Existing vehicle management handles deletion; auction history is preserved.
        relistReason: canRelist ? null : !vehicleAvailable
            ? 'This auction copy has been retired. Use your remaining vehicle listing in My cars or Stock to create another auction.'
            : committed ? 'This vehicle has a sale or handover record. Complete that process before considering another sale.'
            : pendingOffer ? 'Respond to the provisional offer before relisting or archiving.'
            : !historical ? 'This auction is still scheduled or live.'
            : 'Use the vehicle listing to prepare its next auction.',
    };
}
