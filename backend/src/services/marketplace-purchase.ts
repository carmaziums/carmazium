import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma, ServiceType } from '@prisma/client';

export type MarketplacePurchaseSource = { sourceAuctionId?: string; sourceOfferId?: string };
const uuid = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);
export function purchaseSource(input: Record<string, unknown>): MarketplacePurchaseSource {
    const { sourceAuctionId, sourceOfferId } = input;
    if ((sourceAuctionId !== undefined && !uuid(sourceAuctionId)) || (sourceOfferId !== undefined && !uuid(sourceOfferId)) || (sourceAuctionId && sourceOfferId))
        throw new BadRequestException('Choose one valid purchase source.');
    return { ...(sourceAuctionId ? { sourceAuctionId: sourceAuctionId as string } : {}), ...(sourceOfferId ? { sourceOfferId: sourceOfferId as string } : {}) };
}
export const hasPurchaseSource = (source: MarketplacePurchaseSource) => !!(source.sourceAuctionId || source.sourceOfferId);
export const samePurchaseSource = (job: { sourceAuctionId: string | null; sourceOfferId: string | null }, source: MarketplacePurchaseSource) =>
    (job.sourceAuctionId ?? null) === (source.sourceAuctionId ?? null) && (job.sourceOfferId ?? null) === (source.sourceOfferId ?? null);

/** The customer must be the canonical purchasing account. Never copy business
 * ownership from a query parameter or give staff a personal copy of its job. */
export async function resolveMarketplacePurchase(db: Pick<Prisma.TransactionClient, 'auction' | 'offer'>,
    customerId: string, serviceType: ServiceType, source: MarketplacePurchaseSource, listingId?: string | null) {
    const include = { listing: { include: { vehicle: true, sale: { select: { buyerId: true } } } } } as const;
    let listing;
    if (source.sourceAuctionId) {
        const auction = await db.auction.findUnique({ where: { id: source.sourceAuctionId }, include });
        if (!auction) throw new NotFoundException('Purchase not found.');
        if (auction.winnerId !== customerId) throw new ForbiddenException('Arrange this service from the purchasing account. Delegated purchase bookings are not available.');
        if (auction.deletedAt || auction.status !== 'ENDED' || auction.listing.deletedAt || auction.listing.status !== 'SOLD' || auction.buyerRefusedAt)
            throw new ConflictException('This auction purchase is no longer eligible for a service booking.');
        if (!auction.buyerFeePaid) throw new ConflictException('Complete the auction buyer-fee checks before arranging this service.');
        if (!auction.listing.sale || auction.listing.sale.buyerId !== customerId) throw new ForbiddenException('The sale does not belong to the purchasing account.');
        if (serviceType === 'INSPECTION' && auction.sellerBonusReleased) throw new ConflictException('Approved handover has closed the purchase-linked inspection window.');
        listing = auction.listing;
    } else if (source.sourceOfferId) {
        if (serviceType !== 'DELIVERY') throw new BadRequestException('Retail purchase links support transport services only.');
        const offer = await db.offer.findUnique({ where: { id: source.sourceOfferId }, include });
        if (!offer) throw new NotFoundException('Purchase not found.');
        if (offer.buyerId !== customerId) throw new ForbiddenException('This purchase belongs to another account.');
        if (offer.status !== 'ACCEPTED' || offer.listing.deletedAt || !['OFFER_ACCEPTED', 'SOLD'].includes(offer.listing.status))
            throw new ConflictException('This retail purchase is no longer eligible for transport.');
        if (offer.listing.sale && offer.listing.sale.buyerId !== customerId) throw new ForbiddenException('The vehicle was sold to another buyer.');
        listing = offer.listing;
    } else throw new BadRequestException('Choose a purchase source.');
    if (listingId && listing.id !== listingId) throw new ConflictException('The selected vehicle does not match this purchase.');
    return { ...source, listingId: listing.id,
        vehicleRegistration: (listing.vehicle?.registration ?? listing.vrm ?? '').toUpperCase().replace(/\s+/g, ''),
        vehicleDetails: listing.title.slice(0, 120) };
}

/** Recheck a persisted purchase-linked job without trusting client vehicle data.
 * Historical standalone jobs have no purchase source and keep their lifecycle. */
export async function assertMarketplaceJobPurchase(
    db: Pick<Prisma.TransactionClient, 'auction' | 'offer' | 'serviceJobVehicle'>,
    job: { id: string; customerId: string; serviceType: ServiceType; sourceAuctionId?: string | null; sourceOfferId?: string | null },
) {
    const source = { ...(job.sourceAuctionId ? { sourceAuctionId: job.sourceAuctionId } : {}),
        ...(job.sourceOfferId ? { sourceOfferId: job.sourceOfferId } : {}) };
    if (!hasPurchaseSource(source)) return;
    if (source.sourceAuctionId && source.sourceOfferId) throw new ConflictException('The booking purchase requires review.');
    const vehicles = await db.serviceJobVehicle.findMany({ where: { jobId: job.id }, select: { listingId: true }, take: 2 });
    if (vehicles.length !== 1 || !vehicles[0].listingId) throw new ConflictException('The booking purchase requires review.');
    await resolveMarketplacePurchase(db, job.customerId, job.serviceType, source, vehicles[0].listingId);
}

export async function activePurchaseJob(db: Pick<Prisma.TransactionClient, 'serviceJob'>, customerId: string,
    serviceType: ServiceType, source: MarketplacePurchaseSource) {
    return db.serviceJob.findFirst({ where: { customerId, serviceType, ...source,
        status: { notIn: ['CANCELLED', 'EXPIRED'] } }, select: { id: true } });
}
