import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { currentSaleCancellationWhere } from '../listings/sale-cancellation-scope';

export interface TrustpilotRecipient {
    id: string;
    email: string;
    firstName?: string | null;
    role: string;
    deletedAt?: Date | null;
    isEmailVerified: boolean;
    preferences?: unknown;
}
export type TrustpilotParty = 'SELLER' | 'BUYER';
type Settings = Record<string, string | undefined>;
type ReadDb = Pick<Prisma.TransactionClient, 'user' | 'listing' | 'sale' | 'saleCancellationRequest' | 'analyticsEvent'>;
const configuredList = (value?: string) => (value || '').split(',').map(v => v.trim().toLowerCase()).filter(Boolean);

/** No address fallback: both an explicit switch and the private official AFS route are required. */
export function trustpilotAfsConfig(env: Settings = process.env): { address: string } | null {
    const address = (env.TRUSTPILOT_AFS_EMAIL || '').trim();
    if (env.TRUSTPILOT_AFS_ENABLED !== 'true'
        || address.length > 254
        || !/^[a-z0-9][a-z0-9._+-]*@invite\.trustpilot\.com$/i.test(address)) return null;
    return { address };
}

export function trustpilotEmailExclusion(value: string, env: Settings = process.env): string | null {
    const email = value.trim().toLowerCase();
    if (email.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) return 'invalid-email';
    const domain = email.split('@')[1];
    if (['carmazium.com', 'pulsecars.co.uk'].some(internal => domain === internal || domain.endsWith(`.${internal}`))
        || ['afaqiftikhar@gmail.com', 'carmaziums@gmail.com'].includes(email)) return 'internal-account';
    if (/(^|\.)(example\.(com|net|org)|example|invalid|test|localhost)$/.test(domain)) return 'test-account';
    if (configuredList(env.TRUSTPILOT_EXCLUDED_EMAILS).includes(email)) return 'excluded-account';
    return null;
}

/** Account/communication eligibility never depends on rating, satisfaction or incentive payment. */
export function trustpilotRecipientExclusion(user: TrustpilotRecipient | null, env: Settings = process.env): string | null {
    if (!user || user.deletedAt) return 'account-unavailable';
    if (user.role === 'ADMIN') return 'internal-account';
    if (!user.isEmailVerified) return 'email-unverified';
    const emailExclusion = trustpilotEmailExclusion(user.email, env);
    if (emailExclusion) return emailExclusion;
    if (configuredList(env.TRUSTPILOT_EXCLUDED_USER_IDS).includes(user.id.toLowerCase())) return 'excluded-account';
    const prefs = user.preferences as { notifications?: { email?: boolean; muteAll?: boolean } } | null;
    if (prefs?.notifications?.email === false || prefs?.notifications?.muteAll === true) return 'email-preferences';
    return null;
}

export const trustpilotRecipientSelect = {
    id: true, email: true, firstName: true, role: true, deletedAt: true,
    isEmailVerified: true, preferences: true,
} as const;

const saleSelect = {
    id: true, listingId: true, sellerId: true, buyerId: true, buyerName: true, buyerEmail: true, createdAt: true,
    listing: { select: {
        sellerId: true, status: true, type: true, deletedAt: true,
        auction: { select: {
            status: true, deletedAt: true, winnerId: true, buyerFeePaid: true, buyerFeeTransactionId: true,
            buyerRefusedAt: true, handoverSubmittedAt: true, handoverProofPath: true, handoverProofUrl: true,
            sellerBonusReleased: true, sellerBonusReleasedAt: true,
        } },
    } },
} satisfies Prisma.SaleSelect;
export type TrustpilotSale = Prisma.SaleGetPayload<{ select: typeof saleSelect }>;

export function trustpilotEmailHash(email: string): string {
    return createHash('sha256').update(email.trim().toLowerCase()).digest('hex');
}

/** Bind cancellations to this sale, so an approved cancellation of a previous sale does not block a resale. */
export async function loadCompletedTrustpilotSale(db: ReadDb, saleId: string): Promise<TrustpilotSale | null> {
    const sale = await db.sale.findUnique({ where: { id: saleId }, select: saleSelect });
    if (!sale || sale.listing.deletedAt || sale.listing.status !== 'SOLD'
        || sale.listing.sellerId !== sale.sellerId || sale.buyerId === sale.sellerId) return null;
    const cancellation = await db.saleCancellationRequest.findFirst({
        where: currentSaleCancellationWhere(sale), select: { id: true },
    });
    if (cancellation) return null;
    const auction = sale.listing.auction;
    // An auction's SOLD/Sale state is created at the win, BEFORE physical completion.
    if (sale.listing.type === 'AUCTION' || auction?.winnerId) {
        if (!sale.buyerId || !auction || auction.deletedAt || auction.status !== 'ENDED'
            || auction.winnerId !== sale.buyerId || auction.buyerRefusedAt
            || !auction.buyerFeePaid || !auction.buyerFeeTransactionId) return null;
        const collection = await db.analyticsEvent.findFirst({
            where: { type: 'buyer_vehicle_collected', payload: { path: ['saleId'], equals: sale.id } },
            select: { id: true },
        });
        // Existing field names describe handover approval, NOT whether the £100 bonus was paid.
        const approvedHandover = auction.sellerBonusReleased && auction.sellerBonusReleasedAt
            && auction.handoverSubmittedAt && (auction.handoverProofPath || auction.handoverProofUrl);
        if (!collection && !approvedHandover) return null;
    } else if (sale.listing.type !== 'CLASSIFIED') return null;
    return sale;
}

