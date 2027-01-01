import { Injectable, Logger, Optional } from '@nestjs/common';
import { EmailDeliveryService } from './email-delivery.service';
import { classifyDeliveryFailure } from './email-delivery-policy';
import { Resend } from 'resend';
import type { SellerBonusEmailState } from '../admin/seller-bonus-email-state';
import * as nodemailer from 'nodemailer';
import { resolveFrontendUrl } from '../core/frontend-url';
import { getAccountOnboardingGuide } from '../core/account-onboarding';

/** Which service actually puts the mail on the wire. */
type Provider = 'gmail' | 'resend';

/** One outbound email, in provider-neutral terms. */
interface Message {
    to: string[];
    /** Private integration routing addresses must not appear in failure logs. */
    sensitiveRecipients?: boolean;
    subject: string;
    html: string;
    replyTo?: string;
    attachments?: { filename: string; content: Buffer }[];
}

@Injectable()
export class EmailService {
    private readonly logger = new Logger(EmailService.name);

    private readonly resend: Resend | null;
    private readonly transporter: nodemailer.Transporter | null;

    /** Tried first. */
    private readonly primary: Provider;
    /** Tried only when the primary fails, and only if it is configured. */
    private readonly fallback: Provider | null;

    private readonly fromAddress: string;
    private readonly frontendUrl: string;
    private readonly logoUrl: string;

    /**
     * Two providers, one active.
     *
     * Gmail SMTP is the default because Resend's quota is what pushed us off it;
     * set EMAIL_PROVIDER=resend to go back without touching code. Whichever is
     * not primary becomes the fallback, so a send refused by one (a quota, a
     * blip) is retried on the other instead of being logged and dropped — which
     * is what used to happen to password resets and KYC decisions.
     */
    constructor(@Optional() private readonly delivery?: EmailDeliveryService) {
        const resendKey = process.env.RESEND_API_KEY;
        const gmailUser = process.env.EMAIL_USER;
        const gmailPass = process.env.EMAIL_APP_PASSWORD;

        this.resend = resendKey ? new Resend(resendKey) : null;

        this.transporter = gmailUser && gmailPass
            ? nodemailer.createTransport({
                service: 'gmail',
                auth: {
                    user: gmailUser,
                    // Historically pasted from Google with spaces in it.
                    pass: gmailPass.trim(),
                },
                // Gmail throttles hard on parallel connections; a pool keeps a
                // burst of auction notifications from tripping it.
                pool: true,
                maxConnections: 3,
                maxMessages: 50,
            })
            : null;

        const requested = (process.env.EMAIL_PROVIDER || 'gmail').toLowerCase();
        this.primary = requested === 'resend' ? 'resend' : 'gmail';
        this.fallback = this.primary === 'gmail'
            ? (this.resend ? 'resend' : null)
            : (this.transporter ? 'gmail' : null);

        this.fromAddress = process.env.EMAIL_FROM || 'CarMazium <noreply@carmazium.com>';
        this.frontendUrl = resolveFrontendUrl(process.env.FRONTEND_URL);
        this.logoUrl = `${this.frontendUrl}/assets/images/logo.png`;

        this.warnOnMisconfiguration(gmailUser);
    }

    /**
     * Shout at startup about the things that make mail silently disappear,
     * rather than letting them show up as "why didn't the customer get it?".
     */
    private warnOnMisconfiguration(gmailUser?: string) {
        if (this.primary === 'gmail' && !this.transporter) {
            this.logger.error(
                'EMAIL_PROVIDER is gmail but EMAIL_USER / EMAIL_APP_PASSWORD are not set — no mail will send.',
            );
        }
        if (this.primary === 'resend' && !this.resend) {
            this.logger.error('EMAIL_PROVIDER is resend but RESEND_API_KEY is not set — no mail will send.');
        }
        if (!this.fallback) {
            this.logger.warn(
                `Email provider "${this.primary}" has no fallback configured — a refused send is a lost email.`,
            );
        }

        // The failure mode that does NOT announce itself. Gmail will only send
        // as a From it owns: a Workspace account on the same domain, or a
        // verified send-as alias. From a plain @gmail.com account it rewrites
        // the header or the message fails SPF/DKIM alignment and lands in spam
        // — with a 250 OK, so nothing in our logs looks wrong.
        if (this.primary === 'gmail' && gmailUser) {
            const fromDomain = this.fromAddress.match(/@([^>\s]+)/)?.[1]?.toLowerCase();
            const userDomain = gmailUser.split('@')[1]?.toLowerCase();
            if (fromDomain && userDomain && fromDomain !== userDomain) {
                this.logger.warn(
                    `EMAIL_FROM (${fromDomain}) does not match EMAIL_USER (${userDomain}). ` +
                    'Gmail will only honour this From if it is a verified send-as alias on that account; ' +
                    'otherwise mail is rewritten or spam-filtered. Verify the alias in Gmail settings.',
                );
            }
        }
    }

    // ─── Dispatch ────────────────────────────────────────────────────

    /**
     * The single point where mail leaves this service. Every send goes through
     * here, so provider choice, fallback and logging live in one place instead
     * of being copy-pasted per email type.
     *
     * Never throws. Callers fire these off mid-request (signup, KYC decision,
     * auction close) and a mail outage must not fail the operation that
     * triggered it — the return value says whether it went.
     */
    private async dispatch(message: Message): Promise<{ id: string } | null> {
        // Keep transaction/account operations intact while refusing known undeliverable destinations.
        if (this.delivery) {
            try {
                for (const email of message.to) if (!await this.delivery.allowed(email)) {
                    this.logger.warn('Email blocked by delivery policy; account and in-platform notification preserved');
                    return null;
                }
            } catch {
                this.logger.error('Email delivery policy unavailable; submission held for review');
                return null;
            }
        }
        const order: Provider[] = this.fallback ? [this.primary, this.fallback] : [this.primary];

        for (const provider of order) {
            try {
                const id = provider === 'gmail'
                    ? await this.sendViaGmail(message)
                    : await this.sendViaResend(message);

                if (id) {
                    // A failed receipt write must NEVER resend an already accepted message.
                    if (this.delivery) await this.delivery.accepted(id, message.to, provider).catch(() =>
                        this.logger.error('Email accepted but delivery receipt recording failed; do not retry blindly'));
                    const note = provider === this.primary ? '' : ` (fallback after ${this.primary} failed)`;
                    this.logger.log(`Email "${message.subject}" sent via ${provider}${note} (id: ${id})`);
                    return { id };
                }
                if (message.sensitiveRecipients) {
                    // A provider may have accepted DATA without returning a receipt.
                    // Do not submit a second integration message through fallback.
                    this.logger.error('Private integration provider acceptance unconfirmed; no automatic fallback');
                    return null;
                }
            } catch (error: any) {
                this.logger.error(
                    `Email "${message.subject}" failed via ${provider}: ${message.sensitiveRecipients ? 'private integration submission unsuccessful' : error?.message || error}`,
                );
                const status = /\b([45]\.\d{1,3}\.\d{1,3})\b/.exec(error?.response || '')?.[1] || '';
                const reason = classifyDeliveryFailure(status, error?.response || error?.message || '');
                if (this.delivery && error?.code === 'EENVELOPE' && Array.isArray(error?.rejected)) {
                    for (const email of error.rejected.filter((e: string) => message.to.includes(e))) {
                        await this.delivery.recordFailure(email, reason, `smtp:${Date.now()}`).catch(() => undefined);
                    }
                }
                // ECONNECTION can also mean closure during DATA. Private integration
                // messages only fall back after a definite pre-submission failure.
                if (message.sensitiveRecipients && error?.code !== 'EAUTH'
                    && !/^(Gmail transport not configured|Resend not configured)$/.test(error?.message || '')) break;
                // An ambiguous send, bad recipient or sender rejection must not trigger duplicate fallback.
                if (!['EAUTH','ECONNECTION'].includes(error?.code) && !/transport not configured|Resend not configured/.test(error?.message || '')) break;
            }
        }

        this.logger.error(
            `Email "${message.subject}" to ${message.sensitiveRecipients ? '[private integration destination]' : message.to.join(', ')} was NOT sent — every provider failed.`,
        );
        return null;
    }

    private async sendViaGmail(message: Message): Promise<string | null> {
        if (!this.transporter) throw new Error('Gmail transport not configured');

        const info = await this.transporter.sendMail({
            from: this.fromAddress,
            to: message.to,
            subject: message.subject,
            html: message.html,
            replyTo: message.replyTo,
            attachments: message.attachments,
        });
        return info?.messageId || null;
    }

    private async sendViaResend(message: Message): Promise<string | null> {
        if (!this.resend) throw new Error('Resend not configured');

        const { data, error } = await this.resend.emails.send({
            from: this.fromAddress,
            to: message.to,
            subject: message.subject,
            html: message.html,
            replyTo: message.replyTo,
            attachments: message.attachments,
        });

        // Resend reports failure in the body rather than by throwing, so this
        // has to be turned into one for dispatch's fallback to see it.
        if (error) throw new Error(error.message);
        return data?.id || null;
    }


    /**
     * A number of transactional emails still use bare h1/p/a markup. Gmail
     * does not reliably inherit the dark card's foreground from its container:
     * in light mode those tags render BLACK on the dark card. Apply inline
     * defaults only when the element has no existing inline design.
     *
     * This is deliberately performed in the shared email shell so that new
     * unstyled messages cannot silently repeat the readability regression.
     */
    private styleUnstyledEmailContent(bodyHtml: string): string {
        return bodyHtml.replace(/<(h[1-6]|p|a)\b([^>]*)>/gi, (tag, name: string, attributes: string) => {
            if (/\sstyle\s*=/i.test(attributes)) return tag;

            const element = name.toLowerCase();
            const style = element === 'a'
                ? 'color: #93c5fd; font-weight: 600; text-decoration: underline;'
                : element === 'p'
                    ? 'margin: 0 0 18px; font-size: 15px; line-height: 1.65; color: #e2e8f0;'
                    : 'margin: 0 0 18px; font-family: Arial, sans-serif; font-size: '
                        + (element === 'h1' ? '26px' : element === 'h2' ? '21px' : '18px')
                        + '; line-height: 1.3; font-weight: 800; color: #ffffff;';

            return '<' + name + attributes + ' style="' + style + '">';
        });
    }

    // ─── Brand Template Shell ────────────────────────────────────────

