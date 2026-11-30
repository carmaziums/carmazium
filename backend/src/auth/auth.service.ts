import { SELF_DELETED_PASSWORD_MARKER } from '../users/account-deletion';
import {
    Injectable,
    ConflictException,
    UnauthorizedException,
    BadRequestException,
    Logger,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { EmailService } from '../email/email.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { UserRole } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { isSelfServiceUserRole } from '../core/account-roles';
import { getAccountOnboardingGuide } from '../core/account-onboarding';
import { verifySupabaseJwt } from '../core/supabase-jwt';
import { EmailDeliveryService } from '../email/email-delivery.service';
import { Optional } from '@nestjs/common';
import { resolveFrontendUrl } from '../core/frontend-url';

const BCRYPT_ROUNDS = 12;

/**
 * How long a session may serve its cached user before the database is asked
 * again. Bounds how long a ban, role change or KYC approval can lag behind
 * reality for a signed-in user.
 */
export const SESSION_USER_TTL_MS = 30_000;

/** Bot identities can author system messages but cannot authenticate. */
export function isNonInteractiveAccount(userId: string | null | undefined): boolean {
    const botId = process.env.MAZIUM_SUPPORT_BOT_USER_ID?.trim();
    return !!botId && !!userId && userId === botId;
}


/**
 * Drop fields that must never sit in the session store or an /auth response:
 * the password hash and the brute-force counters.
 */
function stripSecrets<T extends Record<string, any>>(user: T): Omit<T, 'passwordHash' | 'loginAttempts' | 'lockoutUntil'> {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { passwordHash, loginAttempts, lockoutUntil, ...rest } = user;
    return rest;
}



@Injectable()
export class AuthService {
    private readonly logger = new Logger(AuthService.name);
    private supabase: SupabaseClient;
    private supabaseUrl: string | undefined;
    /** token -> resolved user, so Bearer-only clients don't hit the DB on every call. */
    private tokenUserCache = new Map<string, { user: Record<string, any>; until: number }>();

    private async processPendingInvitations(user: any) {
        try {
            const invites = await this.prisma.dealerInvite.findMany({
                where: { email: user.email.toLowerCase().trim() }
            });

            if (invites.length > 0) {
                await Promise.all(invites.map(invite => 
                    this.prisma.dealerStaff.create({
                        data: {
                            userId: user.id,
                            dealerProfileId: invite.dealerProfileId,
                            role: invite.role,
                        }
                    })
                ));

                await this.prisma.dealerInvite.deleteMany({
                    where: { email: user.email.toLowerCase().trim() }
                });

                this.logger.log(`Auto-processed ${invites.length} dealership invitations for ${user.email}`);
            }
        } catch (err: any) {
            this.logger.error(`Failed to process invitations for ${user.email}: ${err.message}`);
        }
    }

    constructor(
        private readonly prisma: PrismaService,
        private readonly emailService: EmailService,
        @Optional() private readonly delivery?: EmailDeliveryService,
    ) {
        const supabaseUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
        const supabaseKey = process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

        // Validate the URL before passing to createClient — an invalid/empty
        // string causes @supabase/supabase-js to throw at construction time
        // and crash the whole NestJS process on startup.
        let validatedUrl = 'https://placeholder.supabase.co';
        if (supabaseUrl) {
            try {
                new URL(supabaseUrl);
                validatedUrl = supabaseUrl;
            } catch {
                this.logger.error(
                    `SUPABASE_URL "${supabaseUrl}" is malformed — falling back to placeholder. ` +
                    'Copy backend/.env.example → backend/.env and fill in the correct value.',
                );
            }
        } else {
            this.logger.warn('SUPABASE_URL not set — Supabase token verification will fail. See backend/.env.example.');
        }

        this.supabaseUrl = supabaseUrl ? validatedUrl.replace(/\/+$/, '') : undefined;
        this.supabase = createClient(validatedUrl, supabaseKey || 'placeholder-key');
    }

    private sendNewAccountOnboarding(user: {
        id: string;
        email: string;
        firstName?: string | null;
        role?: string | null;
    }) {
        const guide = getAccountOnboardingGuide(user.role);

        void this.emailService
            .sendWelcomeEmail(user.email, user.firstName || undefined, user.role || 'BUYER')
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

    async register(dto: RegisterDto) {
        // Check for existing user
        const existing = await this.prisma.user.findUnique({
            where: { email: dto.email.toLowerCase().trim() },
        });

        if (existing) {
            throw new ConflictException('An account with this email already exists');
        }

        if (dto.role && !isSelfServiceUserRole(dto.role)) {
            this.logger.warn(
                `Blocked privileged role during direct registration: ${dto.email} requested ${dto.role}`,
            );
            throw new BadRequestException('That account type cannot be self-registered.');
        }

        // Hash the password
        const passwordHash = await bcrypt.hash(dto.password, BCRYPT_ROUNDS);

        // Create the user
        const user = await this.prisma.user.create({
            data: {
                email: dto.email.toLowerCase().trim(),
                passwordHash,
                firstName: dto.firstName,
                lastName: dto.lastName,
                phone: dto.phone,
                role: dto.role || UserRole.BUYER,
            },
        });

        // Process any pending dealership invitations
        await this.processPendingInvitations(user);
        this.sendNewAccountOnboarding(user);

        // Return user without password hash
        const safeUser = stripSecrets(user);
        return safeUser;
    }

    /**
     * Validate login credentials.
     * Returns the user if email + password match, otherwise throws.
     */
    async login(dto: LoginDto) {
        const user = await this.prisma.user.findUnique({
            where: { email: dto.email.toLowerCase().trim() },
        });

        if (!user || !user.passwordHash) {
            throw new UnauthorizedException('Invalid email or password');
        }

        // Check if account is locked
        if (user.lockoutUntil && user.lockoutUntil > new Date()) {
            const minutesLeft = Math.ceil((user.lockoutUntil.getTime() - Date.now()) / 60000);
            throw new UnauthorizedException(`Account locked. Try again in ${minutesLeft} minutes.`);
        }

        const passwordValid = await bcrypt.compare(dto.password, user.passwordHash);

        if (!passwordValid) {
            // Atomic increment: a read-then-write count lets parallel guesses
            // all see the same value and slip past the lockout threshold.
            const { loginAttempts } = await this.prisma.user.update({
                where: { id: user.id },
                data: { loginAttempts: { increment: 1 } },
                select: { loginAttempts: true },
            });
            if (loginAttempts >= 5) {
                await this.prisma.user.update({
                    where: { id: user.id },
                    data: { lockoutUntil: new Date(Date.now() + 15 * 60 * 1000) },
                });
            }

            throw new UnauthorizedException('Invalid email or password');
        }

        // Reset attempts on successful login
        await this.prisma.user.update({
            where: { id: user.id },
            data: {
                loginAttempts: 0,
                lockoutUntil: null,
            },
        });

        // Return user without password hash
        const safeUser = stripSecrets(user);
        return safeUser;
    }

    /**
     * Reset/Change user password
     */
    async resetPassword(userId: string, dto: any) {
        const user = await this.prisma.user.findUnique({
            where: { id: userId },
        });

        if (!user) {
            throw new UnauthorizedException('User not found');
        }

        // If user is authenticated via Supabase external auth, they should reset password via Supabase
        if (user.passwordHash === 'SUPABASE_EXTERNAL_AUTH') {
            throw new ConflictException('Please reset your password via your external authentication provider');
        }

        // Verify old password
        const oldPasswordValid = await bcrypt.compare(dto.oldPassword, user.passwordHash || '');
        if (!oldPasswordValid) {
            throw new UnauthorizedException('Current password is incorrect');
        }

        // Hash new password
        const newPasswordHash = await bcrypt.hash(dto.newPassword, BCRYPT_ROUNDS);

        // Update user
        await this.prisma.user.update({
            where: { id: userId },
            data: {
                passwordHash: newPasswordHash,
            },
        });

        return { success: true, message: 'Password reset successfully' };
    }


    /**
     * Retrieve a user by ID for session hydration.
     * Called by session middleware to populate req.user on each request.
     */
    async validateSession(userId: string) {
        const user = await this.prisma.user.findUnique({
            where: { id: userId },
            include: {
                dealerProfile: true,
                contractorProfile: true,
                financePartnerProfile: true,
                insurancePartnerProfile: true,
            },
        });

        if (!user || user.deletedAt || isNonInteractiveAccount(user.id)) {
            return null;
        }

        const safeUser = stripSecrets(user);
        return safeUser;
    }

    /**
     * Resolve the user a session belongs to, re-reading the database when the
     * cached copy is older than SESSION_USER_TTL_MS.
     *
     * Returns null when the user no longer exists or has been banned - the
     * caller must then end the session. If the database is unreachable, the
     * stale cached copy is served rather than failing every request; with no
     * cache the error propagates.
     */
    async resolveSessionUser(session: {
        userId?: string;
        userRole?: UserRole;
        cachedUser?: Record<string, any>;
        cachedAt?: number;
    }): Promise<Record<string, any> | null> {
        if (!session.userId) return null;

        const fresh =
            session.cachedUser &&
            session.cachedAt !== undefined &&
            Date.now() - session.cachedAt < SESSION_USER_TTL_MS;
        if (fresh) return session.cachedUser!;

        let user: Record<string, any> | null;
        try {
            user = await this.validateSession(session.userId);
        } catch (err: any) {
            if (session.cachedUser) {
                this.logger.warn(`Session refresh failed, serving cached user: ${err?.message}`);
                return session.cachedUser;
            }
            throw err;
        }

        if (!user) return null;

        session.cachedUser = user;
        session.cachedAt = Date.now();
        session.userRole = user.role as UserRole;
        return user;
    }

    /**
     * Verify a Supabase access token and return the local DB user.
     * Used by the auth bridge to create backend sessions from Supabase JWTs.
     */
    /**
     * Validate a Supabase access token and return only the identity it proves
     * — id and email — with no database side effects.
     *
     * verifySupabaseToken() below also auto-creates the local user, which is
     * too much for callers that just need to know "who does this token belong
     * to" before deciding what to write (e.g. /users/sync, which must trust
     * the token for identity, never the request body).
     */
    async getSupabaseIdentity(token: string): Promise<{ id: string; email: string; isEmailVerified: boolean } | null> {
        if (!token?.trim()) return null;
        try {
            const { data, error } = await this.supabase.auth.getUser(token);
            if (error || !data.user?.email) return null;
            return {
                id: data.user.id,
                email: data.user.email.toLowerCase().trim(),
                // Only the Auth server's confirmation timestamp is authoritative.
                // Never infer verification from a provider name, relay domain or
                // client-editable user_metadata.email_verified.
                isEmailVerified: Boolean(data.user.email_confirmed_at),
            };
        } catch (e: any) {
            this.logger.warn(`getSupabaseIdentity failed: ${e?.message}`);
            return null;
        }
    }

    /**
     * Fast path for verifySupabaseToken: check the JWT signature locally and
     * resolve the user by exact id, with no Supabase round trip.
     *
     * Returns the user, 'reject' for a token that is definitely bad, or null
     * when this path can't decide - the caller then asks Supabase, which also
     * handles first-login user creation and email-verification sync.
     * Deliberately id-only: the email-match fallback stays on the remote path.
     */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    private async verifyTokenLocally(token: string): Promise<any> {
        const cached = this.tokenUserCache.get(token);
        if (cached) {
            if (cached.until > Date.now()) return cached.user;
            this.tokenUserCache.delete(token);
        }

        const result = await verifySupabaseJwt(token, {
            supabaseUrl: this.supabaseUrl,
            jwtSecret: process.env.SUPABASE_JWT_SECRET,
        });
        if (result.status === 'unverifiable') return null;
        if (result.status === 'invalid') {
            // iss/aud can legitimately differ on a custom auth domain; let
            // Supabase be the judge rather than locking everyone out.
            if (result.reason === 'bad issuer' || result.reason === 'bad audience') return null;
            this.logger.warn(`Rejected token locally: ${result.reason}`);
            return 'reject';
        }

        const user = await this.prisma.user.findUnique({
            where: { id: result.claims.sub },
            include: {
                dealerProfile: true,
                contractorProfile: true,
                financePartnerProfile: true,
                insurancePartnerProfile: true,
            },
        });
        // Unknown, banned or not-yet-verified users take the full remote path.
        if (!user || user.deletedAt || !user.isEmailVerified) return null;
        if (isNonInteractiveAccount(user.id)) return null;

        const safeUser = stripSecrets(user);
        if (this.tokenUserCache.size >= 2000) {
            const oldest = this.tokenUserCache.keys().next().value;
            if (oldest) this.tokenUserCache.delete(oldest);
        }
        this.tokenUserCache.set(token, {
            user: safeUser,
            until: Math.min(Date.now() + SESSION_USER_TTL_MS, result.claims.exp * 1000),
        });
        return safeUser;
    }

    /**
     * Remove a leftover Supabase identity of a self-deleted account so the same
     * email can sign up again. Best effort: a failure only leaves today's
     * behaviour (sign-in refused) in place.
     */
    private async releaseSelfDeletedIdentity(supabaseUserId: string): Promise<void> {
        try {
            const { error } = await this.supabase.auth.admin.deleteUser(supabaseUserId);
            if (error && !/not found/i.test(error.message || '')) {
                this.logger.error(`Could not release sign-in identity of deleted account ${supabaseUserId}: ${error.message}`);
                return;
            }
            this.logger.log(`Released sign-in identity of self-deleted account ${supabaseUserId}; the email can register again`);
        } catch (err: any) {
            this.logger.error(`Could not release sign-in identity of deleted account ${supabaseUserId}: ${err?.message || err}`);
        }
    }

    async verifySupabaseToken(token: string) {
        if (!token?.trim()) {
            this.logger.warn('verifySupabaseToken: empty token');
            return null;
        }
        const fast = await this.verifyTokenLocally(token);
        if (fast === 'reject') return null;
        if (fast) return fast; // eslint-disable-line @typescript-eslint/no-unsafe-return

        try {
            const { data, error } = await this.supabase.auth.getUser(token);

            if (error || !data.user) {
                this.logger.warn(
                    `Supabase getUser failed: ${error?.message || 'No user returned'}`
                );
                return null;
            }

            const email = data.user.email;
            if (!email) {
                this.logger.warn('Supabase user has no email');
                return null;
            }

            const emailNorm = email.toLowerCase().trim();

            // Look up the local user by Supabase ID first (exact match), then fall
            // back to email. Using two separate findUnique calls avoids the
            // findFirst + OR pattern which can return the wrong row when both
            // conditions match different users (non-deterministic DB ordering).
            let localUser = await this.prisma.user.findUnique({
                where: { id: data.user.id },
                include: {
                    dealerProfile: true,
                    contractorProfile: true,
                    financePartnerProfile: true,
                    insurancePartnerProfile: true,
                },
            });

            if (!localUser) {
                localUser = await this.prisma.user.findUnique({
                    where: { email: emailNorm },
                    include: {
                        dealerProfile: true,
                        contractorProfile: true,
                        financePartnerProfile: true,
                        insurancePartnerProfile: true,
                    },
                });
            }

            const isEmailConfirmed = !!data.user.email_confirmed_at;

            if (localUser && isEmailConfirmed && !localUser.isEmailVerified) {
                try {
                    localUser = await this.prisma.user.update({
                        where: { id: localUser.id },
                        data: { isEmailVerified: true },
                        include: {
                            dealerProfile: true,
                            contractorProfile: true,
                            financePartnerProfile: true,
                            insurancePartnerProfile: true,
                        },
                    });
                    this.logger.log(`Marked email as verified for ${emailNorm}`);
                } catch (e: any) {
                    this.logger.error(`Failed to update email verification for ${emailNorm}: ${e?.message}`);
                }
            }

            // Auto-sync: if valid Supabase user but no local user, create one
            if (!localUser) {
                try {
                    const meta = (data.user.user_metadata || {}) as Record<string, string>;
                    // Only treat role as explicitly set when it's actually in Supabase metadata.
                    // For OAuth providers (Google, etc.) meta.role is undefined — we must NOT
                    // overwrite a role that /users/sync already set correctly (e.g. DEALER).
                    // Supabase user_metadata is client-editable. Never trust it
                    // for privileged roles such as ADMIN / finance / insurance.
                    // Only the same self-service roles allowed by /users/sync
                    // may be adopted when auto-creating a local account.
                    const metaRole =
                        meta?.role && isSelfServiceUserRole(meta.role)
                            ? (meta.role as UserRole)
                            : undefined;
                    if (meta?.role && !metaRole) {
                        this.logger.warn(
                            `Ignored non-self-service Supabase role metadata for ${emailNorm}: ${meta.role}`,
                        );
                    }
                    const createRole = metaRole ?? UserRole.BUYER;
                    // Resolve name across our signup metadata AND Google/Apple OAuth keys
                    const fullNameFallback = (meta.full_name || meta.name || '').trim();
                    const resolvedFirst =
                        meta.first_name ?? meta.firstName ?? meta.given_name ??
                        (fullNameFallback ? fullNameFallback.split(' ')[0] : undefined) ?? null;
                    const resolvedLast =
                        meta.last_name ?? meta.lastName ?? meta.family_name ??
                        (fullNameFallback.includes(' ') ? fullNameFallback.split(' ').slice(1).join(' ') : undefined) ?? null;
                    const include = {
                        dealerProfile: true,
                        contractorProfile: true,
                        financePartnerProfile: true,
                        insurancePartnerProfile: true,
                    } as const;
                    let created = false;
                    try {
                        localUser = await this.prisma.user.create({
                            data: {
                                id: data.user.id,
                                email: emailNorm,
                                firstName: resolvedFirst,
                                lastName: resolvedLast,
                                role: createRole,
                                passwordHash: 'SUPABASE_EXTERNAL_AUTH',
                                isEmailVerified: isEmailConfirmed,
                            },
                            include,
                        });
                        created = true;
                    } catch (error: any) {
                        if (error?.code !== 'P2002') throw error;
                        // /users/sync or another authenticated request may have
                        // won the insert. Reuse that account without replaying
                        // onboarding or overwriting its role from metadata.
                        localUser = await this.prisma.user.findUnique({
                            where: { email: emailNorm },
                            include,
                        });
                        if (!localUser) throw error;
                        if (isEmailConfirmed && !localUser.isEmailVerified) {
                            localUser = await this.prisma.user.update({
                                where: { id: localUser.id },
                                data: { isEmailVerified: true },
                                include,
                            });
                        }
                    }
                    if (created) {
                        this.logger.log(`Auto-synced new user from Supabase: ${email} (${data.user.id})`);
                        await this.processPendingInvitations(localUser);
                        this.sendNewAccountOnboarding(localUser);
                    }
                } catch (syncErr: any) {
                    this.logger.error(
                        `Auto-sync failed for ${email}: ${syncErr?.message || syncErr}`,
                        syncErr?.stack,
                    );
                    return null;
                }
            }

            if (localUser.deletedAt) {
                this.logger.warn(`User ${localUser.id} is marked as deleted`);
                // Owner rule (31 Oct 2026): someone who deleted their own account
                // may sign up again with the same email. Account deletion removes
                // the Supabase sign-in identity, but accounts deleted before that
                // step existed still hold it, which blocks a new sign-up. If this
                // still-live identity belongs to a self-deleted account (never an
                // admin ban, which keeps its password marker), remove it so the
                // email can be registered afresh. The anonymised local row stays
                // as the audit anchor for past sales and bids.
                if (
                    localUser.id === data.user.id
                    && localUser.passwordHash === SELF_DELETED_PASSWORD_MARKER
                ) {
                    await this.releaseSelfDeletedIdentity(data.user.id);
                }
                return null;
            }

            if (isNonInteractiveAccount(localUser.id)) {
                this.logger.warn('Rejected system bot sign-in attempt');
                return null;
            }
            const safeUser = stripSecrets(localUser);
            return safeUser;
        } catch (err: any) {
            this.logger.error(`Supabase token verification error: ${err?.message}`, err?.stack);
            return null;
        }
    }

    /**
     * Generate a Supabase verification link via admin API and deliver it
     * through our own mailer so new users reliably receive their confirmation
     * email.
     *
     * Uses type: 'magiclink' rather than 'signup' — 'signup' is for creating a
     * brand-new user in this same call and requires a `password` field (see
     * GenerateSignupLinkParams), but by the time this runs the user already
     * exists (created client-side via supabase.auth.signUp() on the signup
     * form) and is just pending confirmation. Calling generateLink with
     * type: 'signup' and no password never actually generated a usable link,
     * which is why verification emails were silently never sent. A magic
     * link for an existing unconfirmed user confirms their email as a
     * side effect of being verified, same as a signup link would.
     */
    async sendVerificationEmail(email: string, redirectTo: string): Promise<void> {
        email = typeof email === 'string' ? email.trim().toLowerCase() : '';
        if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email) || email.length > 254) throw new BadRequestException('Enter a valid email address');
        // The public resend endpoint must not create accounts or issue login links for verified users.
        const pending = await this.prisma.$queryRaw<Array<{ id: string }>>`
            SELECT id FROM auth.users WHERE lower(email)=${email} AND email_confirmed_at IS NULL
              AND deleted_at IS NULL LIMIT 1`;
        if (!pending.length) return;
        if (this.delivery && !await this.delivery.claimVerification(email)) return;
        const frontend = new URL(resolveFrontendUrl(process.env.FRONTEND_URL));
        let requested: URL | undefined;
        try { requested = new URL(redirectTo, frontend); } catch { /* use safe default */ }
        if (requested?.origin !== frontend.origin || requested?.pathname !== '/auth/callback') {
            redirectTo = `${frontend.origin}/auth/callback?redirect_to=%2Fauth%2Fonboarding`;
        }
        const { data, error } = await this.supabase.auth.admin.generateLink({
            type: 'magiclink',
            email,
            options: { redirectTo },
        });

        if (error || !data?.properties?.action_link) {
            this.logger.error(`Failed to generate verification link for ${email}: ${error?.message}`);
            throw new Error(error?.message || 'Failed to generate verification link');
        }

        const verificationUrl = data.properties.action_link;
        const firstName = data.user?.user_metadata?.first_name || data.user?.user_metadata?.firstName;
        const name = firstName || email.split('@')[0];

        const sent = await this.emailService.sendBrandedEmail({
            to: email,
            subject: `${name}, please verify your CarMazium email`,
            bodyHtml: `
                <!-- Icon -->
                <div style="text-align: center; margin-bottom: 28px;">
                    <div style="display: inline-block; width: 64px; height: 64px; background: rgba(237,28,36,0.1); border: 1px solid rgba(237,28,36,0.25); border-radius: 50%;">
                        <div style="line-height: 64px; font-size: 28px;">✉️</div>
                    </div>
                </div>

                <!-- Heading -->
                <h1 style="margin: 0 0 8px; font-family: 'Poppins', 'Segoe UI', sans-serif; font-size: 28px; font-weight: 800; color: #ffffff; letter-spacing: -0.02em; text-align: center;">
                    Confirm your email
                </h1>
                <p style="margin: 0 0 32px; font-size: 15px; color: #94a3b8; line-height: 1.6; text-align: center;">
                    Hi <strong style="color: #ffffff;">${name}</strong> — one quick step to activate your account.
                </p>

                <!-- Divider -->
                <div style="height: 1px; background: linear-gradient(90deg, transparent, rgba(255,255,255,0.08), transparent); margin: 0 0 32px;"></div>

                <!-- What happens next -->
                <p style="margin: 0 0 16px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.12em; color: #64748b;">
                    What happens after verification
                </p>
                <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%" style="margin-bottom: 36px;">
                    <tr>
                        <td width="28" valign="top" style="padding: 6px 0;">
                            <div style="width: 20px; height: 20px; background: rgba(237,28,36,0.1); border: 1px solid rgba(237,28,36,0.2); border-radius: 6px; text-align: center; line-height: 20px; font-size: 11px; color: #ed1c24;">✓</div>
                        </td>
                        <td style="padding: 6px 0 6px 12px; color: #cbd5e1; font-size: 14px; line-height: 1.5;">Complete the required account-holder details for your CarMazium profile</td>
                    </tr>
                    <tr>
                        <td width="28" valign="top" style="padding: 6px 0;">
                            <div style="width: 20px; height: 20px; background: rgba(237,28,36,0.1); border: 1px solid rgba(237,28,36,0.2); border-radius: 6px; text-align: center; line-height: 20px; font-size: 11px; color: #ed1c24;">✓</div>
                        </td>
                        <td style="padding: 6px 0 6px 12px; color: #cbd5e1; font-size: 14px; line-height: 1.5;">See a getting-started guide explaining the buying, selling or business tools available to your account type</td>
                    </tr>
                    <tr>
                        <td width="28" valign="top" style="padding: 6px 0;">
                            <div style="width: 20px; height: 20px; background: rgba(237,28,36,0.1); border: 1px solid rgba(237,28,36,0.2); border-radius: 6px; text-align: center; line-height: 20px; font-size: 11px; color: #ed1c24;">✓</div>
                        </td>
                        <td style="padding: 6px 0 6px 12px; color: #cbd5e1; font-size: 14px; line-height: 1.5;">Partner/trade tools that require KYC or capability approval remain protected until those checks are completed</td>
                    </tr>
                </table>

                <!-- CTA -->
                <div style="text-align: center; margin: 0 0 28px;">
                    <a href="${verificationUrl}" target="_blank"
                       style="display: inline-block; padding: 18px 56px; background: linear-gradient(135deg, #ed1c24, #c41920); color: #ffffff; text-decoration: none; font-weight: 800; font-size: 15px; letter-spacing: 0.06em; text-transform: uppercase; border-radius: 12px; box-shadow: 0 8px 25px rgba(237,28,36,0.4);">
                        Verify My Email →
                    </a>
                </div>

                <!-- Fallback link -->
                <p style="margin: 0 0 8px; font-size: 12px; color: #475569; text-align: center; line-height: 1.6;">
                    Button not working? Copy and paste this link into your browser:
                </p>
                <p style="margin: 0 0 28px; font-size: 11px; color: #3b82f6; text-align: center; word-break: break-all; line-height: 1.6;">
                    ${verificationUrl}
                </p>

                <!-- Security note -->
                <div style="background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.05); border-radius: 12px; padding: 16px; text-align: center;">
                    <p style="margin: 0; font-size: 12px; color: #475569; line-height: 1.6;">
                        This link expires in <strong style="color: #64748b;">24 hours</strong>. If you didn't create a CarMazium account, you can safely ignore this email.
                        Unused signups that remain unverified are automatically removed after 30 days. You can register again if your signup expires.
                    </p>
                </div>
            `,
        });

        // sendBrandedEmail() returns null rather than throwing when every
        // provider refuses the send (see EmailService). Logging success
        // unconditionally is exactly how an invalid API key went unnoticed in
        // production: the logs read "Verification email sent" on the very line
        // after the send failure, so nothing looked wrong while no user
        // received a confirmation email.
        //
        // Throw instead. The signup form calls this fire-and-forget and the user
        // still reaches onboarding, so failing loudly costs nothing and puts a
        // real error in the logs and on the endpoint.
        if (!sent) {
            this.logger.error(
                `Verification email FAILED for ${email} — the email provider rejected the send (see the EmailService error logged above).`,
            );
            throw new Error('Failed to send verification email');
        }

        this.logger.log('Verification email accepted by sending provider; delivery not yet confirmed');
    }
}