export type TrustpilotContact = {
    party: TrustpilotParty; userId: string | null; emailHash: string | null; email: string; firstName: string | null;
    preferenceUserIds: string[];
};

/** The recorded Sale identifies the parties. An email match only enforces an existing account's preferences. */
export async function trustpilotSaleContacts(db: ReadDb, sale: TrustpilotSale): Promise<TrustpilotContact[]> {
    const contacts: TrustpilotContact[] = [];
    const seller = await db.user.findUnique({ where: { id: sale.sellerId }, select: trustpilotRecipientSelect });
    if (seller && !trustpilotRecipientExclusion(seller)) {
        contacts.push({ party: 'SELLER', userId: seller.id, emailHash: null, email: seller.email, firstName: seller.firstName, preferenceUserIds: [] });
    }
    if (sale.buyerId) {
        const buyer = await db.user.findUnique({ where: { id: sale.buyerId }, select: trustpilotRecipientSelect });
        if (buyer && !trustpilotRecipientExclusion(buyer)) {
            contacts.push({ party: 'BUYER', userId: buyer.id, emailHash: null, email: buyer.email, firstName: buyer.firstName, preferenceUserIds: [] });
        }
    } else if (sale.buyerEmail && !trustpilotEmailExclusion(sale.buyerEmail)) {
        const matchingAccounts = await db.user.findMany({
            where: { email: { equals: sale.buyerEmail.trim(), mode: 'insensitive' } }, select: trustpilotRecipientSelect,
        });
        if (!matchingAccounts.some(account => trustpilotRecipientExclusion(account))) {
            contacts.push({ party: 'BUYER', userId: null, emailHash: trustpilotEmailHash(sale.buyerEmail),
                email: sale.buyerEmail.trim(), firstName: sale.buyerName,
                preferenceUserIds: [...new Set(matchingAccounts.map(account => account.id))].sort() });
        }
    }
    const seen = new Set<string>();
    return contacts.filter(contact => {
        const email = contact.email.trim().toLowerCase();
        if (seen.has(email)) return false;
        seen.add(email); return true;
    });
}

/** Only call after a new completion transition, inside that same transaction. No scans or backfill. */
export async function queueTrustpilotSaleCompletion(tx: Prisma.TransactionClient, saleId: string): Promise<void> {
    if (!trustpilotAfsConfig()) return;
    const sale = await loadCompletedTrustpilotSale(tx, saleId);
    if (!sale) return;
    for (const contact of await trustpilotSaleContacts(tx, sale)) {
        await tx.$executeRaw`
            INSERT INTO public.trustpilot_sale_invitations
                ("completionKey", party, "listingId", "saleId", "userId", "recipientEmailHash", "preferenceUserIds")
            VALUES (${`sale:${sale.id}`}, ${contact.party}, ${sale.listingId}, ${sale.id}, ${contact.userId}, ${contact.emailHash}, ${contact.preferenceUserIds}::text[])
            ON CONFLICT ("completionKey", party) DO NOTHING
        `;
    }
}

/** Administrative sold-elsewhere closure is a seller experience; it must never manufacture a Sale or buyer. */
export async function queueTrustpilotAdminSold(
    tx: Prisma.TransactionClient, listing: { id: string; sellerId: string | null }, closureEventId: string,
): Promise<void> {
    if (!trustpilotAfsConfig() || !listing.sellerId) return;
    const seller = await tx.user.findUnique({ where: { id: listing.sellerId }, select: trustpilotRecipientSelect });
    if (!seller || trustpilotRecipientExclusion(seller)) return;
    await tx.$executeRaw`
        INSERT INTO public.trustpilot_sale_invitations
            ("completionKey", party, "listingId", "closureEventId", "userId")
        VALUES (${`admin-sold:${closureEventId}:${listing.id}`}, 'SELLER', ${listing.id}, ${closureEventId}, ${seller.id})
        ON CONFLICT ("completionKey", party) DO NOTHING
    `;
}

/** Escape script terminators without HTML-encoding JSON; AFS receives only these three fields. */
export function trustpilotAfsHtml(user: Pick<TrustpilotRecipient, 'email' | 'firstName'>, referenceId: string): string {
    const recipientName = (user.firstName || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 120) || 'CarMazium customer';
    const json = JSON.stringify({
        recipientEmail: user.email.trim(), recipientName, referenceId,
    }).replace(/[<>&\u2028\u2029]/g, character => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`);
    return `<!doctype html><html><body><script type="application/json+trustpilot">${json}</script></body></html>`;
}
