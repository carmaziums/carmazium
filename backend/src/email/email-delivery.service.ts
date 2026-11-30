import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { DeliveryFailure, failureDelayMs, recipientHash } from './email-delivery-policy';

@Injectable()
export class EmailDeliveryService {
    constructor(private readonly db: PrismaService) {}

    async allowed(email: string): Promise<boolean> {
        const rows = await this.db.$queryRaw<Array<{ blocked: boolean }>>`
            SELECT EXISTS(SELECT 1 FROM email_delivery_blocks WHERE "recipientHash"=${recipientHash(email)}
            AND ("blockedUntil" IS NULL OR "blockedUntil">NOW())) AS blocked`;
        return rows[0]?.blocked === false;
    }

    async claimVerification(email: string): Promise<boolean> {
        if (!await this.allowed(email)) return false;
        const rows = await this.db.$queryRaw<Array<{ attempts: number }>>`
            INSERT INTO email_verification_limits ("recipientHash") VALUES (${recipientHash(email)})
            ON CONFLICT ("recipientHash") DO UPDATE SET "lastAttemptAt"=NOW(),
              "windowStartedAt"=CASE WHEN email_verification_limits."windowStartedAt"<NOW()-interval '24 hours' THEN NOW() ELSE email_verification_limits."windowStartedAt" END,
              attempts=CASE WHEN email_verification_limits."windowStartedAt"<NOW()-interval '24 hours' THEN 1 ELSE email_verification_limits.attempts+1 END
            WHERE email_verification_limits."lastAttemptAt"<NOW()-interval '10 minutes'
              AND (email_verification_limits.attempts<3 OR email_verification_limits."windowStartedAt"<NOW()-interval '24 hours')
            RETURNING attempts`;
        return rows.length === 1;
    }

    async accepted(messageId: string, recipients: string[], provider: string): Promise<void> {
        for (const email of recipients) await this.db.$executeRaw`
            INSERT INTO email_submission_receipts ("messageId","recipientHash",provider)
            VALUES (${messageId},${recipientHash(email)},${provider}) ON CONFLICT DO NOTHING`;
    }

    // Only called for a DSN matched to an actual submission, or a definite SMTP recipient rejection.
    async recordFailure(email: string, reason: DeliveryFailure, sourceId: string): Promise<void> {
        const delay = failureDelayMs(reason);
        const until = delay === null ? null : new Date(Date.now() + delay);
        await this.db.$executeRaw`
            INSERT INTO email_delivery_blocks ("recipientHash",reason,"blockedUntil","sourceId")
            VALUES (${recipientHash(email)},${reason},${until},${sourceId})
            ON CONFLICT ("recipientHash") DO UPDATE SET reason=EXCLUDED.reason,
              "blockedUntil"=EXCLUDED."blockedUntil","sourceId"=EXCLUDED."sourceId","updatedAt"=NOW()
            WHERE email_delivery_blocks.reason<>'INVALID_RECIPIENT'
              AND email_delivery_blocks."sourceId"<>EXCLUDED."sourceId"`;
    }

    async matchesSubmission(messageId: string, email: string): Promise<boolean> {
        const rows = await this.db.$queryRaw<Array<{ found: boolean }>>`
            SELECT EXISTS(SELECT 1 FROM email_submission_receipts WHERE "messageId"=${messageId}
              AND "recipientHash"=${recipientHash(email)} AND provider='gmail') AS found`;
        return rows[0]?.found === true;
    }
}
