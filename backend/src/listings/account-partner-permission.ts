import { Prisma } from '@prisma/client';
import { TERMS_SHA256, TERMS_VERSION } from '../terms/terms.service';
import { PARTNER_DISCLOSURE, PARTNER_DISCLOSURE_SHA256 } from './partner-disclosure';
import { partnerDisclosureReceipt } from './partner-disclosure-receipt';

// This identifies the document actually accepted. It must never masquerade as
// acceptance of the separate per-listing disclosure manifest.
export const ACCOUNT_PARTNER_PERMISSION_VERSION = `ACCOUNT_TERMS:${TERMS_VERSION}`;
export const PARTNER_PERMISSION_WITHDRAWN = 'WITHDRAWN';

// Operator-approved listing IDs, never a wildcard. This restriction is applied
// in addition to permission, live-state and global activation checks.
export function approvedPartnerListingIds(raw: string | undefined): string[] {
  if (!raw?.trim()) return [];
  const ids = raw.split(',').map(value => value.trim());
  if (ids.length > 100 || ids.some(id => !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id))) return [];
  return [...new Set(ids)];
}
type Receipt = {
  partnerDistributionAcceptedAt: Date | null;
  partnerDisclosureVersion: string | null;
  partnerDisclosureSha256: string | null;
  partnerDisclosureChannel: string | null;
};
type Evidence = Partial<Receipt>;

export function validListingPartnerReceipt(source: Evidence): boolean {
  return source.partnerDistributionAcceptedAt instanceof Date &&
    Number.isFinite(source.partnerDistributionAcceptedAt.getTime()) &&
    ['WEB', 'ANDROID', 'IOS'].includes(source.partnerDisclosureChannel || '') &&
    source.partnerDisclosureVersion === PARTNER_DISCLOSURE.version &&
    source.partnerDisclosureSha256 === PARTNER_DISCLOSURE_SHA256;
}

export function withdrawnPartnerPermission(): Receipt {
  return { ...partnerDisclosureReceipt({}), partnerDisclosureVersion: PARTNER_PERMISSION_WITHDRAWN };
}

/** Only a fresh authenticated seller submission can derive account permission.
 * Reading, accepting Terms, admin publication and elapsed notice periods never
 * call this function. No legacy row is backfilled. Account receipt remains intact.
 */
export async function accountPartnerPermission(
  db: Pick<Prisma.TransactionClient, 'termsAcceptance'>,
  sellerId: string | null | undefined,
  actorId: string | undefined,
  body: Parameters<typeof partnerDisclosureReceipt>[0],
  source?: Evidence,
  submittedAt = new Date(),
  unchangedClone = false,
): Promise<Receipt> {
  if (body.partnerDistributionAccepted === false) return withdrawnPartnerPermission();
  // An objection survives linked creation and photo edits. Only an explicit
  // current acknowledgement can lift it; a missing field cannot do so.
  if (source?.partnerDisclosureVersion === PARTNER_PERMISSION_WITHDRAWN &&
      !validListingPartnerReceipt(partnerDisclosureReceipt(body))) return withdrawnPartnerPermission();
  if (sellerId && actorId === sellerId) {
    const receipt = await db.termsAcceptance.findUnique({
      where: { userId_version: { userId: sellerId, version: TERMS_VERSION } },
    });
    if (receipt && receipt.userId === sellerId && receipt.version === TERMS_VERSION &&
        receipt.documentSha256 === TERMS_SHA256 &&
        ['WEB', 'ANDROID', 'IOS'].includes(receipt.channel) &&
        Number.isFinite(receipt.acceptedAt.getTime()) && receipt.acceptedAt <= submittedAt) {
      return {
        partnerDistributionAcceptedAt: receipt.acceptedAt,
        partnerDisclosureVersion: ACCOUNT_PARTNER_PERMISSION_VERSION,
        partnerDisclosureSha256: receipt.documentSha256,
        partnerDisclosureChannel: receipt.channel,
      };
    }
  }
  if (unchangedClone && source && validListingPartnerReceipt(source)) {
    return {
      partnerDistributionAcceptedAt: source.partnerDistributionAcceptedAt!,
      partnerDisclosureVersion: source.partnerDisclosureVersion!,
      partnerDisclosureSha256: source.partnerDisclosureSha256!,
      partnerDisclosureChannel: source.partnerDisclosureChannel!,
    };
  }
  // Older clients can still record their actual declaration. Missing or stale
  // metadata cannot become current evidence through this fallback.
  return partnerDisclosureReceipt(body, submittedAt);
}

// Keep account licence provenance separate from the outstanding partner notice approval.
// Recording the original licence is safe before approval; distributing on that basis is not.
export function partnerPermissionWhere(accountTermsApproved = false): Prisma.ListingWhereInput {
  return {
    partnerDistributionAcceptedAt: { not: null },
    partnerDisclosureChannel: { in: ['WEB', 'ANDROID', 'IOS'] },
    OR: [
      { partnerDisclosureVersion: PARTNER_DISCLOSURE.version, partnerDisclosureSha256: PARTNER_DISCLOSURE_SHA256 },
      ...(accountTermsApproved ? [{ partnerDisclosureVersion: ACCOUNT_PARTNER_PERMISSION_VERSION, partnerDisclosureSha256: TERMS_SHA256,
        seller: { is: { deletedAt: null, termsAcceptances: { some: {
          version: TERMS_VERSION, documentSha256: TERMS_SHA256, channel: { in: ['WEB', 'ANDROID', 'IOS'] },
        } } } } }] : []),
    ],
  };
}