    /**
     * Wraps email body content inside a branded CarMazium layout
     * with logo header, brand colors, and footer.
     */
    private wrapInBrandTemplate(bodyHtml: string): string {
        return `
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>CarMazium</title>
    <style type="text/css">
        @media only screen and (max-width: 480px) {
            .carmazium-email-shell { padding: 16px 10px !important; }
            .carmazium-email-content { padding: 28px 20px !important; }
        }
    </style>
</head>
<body style="margin: 0; padding: 0; color: #e2e8f0; background-color: #0f172a; font-family: 'Montserrat', 'Segoe UI', Arial, sans-serif; -webkit-font-smoothing: antialiased;">
    <div class="carmazium-email-shell" style="max-width: 640px; margin: 0 auto; padding: 40px 20px;">

        <!-- Header with Logo -->
        <div style="text-align: center; padding: 32px 0 24px;">
            <a href="${this.frontendUrl}" target="_blank" style="text-decoration: none;">
                <img src="${this.logoUrl}" alt="CarMazium" width="180" height="45" style="display: inline-block; max-width: 180px; height: auto;" />
            </a>
        </div>

        <!-- Main Card -->
        <div style="background-color: #1e293b; background-image: linear-gradient(145deg, #1e293b 0%, #0f172a 100%); color: #e2e8f0; border: 1px solid rgba(255,255,255,0.06); border-radius: 20px; overflow: hidden; box-shadow: 0 25px 50px rgba(0,0,0,0.5);">

            <!-- Red Accent Strip -->
            <div style="height: 4px; background: linear-gradient(90deg, #ed1c24, #ff4d4d, #ed1c24);"></div>

            <!-- Body Content -->
            <div class="carmazium-email-content" style="padding: 48px 40px 40px; color: #e2e8f0;">
                ${this.styleUnstyledEmailContent(bodyHtml)}
            </div>
        </div>

        <!-- Footer -->
        <div style="text-align: center; padding: 32px 20px 16px;">
            <!-- Social / Quick Links -->
            <div style="margin-bottom: 20px;">
                <a href="${this.frontendUrl}/search" style="display: inline-block; margin: 0 10px; color: #94a3b8; text-decoration: none; font-size: 12px; font-weight: 600; letter-spacing: 0.05em; text-transform: uppercase;">Browse Cars</a>
                <span style="color: #334155;">•</span>
                <a href="${this.frontendUrl}/sell" style="display: inline-block; margin: 0 10px; color: #94a3b8; text-decoration: none; font-size: 12px; font-weight: 600; letter-spacing: 0.05em; text-transform: uppercase;">Sell Yours</a>
                <span style="color: #334155;">•</span>
                <a href="${this.frontendUrl}/pricing" style="display: inline-block; margin: 0 10px; color: #94a3b8; text-decoration: none; font-size: 12px; font-weight: 600; letter-spacing: 0.05em; text-transform: uppercase;">Pricing</a>
            </div>

            <p style="font-size: 11px; color: #94a3b8; margin: 0 0 8px; line-height: 1.5;">
                &copy; ${new Date().getFullYear()} CarMazium Ltd. All rights reserved.
            </p>
            <p style="font-size: 10px; color: #94a3b8; margin: 0;">
                The premier platform to buy, sell, and auction vehicles.
            </p>
        </div>
    </div>
</body>
</html>`;
    }

    // ─── Welcome Email ──────────────────────────────────────────────

    /**
     * Sends an onboarding welcome email asynchronously based on user role.
     */
    async sendWelcomeEmail(toEmail: string, firstName?: string, role: string = 'BUYER') {
        const name = firstName || 'there';
        const guide = getAccountOnboardingGuide(role);

        const featureListHtml = guide.features
            .map(
                (feature) => `
                <tr>
                    <td width="28" valign="top" style="padding: 6px 0;">
                        <div style="width: 20px; height: 20px; background: rgba(237,28,36,0.1); border: 1px solid rgba(237,28,36,0.2); border-radius: 6px; text-align: center; line-height: 20px; font-size: 11px; color: #ed1c24;">✓</div>
                    </td>
                    <td style="padding: 6px 0 6px 12px; color: #cbd5e1; font-size: 14px; line-height: 1.5;">${feature}</td>
                </tr>`,
            )
            .join('');

        const bodyHtml = `
            <p style="margin: 0 0 10px; font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.14em; color: #ed1c24;">
                ${guide.accountLabel}
            </p>
            <h1 style="margin: 0 0 8px; font-family: 'Poppins', 'Segoe UI', sans-serif; font-size: 28px; font-weight: 800; color: #ffffff; letter-spacing: -0.02em;">
                ${guide.greeting(name)}
            </h1>
            <p style="margin: 0 0 30px; font-size: 15px; color: #94a3b8; line-height: 1.6;">
                ${guide.tagline}
            </p>

            <div style="height: 1px; background: linear-gradient(90deg, transparent, rgba(255,255,255,0.08), transparent); margin: 0 0 28px;"></div>

            <p style="margin: 0 0 16px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.12em; color: #64748b;">
                What you can do
            </p>
            <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%" style="margin-bottom: 28px;">
                ${featureListHtml}
            </table>

            <div style="background: rgba(59,130,246,0.08); border: 1px solid rgba(59,130,246,0.20); border-radius: 12px; padding: 18px 20px; margin-bottom: 28px;">
                <p style="margin: 0 0 6px; font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.1em; color: #93c5fd;">Next step</p>
                <p style="margin: 0; font-size: 14px; color: #cbd5e1; line-height: 1.6;">${guide.nextStep}</p>
            </div>

            <div style="text-align: center; margin: 32px 0 24px;">
                <a href="${this.frontendUrl}/auth/registration-complete" target="_blank"
                   style="display: inline-block; padding: 16px 42px; background: linear-gradient(135deg, #ed1c24, #c41920); color: #ffffff; text-decoration: none; font-weight: 800; font-size: 14px; letter-spacing: 0.05em; text-transform: uppercase; border-radius: 12px; box-shadow: 0 8px 25px rgba(237,28,36,0.35);">
                    Open Getting Started Guide →
                </a>
            </div>

            <p style="margin: 0 0 18px; text-align: center; font-size: 12px; color: #64748b; line-height: 1.5;">
                Or go directly to your <a href="${this.frontendUrl}${guide.dashboardPath}" style="color:#93c5fd;text-decoration:none;font-weight:700;">CarMazium dashboard</a>.
            </p>

            <div style="background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.05); border-radius: 12px; padding: 18px; text-align: center;">
                <p style="margin: 0; font-size: 13px; color: #64748b; line-height: 1.5;">
                    Need help getting started? Reply to this email and the CarMazium team can help.
                </p>
            </div>
        `;

        await this.dispatch({
            to: [toEmail],
            subject: `Welcome to CarMazium — ${guide.accountLabel}`,
            html: this.wrapInBrandTemplate(bodyHtml),
        });
    }

    /**
     * Ask a seller to complete Stripe Connect so an approved £100 auction
     * seller bonus can be released. The CTA deliberately returns to the
     * authenticated CarMazium settings page rather than emailing Stripe's
     * short-lived Account Link.
     */
    async sendStripePayoutSetupReminderEmail(
        toEmail: string,
        firstName: string,
        vehicleTitle: string,
    ) {
        const settingsUrl = `${this.frontendUrl}/dashboard/seller/settings#payouts`;
        const bodyHtml = `
            <h1 style="margin: 0 0 10px; font-family: 'Poppins', 'Segoe UI', sans-serif; font-size: 26px; font-weight: 800; color: #ffffff;">
                Your £100 seller bonus is waiting
            </h1>
            <p style="margin: 0 0 24px; font-size: 15px; color: #94a3b8; line-height: 1.7;">
                Hi <strong style="color:#ffffff;">${firstName}</strong>, your handover for
                <strong style="color:#ffffff;">${vehicleTitle}</strong> has been approved,
                but CarMazium cannot send your £100 seller bonus until your payout account is connected.
            </p>
            <div style="background: rgba(245,158,11,0.08); border: 1px solid rgba(245,158,11,0.22); border-radius: 14px; padding: 20px; margin-bottom: 28px;">
                <p style="margin: 0; font-size: 14px; color: #cbd5e1; line-height: 1.6;">
                    Open Payout Settings, choose <strong style="color:#ffffff;">Connect Bank Account</strong>,
                    and complete Stripe's secure onboarding. It normally takes only a few minutes.
                </p>
            </div>
            <div style="text-align: center; margin: 32px 0 24px;">
                <a href="${settingsUrl}" target="_blank"
                   style="display:inline-block; padding:16px 38px; background:linear-gradient(135deg,#ed1c24,#c41920); color:#ffffff; text-decoration:none; font-weight:800; font-size:14px; border-radius:12px;">
                    Complete Payout Setup
                </a>
            </div>
            <p style="margin: 20px 0 0; font-size: 12px; color: #64748b; line-height: 1.6; text-align:center;">
                For your security, CarMazium never emails a reusable bank-onboarding link. Sign in first, then Stripe opens securely from your account settings.
            </p>
        `;

        return this.sendBrandedEmail({
            to: toEmail,
            subject: 'Action needed: connect your bank account for your £100 CarMazium bonus',
            bodyHtml,
        });
    }

