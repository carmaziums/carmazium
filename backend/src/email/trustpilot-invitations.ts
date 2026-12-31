import { Prisma } from '@prisma/client';

export interface TrustpilotRecipient {
    id: string;
    email: string;
    firstName?: string | null;
    role: string;
    deletedAt?: Date | null;
    isEmailVerified: boolean;
    preferences?: unknown;
}

type Settings = Record<string, string | undefined>;
const configuredList = (value?: string) => (value || '').split(',').map(v => v.trim().toLowerCase()).filter(Boolean);

/** No address fallback: both an explicit switch and the private official AFS route are required. */
export function trustpilotAfsConfig(env: Settings = process.env): { address: string } | null {
    const address = (env.TRUSTPILOT_AFS_EMAIL || '').trim();
    if (env.TRUSTPILOT_AFS_ENABLED !== 'true'
        || address.length > 254
        || !/^[a-z0-9][a-z0-9._+-]*@invite\.trustpilot\.com$/i.test(address)) return null;
    return { address };
}

/** These exclusions concern account eligibility, never satisfaction, sale outcome or review sentiment. */
export function trustpilotRecipientExclusion(user: TrustpilotRecipient | null, env: Settings = process.env): string | null {
    if (!user || user.deletedAt) return 'account-unavailable';
    if (user.role === 'ADMIN') return 'internal-account';
    if (!user.isEmailVerified) return 'email-unverified';
    const email = user.email.trim().toLowerCase();
    if (email.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) return 'invalid-email';
    const domain = email.split('@')[1];
    if (['carmazium.com', 'pulsecars.co.uk'].some(internal => domain === internal || domain.endsWith(`.${internal}`))
        || ['afaqiftikhar@gmail.com', 'carmaziums@gmail.com'].includes(email)) return 'internal-account';
    if (/(^|\.)(example\.(com|net|org)|example|invalid|test|localhost)$/.test(domain)) return 'test-account';
    if (configuredList(env.TRUSTPILOT_EXCLUDED_EMAILS).includes(email)
        || configuredList(env.TRUSTPILOT_EXCLUDED_USER_IDS).includes(user.id.toLowerCase())) return 'excluded-account';
    const prefs = user.preferences as { notifications?: { email?: boolean; muteAll?: boolean } } | null;
    if (prefs?.notifications?.email === false || prefs?.notifications?.muteAll === true) return 'email-preferences';
    return null;
}

export const trustpilotRecipientSelect = {
    id: true, email: true, firstName: true, role: true, deletedAt: true,
    isEmailVerified: true, preferences: true,
} as const;

/** Called only within the transaction publishing a listing. Never scans or backfills historical listings. */
export async function queueTrustpilotListingPublication(
    tx: Prisma.TransactionClient,
    listing: { id: string; sellerId: string | null },
): Promise<void> {
    if (!trustpilotAfsConfig() || !listing.sellerId) return;
    const seller = await tx.user.findUnique({ where: { id: listing.sellerId }, select: trustpilotRecipientSelect });
    if (trustpilotRecipientExclusion(seller)) return;
    await tx.$executeRaw`
        INSERT INTO public.trustpilot_listing_invitations ("listingId", "userId")
        VALUES (${listing.id}, ${listing.sellerId}) ON CONFLICT ("listingId") DO NOTHING
    `;
}

/** Escape script terminators without HTML-encoding JSON, so AFS receives the exact three fields. */
export function trustpilotAfsHtml(user: Pick<TrustpilotRecipient, 'email' | 'firstName'>, listingId: string): string {
    const recipientName = (user.firstName || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 120) || 'CarMazium customer';
    const json = JSON.stringify({
        recipientEmail: user.email.trim(),
        recipientName,
        referenceId: `carmazium-listing-${listingId}`,
    }).replace(/[<>&\u2028\u2029]/g, character => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`);
    return `<!doctype html><html><body><script type="application/json+trustpilot">${json}</script></body></html>`;
}
