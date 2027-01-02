import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { PrismaService } from '../prisma/prisma.service';
import { isProtectedAdmin } from '../users/protected-admin';

export interface UnverifiedCleanupResult {
    scanned: number;
    deleted: number;
    skipped: number;
    failed: number;
    dryRun: boolean;
}

/** Removes unused, never-confirmed email signups after 30 days.
 * Private database policy measures the 30 days from signup creation.
 * All profiles, activity, social logins, invitations and files are protected.
 * Auth Admin deletes the identity; a database guard rechecks eligibility at
 * deletion time. Missing migration/credentials fail closed.
 */
@Injectable()
export class UnverifiedAccountCleanupService {
    private readonly logger = new Logger(UnverifiedAccountCleanupService.name);
    private readonly supabaseAdmin: SupabaseClient | null;

    constructor(private readonly prisma: PrismaService, config: ConfigService) {
        const url = config.get<string>('SUPABASE_URL') || config.get<string>('NEXT_PUBLIC_SUPABASE_URL');
        const key = config.get<string>('SUPABASE_SERVICE_KEY');
        this.supabaseAdmin = url && key
            ? createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
            : null;
        if (!this.supabaseAdmin) this.logger.warn('Unverified signup cleanup disabled: server Auth credentials missing.');
    }

    @Cron('30 3 * * *', { timeZone: 'UTC', waitForCompletion: true })
    async handleCleanup(): Promise<void> {
        try {
            const result = await this.cleanup();
            this.logger.log(`Unverified signup cleanup: ${JSON.stringify(result)}`);
        } catch {
            this.logger.error('Unverified signup cleanup failed closed; check database policy and server credentials.');
        }
    }

    async cleanup(dryRun = false): Promise<UnverifiedCleanupResult> {
        const result = { scanned: 0, deleted: 0, skipped: 0, failed: 0, dryRun };
        if (!this.supabaseAdmin) return result;
        const candidates = await this.prisma.$queryRaw<Array<{ id: string }>>`
            SELECT id FROM carmazium_maintenance.expired_signups(250)`;
        result.scanned = candidates.length;
        if (dryRun) return result;

        for (const candidate of candidates) {
            const token = randomUUID();
            let claimed = false;
            try {
                if (await isProtectedAdmin(this.prisma, candidate.id)) { result.skipped++; continue; }
                const { data, error } = await this.supabaseAdmin.auth.admin.getUserById(candidate.id);
                if (error || !data?.user) { result.failed++; continue; }
                if (data.user.email_confirmed_at || data.user.last_sign_in_at) { result.skipped++; continue; }
                const rows = await this.prisma.$queryRaw<Array<{ claimed: boolean }>>`
                    SELECT carmazium_maintenance.claim_signup(${candidate.id}::uuid, ${token}::uuid) AS claimed`;
                claimed = rows[0]?.claimed === true;
                if (!claimed) { result.skipped++; continue; }
                const { error: deletionError } = await this.supabaseAdmin.auth.admin.deleteUser(candidate.id, false);
                if (deletionError) result.failed++;
                else result.deleted++;
            } catch {
                result.failed++;
            } finally {
                if (claimed) {
                    try {
                        await this.prisma.$executeRaw`
                            DELETE FROM carmazium_maintenance.signup_cleanup_claims
                            WHERE user_id = ${candidate.id}::uuid AND claim_token = ${token}::uuid`;
                    } catch {
                        this.logger.warn('Cleanup claim release failed; the next run can reclaim it after five minutes.');
                    }
                }
            }
        }
        return result;
    }
}
