import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

type AuctionLockTarget =
    | { listingId: string }
    | { auctionId: string }
    | { bidId: string };

/**
 * Take the write lock in a separate statement before the business query.
 * A lock inside a CTE cannot refresh that statement's MVCC snapshot after
 * another writer commits. ReadCommitted gives the next statement a fresh
 * snapshot. Use a sequential batch, not an interactive transaction callback,
 * so the production pool does not need a long-lived client-side transaction.
 * Prisma promises must remain lazy until passed to this transaction.
 */
export async function withAuctionWriteLock<T>(
    prisma: PrismaService,
    target: AuctionLockTarget,
    query: Prisma.PrismaPromise<T>,
): Promise<T> {
    const lock = 'listingId' in target
        ? prisma.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${target.listingId}, 0))`
        : 'auctionId' in target
            ? prisma.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended("listingId", 0)) FROM auctions WHERE id = ${target.auctionId}`
            : prisma.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended("listingId", 0)) FROM bids WHERE id = ${target.bidId}`;
    const [, result] = await prisma.$transaction([lock, query], {
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
    });
    return result;
}
