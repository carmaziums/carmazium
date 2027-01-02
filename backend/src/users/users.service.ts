import { assertDealerRoleRetained } from '../dealers/dealer-role-integrity';
import { DELETED_EMAIL_DOMAIN, SELF_DELETED_PASSWORD_MARKER } from './account-deletion';
import { normalizeBankDetails } from './bank-details';
import {
    Injectable,
    NotFoundException,
    BadRequestException,
    ForbiddenException,
    Logger,
    ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { AccountDeletionRequest, UserRole } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { EmailService } from '../email/email.service';
import * as bcrypt from 'bcrypt';
import { SELF_SERVICE_USER_ROLES, isSelfServiceUserRole } from '../core/account-roles';
import { resolveFrontendUrl } from '../core/frontend-url';
import { getAccountOnboardingGuide } from '../core/account-onboarding';
import { createClient, SupabaseClient } from '@supabase/supabase-js';

const VERIFICATION_CODE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const MAX_VERIFICATION_ATTEMPTS = 5;
const BCRYPT_ROUNDS = 12;

// Loose UK phone format: +44 or 0 prefix, 10-11 digits total, spaces/dashes allowed
const UK_PHONE_REGEX = /^(?:\+44|0)\d{9,10}$/;

function assertValidPhone(phone: string) {
    const stripped = phone.replace(/[\s-]/g, '');
    if (!UK_PHONE_REGEX.test(stripped)) {
        throw new BadRequestException('Please enter a valid UK phone number (e.g. 07123 456789 or +44 7123 456789).');
    }
}

/** Service-owned storage prefix for evidence kept after an account is deleted. */
const RETAINED_EVIDENCE_PREFIX = 'retained-evidence/';
const DELETION_LEASE_MS = 15 * 60_000;
const DELETION_PROVIDER_TIMEOUT_MS = 30_000;
type DeletionPhase = 'STORAGE' | 'AUTH' | 'DATABASE';

@Injectable()
export class UsersService {
    private readonly logger = new Logger(UsersService.name);
    private readonly supabaseAdmin: SupabaseClient | null;

    constructor(
        private readonly prisma: PrismaService,
        private readonly emailService: EmailService,
        private readonly config: ConfigService,
    ) {
        const supabaseUrl =
            this.config.get<string>('SUPABASE_URL')
            || this.config.get<string>('NEXT_PUBLIC_SUPABASE_URL');
        const serviceKey = this.config.get<string>('SUPABASE_SERVICE_KEY');

        let validatedUrl: string | null = null;
        if (supabaseUrl) {
            try {
                const parsed = new URL(supabaseUrl);
                if (parsed.protocol === 'https:') validatedUrl = parsed.toString().replace(/\/$/, '');
            } catch {
                validatedUrl = null;
            }
        }

        this.supabaseAdmin = validatedUrl && serviceKey
            ? createClient(validatedUrl, serviceKey, {
                auth: { persistSession: false, autoRefreshToken: false },
                global: {
                    // This client is used only for deletion. A stuck provider
                    // call must return control so durable retries can continue.
                    fetch: (input, init) => fetch(input, {
                        ...init,
                        signal: init?.signal
                            ? AbortSignal.any([init.signal, AbortSignal.timeout(DELETION_PROVIDER_TIMEOUT_MS)])
                            : AbortSignal.timeout(DELETION_PROVIDER_TIMEOUT_MS),
                    }),
                },
            })
            : null;
    }

    private async getStripe() {
        const Stripe = (await import('stripe')).default;
        return new Stripe(this.config.get<string>('STRIPE_SECRET_KEY')!, {
            apiVersion: '2026-02-25.clover' as any,
        });
    }

    /**
     * Find a user by their primary ID (UUID).
     */
    async findById(userId: string) {
        const user = await this.prisma.user.findUnique({
            where: { id: userId },
        });

        if (!user) {
            throw new NotFoundException('User not found');
        }

        return user;
    }

    /**
     * Find a user by email address.
     * Used internally by AuthService during login.
     */
    async findByEmail(email: string) {
        return this.prisma.user.findUnique({
            where: { email: email.toLowerCase().trim() },
        });
    }

    /**
     * Get user profile with role-specific profile data included.
     */
    async getProfile(userId: string) {
        const user = await this.prisma.user.findUnique({
            where: { id: userId },
            include: {
                dealerProfile: {
                    include: {
                        kyc: true
                    }
                },
                contractorProfile: true,
                financePartnerProfile: true,
                insurancePartnerProfile: true,
                dealerStaffMemberships: {
                    where: { isActive: true },
                    include: {
                        dealerProfile: {
                            select: { id: true, companyName: true, isVerified: true, logo: true },
                        },
                    },
                },
            },
        });

        if (!user) {
            throw new NotFoundException('User not found');
        }

        // Strip password hash from response
        const { passwordHash: _, ...safeUser } = user;
        return safeUser;
    }

    async updateIntroduction(userId: string, action: unknown, version: unknown = 1) {
        const actions = ['tour_skipped', 'tour_completed', 'services_dismissed', 'services_viewed'];
        if (typeof action !== 'string' || !actions.includes(action)) {
            throw new BadRequestException('Unknown introduction action');
        }
        if (action.startsWith('tour_') && version !== 1 && version !== 2) throw new BadRequestException('Unknown introduction version');
        const patch = action.startsWith('tour_')
            ? { [`websiteIntroductionV${version}`]: { status: action.slice(5), version, updatedAt: new Date().toISOString() } }
            : { dealerServicesNoticeV1: { status: action.slice(9), updatedAt: new Date().toISOString() } };
        // Atomic JSON merge preserves unrelated preferences and simultaneous
        // tour/notice dismissals. Identity comes only from SessionAuthGuard.
        const count = await this.prisma.$executeRaw`
            UPDATE "users"
            SET "preferences" = COALESCE("preferences", '{}'::jsonb) || ${JSON.stringify(patch)}::jsonb,
                "updatedAt" = NOW()
            WHERE "id" = ${userId} AND "deletedAt" IS NULL
        `;
        if (!count) throw new NotFoundException('User not found');
        return { saved: true };
    }

    private deletionStorageClient(): SupabaseClient {
        if (!this.supabaseAdmin) {
            throw new ServiceUnavailableException(
                'Account deletion is temporarily unavailable because secure storage cleanup is not configured.',
            );
        }
        return this.supabaseAdmin;
    }

    private publicStoragePath(value: string | null | undefined, bucket: string): string | null {
        if (!value) return null;
        const clean = value.split('#')[0].split('?')[0];
        const marker = `/storage/v1/object/public/${bucket}/`;
        const index = clean.indexOf(marker);
        if (index < 0) return null;
        try {
            return decodeURIComponent(clean.slice(index + marker.length));
        } catch {
            return null;
        }
    }

    private async removeStoragePaths(bucket: string, paths: Iterable<string>): Promise<void> {
        const unique = Array.from(new Set(Array.from(paths).filter(Boolean)));
        if (!unique.length) return;

        const storage = this.deletionStorageClient().storage.from(bucket);
        // Supabase Storage remove() is capped; keep batches deliberately below
        // the documented 1000-object maximum.
        for (let i = 0; i < unique.length; i += 500) {
            const batch = unique.slice(i, i + 500);
            const { error } = await storage.remove(batch);
            if (error) {
                this.logger.error(
                    `Account deletion storage cleanup failed in ${bucket}: ${error.message}`,
                );
                throw new ServiceUnavailableException(
                    'Could not remove all account files. Nothing else has been deleted; please try again.',
                );
            }
        }
    }

    /**
     * Remove account-owned Storage objects before deleting the Supabase Auth
     * identity. Supabase refuses a hard Auth deletion while that identity still
     * owns Storage objects, so this is a required first phase rather than
     * best-effort cleanup.
     *
     * Reads of storage.objects are metadata-only; object deletion is always
     * performed through the Storage API, never by deleting Storage rows in SQL.
     */
    private async removeAccountStorage(
        userId: string,
        user: { profileImage?: string | null },
        dealerProfile: any | null,
        listings: Array<{ images: string[] }>,
        chatAttachments: Array<{ attachmentPath: string | null }>,
    ): Promise<void> {
        const byBucket = new Map<string, Set<string>>();
        const add = (bucket: string, path: string | null | undefined) => {
            if (!path) return;
            const set = byBucket.get(bucket) ?? new Set<string>();
            set.add(path);
            byBucket.set(bucket, set);
        };

        // Files uploaded directly by an authenticated user can live under many
        // path shapes. owner_id is the authoritative way to find them.
        const owned = await this.prisma.$queryRaw<Array<{ bucket_id: string; name: string }>>`
            SELECT bucket_id, name
            FROM storage.objects
            WHERE owner_id::text = ${userId}
        `;
        for (const object of owned) add(object.bucket_id, object.name);

        // Service-role uploads have no owner_id, so collect the sensitive paths
        // from application records as well.
        const kyc = dealerProfile?.kyc;
        for (const field of [
            'vatProofPath',
            'companyRegistrationProofPath',
            'directorIdProofPath',
            'proofOfAddressPath',
            'paymentScreenshotPath',
        ]) {
            add('dealer-kyc-documents', kyc?.[field]);
        }

        for (const field of [
            'vatProof',
            'companyRegistrationProof',
            'directorIdProof',
            'proofOfAddress',
            'paymentScreenshot',
        ]) {
            add('listings', this.publicStoragePath(kyc?.[field], 'listings'));
        }

        add('listings', this.publicStoragePath(user.profileImage, 'listings'));
        add('listings', this.publicStoragePath(dealerProfile?.logo, 'listings'));

        for (const listing of listings) {
            for (const image of listing.images ?? []) {
                add('listings', this.publicStoragePath(image, 'listings'));
            }
        }

        for (const message of chatAttachments) {
            add('chat-attachments', message.attachmentPath);
        }

        // Owner policy: declared-damage photos of a vehicle that was sold are
        // kept as the buyer's purchase evidence; ordinary gallery photos are
        // not. Copy those damage photos out of the seller's space first (the
        // originals are still removed below, which Auth deletion requires).
        await this.retainSoldVehicleDamagePhotos(userId, byBucket.get('listings') ?? new Set<string>());

        for (const [bucket, paths] of byBucket) {
            await this.removeStoragePaths(bucket, paths);
        }
    }

    /**
     * Owner policy: declared-damage photos are purchase evidence; gallery
     * photos are not. Before the seller's files are deleted, copy every
     * damage photo a buyer may rely on to a service-owned evidence path:
     *  - damage records on vehicles that were bought (a Sale exists, or a
     *    recorded sale was later cancelled), and
     *  - damage photos inside purchase snapshots of the seller's listings,
     *    which also covers records the seller removed after the sale.
     * Only photos this account owns (i.e. about to be deleted) are copied.
     *
     * Retry-safe: copies use a target derived from the original path, every
     * reference (records and snapshots) is repointed in ONE transaction, and
     * any failure throws before a file is deleted. A retry re-discovers any
     * reference still pointing at an original, so evidence is never removed
     * while something still refers to it.
     */
    private async retainSoldVehicleDamagePhotos(userId: string, ownedListingPaths: Set<string>): Promise<void> {
        const cancelledSales = await this.prisma.saleCancellationRequest.findMany({
            where: { sellerId: userId, status: 'APPROVED' as any },
            select: { listingId: true },
        });
        const cancelledListingIds = [...new Set(cancelledSales.map(row => row.listingId))];
        const records = await this.prisma.damageRecord.findMany({
            where: {
                imageUrl: { not: null },
                listing: {
                    sellerId: userId,
                    OR: [
                        { sale: { isNot: null } },
                        ...(cancelledListingIds.length ? [{ id: { in: cancelledListingIds } }] : []),
                    ],
                },
            },
            select: { listingId: true, imageUrl: true },
        });

        const [snapshotTable] = await this.prisma.$queryRaw<Array<{ present: boolean }>>`
            SELECT to_regclass('public.purchase_listing_snapshots') IS NOT NULL AS present
        `;
        const snapshotRefs = snapshotTable?.present
            ? await this.prisma.$queryRaw<Array<{ listingId: string; url: string }>>`
                SELECT p."listingId", d->>'imageUrl' AS url
                FROM purchase_listing_snapshots p
                JOIN listings l ON l.id = p."listingId",
                     jsonb_array_elements(COALESCE(p.data->'damage', '[]'::jsonb)) d
                WHERE l."sellerId" = ${userId} AND d->>'imageUrl' IS NOT NULL
            `
            : [];

        // Exact URL strings that point at one of this account's files.
        const refs = new Map<string, { listingId: string; path: string }>();
        for (const ref of [
            ...records.map(r => ({ listingId: r.listingId, url: r.imageUrl! })),
            ...snapshotRefs,
        ]) {
            const path = this.publicStoragePath(ref.url, 'listings');
            if (!path || !ownedListingPaths.has(path) || path.startsWith(RETAINED_EVIDENCE_PREFIX)) continue;
            if (!refs.has(ref.url)) refs.set(ref.url, { listingId: ref.listingId, path });
        }
        if (!refs.size) return;

        const storage = this.deletionStorageClient().storage.from('listings');
        const copied = new Map<string, string>(); // original path -> retained public URL
        for (const { listingId, path } of refs.values()) {
            if (copied.has(path)) continue;
            // Deterministic per original file, so a retry reuses the same copy.
            const target = `${RETAINED_EVIDENCE_PREFIX}damage/${listingId}/${path.replace(/\//g, '_')}`;
            const { error } = await storage.copy(path, target);
            if (error && !/already exists|duplicate/i.test(error.message ?? '')) {
                this.logger.error(`Could not retain damage evidence ${path}: ${error.message}`);
                throw new ServiceUnavailableException(
                    'Could not keep the damage photos of vehicles you have sold. Nothing has been deleted; please try again.',
                );
            }
            copied.set(path, storage.getPublicUrl(target).data.publicUrl);
        }

        // All-or-nothing repoint of every reference, records and snapshots.
        await this.prisma.$transaction(async (tx) => {
            for (const [url, { path }] of refs) {
                const fragment = url.includes('#') ? `#${url.split('#').slice(1).join('#')}` : '';
                const next = copied.get(path)! + fragment;
                await tx.damageRecord.updateMany({ where: { imageUrl: url }, data: { imageUrl: next } });
                if (snapshotTable?.present) {
                    await tx.$executeRaw`
                        UPDATE purchase_listing_snapshots
                        SET data = jsonb_set(data, '{damage}', (
                            SELECT COALESCE(jsonb_agg(
                                CASE WHEN d->>'imageUrl' = ${url} THEN jsonb_set(d, '{imageUrl}', to_jsonb(${next}::text)) ELSE d END
                            ), '[]'::jsonb)
                            FROM jsonb_array_elements(COALESCE(data->'damage', '[]'::jsonb)) d
                        ))
                        WHERE data->'damage' @> jsonb_build_array(jsonb_build_object('imageUrl', ${url}::text))
                    `;
                }
            }
        });
    }

    private async deleteSupabaseIdentity(userId: string): Promise<void> {
        const admin = this.deletionStorageClient().auth.admin;
        const { error } = await admin.deleteUser(userId);
        if (!error) return;

        // Local-only legacy accounts may never have had a Supabase identity.
        // Treat an absent identity as already deleted, but fail closed for every
        // other Auth error so the API never claims deletion succeeded when the
        // login identity still exists.
        if (this.isMissingAuthIdentity(error)) {
            this.logger.warn(`No Supabase Auth identity existed for deleted local user ${userId}`);
            return;
        }

        this.logger.error(
            `Supabase Auth deletion failed for ${userId}: ${error.message}`,
        );
        throw new ServiceUnavailableException(
            'Could not remove the sign-in identity. Account deletion has not been completed; please try again.',
        );
    }

    private isMissingAuthIdentity(error: { code?: string; message?: string } | null): boolean {
        return error?.code === 'user_not_found' || /user.*not found/i.test(error?.message || '');
    }

    /**
     * Permanently close the account while preserving only records that have a
     * genuine transaction, safety, fraud, accounting or dispute reason to
     * survive. The User row itself remains as a pseudonymous referential anchor
     * because bids, sales, transactions and shared conversations reference it.
     *
     * Deletion phases:
     *  1. reject unsafe live-auction deletion,
     *  2. persist a private recovery request before erasing anything,
     *  3. checkpoint Storage and Auth cleanup with a fenced server claim,
     *  4. atomically erase application PII and mark the request complete.
     */
    async deleteAccount(userId: string) {
        let request = await this.prisma.accountDeletionRequest.findUnique({ where: { userId } });
        if (request?.completedAt) return this.deletionResult(request.completedAt);

        if (!request) {
            const user = await this.prisma.user.findUnique({ where: { id: userId } });
            if (!user) throw new NotFoundException('User not found');
            if (user.deletedAt) throw new BadRequestException('This account has already been deleted');
            await this.assertNoLiveAuctionCommitments(userId);
            // An insert failure must occur BEFORE any irreversible action.
            // Concurrent confirmations share one durable request per account.
            request = await this.prisma.accountDeletionRequest.upsert({
                where: { userId }, create: { userId }, update: {},
            });
        }

        try {
            const result = await this.resumeAccountDeletion(userId);
            if (result) return result;
        } catch {
            // The worker owns retry from here, including after Auth is gone.
            // Do not report completion merely because the request is durable.
        }
        throw new ServiceUnavailableException(
            'Account deletion is pending and will retry automatically. No further sign-in is required to finish cleanup.',
        );
    }

    private async assertNoLiveAuctionCommitments(userId: string): Promise<void> {
        const liveAuctionAsSeller = await this.prisma.listing.findFirst({
            where: { sellerId: userId, deletedAt: null, auction: { status: 'ACTIVE' } },
            select: { id: true },
        });
        if (liveAuctionAsSeller) {
            throw new BadRequestException(
                'You have a live auction in progress. Please wait for it to end before deleting your account.',
            );
        }

        const activeBid = await this.prisma.bid.findFirst({
            where: { bidderId: userId, deletedAt: null, listing: { auction: { status: 'ACTIVE' } } },
            select: { id: true },
        });
        if (activeBid) {
            throw new BadRequestException(
                'You have an active bid on a live auction. Please wait for it to end before deleting your account.',
            );
        }
    }

    private async eraseCurrentAccountStorage(userId: string): Promise<void> {
        const user = await this.prisma.user.findUnique({ where: { id: userId } });
        if (!user) throw new NotFoundException('Deletion account anchor is missing');

        const [dealerProfile, listings, chatAttachments] = await Promise.all([
            this.prisma.dealerProfile.findUnique({
                where: { userId },
                include: { kyc: true },
            }),
            this.prisma.listing.findMany({
                where: { sellerId: userId },
                select: { images: true },
            }),
            this.prisma.message.findMany({
                where: { senderId: userId, attachmentPath: { not: null } },
                select: { attachmentPath: true },
            }),
        ]);

        await this.removeAccountStorage(
            userId,
            user,
            dealerProfile,
            listings,
            chatAttachments,
        );
    }

    private async checkpointDeletion(userId: string, claimToken: string, phase: DeletionPhase): Promise<void> {
        const result = await this.prisma.accountDeletionRequest.updateMany({
            where: { userId, claimToken, completedAt: null },
            data: { phase, leaseUntil: new Date(Date.now() + DELETION_LEASE_MS), lastFailureCode: null },
        });
        if (result.count !== 1) throw new ServiceUnavailableException('Account deletion claim is no longer current');
    }

    private async claimDeletionRequest(userId: string, claimToken: string): Promise<AccountDeletionRequest | undefined> {
        const claims = await this.prisma.$queryRaw<AccountDeletionRequest[]>`
            UPDATE account_deletion_requests
            SET "claimToken" = ${claimToken}, "leaseUntil" = NOW() + interval '15 minutes',
                attempts = attempts + 1, "updatedAt" = NOW()
            WHERE "userId" = ${userId} AND "completedAt" IS NULL
              AND "nextAttemptAt" <= NOW()
              AND ("leaseUntil" IS NULL OR "leaseUntil" <= NOW())
            RETURNING *
        `;
        return claims[0];
    }

    /** Internal server entry point. Never exposed as an unauthenticated API. */
    async resumeAccountDeletion(userId: string) {
        const claimToken = randomUUID();
        const request = await this.claimDeletionRequest(userId, claimToken);
        if (!request) {
            const existing = await this.prisma.accountDeletionRequest.findUnique({ where: { userId } });
            return existing?.completedAt ? this.deletionResult(existing.completedAt) : null;
        }

        let phase = request.phase as DeletionPhase;
        try {
            // A durable request authorises retry even if the Auth deletion
            // trigger already set User.deletedAt. It never bypasses auctions.
            await this.assertNoLiveAuctionCommitments(userId);
            if (phase === 'STORAGE') {
                await this.eraseCurrentAccountStorage(userId);
                // Commit this before Auth can erase service-owned file pointers.
                await this.checkpointDeletion(userId, claimToken, 'AUTH');
                phase = 'AUTH';
            } else if (phase === 'AUTH') {
                const { data, error } = await this.deletionStorageClient().auth.admin.getUserById(userId);
                if (error && !this.isMissingAuthIdentity(error)) {
                    throw new ServiceUnavailableException('Could not check the sign-in identity');
                }
                if (!error && !data?.user) {
                    throw new ServiceUnavailableException('Sign-in identity status is unavailable');
                }
                if (!data?.user) {
                    // Auth may have succeeded just before a process/DB failure.
                    // The durable STORAGE checkpoint is sufficient; do not
                    // depend on fields already erased by the Auth trigger.
                    await this.checkpointDeletion(userId, claimToken, 'DATABASE');
                    phase = 'DATABASE';
                }
            }

            if (phase === 'AUTH') {
                // Fresh sweep after the durable Storage checkpoint, also on
                // Auth retries: files may have appeared during earlier work.
                // This is not a global write barrier for outstanding JWTs.
                await this.eraseCurrentAccountStorage(userId);
                await this.assertNoLiveAuctionCommitments(userId);
                await this.checkpointDeletion(userId, claimToken, 'AUTH');
                await this.deleteSupabaseIdentity(userId);
                await this.checkpointDeletion(userId, claimToken, 'DATABASE');
                phase = 'DATABASE';
            }
            if (phase !== 'DATABASE') throw new ServiceUnavailableException('Unknown account deletion phase');
            return await this.eraseAccountDatabase(userId, claimToken);
        } catch (error) {
            // Backoff is capped, attempts are not: an erased Auth identity must
            // never strand unfinished cleanup behind an exhausted retry limit.
            const delay = Math.min(3_600_000, 30_000 * 2 ** Math.min(request.attempts - 1, 7));
            try {
                await this.prisma.accountDeletionRequest.updateMany({
                    where: { userId, claimToken, completedAt: null },
                    data: {
                        claimToken: null, leaseUntil: null,
                        nextAttemptAt: new Date(Date.now() + delay),
                        // Finite phase codes only; no provider errors or PII.
                        lastFailureCode: error instanceof BadRequestException ? 'LIVE_AUCTION' : phase,
                    },
                });
            } catch {
                this.logger.error('Deletion retry checkpoint unavailable; the lease will expire for recovery.');
            }
            throw error;
        }
    }

    private async eraseAccountDatabase(userId: string, claimToken: string) {
        const dealerProfile = await this.prisma.dealerProfile.findUnique({
            where: { userId }, include: { kyc: true },
        });

        const deletedAt = new Date();
        const deletedEmail = `deleted-${userId}@${DELETED_EMAIL_DOMAIN}`;

        await this.prisma.$transaction(async (tx) => {
            // Token-fenced update also holds this request's row lock until
            // commit. A stale worker cannot erase data or mark work complete.
            const current = await tx.accountDeletionRequest.updateMany({
                where: { userId, claimToken, phase: 'DATABASE', completedAt: null },
                data: { leaseUntil: new Date(Date.now() + DELETION_LEASE_MS) },
            });
            if (current.count !== 1) throw new ServiceUnavailableException('Account deletion claim is no longer current');
            // Remove transient/personal records that have no reason to survive
            // an account deletion.
            await tx.addressVerification.deleteMany({ where: { userId } });
            await tx.notification.deleteMany({ where: { userId } });
            await tx.watchlistItem.deleteMany({ where: { userId } });
            await tx.analyticsEvent.deleteMany({ where: { userId } });

            // Unfinished enquiries are not accounting records. Completed or
            // accepted financial/insurance records remain linked only to the
            // pseudonymous account anchor for audit/legal history.
            await tx.financeApplication.deleteMany({
                where: { userId, status: { in: ['PENDING', 'REJECTED'] } },
            });
            await tx.insuranceQuote.deleteMany({
                where: { userId, status: { in: ['PENDING', 'QUOTED', 'EXPIRED', 'REJECTED'] } },
            });

            // Remove contact/financial-preference data from TradeXchange leads
            // while preserving a non-identifying lifecycle record.
            await tx.serviceLead.updateMany({
                where: { customerId: userId },
                data: {
                    customerId: null,
                    fullName: null,
                    email: null,
                    phone: null,
                    postcode: null,
                    summary: null,
                    depositPence: null,
                    termMonths: null,
                    monthlyBudgetPence: null,
                    employmentStatus: null,
                    annualIncomePence: null,
                    consentToProviderContact: false,
                    consentRecordedAt: null,
                    anonymizedAt: deletedAt,
                    closedAt: deletedAt,
                },
            });
            await tx.serviceLead.updateMany({
                where: { customerId: null, anonymizedAt: deletedAt, status: 'OPEN' },
                data: { status: 'EXPIRED' },
            });

            // CRM/HPI/sale rows can contain snapshots that would otherwise keep
            // name, email, phone or postcode after the account itself is erased.
            await tx.lead.updateMany({
                where: { buyerId: userId },
                data: {
                    buyerId: null,
                    buyerName: 'Deleted user',
                    buyerEmail: null,
                    buyerPhone: null,
                    notes: null,
                    nextFollowUpAt: null,
                },
            });
            await tx.sale.updateMany({
                where: { buyerId: userId },
                data: {
                    buyerName: null,
                    buyerEmail: null,
                    buyerPostcode: null,
                },
            });
            await tx.hpiReportEmailRequest.updateMany({
                where: { buyerId: userId },
                data: { buyerEmail: deletedEmail },
            });
            await tx.sellerReview.updateMany({
                where: { reviewerId: userId },
                data: { comment: null },
            });

            // Delete only this author's ordinary conversation text. Evidence
            // decisions use relations at deletion time, including closed cases.
            await tx.message.updateMany({
                where: {
                    senderId: userId,
                    reports: { none: {} },
                    chatRoom: { is: {
                        context: { not: 'DISPUTE' },
                        disputeAsSource: null, disputeCase: null,
                        reports: { none: {} },
                        NOT: [
                            { listing: { is: { sale: { isNot: null } } } },
                            { listing: { is: { disputes: { some: {} } } } },
                            { serviceJob: { is: { OR: [
                                { payment: { isNot: null } },
                                { status: { in: ['PAID','IN_PROGRESS','COMPLETED','RELEASED','DISPUTED'] } },
                            ] } } },
                        ],
                    } },
                },
                data: { content: '[Message removed]', clientMessageId: null },
            });

            // User-authored private attachment files have already been erased.
            // Keep message text only where the shared transcript itself is a
            // legitimate transaction/safety record, but remove file pointers.
            await tx.message.updateMany({
                where: { senderId: userId },
                data: {
                    attachmentPath: null,
                    attachmentName: null,
                    attachmentMime: null,
                    attachmentSize: null,
                },
            });

            // Withdraw unfinished listings and remove seller-authored media,
            // free text and precise location from every retained listing.
            await tx.listing.updateMany({
                where: {
                    sellerId: userId,
                    deletedAt: null,
                    status: { in: ['DRAFT', 'PENDING_REVIEW', 'ACTIVE'] },
                },
                data: { status: 'WITHDRAWN' },
            });
            await tx.listing.updateMany({
                where: { sellerId: userId },
                data: {
                    images: [],
                    videoUrls: [],
                    description: null,
                    location: null,
                    latitude: null,
                    longitude: null,
                    notOwnerRelationship: null,
                },
            });

            // Dealer/sole-trader KYC identity evidence is intentionally erased
            // rather than retained as general marketplace history.
            if (dealerProfile) {
                if (dealerProfile.kyc) {
                    await tx.dealerKyc.deleteMany({ where: { id: dealerProfile.kyc.id } });
                }
                await tx.dealerInvite.deleteMany({
                    where: { dealerProfileId: dealerProfile.id },
                });
                await tx.dealerStaff.updateMany({
                    where: { dealerProfileId: dealerProfile.id },
                    data: { isActive: false },
                });
                await tx.dealerProfile.update({
                    where: { id: dealerProfile.id },
                    data: {
                        companyName: `Deleted business ${dealerProfile.id.slice(0, 8)}`,
                        vatNumber: `DELETED-${dealerProfile.id}`,
                        registrationNumber: null,
                        businessAddress: null,
                        logo: null,
                        description: null,
                        phone: null,
                        website: null,
                        openingHours: {},
                        isVerified: false,
                        verificationDate: null,
                        deletedAt,
                    },
                });
            }

            // Remove this person's membership in other dealer teams.
            await tx.dealerStaff.deleteMany({ where: { userId } });

            const contractor = await tx.contractorProfile.findUnique({
                where: { userId },
                select: { id: true },
            });
            if (contractor) {
                await tx.contractorCapability.updateMany({
                    where: { contractorId: contractor.id },
                    data: {
                        status: 'SUSPENDED',
                        verificationStatus: 'NOT_SUBMITTED',
                        jobNationwide: false,
                        jobPostcodeAreas: [],
                        leadNationwide: false,
                        leadPostcodeAreas: [],
                        leadMinVehicleValuePence: null,
                        leadMaxVehicleValuePence: null,
                        leadMinVehicleYear: null,
                        leadMaxVehicleMileage: null,
                        leadMinAnnualIncomePence: null,
                        leadFinanceTermMinMonths: null,
                        leadFinanceTermMaxMonths: null,
                        leadWarrantyLevels: [],
                        leadWarrantyMinMonths: null,
                        leadWarrantyMaxMonths: null,
                    } as any,
                });
                await tx.contractorProfile.update({
                    where: { id: contractor.id },
                    data: {
                        businessName: null,
                        phone: null,
                        serviceTypes: [],
                        serviceArea: null,
                        certifications: [],
                        deletedAt,
                    },
                });
            }

            const partnerProfiles = await tx.partnerProfile.findMany({
                where: {
                    OR: [
                        { financeUserId: userId },
                        { insuranceUserId: userId },
                    ],
                },
                select: { id: true },
            });
            for (const partner of partnerProfiles) {
                await tx.partnerProfile.update({
                    where: { id: partner.id },
                    data: {
                        companyName: `Deleted partner ${partner.id.slice(0, 8)}`,
                        apiKey: `deleted-${partner.id}`,
                        callbackUrl: null,
                        isActive: false,
                        deletedAt,
                    },
                });
            }

            // Keep only the minimum pseudonymous row needed by retained shared
            // transaction/safety records. Stripe identifiers are retained here
            // solely because refunds, chargebacks or unsettled payouts may still
            // need to be reconciled after account closure.
            await tx.user.update({
                where: { id: userId },
                data: {
                    deletedAt,
                    email: deletedEmail,
                    passwordHash: SELF_DELETED_PASSWORD_MARKER,
                    firstName: 'Deleted',
                    lastName: 'User',
                    phone: null,
                    profileImage: null,
                    isEmailVerified: false,
                    isPhoneVerified: false,
                    isAddressVerified: false,
                    addressVerifiedAt: null,
                    bankAccountName: null,
                    bankSortCode: null,
                    bankAccountNumber: null,
                    notifyOnSale: false,
                    showPublicProfile: false,
                    location: null,
                    postcode: null,
                    preferences: {},
                },
            });
            await tx.accountDeletionRequest.update({
                where: { userId },
                data: {
                    phase: 'COMPLETED', completedAt: deletedAt,
                    claimToken: null, leaseUntil: null, lastFailureCode: null,
                },
            });
        });

        this.logger.log(`Completed account erasure for ${userId}`);
        return this.deletionResult(deletedAt);
    }

    private deletionResult(deletedAt: Date) {
        return {
            success: true,
            deletedAt,
            retainedRecordClasses: [
                'completed transactions and payments',
                'auction bids/offers and completed sales',
                'dispute/moderation records',
                'transactional chat text without private attachments',
                'Stripe identifiers needed for refunds, chargebacks or unsettled payouts',
            ],
        };
    }

    /**
     * Update basic profile fields for the authenticated user.
     */
    async updateProfile(
        userId: string,
        data: {
            firstName?: string;
            lastName?: string;
            phone?: string;
            profileImage?: string;
            notifyOnSale?: boolean;
            showPublicProfile?: boolean;
            location?: string;
            postcode?: string;
            preferences?: Record<string, any>;
        },
    ) {
        const user = await this.prisma.user.findUnique({
            where: { id: userId },
        });

        if (!user) {
            throw new NotFoundException('User not found');
        }

        if (data.phone !== undefined && data.phone !== null && data.phone.trim() !== '') {
            assertValidPhone(data.phone);
        }

        if (data.preferences !== undefined && (!data.preferences || typeof data.preferences !== 'object' || Array.isArray(data.preferences))) {
            throw new BadRequestException('Preferences must be an object.');
        }
        const updated = await this.prisma.$transaction(async tx => {
            await tx.user.update({
                where: { id: userId },
                data: {
                    ...(data.firstName !== undefined && { firstName: data.firstName }),
                    ...(data.lastName !== undefined && { lastName: data.lastName }),
                    ...(data.phone !== undefined && { phone: data.phone }),
                    ...(data.profileImage !== undefined && { profileImage: data.profileImage }),
                    ...(data.notifyOnSale !== undefined && { notifyOnSale: data.notifyOnSale }),
                    ...(data.showPublicProfile !== undefined && { showPublicProfile: data.showPublicProfile }),
                    ...(data.location !== undefined && { location: data.location }),
                    ...(data.postcode !== undefined && { postcode: data.postcode }),

                },
                select: { id: true },
            });

            if (data.preferences !== undefined) {
                // Older clients submit their entire preferences object. Ignore the
                // reserved layout key so those clients cannot bypass revision checks
                // or erase a newer layout when saving unrelated account settings.
                const { businessDashboardLayouts: _reservedLayout, ...allowedPreferences } = data.preferences;
                const patch = JSON.stringify(allowedPreferences);
                // Merge in SQL while holding this user's row lock. Concurrent layout
                // saves and unrelated profile preferences cannot erase one another.
                await tx.$executeRaw`UPDATE users SET preferences = COALESCE(preferences, '{}'::jsonb) || ${patch}::jsonb WHERE id=${userId}`;
            }
            return tx.user.findUniqueOrThrow({ where: { id: userId }, include: { dealerProfile: true, contractorProfile: true } });
        });
        const { passwordHash: _, ...safeUser } = updated;
        return safeUser;
    }

    /**
     * Roles a signed-in user may move themselves into, unassisted.
     *
     * Everything absent from this list is privileged and must be granted by an
     * admin, never by the account itself:
     *   ADMIN                       — full platform control
     *   FINANCE_PARTNER / INSURANCE_PARTNER — partner dashboards and lead access
     *
     * DEALER is self-serve on purpose: it only unlocks the dealer dashboard in
     * limited mode, and everything that matters behind it (bidding, payouts)
     * additionally requires an approved KYC review.
     *
     * CONTRACTOR is self-serve for the same reason. The role alone grants
     * nothing: taking Trade Exchange work requires an admin-APPROVED
     * ContractorCapability for that service, and payouts require Stripe
     * Connect onboarding. The role is the door to the application form, not
     * to the work.
     */
    /**
     * Switch the caller's own account between self-service roles.
     *
     * This used to write whatever role it was handed, straight to the database,
     * for any authenticated caller — so any signed-in buyer could POST
     * `{ newRole: 'ADMIN' }` and take over the platform. The allowlist below is
     * the fix; do not replace it with a denylist, because a new privileged role
     * added to the enum would then be self-grantable by default.
     */
    async requestRoleElevation(userId: string, newRole: UserRole) {
        const user = await this.prisma.user.findUnique({
            where: { id: userId },
        });

        if (!user) {
            throw new NotFoundException('User not found');
        }

        if (!SELF_SERVICE_USER_ROLES.includes(newRole)) {
            // Deliberately vague to the caller, loud in the logs: probing this
            // endpoint for privileged roles is not something a real user does.
            this.logger.warn(
                `Blocked self-service role escalation: user ${userId} (${user.role}) requested ${newRole}`,
            );
            throw new ForbiddenException(
                'That account type has to be set up by our team. Contact support to request it.',
            );
        }

        // An admin must not be able to drop their own privileges through the
        // self-service door — a hijacked admin session could use it to hide the
        // takeover, and a real admin has no reason to demote themselves here.
        if (user.role === UserRole.ADMIN) {
            throw new ForbiddenException('Admin accounts cannot change their own role.');
        }

        await assertDealerRoleRetained(this.prisma, userId, newRole);

        const updated = await this.prisma.user.update({
            where: { id: userId },
            data: { role: newRole },
        });

        this.logger.log(`Role change: user ${userId} ${user.role} -> ${newRole}`);

        const { passwordHash: _, ...safeUser } = updated;
        return safeUser;
    }

    /**
     * Create or update a Dealer profile for the authenticated user.
     */
    async updateDealerProfile(
        userId: string,
        data: {
            companyName?: string;
            vatNumber?: string;
            registrationNumber?: string;
            businessAddress?: string;
            phone?: string;
            website?: string;
            description?: string;
            logo?: string;
            warrantyOffered?: boolean;
            warrantyDetails?: string | null;
            financeOffered?: boolean;
            deliveryServicesEnabled?: boolean;
            inspectionServicesEnabled?: boolean;
            financeDetails?: string | null;
        },
    ) {
        const user = await this.prisma.user.findUnique({
            where: { id: userId },
        });

        if (!user) {
            throw new NotFoundException('User not found');
        }

        if (data.phone !== undefined && data.phone !== null && data.phone.trim() !== '') {
            assertValidPhone(data.phone);
        }

        // Whitelist the fields a dealer may set about themselves. The `data`
        // type says these are the only keys, but the controller hands this the
        // raw request body (`@Body() body: any`), so the type proves nothing at
        // runtime. Spreading the body straight into Prisma let a dealer PATCH
        // `{ isVerified: true }` and self-approve past KYC — appearing to admins
        // as a verified dealer without any review. Build the update explicitly:
        // isVerified and verificationDate live only on the admin KYC-approval
        // path and must never be writable from this endpoint.
        const raw = data as Record<string, unknown>;
        const allowed: Record<string, unknown> = {};
        for (const key of [
            'companyName', 'vatNumber', 'registrationNumber', 'businessAddress',
            'phone', 'website', 'description', 'logo', 'openingHours',
        ]) {
            if (raw[key] !== undefined) allowed[key] = raw[key];
        }
        for (const key of ['description', 'businessAddress', 'phone', 'website']) {
            if (raw[key] !== undefined) {
                if (typeof raw[key] !== 'string' || raw[key].length > (key === 'description' ? 2000 : 500)) {
                    throw new BadRequestException(`Invalid ${key} business profile field`);
                }
                allowed[key] = (raw[key] as string).trim();
            }
        }
        for (const field of ['warrantyOffered', 'financeOffered', 'deliveryServicesEnabled', 'inspectionServicesEnabled'] as const) {
            if (raw[field] !== undefined) {
                if (typeof raw[field] !== 'boolean') throw new BadRequestException(`${field} must be true or false`);
                allowed[field] = raw[field];
            }
        }
        for (const field of ['warrantyDetails', 'financeDetails'] as const) {
            if (raw[field] !== undefined) {
                if (raw[field] !== null && typeof raw[field] !== 'string') {
                    throw new BadRequestException(`${field} must be text`);
                }
                if (typeof raw[field] === 'string' && raw[field].length > 1000) {
                    throw new BadRequestException(`${field} must be 1,000 characters or fewer`);
                }
                allowed[field] = typeof raw[field] === 'string' ? raw[field].trim() || null : null;
            }
        }

        // On create, companyName is required — fall back to a placeholder so the
        // upsert doesn't fail when a dealer saves partial info before KYC.
        const existing = await this.prisma.dealerProfile.findUnique({ where: { userId: user.id } });
        for (const prefix of ['warranty', 'finance'] as const) {
            const offeredKey = prefix === 'warranty' ? 'warrantyOffered' : 'financeOffered';
            const detailsKey = prefix === 'warranty' ? 'warrantyDetails' : 'financeDetails';
            const offered = allowed[offeredKey] ?? existing?.[offeredKey] ?? false;
            if (offered === false) allowed[detailsKey] = null;
        }

        if (existing) {
            // Allow update if a profile already exists (handles OAuth role-sync edge cases)
            return this.prisma.dealerProfile.update({
                where: { userId: user.id },
                data: allowed,
            });
        }

        // Enforce DEALER role only when creating a new dealer profile
        if (user.role !== UserRole.DEALER) {
            throw new BadRequestException(
                'Only users with the DEALER role can have a dealer profile',
            );
        }

        return this.prisma.dealerProfile.create({
            data: {
                userId: user.id,
                companyName: data.companyName || `${user.firstName || 'Dealer'}'s Dealership`,
                vatNumber: data.vatNumber || `PENDING-${user.id.slice(0, 8)}`,
                registrationNumber: data.registrationNumber,
                businessAddress: data.businessAddress,
                phone: data.phone,
                website: data.website,
                description: data.description,
                logo: data.logo,
                warrantyOffered: allowed.warrantyOffered !== false,
                warrantyDetails: allowed.warrantyDetails as string | null | undefined,
                financeOffered: allowed.financeOffered !== false,
                deliveryServicesEnabled: allowed.deliveryServicesEnabled !== false,
                inspectionServicesEnabled: allowed.inspectionServicesEnabled !== false,
                financeDetails: allowed.financeDetails as string | null | undefined,
                openingHours: allowed.openingHours as any,
            },
        });
    }

    /**
     * Sync user from Supabase (Legacy Frontend Support).
     * Creates a user record if it doesn't exist.
     * Accepts id or supabaseAuthId; optionally persists role.
     */
    async syncUser(data: {
        id?: string;
        supabaseAuthId?: string;
        email: string;
        /** Supplied only by AuthService.getSupabaseIdentity, never the request body. */
        isEmailVerified?: boolean;
        firstName?: string;
        lastName?: string;
        role?: UserRole;
    }) {
        const email = data.email.toLowerCase().trim();
        const userId = data.id ?? data.supabaseAuthId;

        // A role chosen at signup may only be one the user is allowed to grant
        // themselves — the same allowlist that governs /users/elevate. ADMIN,
        // FINANCE_PARTNER and INSURANCE_PARTNER are privileged and set by staff,
        // never self-declared through the sync payload.
        const requestedRole =
            data.role && isSelfServiceUserRole(data.role) ? data.role : undefined;

        const update = {
            // Preserve trusted OAuth/email confirmation on the very first sync.
            // A false/absent value must not undo an already confirmed account.
            ...(data.isEmailVerified === true && { isEmailVerified: true }),
            // Login sync must not overwrite an established account role.
            ...(data.firstName && { firstName: data.firstName }),
            ...(data.lastName && { lastName: data.lastName }),
        };
        let isNewUser = false;
        let user = await this.prisma.user.findUnique({ where: { email } });
        if (user) {
            user = await this.prisma.user.update({ where: { email }, data: update });
        } else {
            try {
                // The unique database insert, not an earlier read, decides who
                // owns onboarding and the first-registration conversion.
                user = await this.prisma.user.create({
                    data: {
                        ...(userId && { id: userId }),
                        email,
                        isEmailVerified: data.isEmailVerified === true,
                        firstName: data.firstName,
                        lastName: data.lastName,
                        ...(requestedRole !== undefined && { role: requestedRole }),
                        passwordHash: 'SUPABASE_EXTERNAL_AUTH',
                    },
                });
                isNewUser = true;
            } catch (error: any) {
                if (error?.code !== 'P2002') throw error;
                // Only recover a concurrent insert of this email. An unrelated
                // ID collision must fail rather than claim another account.
                const existing = await this.prisma.user.findUnique({ where: { email } });
                if (!existing) throw error;
                user = await this.prisma.user.update({ where: { email }, data: update });
            }
        }

        // A genuinely new local account gets two durable onboarding surfaces:
        // a role-aware email and an in-app "Start Here" notification. Keep both
        // asynchronous so a temporary email/provider problem never blocks signup.
        if (isNewUser) {
            const guide = getAccountOnboardingGuide(user.role);

            void this.emailService
                .sendWelcomeEmail(user.email, user.firstName || undefined, user.role)
                .catch((error: any) => {
                    this.logger.error(`Welcome email failed for ${user.email}: ${error?.message || error}`);
                });

            void this.prisma.notification.create({
                data: {
                    userId: user.id,
                    type: 'ACCOUNT_WELCOME',
                    title: guide.notificationTitle,
                    message: guide.notificationMessage,
                    actionType: 'OPEN_GETTING_STARTED',
                    data: {
                        link: '/auth/registration-complete',
                        accountLabel: guide.accountLabel,
                        dashboardPath: guide.dashboardPath,
                    },
                },
            }).catch((error: any) => {
                this.logger.error(`Welcome notification failed for ${user.email}: ${error?.message || error}`);
            });
        }

        // `isNewUser` is the authoritative "a brand-new account was just
        // created" signal — it can only ever be true once per account, on the
        // request that actually inserted the row. The frontend uses it to fire
        // the Google Ads "Completed Seller Registration" conversion, which must
        // never fire on a login, a dashboard refresh, or a return visit.
        // Deriving newness client-side (e.g. from how recent user.created_at
        // looks) would be a guess; this is a fact.
        return { user, isNewUser };
    }

    /**
     * Start address verification: generates a one-time code, stores its hash,
     * and emails it to the user's account email address.
     */
    async startAddressVerification(userId: string, address: string) {
        const user = await this.prisma.user.findUnique({ where: { id: userId } });
        if (!user) {
            throw new NotFoundException('User not found');
        }

        const code = String(Math.floor(100000 + Math.random() * 900000));
        const codeHash = await bcrypt.hash(code, BCRYPT_ROUNDS);
        const expiresAt = new Date(Date.now() + VERIFICATION_CODE_TTL_MS);

        await this.prisma.addressVerification.create({
            data: { userId, address, codeHash, expiresAt },
        });

        const name = user.firstName || 'there';
        await this.emailService.sendAddressVerificationCodeEmail(user.email, name, code, address);

        return { address, expiresAt, message: `We've emailed a 6-digit verification code to ${user.email}.` };
    }

    /**
     * Confirm address verification using the most recent unconsumed code for the user.
     */
    async confirmAddressVerification(userId: string, code: string) {
        const verification = await this.prisma.addressVerification.findFirst({
            where: { userId, consumedAt: null },
            orderBy: { createdAt: 'desc' },
        });

        if (!verification) {
            throw new BadRequestException('No pending verification found. Please request a new code.');
        }

        if (verification.expiresAt < new Date()) {
            throw new BadRequestException('This code has expired. Please request a new one.');
        }

        if (verification.attempts >= MAX_VERIFICATION_ATTEMPTS) {
            throw new BadRequestException('Too many incorrect attempts. Please request a new code.');
        }

        const isMatch = await bcrypt.compare(code, verification.codeHash);
        if (!isMatch) {
            await this.prisma.addressVerification.update({
                where: { id: verification.id },
                data: { attempts: { increment: 1 } },
            });
            throw new BadRequestException('Incorrect code. Please try again.');
        }

        const now = new Date();
        await this.prisma.$transaction([
            this.prisma.addressVerification.update({
                where: { id: verification.id },
                data: { consumedAt: now },
            }),
            this.prisma.user.update({
                where: { id: userId },
                data: { isAddressVerified: true, addressVerifiedAt: now, location: verification.address },
            }),
        ]);

        return { verified: true, address: verification.address, verifiedAt: now };
    }

    /**
     * Create (or retrieve) a Stripe Express account for the user and return
     * a one-time onboarding link.
     */
    private safeConnectRedirectUrl(value: string, field: 'returnUrl' | 'refreshUrl') {
        let parsed: URL;
        try {
            parsed = new URL(value);
        } catch {
            throw new BadRequestException(`${field} must be a valid CarMazium URL`);
        }

        const configuredOrigin = new URL(
            resolveFrontendUrl(this.config.get<string>('FRONTEND_URL')),
        ).origin;
        const allowedOrigins = new Set([
            configuredOrigin,
            'https://carmazium.com',
            'https://www.carmazium.com',
        ]);
        if (process.env.NODE_ENV !== 'production') {
            allowedOrigins.add('http://localhost:3000');
            allowedOrigins.add('http://127.0.0.1:3000');
        }

        if (!allowedOrigins.has(parsed.origin)) {
            throw new BadRequestException(
                `${field} must return to an approved CarMazium origin`,
            );
        }
        if (parsed.protocol !== 'https:' && !parsed.hostname.match(/^(localhost|127\.0\.0\.1)$/)) {
            throw new BadRequestException(`${field} must use HTTPS`);
        }
        return parsed.toString();
    }

    async createConnectOnboardingLink(userId: string, returnUrl: string, refreshUrl: string) {
        const safeReturnUrl = this.safeConnectRedirectUrl(returnUrl, 'returnUrl');
        const safeRefreshUrl = this.safeConnectRedirectUrl(refreshUrl, 'refreshUrl');

        const user = await this.prisma.user.findUnique({
            where: { id: userId },
            select: { id: true, email: true, stripeConnectAccountId: true },
        });
        if (!user) throw new NotFoundException('User not found');

        const stripe = await this.getStripe();

        // Create Express account on first call; reuse on subsequent calls
        let accountId = user.stripeConnectAccountId;
        if (!accountId) {
            const account = await stripe.accounts.create({
                type: 'express',
                country: 'GB',
                email: user.email,
                capabilities: {
                    card_payments: { requested: true },
                    transfers: { requested: true },
                },
            });
            accountId = account.id;
            await this.prisma.user.update({
                where: { id: userId },
                data: { stripeConnectAccountId: accountId },
            });
        }

        const link = await stripe.accountLinks.create({
            account: accountId,
            return_url: safeReturnUrl,
            refresh_url: safeRefreshUrl,
            type: 'account_onboarding',
        });

        return { url: link.url };
    }

    /**
     * Check whether the user's Stripe Connect account has completed onboarding.
     */
    async getConnectStatus(userId: string) {
        const user = await this.prisma.user.findUnique({
            where: { id: userId },
            select: { stripeConnectAccountId: true, stripeConnectOnboardingComplete: true },
        });
        if (!user) throw new NotFoundException('User not found');

        if (!user.stripeConnectAccountId) {
            return { connected: false, onboardingComplete: false };
        }

        const stripe = await this.getStripe();
        const account = await stripe.accounts.retrieve(user.stripeConnectAccountId);
        // details_submitted is the authoritative flag — it becomes true only after
        // the seller actually completes Stripe's onboarding wizard. charges_enabled
        // and payouts_enabled can be true in test mode immediately after account
        // creation, before the seller has submitted anything.
        const complete = !!(
            account.details_submitted &&
            account.charges_enabled &&
            account.payouts_enabled &&
            (!account.requirements?.currently_due || account.requirements.currently_due.length === 0)
        );

        // Persist completion state so other services can check without hitting Stripe
        if (complete && !user.stripeConnectOnboardingComplete) {
            await this.prisma.user.update({
                where: { id: userId },
                data: { stripeConnectOnboardingComplete: true },
            });
        } else if (!complete && user.stripeConnectOnboardingComplete) {
            // Requirements were added back (e.g. Stripe requested more info) — mark incomplete
            await this.prisma.user.update({
                where: { id: userId },
                data: { stripeConnectOnboardingComplete: false },
            });
        }

        return {
            connected: true,
            onboardingComplete: complete,
            accountId: user.stripeConnectAccountId,
            chargesEnabled: account.charges_enabled,
            payoutsEnabled: account.payouts_enabled,
            detailsSubmitted: account.details_submitted,
        };
    }

    async updateBankDetails(
        userId: string,
        dto: {
            bankAccountName?: string;
            bankSortCode?: string;
            bankAccountNumber?: string;
            payoutPreference?: string;
        },
    ) {
        dto = normalizeBankDetails(dto);
        const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
        if (!user) throw new NotFoundException('User not found');

        return this.prisma.user.update({
            where: { id: userId },
            data: {
                ...(dto.bankAccountName !== undefined && { bankAccountName: dto.bankAccountName }),
                ...(dto.bankSortCode !== undefined && { bankSortCode: dto.bankSortCode }),
                ...(dto.bankAccountNumber !== undefined && { bankAccountNumber: dto.bankAccountNumber }),
                ...(dto.payoutPreference !== undefined && { payoutPreference: dto.payoutPreference }),
            },
            select: {
                bankAccountName: true,
                bankSortCode: true,
                bankAccountNumber: true,
                payoutPreference: true,
            },
        });
    }
}
