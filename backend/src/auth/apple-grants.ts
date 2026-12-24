import { BadRequestException, Body, Controller, HttpCode, Injectable, Logger, Post, ServiceUnavailableException, UseGuards } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { CurrentUser } from './decorators/current-user.decorator';
import { SessionAuthGuard } from './guards/session-auth.guard';

type Grant = { user_id: string; sealed: string };
const issuer = 'https://appleid.apple.com';
function config() {
    const client = process.env.APPLE_OAUTH_CLIENT_ID;
    const secret = process.env.APPLE_OAUTH_CLIENT_SECRET;
    const key = Buffer.from(process.env.APPLE_GRANT_KEY_B64 || '', 'base64');
    if (!client || !secret || key.length !== 32) return null;
    return { client, secret, key };
}

@Injectable()
export class AppleGrants {
    private readonly logger = new Logger(AppleGrants.name);
    constructor(private readonly db: PrismaService) {}

    private async apple(path: 'token' | 'revoke', fields: Record<string, string>) {
        const cfg = config();
        if (!cfg) throw new ServiceUnavailableException();
        return fetch(issuer + '/auth/' + path, {
            method: 'POST', redirect: 'error', signal: AbortSignal.timeout(6000),
            body: new URLSearchParams({ client_id: cfg.client, client_secret: cfg.secret, ...fields }),
        });
    }

    async remember(userId: string, token: unknown) {
        if (typeof token !== 'string' || !token || token.length > 4096 || /\s/.test(token))
            throw new BadRequestException();
        const cfg = config();
        if (!cfg) throw new ServiceUnavailableException();
        // Only inspect an ID token obtained directly from Apple's TLS endpoint
        // in exchange for this refresh token. Never accept client claims.
        const reply = await this.apple('token', { grant_type: 'refresh_token', refresh_token: token });
        if (reply.status !== 200) throw new ServiceUnavailableException();
        const data = await reply.json() as { id_token?: string };
        const parts = data.id_token?.split('.');
        if (!parts || parts.length !== 3) throw new BadRequestException();
        const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
        if (claims.iss !== issuer || claims.aud !== cfg.client || !Number.isFinite(claims.exp)
            || claims.exp <= Date.now() / 1000 || typeof claims.sub !== 'string' || !claims.sub)
            throw new BadRequestException();
        const nonce = randomBytes(12);
        const cipher = createCipheriv('aes-256-gcm', cfg.key, nonce);
        cipher.setAAD(Buffer.from(JSON.stringify([userId, cfg.client])));
        const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
        const sealed = Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]).toString('base64');
        const written = await this.db.$executeRaw`
            INSERT INTO carmazium_private.apple_grants (user_id, sealed)
            SELECT u.id, ${sealed} FROM public.users u
            WHERE u.id=${userId} AND u."deletedAt" IS NULL
              AND EXISTS (SELECT 1 FROM auth.identities i WHERE i.user_id::text=u.id
                AND i.provider='apple' AND i.provider_id=${claims.sub})
              AND NOT EXISTS (SELECT 1 FROM public.account_deletion_requests r WHERE r."userId"=u.id)
            FOR UPDATE OF u
            ON CONFLICT (user_id) DO UPDATE SET sealed=excluded.sealed WHERE apple_grants.lease IS NULL`;
        if (written !== 1) throw new BadRequestException();
        return { success: true };
    }

    @Cron('*/2 * * * *', { timeZone: 'UTC', waitForCompletion: true })
    async recover() {
        const cfg = config();
        if (!cfg) return;
        const lease = randomUUID();
        try {
            const grants = await this.db.$queryRaw<Grant[]>`
                UPDATE carmazium_private.apple_grants g
                SET lease=${lease}::uuid, attempts=attempts+1,
                    retry_at=now()+interval '2 minutes'*power(2, least(attempts, 9))
                WHERE user_id IN (
                    SELECT a.user_id FROM carmazium_private.apple_grants a
                    JOIN public.account_deletion_requests r ON r."userId"=a.user_id
                    WHERE r.phase='COMPLETED' AND a.retry_at<=now()
                    ORDER BY a.retry_at LIMIT 5 FOR UPDATE OF a SKIP LOCKED
                ) RETURNING user_id, sealed`;
            for (const grant of grants) {
                try {
                    const raw = Buffer.from(grant.sealed, 'base64');
                    const cipher = createDecipheriv('aes-256-gcm', cfg.key, raw.subarray(0, 12));
                    cipher.setAAD(Buffer.from(JSON.stringify([grant.user_id, cfg.client])));
                    cipher.setAuthTag(raw.subarray(12, 28));
                    const token = Buffer.concat([cipher.update(raw.subarray(28)), cipher.final()]).toString();
                    const reply = await this.apple('revoke', { token, token_type_hint: 'refresh_token' });
                    if (reply.status !== 200) throw new Error();
                    await this.db.$executeRaw`DELETE FROM carmazium_private.apple_grants
                        WHERE user_id=${grant.user_id} AND lease=${lease}::uuid`;
                } catch {
                    this.logger.warn('Apple revocation deferred. Check Apple credentials and retry queue.');
                }
            }
        } catch {
            this.logger.error('Apple revocation queue unavailable.');
        }
    }
}

@Controller('auth')
export class AppleGrantController {
    constructor(private readonly grants: AppleGrants) {}

    @Post('apple-grant')
    @HttpCode(200)
    @Throttle({ default: { limit: 5, ttl: 60000 } })
    @UseGuards(ThrottlerGuard, SessionAuthGuard)
    async remember(@CurrentUser() user: { id: string }, @Body('refreshToken') token: unknown) {
        try {
            return await this.grants.remember(user.id, token);
        } catch (error) {
            if (error instanceof BadRequestException) throw error;
            throw new ServiceUnavailableException('Apple authorisation could not be saved.');
        }
    }
}