    /**
     * Requests bank details inside the seller's authenticated account only.
     * Never ask for sort codes or account numbers by email, or include them
     * in email notifications. This is not a payment confirmation.
     */
    async sendManualSellerBankDetailsRequestEmail(toEmail: string, firstName: string, vehicleTitle: string) {
        const escape = (value: string) => value.replace(/[&<>"']/g, (char) => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
        })[char] || char);
        const url = `${this.frontendUrl}/profile?section=payouts`;
        return this.sendBrandedEmail({
            to: toEmail,
            subject: 'Action needed: bank details for your £100 CarMazium seller reward',
            bodyHtml: `<h1 style="color:#ffffff">Your £100 reward is awaiting payment</h1>
                <p>Hi <strong>${escape(firstName)}</strong>, your handover for
                <strong>${escape(vehicleTitle)}</strong> has been approved.
                The £100 seller reward has <strong>not been paid</strong> because the automated Stripe transfer could not be completed.</p>
                <p>Please sign in to CarMazium and enter or confirm your bank account holder name, UK sort code and account number in <strong>Account Settings → Payouts</strong>. Our team will verify the details and arrange the reward separately by bank transfer if necessary.</p>
                <p><a href="${url}">Open secure CarMazium payout settings</a></p>
                <p>For your security, please do not reply with bank details or send them in a chat or email.
                We will confirm separately when payment has actually been sent.</p>`,
        });
    }

    // ─── Generic Sender ─────────────────────────────────────────────

    /**
     * Send a branded transactional email with custom body content.
     * The body HTML is automatically wrapped in the CarMazium brand template.
     */
    async sendBrandedEmail(options: {
        to: string | string[];
        subject: string;
        bodyHtml: string;
        replyTo?: string;
        attachments?: { filename: string; content: Buffer }[];
    }) {
        return this.dispatch({
            to: Array.isArray(options.to) ? options.to : [options.to],
            subject: options.subject,
            html: this.wrapInBrandTemplate(options.bodyHtml),
            replyTo: options.replyTo,
            attachments: options.attachments,
        });
    }

    /**
     * Send a raw email without the brand template wrapper.
     * Use this for system/transactional emails that don't need branding.
     */
    async sendEmail(options: {
        to: string | string[];
        sensitiveRecipients?: boolean;
        subject: string;
        html: string;
        replyTo?: string;
        attachments?: { filename: string; content: Buffer }[];
    }) {
        return this.dispatch({
            to: Array.isArray(options.to) ? options.to : [options.to],
            subject: options.subject,
            html: options.html,
            sensitiveRecipients: options.sensitiveRecipients,
            replyTo: options.replyTo,
            attachments: options.attachments,
        });
    }


    /**
     * Send the email copy of an admin broadcast.
     *
     * Broadcast text is escaped before becoming HTML. Admin media URLs are
     * already restricted to CarMazium's managed public upload path by the
     * messaging service, so images can be rendered and video can be linked.
     */
    async sendAdminBroadcastEmail(options: {
        toEmail: string;
        recipientName?: string | null;
        text?: string | null;
        mediaUrl?: string | null;
        mediaKind?: string | null;
        subject?: string | null;
        eyebrow?: string | null;
        ctaLabel?: string | null;
        ctaUrl?: string | null;
    }) {
        const escapeHtml = (value: string) => value
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');

        const name = escapeHtml(options.recipientName?.trim() || 'there');
        const safeText = options.text?.trim()
            ? escapeHtml(options.text.trim()).replace(/\n/g, '<br />')
            : '';
        const safeMediaUrl = options.mediaUrl ? escapeHtml(options.mediaUrl) : '';
        const safeEyebrow = escapeHtml(options.eyebrow?.trim() || 'Message from CarMazium');
        const safeCtaLabel = escapeHtml(options.ctaLabel?.trim() || 'Open CarMazium');
        const ctaTarget = options.ctaUrl?.trim()
            ? (/^https?:\/\//i.test(options.ctaUrl.trim())
                ? options.ctaUrl.trim()
                : `${this.frontendUrl}${options.ctaUrl.trim().startsWith('/') ? '' : '/'}${options.ctaUrl.trim()}`)
            : `${this.frontendUrl}/dashboard`;
        const safeCtaUrl = escapeHtml(ctaTarget);
        const isImage = options.mediaKind === 'IMAGE';
        const isVideo = options.mediaKind === 'VIDEO';

        const mediaHtml = safeMediaUrl
            ? isImage
                ? `
                    <div style="margin: 28px 0; text-align: center;">
                        <a href="${safeMediaUrl}" target="_blank" style="text-decoration: none;">
                            <img src="${safeMediaUrl}" alt="CarMazium broadcast image"
                                 style="display:block; width:100%; max-width:520px; height:auto; margin:0 auto; border-radius:14px; border:1px solid rgba(255,255,255,0.08);" />
                        </a>
                    </div>`
                : `
                    <div style="margin: 28px 0; text-align: center;">
                        <a href="${safeMediaUrl}" target="_blank"
                           style="display:inline-block; padding:14px 24px; border-radius:10px; background:#1e293b; border:1px solid rgba(255,255,255,0.12); color:#ffffff; text-decoration:none; font-weight:700;">
                            ${isVideo ? 'Watch the video' : 'Open attachment'} →
                        </a>
                    </div>`
            : '';

        const bodyHtml = `
            <p style="margin:0 0 10px; font-size:13px; font-weight:700; text-transform:uppercase; letter-spacing:0.12em; color:#ed1c24;">
                ${safeEyebrow}
            </p>
            <h1 style="margin:0 0 24px; font-size:26px; line-height:1.25; color:#ffffff;">
                Hi ${name},
            </h1>
            ${safeText ? `
                <div style="font-size:15px; line-height:1.8; color:#cbd5e1; white-space:normal;">
                    ${safeText}
                </div>` : ''}
            ${mediaHtml}
            <div style="text-align:center; margin-top:32px;">
                <a href="${safeCtaUrl}" target="_blank"
                   style="display:inline-block; padding:14px 30px; background:linear-gradient(135deg,#ed1c24,#c41920); color:#ffffff; text-decoration:none; font-weight:800; border-radius:10px;">
                    ${safeCtaLabel}
                </a>
            </div>
        `;

        return this.sendBrandedEmail({
            to: options.toEmail,
            subject: options.subject?.trim() || 'Message from CarMazium',
            bodyHtml,
        });
    }

    async sendStaffInviteEmail(
        toEmail: string,
        dealerName: string,
        role: string,
        inviteToken: string,
    ) {
        const inviteUrl = `${this.frontendUrl}/auth/accept-invite?token=${inviteToken}`;
        const roleLabel = role === 'ADMIN' ? 'Admin' : role === 'FINANCE_MANAGER' ? 'Finance Manager' : 'Sales Agent';

        const bodyHtml = `
            <h1 style="margin: 0 0 8px; font-family: 'Poppins', 'Segoe UI', sans-serif; font-size: 26px; font-weight: 800; color: #ffffff; letter-spacing: -0.02em;">
                You've been invited! 🎉
            </h1>
            <p style="margin: 0 0 28px; font-size: 15px; color: #94a3b8; line-height: 1.6;">
                <strong style="color: #ffffff;">${dealerName}</strong> has invited you to join their dealership on CarMazium as a <strong style="color: #ed1c24;">${roleLabel}</strong>.
            </p>
            <div style="background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.06); border-radius: 14px; padding: 24px; margin-bottom: 32px;">
                <p style="margin: 0 0 8px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.1em; color: #64748b;">Your Role</p>
                <p style="margin: 0; font-size: 18px; font-weight: 800; color: #ffffff;">${roleLabel}</p>
                <p style="margin: 6px 0 0; font-size: 12px; color: #64748b;">at ${dealerName}</p>
            </div>
            <p style="margin: 0 0 24px; font-size: 14px; color: #94a3b8; line-height: 1.6;">
                Click the button below to accept this invitation. The link expires in 7 days.
                If you don't have an account yet, create and verify your account first, then return to this email and accept the invitation. Joining the team keeps your Personal account available.
            </p>
            <div style="text-align: center; margin: 36px 0 24px;">
                <a href="${inviteUrl}" target="_blank"
                   style="display: inline-block; padding: 16px 48px; background: linear-gradient(135deg, #ed1c24, #c41920); color: #ffffff; text-decoration: none; font-weight: 800; font-size: 14px; letter-spacing: 0.06em; text-transform: uppercase; border-radius: 12px; box-shadow: 0 8px 25px rgba(237,28,36,0.35);">
                    Accept Invitation →
                </a>
            </div>
            <div style="background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.05); border-radius: 12px; padding: 16px; margin-top: 20px;">
                <p style="margin: 0 0 6px; font-size: 12px; color: #64748b; line-height: 1.5;">
                    Using the CarMazium app? Open <strong style="color: #94a3b8;">Settings → Have a dealer team invite?</strong> and paste this code:
                </p>
                <p style="margin: 0; font-size: 13px; color: #ffffff; font-family: monospace; word-break: break-all;">${inviteToken}</p>
            </div>
            <div style="background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.05); border-radius: 12px; padding: 16px; text-align: center; margin-top: 12px;">
                <p style="margin: 0; font-size: 12px; color: #475569; line-height: 1.5;">
                    If you weren't expecting this invitation, you can safely ignore this email.
                </p>
            </div>
        `;

        return this.sendBrandedEmail({
            to: toEmail,
            subject: `You've been invited to join ${dealerName} on CarMazium`,
            bodyHtml,
        });
    }

    async sendStaffAddedEmail(toEmail: string, recipientName: string, dealerName: string, role: string) {
        const roleLabel = role === 'ADMIN' ? 'Admin' : role === 'FINANCE_MANAGER' ? 'Finance Manager' : 'Sales Agent';
        const bodyHtml = `
            <h1 style="margin: 0 0 8px; font-family: 'Poppins', 'Segoe UI', sans-serif; font-size: 26px; font-weight: 800; color: #ffffff; letter-spacing: -0.02em;">
                You've been added to a dealership! 🎉
            </h1>
            <p style="margin: 0 0 28px; font-size: 15px; color: #94a3b8; line-height: 1.6;">
                Hi <strong style="color: #ffffff;">${recipientName || 'there'}</strong>, <strong style="color: #ffffff;">${dealerName}</strong> has added you to their dealership team on CarMazium as a <strong style="color: #ed1c24;">${roleLabel}</strong>.
            </p>
            <div style="background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.06); border-radius: 14px; padding: 24px; margin-bottom: 32px;">
                <p style="margin: 0 0 8px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.1em; color: #64748b;">Your Role</p>
                <p style="margin: 0; font-size: 18px; font-weight: 800; color: #ffffff;">${roleLabel}</p>
                <p style="margin: 6px 0 0; font-size: 12px; color: #64748b;">at ${dealerName}</p>
            </div>
            <p style="margin: 0 0 24px; font-size: 14px; color: #94a3b8; line-height: 1.6;">
                Log in, open Dashboard and choose your employer under Work. Your Personal workspace and account type stay unchanged.
            </p>
            <div style="text-align: center; margin: 36px 0 24px;">
                <a href="${this.frontendUrl}/dashboard" target="_blank"
                   style="display: inline-block; padding: 16px 48px; background: linear-gradient(135deg, #ed1c24, #c41920); color: #ffffff; text-decoration: none; font-weight: 800; font-size: 14px; letter-spacing: 0.06em; text-transform: uppercase; border-radius: 12px; box-shadow: 0 8px 25px rgba(237,28,36,0.35);">
                    Open Dashboard →
                </a>
            </div>
            <div style="background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.05); border-radius: 12px; padding: 16px; text-align: center; margin-top: 20px;">
                <p style="margin: 0; font-size: 12px; color: #475569; line-height: 1.5;">
                    If you weren't expecting this, please contact us at Help@carmazium.com.
                </p>
            </div>
        `;
        return this.sendBrandedEmail({
            to: toEmail,
            subject: `You've been added to ${dealerName} on CarMazium`,
            bodyHtml,
        });
    }

    async sendKycSubmissionAdminAlert(adminEmails: string[], dealerName: string) {
        const bodyHtml = `
            <h1 style="margin: 0 0 16px; font-family: 'Poppins', 'Segoe UI', sans-serif; font-size: 24px; font-weight: 800; color: #ffffff; letter-spacing: -0.02em;">
                New Dealer KYC Submission 🛡️
            </h1>
            <p style="margin: 0 0 24px; font-size: 15px; color: #cbd5e1; line-height: 1.6;">
                A new dealer profile, <strong>${dealerName}</strong>, has submitted their business verification documents for review.
            </p>
            <p style="margin: 0 0 32px; font-size: 14px; color: #94a3b8; line-height: 1.6;">
                Please log in to your Superadmin Dashboard and navigate to the Dealer KYC section to inspect their submitted files and approve or reject them field-by-field.
            </p>
            <div style="text-align: center; margin: 36px 0 24px;">
                <a href="${this.frontendUrl}/dashboard/admin/dealer-verification" target="_blank"
                   style="display: inline-block; padding: 16px 48px; background: linear-gradient(135deg, #ed1c24, #c41920); color: #ffffff; text-decoration: none; font-weight: 800; font-size: 14px; letter-spacing: 0.06em; text-transform: uppercase; border-radius: 12px; box-shadow: 0 8px 25px rgba(237,28,36,0.35);">
                    Review KYC Submission
                </a>
            </div>
        `;
        return this.sendBrandedEmail({
            to: adminEmails,
            subject: `Action Required: New KYC Submission from ${dealerName} 🛡️`,
            bodyHtml,
        });
    }

    async sendKycApprovedDealerAlert(dealerEmail: string, dealerName: string) {
        const bodyHtml = `
            <h1 style="margin: 0 0 16px; font-family: 'Poppins', 'Segoe UI', sans-serif; font-size: 24px; font-weight: 800; color: #ffffff; letter-spacing: -0.02em;">
                KYC Verification Approved! 🎉
            </h1>
            <p style="margin: 0 0 24px; font-size: 15px; color: #cbd5e1; line-height: 1.6;">
                Dear <strong>${dealerName}</strong>, we are thrilled to inform you that your dealership business verification (KYC) has been fully approved by our administration!
            </p>
            <p style="margin: 0 0 32px; font-size: 14px; color: #94a3b8; line-height: 1.6;">
                All your submitted business documents have been verified. Your dealer dashboard is now fully unlocked and ready to use. You can list cars, run auctions, and manage leads!
            </p>
            <div style="text-align: center; margin: 36px 0 24px;">
                <a href="${this.frontendUrl}/dashboard/dealer" target="_blank"
                   style="display: inline-block; padding: 16px 48px; background: linear-gradient(135deg, #4ade80, #16a34a); color: #ffffff; text-decoration: none; font-weight: 800; font-size: 14px; letter-spacing: 0.06em; text-transform: uppercase; border-radius: 12px; box-shadow: 0 8px 25px rgba(74,222,128,0.35);">
                    Access Dealer Dashboard
                </a>
            </div>
        `;
        return this.sendBrandedEmail({
            to: dealerEmail,
            subject: 'Congratulations! Your CarMazium Dealer Profile is Approved 🎉',
            bodyHtml,
        });
    }

    // ─── Offer Emails ────────────────────────────────────────────────

    async sendOfferReceivedEmail(sellerEmail: string, sellerName: string, vehicleTitle: string, offerAmount: number) {
        const bodyHtml = `
            <h1 style="margin: 0 0 8px; font-family: 'Poppins', 'Segoe UI', sans-serif; font-size: 26px; font-weight: 800; color: #ffffff; letter-spacing: -0.02em;">
                New Offer Received
            </h1>
            <p style="margin: 0 0 28px; font-size: 15px; color: #94a3b8; line-height: 1.6;">
                Hi <strong style="color: #ffffff;">${sellerName}</strong>, a buyer has submitted an offer on one of your listings.
            </p>
            <div style="background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.06); border-radius: 14px; padding: 24px; margin-bottom: 32px;">
                <p style="margin: 0 0 6px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.1em; color: #64748b;">Vehicle</p>
                <p style="margin: 0 0 20px; font-size: 16px; font-weight: 700; color: #ffffff;">${vehicleTitle}</p>
                <p style="margin: 0 0 6px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.1em; color: #64748b;">Offer Amount</p>
                <p style="margin: 0; font-size: 28px; font-weight: 800; color: #ed1c24;">£${offerAmount.toLocaleString('en-GB')}</p>
            </div>
            <p style="margin: 0 0 28px; font-size: 14px; color: #94a3b8; line-height: 1.6;">
                Log in to your dashboard to accept, reject, or counter this offer.
            </p>
            <div style="text-align: center; margin: 36px 0 24px;">
                <a href="${this.frontendUrl}/dashboard/seller/offers" target="_blank"
                   style="display: inline-block; padding: 16px 48px; background: linear-gradient(135deg, #ed1c24, #c41920); color: #ffffff; text-decoration: none; font-weight: 800; font-size: 14px; letter-spacing: 0.06em; text-transform: uppercase; border-radius: 12px; box-shadow: 0 8px 25px rgba(237,28,36,0.35);">
                    Review Offer →
                </a>
            </div>
        `;
        return this.sendBrandedEmail({ to: sellerEmail, subject: `New offer on "${vehicleTitle}" — CarMazium`, bodyHtml });
    }

    async sendOfferAcceptedEmail(buyerEmail: string, buyerName: string, vehicleTitle: string, offerAmount: number, listingSlug: string) {
        const bodyHtml = `
            <h1 style="margin: 0 0 8px; font-family: 'Poppins', 'Segoe UI', sans-serif; font-size: 26px; font-weight: 800; color: #ffffff; letter-spacing: -0.02em;">
                Your Offer Was Accepted! 🎉
            </h1>
            <p style="margin: 0 0 28px; font-size: 15px; color: #94a3b8; line-height: 1.6;">
                Congratulations <strong style="color: #ffffff;">${buyerName}</strong>! The seller has accepted your offer.
            </p>
            <div style="background: rgba(74,222,128,0.06); border: 1px solid rgba(74,222,128,0.15); border-radius: 14px; padding: 24px; margin-bottom: 32px;">
                <p style="margin: 0 0 6px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.1em; color: #64748b;">Vehicle</p>
                <p style="margin: 0 0 20px; font-size: 16px; font-weight: 700; color: #ffffff;">${vehicleTitle}</p>
                <p style="margin: 0 0 6px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.1em; color: #64748b;">Accepted Offer</p>
                <p style="margin: 0; font-size: 28px; font-weight: 800; color: #4ade80;">£${offerAmount.toLocaleString('en-GB')}</p>
            </div>
            <p style="margin: 0 0 28px; font-size: 14px; color: #94a3b8; line-height: 1.6;">
                Use the messaging feature on your dashboard to contact the seller and arrange the next steps.
            </p>
            <div style="text-align: center; margin: 36px 0 24px;">
                <a href="${this.frontendUrl}/buy-cars/${listingSlug}" target="_blank"
                   style="display: inline-block; padding: 16px 48px; background: linear-gradient(135deg, #4ade80, #16a34a); color: #ffffff; text-decoration: none; font-weight: 800; font-size: 14px; letter-spacing: 0.06em; text-transform: uppercase; border-radius: 12px; box-shadow: 0 8px 25px rgba(74,222,128,0.3);">
                    View Listing →
                </a>
            </div>
        `;
        return this.sendBrandedEmail({ to: buyerEmail, subject: `Offer accepted on "${vehicleTitle}" — CarMazium 🎉`, bodyHtml });
    }

    async sendOfferRejectedEmail(buyerEmail: string, buyerName: string, vehicleTitle: string, offerAmount: number, listingSlug: string) {
        const bodyHtml = `
            <h1 style="margin: 0 0 8px; font-family: 'Poppins', 'Segoe UI', sans-serif; font-size: 26px; font-weight: 800; color: #ffffff; letter-spacing: -0.02em;">
                Offer Update
            </h1>
            <p style="margin: 0 0 28px; font-size: 15px; color: #94a3b8; line-height: 1.6;">
                Hi <strong style="color: #ffffff;">${buyerName}</strong>, unfortunately the seller has declined your offer.
            </p>
            <div style="background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.06); border-radius: 14px; padding: 24px; margin-bottom: 32px;">
                <p style="margin: 0 0 6px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.1em; color: #64748b;">Vehicle</p>
                <p style="margin: 0 0 20px; font-size: 16px; font-weight: 700; color: #ffffff;">${vehicleTitle}</p>
                <p style="margin: 0 0 6px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.1em; color: #64748b;">Your Offer</p>
                <p style="margin: 0; font-size: 24px; font-weight: 800; color: #94a3b8; text-decoration: line-through;">£${offerAmount.toLocaleString('en-GB')}</p>
            </div>
            <p style="margin: 0 0 28px; font-size: 14px; color: #94a3b8; line-height: 1.6;">
                Don't give up — you can visit the listing to make a new offer.
            </p>
            <div style="text-align: center; margin: 36px 0 24px;">
                <a href="${this.frontendUrl}/buy-cars/${listingSlug}" target="_blank"
                   style="display: inline-block; padding: 16px 48px; background: linear-gradient(135deg, #ed1c24, #c41920); color: #ffffff; text-decoration: none; font-weight: 800; font-size: 14px; letter-spacing: 0.06em; text-transform: uppercase; border-radius: 12px; box-shadow: 0 8px 25px rgba(237,28,36,0.35);">
                    View Listing →
                </a>
            </div>
        `;
        return this.sendBrandedEmail({ to: buyerEmail, subject: `Offer update on "${vehicleTitle}" — CarMazium`, bodyHtml });
    }

    async sendOfferCounteredEmail(buyerEmail: string, buyerName: string, vehicleTitle: string, originalAmount: number, counterAmount: number, listingSlug: string) {
        const bodyHtml = `
            <h1 style="margin: 0 0 8px; font-family: 'Poppins', 'Segoe UI', sans-serif; font-size: 26px; font-weight: 800; color: #ffffff; letter-spacing: -0.02em;">
                Counter Offer Received 🔄
            </h1>
            <p style="margin: 0 0 28px; font-size: 15px; color: #94a3b8; line-height: 1.6;">
                Hi <strong style="color: #ffffff;">${buyerName}</strong>, the seller has responded to your offer with a counter proposal.
            </p>
            <div style="background: rgba(59,130,246,0.06); border: 1px solid rgba(59,130,246,0.15); border-radius: 14px; padding: 24px; margin-bottom: 32px;">
                <p style="margin: 0 0 6px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.1em; color: #64748b;">Vehicle</p>
                <p style="margin: 0 0 20px; font-size: 16px; font-weight: 700; color: #ffffff;">${vehicleTitle}</p>
                <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%">
                    <tr>
                        <td style="padding-right: 16px;">
                            <p style="margin: 0 0 4px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.1em; color: #64748b;">Your Offer</p>
                            <p style="margin: 0; font-size: 22px; font-weight: 800; color: #94a3b8;">£${originalAmount.toLocaleString('en-GB')}</p>
                        </td>
                        <td style="padding: 0 16px; color: #475569; font-size: 20px; font-weight: 800;">→</td>
                        <td>
                            <p style="margin: 0 0 4px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.1em; color: #64748b;">Counter Offer</p>
                            <p style="margin: 0; font-size: 22px; font-weight: 800; color: #60a5fa;">£${counterAmount.toLocaleString('en-GB')}</p>
                        </td>
                    </tr>
                </table>
            </div>
            <p style="margin: 0 0 28px; font-size: 14px; color: #94a3b8; line-height: 1.6;">
                Log in to your dashboard to accept or decline the counter offer.
            </p>
            <div style="text-align: center; margin: 36px 0 24px;">
                <a href="${this.frontendUrl}/dashboard/buyer/offers" target="_blank"
                   style="display: inline-block; padding: 16px 48px; background: linear-gradient(135deg, #3b82f6, #1d4ed8); color: #ffffff; text-decoration: none; font-weight: 800; font-size: 14px; letter-spacing: 0.06em; text-transform: uppercase; border-radius: 12px; box-shadow: 0 8px 25px rgba(59,130,246,0.3);">
                    Respond to Counter →
                </a>
            </div>
        `;
        return this.sendBrandedEmail({ to: buyerEmail, subject: `Counter offer on "${vehicleTitle}" — CarMazium 🔄`, bodyHtml });
    }

    async sendCounterAcceptedEmail(sellerEmail: string, sellerName: string, vehicleTitle: string, counterAmount: number) {
        const bodyHtml = `
            <h1 style="margin: 0 0 8px; font-family: 'Poppins', 'Segoe UI', sans-serif; font-size: 26px; font-weight: 800; color: #ffffff; letter-spacing: -0.02em;">
                Counter Offer Accepted! 💰
            </h1>
            <p style="margin: 0 0 28px; font-size: 15px; color: #94a3b8; line-height: 1.6;">
                Great news <strong style="color: #ffffff;">${sellerName}</strong>! The buyer has accepted your counter offer.
            </p>
            <div style="background: rgba(74,222,128,0.06); border: 1px solid rgba(74,222,128,0.15); border-radius: 14px; padding: 24px; margin-bottom: 32px;">
                <p style="margin: 0 0 6px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.1em; color: #64748b;">Vehicle</p>
                <p style="margin: 0 0 20px; font-size: 16px; font-weight: 700; color: #ffffff;">${vehicleTitle}</p>
                <p style="margin: 0 0 6px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.1em; color: #64748b;">Agreed Price</p>
                <p style="margin: 0; font-size: 28px; font-weight: 800; color: #4ade80;">£${counterAmount.toLocaleString('en-GB')}</p>
            </div>
            <p style="margin: 0 0 28px; font-size: 14px; color: #94a3b8; line-height: 1.6;">
                Contact the buyer via the messaging feature to arrange the handover. Once the sale is finalised, mark the listing as Sold from your offers dashboard.
            </p>
            <div style="text-align: center; margin: 36px 0 24px;">
                <a href="${this.frontendUrl}/dashboard/seller/offers" target="_blank"
                   style="display: inline-block; padding: 16px 48px; background: linear-gradient(135deg, #4ade80, #16a34a); color: #ffffff; text-decoration: none; font-weight: 800; font-size: 14px; letter-spacing: 0.06em; text-transform: uppercase; border-radius: 12px; box-shadow: 0 8px 25px rgba(74,222,128,0.3);">
                    Go to Offers →
                </a>
            </div>
        `;
        return this.sendBrandedEmail({ to: sellerEmail, subject: `Counter offer accepted on "${vehicleTitle}" — CarMazium 💰`, bodyHtml });
    }

    // ─── Auction Emails ──────────────────────────────────────────────

    /** A live below-reserve bid is an offer, not a sale. Once bidding ends,
     * present all three seller decisions without promising an actual buyer. */
    async sendAuctionProvisionalOfferEmail(options: {
        toEmail: string; sellerName: string; vehicleTitle: string;
        amount: number; reservePrice: number; auctionId: string;
        listingId?: string; ended: boolean; retailAlreadyLive?: boolean;
    }) {
        const escape = (s: string) => String(s).replace(/[&<>]/g, c =>
            ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' } as Record<string, string>)[c]);
        const vehicle = escape(options.vehicleTitle);
        const amount = options.amount.toLocaleString('en-GB');
        const reserve = options.reservePrice.toLocaleString('en-GB');
        const auctionUrl = this.frontendUrl + '/auctions/live/' + encodeURIComponent(options.auctionId);
        const reauctionUrl = this.frontendUrl + '/dashboard/seller/auctions?listingId=' + encodeURIComponent(options.listingId || '');
        const retailUrl = options.retailAlreadyLive
            ? this.frontendUrl + '/dashboard/seller/listings'
            : this.frontendUrl + '/sell?editId=' + encodeURIComponent(options.listingId || '') + '&sellMode=retail';
        const bodyHtml = '<h1>' + (options.ended ? 'Provisionally sold — your decision is needed' : 'New below-reserve auction offer') + '</h1>'
            + '<p>Hello ' + escape(options.sellerName) + ',</p>'
            + '<p>Highest offer for <strong>' + vehicle + '</strong>: <strong>£' + amount + '</strong>.'
            + ' Your reserve: <strong>£' + reserve + '</strong>.</p>'
            + (options.ended
                ? '<p>Your auction has ended. This is a <strong>provisional offer, not a completed sale</strong>.'
                    + ' No dealer is declared the winner and no buyer fee is payable unless you accept.</p>'
                : '<p>Your auction is still live. You can accept the latest highest offer or continue bidding.'
                    + ' A later bid may replace this offer.</p>')
            + '<p><a href="' + auctionUrl + '"><strong>Review offer and accept if you wish</strong></a></p>'
            + (options.ended
                ? '<p><strong>Decision deadline:</strong> this provisional offer expires automatically 72 hours after it was recorded. After that deadline it cannot be accepted.</p>'
                : '')
            + (options.ended
                ? '<p>Other options: <a href="' + reauctionUrl + '">Re-list in auction</a>'
                    + ' or <a href="' + retailUrl + '">List on Retail</a> (£1 basic listing if not already live).</p>'
                : '')
            + '<p>Acceptance is confirmed securely in your CarMazium account; this email cannot complete a sale.</p>';
        return this.sendBrandedEmail({
            to: options.toEmail,
            subject: (options.ended ? 'Action required: provisional auction sale — ' : 'New below-reserve offer — ') + options.vehicleTitle + ' — CarMazium',
            bodyHtml,
        });
    }


    /**
     * A separate transactional expiry email for both parties. Returning an
     * email-provider ID confirms submission, not delivery to the inbox.
     * Called by the leased retry worker, never directly by the expiry cron.
     */
    async sendAuctionProvisionalExpiredEmail(options: {
        toEmail: string; subject: string; message: string; auctionId: string;
    }) {
        const escape = (value: string) => String(value).replace(/[&<>"']/g, char =>
            ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Record<string,string>)[char]);
        const url = this.frontendUrl + '/auctions/live/' + encodeURIComponent(options.auctionId);
        return this.sendBrandedEmail({
            to: options.toEmail,
            subject: options.subject + ' — CarMazium',
            bodyHtml: '<h1>' + escape(options.subject) + '</h1>'
                + '<p>' + escape(options.message) + '</p>'
                + '<p>Expired provisional offers cannot be accepted after 72 hours.'
                + ' No winning sale or buyer fee is created by an expiry.</p>'
                + '<p><a href="' + url + '">View the auction outcome</a></p>',
        });
    }

    /** Notify the provisional bidder that the seller explicitly declined. */
    async sendAuctionProvisionalDeclinedBuyerEmail(options: {
        toEmail: string; vehicleTitle: string; amount: number; auctionId: string;
    }) {
        const vehicle = String(options.vehicleTitle).replace(/[&<>]/g, c =>
            ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' } as Record<string, string>)[c]);
        const link = this.frontendUrl + '/auctions/live/' + encodeURIComponent(options.auctionId);
        return this.sendBrandedEmail({
            to: options.toEmail,
            subject: 'Your provisional auction offer was declined — CarMazium',
            bodyHtml: '<h1>Seller decision</h1><p>The seller did not accept the provisional £'
                + options.amount.toLocaleString('en-GB') + ' offer for <strong>' + vehicle
                + '</strong>. The auction has ended without a sale. No buyer fee is due.</p>'
                + '<p><a href="' + link + '">View the auction outcome</a></p>',
        });
    }

    /** The auction has ended below reserve. This buyer has the provisional
     * highest offer, not a win: the seller still has three possible choices. */
    async sendAuctionProvisionalBidBuyerEmail(options: {
        toEmail: string; buyerName: string; vehicleTitle: string;
        amount: number; auctionId: string;
    }) {
        const escape = (value: string) => String(value).replace(/[&<>"']/g, char =>
            ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Record<string, string>)[char]);
        const vehicle = escape(options.vehicleTitle);
        const buyer = escape(options.buyerName);
        const amount = options.amount.toLocaleString('en-GB');
        const auctionUrl = this.frontendUrl + '/auctions/live/' + encodeURIComponent(options.auctionId);
        const bodyHtml = '<h1>Your bid is provisional — the seller will decide</h1>'
            + '<p>Hello ' + buyer + ',</p>'
            + '<p>Your bid of <strong>£' + amount + '</strong> is the highest offer for '
            + '<strong>' + vehicle + '</strong>, but the auction ended below reserve.</p>'
            + '<p>The seller can accept your offer, re-list the vehicle in auction or list it on Retail.'
            + ' <strong>You have not won the vehicle yet.</strong></p>'
            + '<p>This below-reserve provisional offer expires automatically 72 hours after the auction ends unless the seller accepts it first. No purchase or buyer fee exists until acceptance.</p>'
            + '<p>If the seller accepts, we will send a separate winning notification'
            + ' with instructions for the £125 CarMazium buyer fee (unless you have a Free Purchase Grant).'
            + ' Please do not pay anything or arrange collection until your win is confirmed.</p>'
            + '<p><a href="' + auctionUrl + '">Review this auction on CarMazium</a></p>';
        return this.sendBrandedEmail({
            to: options.toEmail,
            subject: 'Your auction bid is provisional — seller decision pending — CarMazium',
            bodyHtml,
        });
    }

    async sendAuctionWonEmail(
        buyerEmail: string,
        buyerName: string,
        vehicleTitle: string,
        winningAmount: number,
        auctionId: string,
        buyerFeeWaived = false,
    ) {
        const bodyHtml = `
            <h1 style="margin: 0 0 8px; font-family: 'Poppins', 'Segoe UI', sans-serif; font-size: 26px; font-weight: 800; color: #ffffff; letter-spacing: -0.02em;">
                You Won the Auction! 🏆
            </h1>
            <p style="margin: 0 0 28px; font-size: 15px; color: #94a3b8; line-height: 1.6;">
                Congratulations <strong style="color: #ffffff;">${buyerName}</strong>! Your bid was the highest and you have won the auction.
            </p>
            <div style="background: rgba(237,28,36,0.06); border: 1px solid rgba(237,28,36,0.2); border-radius: 14px; padding: 24px; margin-bottom: 32px;">
                <p style="margin: 0 0 6px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.1em; color: #64748b;">Vehicle Won</p>
                <p style="margin: 0 0 20px; font-size: 16px; font-weight: 700; color: #ffffff;">${vehicleTitle}</p>
                <p style="margin: 0 0 6px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.1em; color: #64748b;">Winning Bid</p>
                <p style="margin: 0; font-size: 28px; font-weight: 800; color: #ed1c24;">£${winningAmount.toLocaleString('en-GB')}</p>
            </div>
            <p style="margin: 0 0 28px; font-size: 14px; color: #94a3b8; line-height: 1.6;">
                ${buyerFeeWaived
                    ? 'Your active Free Purchase Grant covered the £125 CarMazium buyer fee. The seller&apos;s contact details and auction chat are already unlocked so you can arrange inspection, collection or delivery.'
                    : 'Pay the £125 buyer fee within 72 hours of your recorded win. Your exact deadline is displayed in your auction account. Once paid, seller contact and chat unlock for inspection and collection.'}
            </p>
            <div style="text-align: center; margin: 36px 0 24px;">
                <a href="${this.frontendUrl}/auctions/live/${auctionId}" target="_blank"
                   style="display: inline-block; padding: 16px 48px; background: linear-gradient(135deg, #ed1c24, #c41920); color: #ffffff; text-decoration: none; font-weight: 800; font-size: 14px; letter-spacing: 0.06em; text-transform: uppercase; border-radius: 12px; box-shadow: 0 8px 25px rgba(237,28,36,0.35);">
                    View Auction →
                </a>
            </div>
        `;
        return this.sendBrandedEmail({ to: buyerEmail, subject: `You won the auction for "${vehicleTitle}" — CarMazium 🏆`, bodyHtml });
    }

    /** Reminder uses the actual recorded win; never include a reusable payment session URL. */
    async sendAuctionBuyerFeeReminderEmail(options: {
        toEmail: string; vehicleTitle: string; deadline: Date; hoursStage: 24 | 6;
    }) {
        const safeTitle = options.vehicleTitle.replace(/[&<>"']/g, c => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
        })[c] || c);
        const ukDeadline = new Intl.DateTimeFormat('en-GB', {
            timeZone: 'Europe/London', dateStyle: 'full', timeStyle: 'short',
        }).format(options.deadline);
        return this.sendBrandedEmail({
            to: options.toEmail,
            subject: 'Auction buyer fee reminder — CarMazium',
            bodyHtml: '<h1>Your auction buyer fee is due</h1>' +
                '<p>The £125 platform fee for <strong>' + safeTitle + '</strong> remains outstanding.</p>' +
                '<p>Approximately ' + options.hoursStage + ' hours remain. Deadline: <strong>' +
                ukDeadline + ' (UK time)</strong>.</p>' +
                '<p>Sign in to CarMazium to view the live countdown and pay. If you have already paid ' +
                'or have a Free Purchase Grant, do not pay again.</p>' +
                '<p><a href="' + this.frontendUrl + '/dashboard/dealer/auctions/won">View won auctions</a></p>',
        });
    }

    async sendAuctionEndedSellerEmail(
        sellerEmail: string,
        sellerName: string,
        vehicleTitle: string,
        winningAmount: number,
        auctionId: string,
        buyerFeeWaived = false,
    ) {
        const bodyHtml = `
            <h1 style="margin: 0 0 8px; font-family: 'Poppins', 'Segoe UI', sans-serif; font-size: 26px; font-weight: 800; color: #ffffff; letter-spacing: -0.02em;">
                Your Auction Has Ended — Let&apos;s Reach More Buyers
            </h1>
            <p style="margin: 0 0 28px; font-size: 15px; color: #94a3b8; line-height: 1.6;">
                Hi <strong style="color: #ffffff;">${sellerName}</strong>, your auction has successfully ended with a winning bid.
            </p>
            <div style="background: rgba(74,222,128,0.06); border: 1px solid rgba(74,222,128,0.15); border-radius: 14px; padding: 24px; margin-bottom: 32px;">
                <p style="margin: 0 0 6px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.1em; color: #64748b;">Vehicle Sold</p>
                <p style="margin: 0 0 20px; font-size: 16px; font-weight: 700; color: #ffffff;">${vehicleTitle}</p>
                <p style="margin: 0 0 6px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.1em; color: #64748b;">Winning Bid</p>
                <p style="margin: 0; font-size: 28px; font-weight: 800; color: #4ade80;">£${winningAmount.toLocaleString('en-GB')}</p>
            </div>
            <p style="margin: 0 0 28px; font-size: 14px; color: #94a3b8; line-height: 1.6;">
                ${buyerFeeWaived
                    ? 'CarMazium covered the winning dealer&apos;s buyer fee under an admin Free Purchase Grant, so seller contact and auction chat are already unlocked. After the vehicle has been handed over, submit your proof via your auction dashboard to release your £100 seller bonus.'
                    : 'The winning dealer must first pay the £125 CarMazium buyer fee. Once that payment is confirmed, seller contact and auction chat will unlock so you can coordinate inspection and handover. After the vehicle has been handed over, submit your proof via your auction dashboard to release your £100 seller bonus.'}
            </p>
            <div style="text-align: center; margin: 36px 0 24px;">
                <a href="${this.frontendUrl}/dashboard/seller/auctions" target="_blank"
                   style="display: inline-block; padding: 16px 48px; background: linear-gradient(135deg, #ed1c24, #c41920); color: #ffffff; text-decoration: none; font-weight: 800; font-size: 14px; letter-spacing: 0.06em; text-transform: uppercase; border-radius: 12px; box-shadow: 0 8px 25px rgba(237,28,36,0.35);">
                    View My Auctions →
                </a>
            </div>
        `;
        return this.sendBrandedEmail({ to: sellerEmail, subject: `Auction ended — "${vehicleTitle}" sold for £${winningAmount.toLocaleString('en-GB')} — CarMazium`, bodyHtml });
    }

    async sendAuctionReserveNotMetEmail(
        sellerEmail: string,
        sellerName: string,
        vehicleTitle: string,
        auctionId: string,
        listingId?: string,
        retailAlreadyLive = false,
    ) {
        const actionUrl = retailAlreadyLive
            ? `${this.frontendUrl}/dashboard/seller/listings`
            : listingId
                ? `${this.frontendUrl}/sell?editId=${encodeURIComponent(listingId)}&sellMode=retail`
                : `${this.frontendUrl}/dashboard/seller/auctions`;

        const actionLabel = retailAlreadyLive
            ? 'View Retail Listing →'
            : 'List in Retail for £1 →';

        const bodyHtml = `
            <h1 style="margin: 0 0 8px; font-family: 'Poppins', 'Segoe UI', sans-serif; font-size: 26px; font-weight: 800; color: #ffffff; letter-spacing: -0.02em;">
                Your Auction Has Ended
            </h1>
            <p style="margin: 0 0 24px; font-size: 15px; color: #94a3b8; line-height: 1.7;">
                Hi <strong style="color: #ffffff;">${sellerName}</strong>, your auction for
                <strong style="color: #ffffff;">${vehicleTitle}</strong> has ended without a sale.
            </p>
            <div style="background: rgba(237,28,36,0.06); border: 1px solid rgba(237,28,36,0.18); border-radius: 14px; padding: 22px; margin-bottom: 24px;">
                <p style="margin: 0 0 12px; font-size: 14px; color: #e2e8f0; line-height: 1.7;">
                    Your vehicle was presented across <strong style="color:#ffffff;">CarMazium’s verified dealer network</strong>,
                    but it did not receive enough interest to complete a sale at the reserve price.
                </p>
                <p style="margin: 0; font-size: 14px; color: #94a3b8; line-height: 1.7;">
                    ${retailAlreadyLive
                        ? 'Your Retail Listing is already live, so the vehicle can continue reaching CarMazium’s wider retail audience and has another strong opportunity to sell.'
                        : 'We recommend moving the vehicle to a Retail Listing. This opens it to CarMazium’s much wider retail audience, increases its visibility and gives it a stronger chance of finding the right buyer.'}
                </p>
            </div>
            ${!retailAlreadyLive ? `
                <div style="background: rgba(74,222,128,0.06); border: 1px solid rgba(74,222,128,0.16); border-radius: 14px; padding: 18px 20px; margin-bottom: 28px;">
                    <p style="margin:0 0 5px; font-size:14px; font-weight:800; color:#4ade80;">A simple next step</p>
                    <p style="margin:0; font-size:13px; color:#94a3b8; line-height:1.6;">
                        Your vehicle details are already saved, so there is no need to start again. A CarMazium Retail Listing costs just £1 and remains listed until sold.
                    </p>
                </div>
            ` : ''}
            <div style="text-align: center; margin: 34px 0 24px;">
                <a href="${actionUrl}" target="_blank"
                   style="display: inline-block; padding: 16px 42px; background: linear-gradient(135deg, #ed1c24, #c41920); color: #ffffff; text-decoration: none; font-weight: 800; font-size: 14px; letter-spacing: 0.04em; border-radius: 12px; box-shadow: 0 8px 25px rgba(237,28,36,0.30);">
                    ${actionLabel}
                </a>
            </div>
            <p style="margin: 0; font-size: 12px; color: #64748b; line-height: 1.6; text-align:center;">
                Auction reference: ${auctionId}
            </p>
        `;

        return this.sendBrandedEmail({
            to: sellerEmail,
            subject: retailAlreadyLive
                ? `Auction ended — your Retail Listing for "${vehicleTitle}" stays live — CarMazium`
                : `Auction ended — reach more buyers with "${vehicleTitle}" — CarMazium`,
            bodyHtml,
        });
    }

    // ─── Handover Emails ─────────────────────────────────────────────

    /**
     * Approval and payment are different events. Caller must pass the stage
     * verified against the durable Stripe/manual payout state. Never claim
     * bank receipt from a Stripe Transfer ID (bank settlement happens later).
     */
    async sendHandoverApprovedEmail(
        sellerEmail: string,
        sellerName: string,
        vehicleTitle: string,
        state: SellerBonusEmailState,
    ) {
        const escape = (value: string) => value.replace(/[&<>"']/g, (char) => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
        })[char] || char);
        const name = escape(sellerName);
        const vehicle = escape(vehicleTitle);
        const stateCopy: Record<SellerBonusEmailState, { subject: string; heading: string; message: string }> = {
            APPROVED_PAYOUT_PENDING: {
                subject: 'Handover approved — £100 seller bonus pending — CarMazium',
                heading: 'Handover approved — £100 payout pending',
                message: 'Your handover proof has been approved. Your £100 seller bonus has NOT yet been paid. Our team is reviewing or completing the payout; we will update you when a payment is recorded.',
            },
            APPROVED_SETUP_NEEDED: {
                subject: 'Handover approved — connect your payout account — CarMazium',
                heading: 'Handover approved — payout setup needed',
                message: 'Your handover proof has been approved, but your £100 seller bonus has NOT yet been paid. Connect your payout account in CarMazium Settings so our team can complete your payment.',
            },
            STRIPE_TRANSFER_RECORDED: {
                subject: 'Handover approved — £100 Stripe transfer initiated — CarMazium',
                heading: 'Handover approved — £100 Stripe transfer recorded',
                message: 'CarMazium has recorded the £100 transfer to your connected Stripe payout account. This does not mean the funds have reached your bank yet; Stripe bank payout timing may vary.',
            },
            MANUAL_PAYMENT_RECORDED: {
                subject: 'Your £100 seller bonus was marked paid — CarMazium',
                heading: '£100 seller bonus — manual payment recorded',
                message: 'Our team has recorded your £100 seller bonus as paid manually. Please check the payment in your bank account; contact support if it has not arrived.',
            },
        };
        const copy = stateCopy[state];
        const bodyHtml =
            '<h1 style="color:#ffffff">' + copy.heading + '</h1>' +
            '<p>Hi <strong>' + name + '</strong>, the handover proof for <strong>' +
            vehicle + '</strong> has been verified.</p>' +
            '<p>' + copy.message + '</p>' +
            '<p><a href="' + this.frontendUrl + '/dashboard/seller/auctions">View your auctions and bonus status</a></p>' +
            (state === 'APPROVED_SETUP_NEEDED'
                ? '<p><a href="' + this.frontendUrl + '/dashboard/seller/settings#payouts">Open your payout settings</a></p>'
                : '');
        return this.sendBrandedEmail({
            to: sellerEmail, subject: copy.subject, bodyHtml,
        });
    }

    async sendHandoverDeniedEmail(sellerEmail: string, sellerName: string, vehicleTitle: string, reason: string) {
        // Admin-entered feedback is text, never trusted HTML.
        const safeReason = reason.replace(/[&<>"']/g, (char) => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
        })[char] || char);
        const bodyHtml = `
            <h1 style="margin: 0 0 8px; font-family: 'Poppins', 'Segoe UI', sans-serif; font-size: 26px; font-weight: 800; color: #ffffff; letter-spacing: -0.02em;">
                Handover Proof Needs Attention ⚠️
            </h1>
            <p style="margin: 0 0 28px; font-size: 15px; color: #94a3b8; line-height: 1.6;">
                Hi <strong style="color: #ffffff;">${sellerName}</strong>, unfortunately the handover proof you submitted for <strong style="color: #ffffff;">${vehicleTitle}</strong> could not be approved.
            </p>
            <div style="background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.06); border-radius: 14px; padding: 20px; margin-bottom: 32px;">
                <p style="margin: 0; font-size: 14px; color: #94a3b8; line-height: 1.6;">
                    Reviewer feedback: <strong style="color: #ffffff;">${safeReason}</strong>.
                    Please upload corrected handover evidence for review. Your vehicle sale and the buyer's platform fee have not been cancelled or refunded by this evidence-only rejection.
                </p>
            </div>
            <div style="text-align: center; margin: 36px 0 24px;">
                <a href="${this.frontendUrl}/dashboard/seller/auctions" target="_blank"
                   style="display: inline-block; padding: 16px 48px; background: linear-gradient(135deg, #ed1c24, #c41920); color: #ffffff; text-decoration: none; font-weight: 800; font-size: 14px; letter-spacing: 0.06em; text-transform: uppercase; border-radius: 12px; box-shadow: 0 8px 25px rgba(237,28,36,0.35);">
                    Resubmit Proof →
                </a>
            </div>
        `;
        return this.sendBrandedEmail({ to: sellerEmail, subject: `Action required: resubmit handover proof for "${vehicleTitle}" — CarMazium`, bodyHtml });
    }

    async sendKycRejectedDealerAlert(dealerEmail: string, dealerName: string, rejectedFields: { field: string; note: string }[]) {
        const fieldListHtml = rejectedFields
            .map(
                (f) => `
                <li style="margin-bottom: 12px; color: #fda4af; font-size: 14px; line-height: 1.5;">
                    <strong style="color: #ffffff;">${f.field.replace(/([A-Z])/g, ' $1').replace(/^./, (str) => str.toUpperCase())}:</strong> 
                    <span style="display: block; font-style: italic; color: #cbd5e1; margin-top: 4px; padding-left: 12px; border-left: 2px solid #f43f5e;">"${f.note || 'No reason provided.'}"</span>
                </li>`,
            )
            .join('');

        const bodyHtml = `
            <h1 style="margin: 0 0 16px; font-family: 'Poppins', 'Segoe UI', sans-serif; font-size: 24px; font-weight: 800; color: #ffffff; letter-spacing: -0.02em;">
                KYC Verification Update ⚠️
            </h1>
            <p style="margin: 0 0 24px; font-size: 15px; color: #cbd5e1; line-height: 1.6;">
                Dear <strong>${dealerName}</strong>, some of the business verification documents you provided could not be approved by our administration.
            </p>
            <p style="margin: 0 0 16px; font-size: 14px; color: #94a3b8; font-weight: bold; text-transform: uppercase; letter-spacing: 0.05em;">
                Please review the feedback and re-upload the following details:
            </p>
            <ul style="margin: 0 0 32px; padding-left: 20px;">
                ${fieldListHtml}
            </ul>
            <p style="margin: 0 0 32px; font-size: 14px; color: #94a3b8; line-height: 1.6;">
                Note that your previously approved documents are locked and saved; you only need to re-submit these specific items.
            </p>
            <div style="text-align: center; margin: 36px 0 24px;">
                <a href="${this.frontendUrl}/dashboard/dealer" target="_blank"
                   style="display: inline-block; padding: 16px 48px; background: linear-gradient(135deg, #ed1c24, #c41920); color: #ffffff; text-decoration: none; font-weight: 800; font-size: 14px; letter-spacing: 0.06em; text-transform: uppercase; border-radius: 12px; box-shadow: 0 8px 25px rgba(237,28,36,0.35);">
                    Update Documents
                </a>
            </div>
        `;
        return this.sendBrandedEmail({
            to: dealerEmail,
            subject: 'Action Required: Update your CarMazium Dealer Documents ⚠️',
            bodyHtml,
        });
    }

    // ─── Listing Review Emails ───────────────────────────────────────

    async sendListingApprovedAlert(sellerEmail: string, sellerName: string, listingTitle: string, listingSlug: string) {
        const bodyHtml = `
            <h1 style="margin: 0 0 16px; font-family: 'Poppins', 'Segoe UI', sans-serif; font-size: 24px; font-weight: 800; color: #ffffff; letter-spacing: -0.02em;">
                Your Listing is Live! 🎉
            </h1>
            <p style="margin: 0 0 24px; font-size: 15px; color: #cbd5e1; line-height: 1.6;">
                Hi <strong>${sellerName}</strong>, good news — our team has reviewed and approved your listing. It's now visible to buyers on CarMazium.
            </p>
            <div style="background: rgba(74,222,128,0.06); border: 1px solid rgba(74,222,128,0.15); border-radius: 14px; padding: 24px; margin-bottom: 32px;">
                <p style="margin: 0 0 6px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.1em; color: #64748b;">Vehicle</p>
                <p style="margin: 0; font-size: 16px; font-weight: 700; color: #ffffff;">${listingTitle}</p>
            </div>
            <div style="text-align: center; margin: 36px 0 24px;">
                <a href="${this.frontendUrl}/buy-cars/${listingSlug}" target="_blank"
                   style="display: inline-block; padding: 16px 48px; background: linear-gradient(135deg, #4ade80, #16a34a); color: #ffffff; text-decoration: none; font-weight: 800; font-size: 14px; letter-spacing: 0.06em; text-transform: uppercase; border-radius: 12px; box-shadow: 0 8px 25px rgba(74,222,128,0.35);">
                    View Live Listing →
                </a>
            </div>
        `;
        return this.sendBrandedEmail({
            to: sellerEmail,
            subject: `Your listing "${listingTitle}" is now live — CarMazium 🎉`,
            bodyHtml,
        });
    }

    /**
     * Delivers a buyer's paid HPI report as a PDF attachment. Same disclosure
     * language as printed on the PDF itself and shown in-app, so a buyer
     * reading only the email isn't given a different impression than the
     * document they paid for.
     */
    async sendHpiReportEmail(options: {
        toEmail: string;
        vehicleTitle: string;
        vrm: string;
        isClear: boolean;
        listingSlug: string;
        pdfBuffer: Buffer;
    }) {
        const { toEmail, vehicleTitle, vrm, isClear, listingSlug, pdfBuffer } = options;

        const bodyHtml = `
            <h1 style="margin: 0 0 16px; font-family: 'Poppins', 'Segoe UI', sans-serif; font-size: 24px; font-weight: 800; color: #ffffff; letter-spacing: -0.02em;">
                Your Vehicle History Report
            </h1>
            <p style="margin: 0 0 24px; font-size: 15px; color: #cbd5e1; line-height: 1.6;">
                Attached is the vehicle history report you requested — a PDF, ready to save or print.
            </p>
            <div style="background: ${isClear ? 'rgba(74,222,128,0.06)' : 'rgba(251,191,36,0.06)'}; border: 1px solid ${isClear ? 'rgba(74,222,128,0.15)' : 'rgba(251,191,36,0.2)'}; border-radius: 14px; padding: 24px; margin-bottom: 24px;">
                <p style="margin: 0 0 6px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.1em; color: #64748b;">Vehicle</p>
                <p style="margin: 0 0 14px; font-size: 16px; font-weight: 700; color: #ffffff;">${vehicleTitle} &middot; ${vrm}</p>
                <p style="margin: 0; font-size: 14px; font-weight: 800; color: ${isClear ? '#4ade80' : '#fbbf24'};">
                    ${isClear ? 'All checks passed' : 'One or more checks not passed — see attached report for detail'}
                </p>
            </div>
            <div style="text-align: center; margin: 32px 0 24px;">
                <a href="${this.frontendUrl}/buy-cars/${listingSlug}" target="_blank"
                   style="display: inline-block; padding: 16px 48px; background: linear-gradient(135deg, #ed1c24, #ff4d4d); color: #ffffff; text-decoration: none; font-weight: 800; font-size: 14px; letter-spacing: 0.06em; text-transform: uppercase; border-radius: 12px; box-shadow: 0 8px 25px rgba(237,28,36,0.3);">
                    View Listing →
                </a>
            </div>
            <p style="margin: 0; font-size: 11px; color: #64748b; line-height: 1.6;">
                This report presents information from a supplied third-party vehicle check. CarMazium did not originate
                or independently verify the underlying data, which remains authoritative. Vehicle-history databases can
                update after a delay — verify the vehicle, V5C and MOT history before completing any purchase.
            </p>
        `;

        return this.sendBrandedEmail({
            to: toEmail,
            subject: `Your CarMazium Vehicle History Report — ${vehicleTitle} (${vrm})`,
            bodyHtml,
            attachments: [{ filename: `CarMazium_Vehicle_History_Report_${vrm.replace(/[^A-Za-z0-9]/g, '')}.pdf`, content: pdfBuffer }],
        });
    }

    /**
     * Tells a seller the report they paid for has finally been attached.
     *
     * Only matters because a listing now publishes without waiting for its
     * report — the seller may have been live for days showing "report being
     * prepared", so this closes that loop rather than leaving them to
     * re-check the page.
     */
    async sendHpiReportReadyAlert(options: {
        toEmail: string;
        firstName: string;
        vehicleTitle: string;
        listingSlug: string;
    }) {
        const { toEmail, firstName, vehicleTitle, listingSlug } = options;

        const bodyHtml = `
            <h1 style="margin: 0 0 16px; font-family: 'Poppins', 'Segoe UI', sans-serif; font-size: 24px; font-weight: 800; color: #ffffff; letter-spacing: -0.02em;">
                Your Vehicle History Report Is Ready
            </h1>
            <p style="margin: 0 0 24px; font-size: 15px; color: #cbd5e1; line-height: 1.6;">
                Hi <strong style="color: #ffffff;">${firstName}</strong> — the vehicle history report you requested has been
                prepared by our team and is now attached to your listing. Buyers viewing the vehicle can see it straight away.
            </p>
            <div style="background: rgba(74,222,128,0.06); border: 1px solid rgba(74,222,128,0.15); border-radius: 14px; padding: 24px; margin-bottom: 24px;">
                <p style="margin: 0 0 6px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.1em; color: #64748b;">Vehicle</p>
                <p style="margin: 0; font-size: 16px; font-weight: 700; color: #ffffff;">${vehicleTitle}</p>
            </div>
            <div style="text-align: center; margin: 32px 0 24px;">
                <a href="${this.frontendUrl}/buy-cars/${listingSlug}" target="_blank"
                   style="display: inline-block; padding: 16px 48px; background: linear-gradient(135deg, #ed1c24, #ff4d4d); color: #ffffff; text-decoration: none; font-weight: 800; font-size: 14px; letter-spacing: 0.06em; text-transform: uppercase; border-radius: 12px; box-shadow: 0 8px 25px rgba(237,28,36,0.3);">
                    View Report →
                </a>
            </div>
            <p style="margin: 0; font-size: 11px; color: #64748b; line-height: 1.6;">
                This report presents information from a supplied third-party vehicle check. CarMazium did not originate
                or independently verify the underlying data, which remains authoritative.
            </p>
        `;

        return this.sendBrandedEmail({
            to: toEmail,
            subject: `Your vehicle history report is ready — ${vehicleTitle}`,
            bodyHtml,
        });
    }

    /**
     * Nudges staff about reports still outstanding. Sent as one digest rather
     * than one mail per report so a backlog reads as a backlog — and because
     * a per-report mail would arrive again every run for the same stale rows.
     */
    async sendHpiPendingReminder(options: {
        toEmail: string;
        reports: { vehicleTitle: string; vrm: string; daysWaiting: number; waitingBuyers: number }[];
    }) {
        const { toEmail, reports } = options;

        const rows = reports.map(r => `
            <tr>
                <td style="padding: 12px 0; border-bottom: 1px solid rgba(255,255,255,0.06);">
                    <p style="margin: 0 0 2px; font-size: 14px; font-weight: 700; color: #ffffff;">${r.vehicleTitle}</p>
                    <p style="margin: 0; font-size: 12px; color: #64748b;">
                        ${r.vrm} &middot; waiting ${r.daysWaiting} day${r.daysWaiting === 1 ? '' : 's'}${r.waitingBuyers > 0
                            ? ` &middot; <span style="color: #fbbf24;">${r.waitingBuyers} paid buyer${r.waitingBuyers === 1 ? '' : 's'} waiting</span>`
                            : ''}
                    </p>
                </td>
            </tr>
        `).join('');

        const bodyHtml = `
            <h1 style="margin: 0 0 16px; font-family: 'Poppins', 'Segoe UI', sans-serif; font-size: 24px; font-weight: 800; color: #ffffff; letter-spacing: -0.02em;">
                ${reports.length} vehicle history report${reports.length === 1 ? '' : 's'} still outstanding
            </h1>
            <p style="margin: 0 0 24px; font-size: 15px; color: #cbd5e1; line-height: 1.6;">
                These vehicles are already live on CarMazium with a report someone has paid for but hasn't received yet.
            </p>
            <table style="width: 100%; border-collapse: collapse; margin-bottom: 24px;">${rows}</table>
            <div style="text-align: center; margin: 32px 0 24px;">
                <a href="${this.frontendUrl}/dashboard/admin/hpi" target="_blank"
                   style="display: inline-block; padding: 16px 48px; background: linear-gradient(135deg, #ed1c24, #ff4d4d); color: #ffffff; text-decoration: none; font-weight: 800; font-size: 14px; letter-spacing: 0.06em; text-transform: uppercase; border-radius: 12px; box-shadow: 0 8px 25px rgba(237,28,36,0.3);">
                    Open Vehicle History Queue →
                </a>
            </div>
        `;

        return this.sendBrandedEmail({
            to: toEmail,
            subject: `${reports.length} vehicle history report${reports.length === 1 ? '' : 's'} awaiting preparation — CarMazium`,
            bodyHtml,
        });
    }

    async sendListingRejectedAlert(sellerEmail: string, sellerName: string, listingTitle: string, reason: string) {
        const bodyHtml = `
            <h1 style="margin: 0 0 16px; font-family: 'Poppins', 'Segoe UI', sans-serif; font-size: 24px; font-weight: 800; color: #ffffff; letter-spacing: -0.02em;">
                Your Listing Needs Attention ⚠️
            </h1>
            <p style="margin: 0 0 24px; font-size: 15px; color: #cbd5e1; line-height: 1.6;">
                Hi <strong>${sellerName}</strong>, our team reviewed your listing and it wasn't approved as submitted. Here's why:
            </p>
            <div style="background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.06); border-radius: 14px; padding: 24px; margin-bottom: 24px;">
                <p style="margin: 0 0 6px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.1em; color: #64748b;">Vehicle</p>
                <p style="margin: 0 0 20px; font-size: 16px; font-weight: 700; color: #ffffff;">${listingTitle}</p>
                <p style="margin: 0 0 6px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.1em; color: #64748b;">Reason</p>
                <p style="margin: 0; font-size: 14px; font-style: italic; color: #fda4af; line-height: 1.5; padding-left: 12px; border-left: 2px solid #f43f5e;">"${reason}"</p>
            </div>
            <p style="margin: 0 0 28px; font-size: 14px; color: #94a3b8; line-height: 1.6;">
                Log in to your dashboard, update the listing to address this feedback, and resubmit — no need to pay the listing fee again.
            </p>
            <div style="text-align: center; margin: 36px 0 24px;">
                <a href="${this.frontendUrl}/dashboard/seller/listings" target="_blank"
                   style="display: inline-block; padding: 16px 48px; background: linear-gradient(135deg, #ed1c24, #c41920); color: #ffffff; text-decoration: none; font-weight: 800; font-size: 14px; letter-spacing: 0.06em; text-transform: uppercase; border-radius: 12px; box-shadow: 0 8px 25px rgba(237,28,36,0.35);">
                    Update Listing
                </a>
            </div>
        `;
        return this.sendBrandedEmail({
            to: sellerEmail,
            subject: `Action needed: your listing "${listingTitle}" wasn't approved — CarMazium ⚠️`,
            bodyHtml,
        });
    }

    async sendAddressVerificationCodeEmail(toEmail: string, name: string, code: string, address: string) {
        const bodyHtml = `
            <h1 style="margin: 0 0 8px; font-family: 'Poppins', 'Segoe UI', sans-serif; font-size: 26px; font-weight: 800; color: #ffffff; letter-spacing: -0.02em;">
                Your verification code
            </h1>
            <p style="margin: 0 0 28px; font-size: 15px; color: #94a3b8; line-height: 1.6;">
                Hi <strong style="color: #ffffff;">${name}</strong>, use the code below to confirm the address on your CarMazium account and unlock Trader Verification.
            </p>
            <div style="background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.06); border-radius: 14px; padding: 24px; margin-bottom: 24px; text-align: center;">
                <p style="margin: 0 0 6px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.1em; color: #64748b;">Verification code</p>
                <p style="margin: 0; font-size: 36px; font-weight: 800; letter-spacing: 0.3em; color: #ed1c24;">${code}</p>
            </div>
            <p style="margin: 0 0 6px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.1em; color: #64748b;">Address being verified</p>
            <p style="margin: 0 0 28px; font-size: 14px; color: #cbd5e1;">${address}</p>
            <p style="margin: 0; font-size: 13px; color: #64748b; line-height: 1.6;">
                This code expires in 30 minutes. If you didn't request this, you can safely ignore this email.
            </p>
        `;
        return this.sendBrandedEmail({
            to: toEmail,
            subject: `${code} is your CarMazium verification code`,
            bodyHtml,
        });
    }
}

