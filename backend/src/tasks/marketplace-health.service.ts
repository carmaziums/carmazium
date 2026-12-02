import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';

@Injectable()
export class MarketplaceHealthService {
    private readonly logger = new Logger(MarketplaceHealthService.name);
    constructor(private readonly db: PrismaService, private readonly notifications: NotificationsService) {}

    @Cron('17 * * * *', { timeZone: 'UTC', waitForCompletion: true })
    async check(): Promise<void> {
        try {
            const rows = await this.db.$queryRaw<Array<{ role_mismatches: number; overdue_kyc: number; failed_digests: number; sender_failures: number; delivery_monitor_errors: number }>>`
                SELECT
                (SELECT count(*)::int FROM dealer_profiles d JOIN users u ON u.id=d."userId"
                 WHERE d."isVerified" AND d."deletedAt" IS NULL AND u."deletedAt" IS NULL
                 AND u.role NOT IN ('DEALER', 'ADMIN')) AS role_mismatches,
                (SELECT count(*)::int FROM dealer_kycs k JOIN dealer_profiles d ON d.id=k."dealerProfileId"
                 WHERE k.status='PENDING' AND k."submittedAt" < NOW()-interval '48 hours'
                 AND d."deletedAt" IS NULL AND (k."stripeChargedAt" IS NOT NULL OR k."paymentReference" IS NOT NULL
                    OR k."paymentScreenshot" IS NOT NULL OR k."paymentScreenshotPath" IS NOT NULL)) AS overdue_kyc,
                (SELECT count(*)::int FROM notifications WHERE type='AUCTION_LIVE_OFFER_DIGEST'
                 AND data->>'emailStatus' IN ('failed','sending')
                 AND (data->>'claimedAt')::timestamptz < NOW()-interval '15 minutes'
                 AND (data->>'claimedAt')::timestamptz > NOW()-interval '24 hours') AS failed_digests,
                (SELECT count(*)::int FROM email_delivery_blocks WHERE reason='SENDER_AUTH' AND "updatedAt">NOW()-interval '7 days') AS sender_failures,
                (SELECT count(*)::int FROM email_delivery_poll_state WHERE "lastError" IS NOT NULL OR "lastSuccessAt" IS NULL OR "lastSuccessAt"<NOW()-interval '20 minutes') AS delivery_monitor_errors
            `;
            const health = rows[0];
            if (!health || !Object.values(health).some(n => n > 0)) return;
            this.logger.warn(`Marketplace health: ${JSON.stringify(health)}`);
            const admins = await this.db.user.findMany({ where: { role: 'ADMIN', deletedAt: null }, select: { id: true } });
            for (const admin of admins) await this.notifications.create({
                userId: admin.id, type: 'MARKETPLACE_HEALTH_ALERT', title: 'Marketplace checks need attention',
                message: `${health.role_mismatches} verified dealer permission mismatches; ${health.overdue_kyc} dealer applications older than 48 hours; ${health.failed_digests} live-offer submissions, ${health.sender_failures} sender-authorisation failures and ${health.delivery_monitor_errors} delivery monitors need checking.`,
                link: '/dashboard/admin/dealer-verification', data: health,
            }, `marketplace-health:${admin.id}:${new Date().toISOString().slice(0,10)}:${health.role_mismatches > 0 ? 'permissions' : 'operations'}`);
        } catch (error: any) { this.logger.error(`Marketplace health check failed: ${error?.message || error}`); }
    }
}
