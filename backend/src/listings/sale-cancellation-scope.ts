import { Prisma } from '@prisma/client';

/** A cancelled, deleted Sale must not prevent a later genuine sale of the same listing. */
export function currentSaleCancellationWhere(
    sale: { id: string; listingId: string; createdAt: Date }, auctionId?: string,
): Prisma.SaleCancellationRequestWhereInput {
    return {
        ...(auctionId ? { OR: [{ listingId: sale.listingId }, { auctionId }] } : { listingId: sale.listingId }),
        AND: [{ OR: [
            // A pending listing dispute is unresolved even if it carries an older sale reference.
            { status: { in: ['PENDING_COUNTERPARTY', 'PENDING_ADMIN'] } },
            { saleId: sale.id, status: 'APPROVED' },
            // Legacy rows without a sale reference are ambiguous unless resolution predates this sale.
            { saleId: null, status: 'APPROVED', OR: [
                { resolvedAt: null },
                { resolvedAt: { gte: sale.createdAt } },
            ] },
        ] }],
    };
}
