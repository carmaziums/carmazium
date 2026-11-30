import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { ImapFlow } from 'imapflow';
import { PrismaService } from '../prisma/prisma.service';
import { EmailDeliveryService } from './email-delivery.service';
import { parseGmailDeliveryReport } from './gmail-delivery-report';

@Injectable()
export class GmailBounceMonitorService {
    private readonly logger = new Logger(GmailBounceMonitorService.name);
    constructor(private readonly db: PrismaService, private readonly delivery: EmailDeliveryService) {}

    @Cron('*/5 * * * *', { timeZone: 'UTC', waitForCompletion: true })
    async poll(): Promise<void> {
        if (!process.env.EMAIL_USER || !process.env.EMAIL_APP_PASSWORD) return;
        let client: ImapFlow | undefined;
        try {
            const lease = await this.db.$queryRaw<Array<{ id: string }>>`
                INSERT INTO email_delivery_poll_state(id,"nextPollAt") VALUES ('gmail',NOW()+interval '5 minutes')
                ON CONFLICT(id) DO UPDATE SET "nextPollAt"=EXCLUDED."nextPollAt"
                WHERE email_delivery_poll_state."nextPollAt"<=NOW() RETURNING id`;
            if (!lease.length) return;
            client = new ImapFlow({ host: 'imap.gmail.com', port: 993, secure: true,
                auth: { user: process.env.EMAIL_USER, pass: process.env.EMAIL_APP_PASSWORD.trim() },
                logger: false, disableAutoIdle: true, connectionTimeout: 10000, greetingTimeout: 10000,
                socketTimeout: 15000, maxLiteralSize: 131072, maxResponseSize: 262144 });
            client.on('error', () => this.logger.warn('Gmail delivery monitor connection failed; details withheld'));
            await client.connect();
            const allMail = (await client.list()).find(box => box.specialUse === '\\All');
            const lock = await client.getMailboxLock(allMail?.path || 'INBOX', { readOnly: true });
            try {
                const ids = await client.search({ from: 'mailer-daemon@googlemail.com', since: new Date(Date.now()-3*86400000) }, { uid: true });
                if (ids && ids.length > 200) throw new Error('Delivery report backlog requires review');
                const deadline = Date.now() + 90000;
                for (const uid of (ids || []).slice(-200)) {
                    if (Date.now() > deadline) throw new Error('Delivery monitor time budget exceeded');
                    const meta = await client.fetchOne(uid, { size: true }, { uid: true });
                    if (!meta || !meta.size || meta.size > 131072) continue;
                    const mail = await client.fetchOne(uid, { source: true }, { uid: true });
                    if (!mail || !mail.source) continue;
                    for (const report of await parseGmailDeliveryReport(mail.source)) {
                        if (await this.delivery.matchesSubmission(report.messageId, report.email)) {
                            await this.delivery.recordFailure(report.email, report.reason, report.sourceId);
                        }
                    }
                }
            } finally { lock.release(); }
            await this.db.$executeRaw`UPDATE email_delivery_poll_state SET "lastSuccessAt"=NOW(),"lastError"=NULL WHERE id='gmail'`;
            // Retain suppression; discard old message fingerprints and idle resend counters.
            await this.db.$executeRaw`DELETE FROM email_submission_receipts WHERE "createdAt"<NOW()-interval '90 days'`;
            await this.db.$executeRaw`DELETE FROM email_verification_limits WHERE "lastAttemptAt"<NOW()-interval '30 days'`;
        } catch {
            this.logger.error('Gmail delivery monitor failed; review administrative delivery status. No account was deleted.');
            await this.db.$executeRaw`UPDATE email_delivery_poll_state SET "lastError"='MONITOR_FAILED' WHERE id='gmail'`.catch(() => undefined);
        } finally { if (client) await client.logout().catch(() => client?.close()); }
    }
}
