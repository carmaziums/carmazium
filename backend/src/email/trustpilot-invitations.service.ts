import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { EmailService } from './email.service';
import { EmailDeliveryService } from './email-delivery.service';
import { trustpilotAfsConfig, trustpilotAfsHtml, trustpilotRecipientExclusion, trustpilotRecipientSelect } from './trustpilot-invitations';

type Invitation = { listingId: string; userId: string };

@Injectable()
export class TrustpilotInvitationsService {
    private readonly logger = new Logger(TrustpilotInvitationsService.name);
    private running = false;
    constructor(
        private readonly db: PrismaService,
        private readonly email: EmailService,
        private readonly delivery: EmailDeliveryService,
    ) {}

    @Cron(CronExpression.EVERY_MINUTE)
    async process(): Promise<void> {
        if (this.running || !trustpilotAfsConfig()) return;
        this.running = true;
        try {
            // Persist the claim BEFORE SMTP. Claims have no automatic expiry/replay:
            // a timeout or process death after DATA may still mean the message was accepted.
            const rows = await this.db.$queryRaw<Invitation[]>`
                WITH picked AS (
                    SELECT "listingId" FROM public.trustpilot_listing_invitations
                    WHERE state = 'PENDING' ORDER BY "createdAt", "listingId"
                    LIMIT 10 FOR UPDATE SKIP LOCKED
                ) UPDATE public.trustpilot_listing_invitations i
                SET state = 'CLAIMED', "claimedAt" = NOW()
                FROM picked WHERE i."listingId" = picked."listingId"
                RETURNING i."listingId", i."userId"
            `;
            for (const row of rows) {
                try { await this.deliver(row); }
                catch {
                    // This also covers a receipt-write failure AFTER provider acceptance.
                    // Never turn it back into a pending send.
                    await this.finish(row, 'UNCONFIRMED', 'submission-unconfirmed').catch(() => undefined);
                    this.logger.error('Trustpilot invitation requires delivery review; no automatic replay');
                }
            }
        } catch {
            this.logger.error('Trustpilot invitation queue unavailable; no messages submitted by this batch');
        } finally { this.running = false; }
    }

    private async deliver(row: Invitation): Promise<void> {
        const config = trustpilotAfsConfig();
        if (!config) return this.finish(row, 'SKIPPED', 'integration-disabled');
        const listing = await this.db.listing.findUnique({
            where: { id: row.listingId }, select: { sellerId: true, deletedAt: true },
        });
        if (!listing || listing.deletedAt || listing.sellerId !== row.userId) {
            return this.finish(row, 'SKIPPED', 'listing-unavailable');
        }
        const seller = await this.db.user.findUnique({ where: { id: row.userId }, select: trustpilotRecipientSelect });
        const exclusion = trustpilotRecipientExclusion(seller);
        if (!seller || exclusion) return this.finish(row, 'SKIPPED', exclusion || 'account-unavailable');
        // dispatch() checks the AFS routing destination; the embedded customer's
        // suppression must be checked independently before any data leaves CarMazium.
        if (!await this.delivery.allowed(seller.email)) return this.finish(row, 'SKIPPED', 'recipient-suppressed');
        const result = await this.email.sendEmail({
            to: config.address,
            subject: 'CarMazium listing experience',
            html: trustpilotAfsHtml(seller, row.listingId),
            sensitiveRecipients: true,
        });
        const accepted = typeof result?.id === 'string' && result.id.length > 0;
        await this.finish(row, accepted ? 'SUBMITTED' : 'UNCONFIRMED',
            accepted ? 'provider-accepted' : 'provider-not-confirmed', accepted ? result!.id : undefined);
    }

    private async finish(row: Invitation, state: string, reason: string, submissionId?: string): Promise<void> {
        await this.db.$executeRaw`
            UPDATE public.trustpilot_listing_invitations
            SET state = ${state}, reason = ${reason}, "finishedAt" = NOW(), "submissionId" = ${submissionId || null}
            WHERE "listingId" = ${row.listingId} AND state = 'CLAIMED'
        `;
    }
}
