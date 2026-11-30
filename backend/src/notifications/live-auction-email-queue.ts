import { Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { EmailService } from '../email/email.service';

/** Optional live-price summaries, separate from deadline/payment/security mail.
 * One durable row per seller and auction run. Claim before submitting: SMTP has
 * no idempotency guarantee, so an ambiguous send is never automatically replayed.
 * A subsequent bid can schedule the next summary, at least ten minutes later.
 */
export class LiveAuctionEmailQueue {
    private readonly logger = new Logger(LiveAuctionEmailQueue.name);
    private running = false;
    constructor(private readonly db: PrismaService, private readonly email: EmailService,
        private readonly allowed: (userId: string, type: string) => Promise<boolean>) {}

    async enqueue(input: { auctionId: string; userId: string; runStart: string; bidId: string;
        bidAt: string; amount: number }): Promise<void> {
        const hex = createHash('sha256').update(`live-offer:${input.auctionId}:${input.userId}:${input.runStart}`).digest('hex');
        const id = `${hex.slice(0,8)}-${hex.slice(8,12)}-5${hex.slice(13,16)}-a${hex.slice(17,20)}-${hex.slice(20,32)}`;
        const data = JSON.stringify({ runStart: input.runStart, bidId: input.bidId, bidAt: input.bidAt,
            amount: input.amount, pending: true, link: `/auctions/live/${input.auctionId}` });
        await this.db.$executeRaw`
            INSERT INTO notifications (id, "userId", type, title, message, "entityType", "entityId", "isRead", "createdAt", data)
            VALUES (${id}, ${input.userId}, 'AUCTION_LIVE_OFFER_DIGEST', 'Live auction offer summary',
                'Open your auction to see the latest offers.', 'AUCTION', ${input.auctionId}, false, NOW(),
                ${data}::jsonb || jsonb_build_object('notBefore', NOW() + interval '3 minutes'))
            ON CONFLICT (id) DO UPDATE SET data = notifications.data || ${data}::jsonb || jsonb_build_object(
                'notBefore', CASE WHEN notifications.data->>'pending' = 'true'
                    THEN (notifications.data->>'notBefore')::timestamptz
                    ELSE GREATEST(NOW() + interval '3 minutes',
                        (notifications.data->>'claimedAt')::timestamptz + interval '10 minutes') END),
                "isRead" = false
            WHERE (notifications.data->>'bidAt')::timestamptz < ${input.bidAt}::timestamptz
               OR ((notifications.data->>'bidAt')::timestamptz = ${input.bidAt}::timestamptz
                   AND (notifications.data->>'amount')::numeric < ${input.amount})
        `;
    }

    async process(): Promise<void> {
        if (this.running) return;
        this.running = true;
        try {
            const rows = await this.db.$queryRaw<any[]>`
                WITH picked AS (
                    SELECT id FROM notifications WHERE type = 'AUCTION_LIVE_OFFER_DIGEST'
                    AND data->>'pending' = 'true' AND (data->>'notBefore')::timestamptz <= NOW()
                    ORDER BY (data->>'notBefore')::timestamptz LIMIT 40 FOR UPDATE SKIP LOCKED
                ) UPDATE notifications n SET data = n.data || jsonb_build_object(
                    'pending', false, 'claimedAt', NOW(), 'emailStatus', 'sending')
                FROM picked WHERE n.id = picked.id RETURNING n.id, n."userId", n."entityId", n.data
            `;
            for (const row of rows) {
                try { await this.deliver(row); }
                catch { await this.finish(row, 'failed', 'submission-unconfirmed').catch(() => undefined); }
            }
        } catch (error: any) {
            this.logger.error(`Live auction email queue failed: ${error?.message || error}`);
        } finally { this.running = false; }
    }

    private async finish(row: any, status: string, reason: string): Promise<void> {
        // Merge only delivery fields: a new bid may already have set pending=true.
        await this.db.$executeRaw`
            UPDATE notifications SET data = data || jsonb_build_object(
                'emailStatus', ${status}, 'emailReason', ${reason}, 'emailFinishedAt', NOW())
            WHERE id = ${row.id} AND data->>'claimedAt' = ${row.data.claimedAt}
        `;
        if (status === 'failed') this.logger.error(`Live auction summary ${row.id}: ${reason}; no automatic SMTP replay`);
    }

    private async deliver(row: any): Promise<void> {
        const auction = await this.db.auction.findUnique({ where: { id: row.entityId }, include: { listing: true } });
        if (!auction || auction.deletedAt || auction.status !== 'ACTIVE' || auction.endTime <= new Date()
            || auction.startTime.toISOString() !== row.data.runStart || auction.listing.deletedAt
            || auction.listing.status !== 'ACTIVE' || auction.listing.sellerId !== row.userId) {
            return this.finish(row, 'skipped', 'auction-no-longer-live');
        }
        const bid = await this.db.bid.findFirst({ where: { listingId: auction.listingId,
            deletedAt: null, cancelledAt: null, archivedAt: null, timestamp: { gte: auction.startTime } },
            orderBy: [{ amount: 'desc' }, { timestamp: 'asc' }] });
        if (!bid || Number(bid.amount) >= Number(auction.reservePrice)) {
            return this.finish(row, 'skipped', 'no-below-reserve-offer');
        }
        const seller = await this.db.user.findUnique({ where: { id: row.userId },
            select: { email: true, firstName: true, deletedAt: true } });
        if (!seller || seller.deletedAt || !(await this.allowed(row.userId, 'AUCTION_OFFER_RECEIVED'))) {
            return this.finish(row, 'skipped', 'recipient-or-preferences');
        }
        const result = await this.email.sendAuctionProvisionalOfferEmail({ toEmail: seller.email,
            sellerName: seller.firstName || 'there', vehicleTitle: auction.listing.title,
            amount: Number(bid.amount), reservePrice: Number(auction.reservePrice),
            auctionId: auction.id, listingId: auction.listingId, ended: false });
        await this.finish(row, result ? 'submitted' : 'failed', result?.id || 'all-providers-failed');
    }
}
