import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { EmailService } from './email.service';
import { EmailDeliveryService } from './email-delivery.service';
import {
    loadCompletedTrustpilotSale, trustpilotAfsConfig, trustpilotAfsHtml, TrustpilotContact,
    TrustpilotParty, trustpilotEmailHash, trustpilotRecipientExclusion, trustpilotRecipientSelect, trustpilotSaleContacts,
} from './trustpilot-invitations';

type Invitation = {
    completionKey: string; party: TrustpilotParty; listingId: string; saleId: string | null;
    closureEventId: string | null; userId: string | null; recipientEmailHash: string | null; preferenceUserIds: string[];
};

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
            // Only the completion outbox is consumed. Legacy publication rows remain untouched.
            // Commit each claim BEFORE SMTP; ambiguous acceptance must never be automatically replayed.
            const rows = await this.db.$queryRaw<Invitation[]>`
                WITH picked AS (
                    SELECT "completionKey", party FROM public.trustpilot_sale_invitations
                    WHERE state = 'PENDING' ORDER BY "createdAt", "completionKey", party
                    LIMIT 10 FOR UPDATE SKIP LOCKED
                ) UPDATE public.trustpilot_sale_invitations i
                SET state = 'CLAIMED', "claimedAt" = NOW()
                FROM picked WHERE i."completionKey" = picked."completionKey" AND i.party = picked.party
                RETURNING i."completionKey", i.party, i."listingId", i."saleId",
                    i."closureEventId", i."userId", i."recipientEmailHash", i."preferenceUserIds"
            `;
            for (const row of rows) {
                try { await this.deliver(row); }
                catch {
                    await this.finish(row, 'UNCONFIRMED', 'submission-unconfirmed').catch(() => undefined);
                    this.logger.error('Trustpilot invitation requires delivery review; no automatic replay');
                }
            }
        } catch {
            this.logger.error('Trustpilot invitation queue unavailable; no messages submitted by this batch');
        } finally { this.running = false; }
    }

    private async resolveContact(row: Invitation): Promise<TrustpilotContact | null> {
        if (row.saleId) {
            const sale = await loadCompletedTrustpilotSale(this.db, row.saleId);
            if (!sale || sale.listingId !== row.listingId || row.completionKey !== `sale:${sale.id}`) return null;
            const contact = (await trustpilotSaleContacts(this.db, sale)).find(c => c.party === row.party);
            // Changing buyer/seller/contact after capture must not redirect an old completion invitation.
            if (!contact || contact.userId !== row.userId || contact.emailHash !== row.recipientEmailHash) return null;
            if (row.preferenceUserIds.length) {
                // A guest's account match is retained only to enforce preferences/deletion.
                // Anonymisation or an email change must not make a prior account match disappear.
                const accounts = await this.db.user.findMany({
                    where: { id: { in: row.preferenceUserIds } }, select: trustpilotRecipientSelect,
                });
                if (accounts.length !== row.preferenceUserIds.length || accounts.some(account =>
                    trustpilotRecipientExclusion(account) || trustpilotEmailHash(account.email) !== row.recipientEmailHash)) return null;
            }
            return contact;
        }
        if (!row.closureEventId || row.party !== 'SELLER' || !row.userId
            || row.completionKey !== `admin-sold:${row.closureEventId}:${row.listingId}`) return null;
        const listing = await this.db.listing.findUnique({
            where: { id: row.listingId },
            select: { sellerId: true, deletedAt: true, status: true, auction: { select: { winnerId: true } } },
        });
        if (!listing || listing.deletedAt || listing.status !== 'SOLD'
            || listing.sellerId !== row.userId || listing.auction?.winnerId) return null;
        if (await this.db.sale.findUnique({ where: { listingId: row.listingId }, select: { id: true } })) return null;
        const closure = await this.db.analyticsEvent.findFirst({
            where: { type: 'admin_listing_marked_sold', OR: [
                { payload: { path: ['listingId'], equals: row.listingId } },
                { payload: { path: ['listingIds'], array_contains: [row.listingId] } },
            ] }, orderBy: { createdAt: 'desc' }, select: { id: true, createdAt: true },
        });
        if (!closure || closure.id !== row.closureEventId) return null;
        const cancellation = await this.db.saleCancellationRequest.findFirst({
            where: { listingId: row.listingId, OR: [
                { status: { in: ['PENDING_COUNTERPARTY', 'PENDING_ADMIN'] } },
                { status: 'APPROVED', OR: [{ resolvedAt: null }, { resolvedAt: { gte: closure.createdAt } }] },
            ] }, select: { id: true },
        });
        if (cancellation) return null;
        const seller = await this.db.user.findUnique({ where: { id: row.userId }, select: trustpilotRecipientSelect });
        if (!seller || trustpilotRecipientExclusion(seller)) return null;
        return { party: 'SELLER', userId: seller.id, emailHash: null, email: seller.email, firstName: seller.firstName, preferenceUserIds: [] };
    }

    private async deliver(row: Invitation): Promise<void> {
        const config = trustpilotAfsConfig();
        if (!config) return this.finish(row, 'SKIPPED', 'integration-disabled');
        const contact = await this.resolveContact(row);
        if (!contact) return this.finish(row, 'SKIPPED', 'completion-or-recipient-ineligible');
        // The AFS destination is separate from the customer's own delivery suppression.
        if (!await this.delivery.allowed(contact.email)) return this.finish(row, 'SKIPPED', 'recipient-suppressed');
        const referenceId = row.saleId
            ? `carmazium-sale-${row.saleId}-${row.party.toLowerCase()}`
            : `carmazium-external-sale-${row.closureEventId}-${row.listingId}-seller`;
        const result = await this.email.sendEmail({
            to: config.address,
            subject: 'CarMazium experience',
            html: trustpilotAfsHtml(contact, referenceId),
            sensitiveRecipients: true,
        });
        const accepted = typeof result?.id === 'string' && result.id.length > 0;
        await this.finish(row, accepted ? 'SUBMITTED' : 'UNCONFIRMED',
            accepted ? 'provider-accepted' : 'provider-not-confirmed', accepted ? result!.id : undefined);
    }

    private async finish(row: Invitation, state: string, reason: string, submissionId?: string): Promise<void> {
        await this.db.$executeRaw`
            UPDATE public.trustpilot_sale_invitations
            SET state = ${state}, reason = ${reason}, "finishedAt" = NOW(), "submissionId" = ${submissionId || null}
            WHERE "completionKey" = ${row.completionKey} AND party = ${row.party} AND state = 'CLAIMED'
        `;
    }
}
