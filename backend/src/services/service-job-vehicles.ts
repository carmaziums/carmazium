import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Prisma, ServiceType } from '@prisma/client';
import { CreateJobDto } from './dto';

/** Shared access rules for legacy requests and direct marketplace bookings. */
export async function prepareServiceJobVehicles(
    db: Pick<Prisma.TransactionClient, 'listing'>,
    customerId: string,
    serviceType: ServiceType,
    vehicles: CreateJobDto['vehicles'],
) {
        const listingIds = vehicles
            .map((vehicle) => vehicle.listingId)
            .filter((id): id is string => !!id);
        if (new Set(listingIds).size !== listingIds.length) {
            throw new BadRequestException('The same CarMazium listing cannot be linked twice to one service job.');
        }

        const listings = listingIds.length
            ? await db.listing.findMany({
                where: { id: { in: listingIds }, deletedAt: null },
                include: {
                    vehicle: true,
                    sale: { select: { buyerId: true } },
                    auction: { select: { winnerId: true } },
                    offers: {
                        where: { status: 'ACCEPTED' },
                        select: { buyerId: true },
                    },
                },
            })
            : [];
        if (listings.length !== listingIds.length) {
            throw new BadRequestException('One or more linked CarMazium listings are unavailable.');
        }

        const byId = new Map(listings.map((listing) => [listing.id, listing]));
        return vehicles.map((vehicle) => {
            if (!vehicle.listingId) {
                return {
                    registration: vehicle.registration?.toUpperCase().replace(/\s+/g, '') || null,
                    make: vehicle.make?.trim() || null,
                    model: vehicle.model?.trim() || null,
                    year: vehicle.year ?? null,
                    notes: vehicle.notes?.trim() || null,
                    listingId: null,
                };
            }

            const listing: any = byId.get(vehicle.listingId);
            const related =
                listing.sellerId === customerId
                || listing.sale?.buyerId === customerId
                || listing.auction?.winnerId === customerId
                || (listing.offers ?? []).some((offer: any) => offer.buyerId === customerId);

            if (serviceType === ServiceType.DELIVERY && !related) {
                throw new ForbiddenException(
                    'A manually linked Delivery vehicle must be a listing connected to your account. For an unrelated vehicle, post it without a listing link.',
                );
            }
            if (
                serviceType === ServiceType.INSPECTION
                && !related
                && String(listing.status) !== 'ACTIVE'
            ) {
                throw new ForbiddenException(
                    'An Inspection can link either an active public listing or a vehicle connected to your account.',
                );
            }

            return {
                registration: (
                    listing.vehicle?.registration
                    ?? listing.vrm
                    ?? vehicle.registration
                    ?? ''
                ).toUpperCase().replace(/\s+/g, '') || null,
                make: listing.vehicle?.make?.trim() || listing.make?.trim() || vehicle.make?.trim() || null,
                model: listing.vehicle?.model?.trim() || listing.model?.trim() || vehicle.model?.trim() || null,
                year: listing.vehicle?.year ?? listing.year ?? vehicle.year ?? null,
                notes: vehicle.notes?.trim() || null,
                listingId: listing.id,
            };
        });
}
