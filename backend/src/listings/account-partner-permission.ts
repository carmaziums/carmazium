import { Prisma } from '@prisma/client';
import { ACCOUNT_PARTNER_NOTICE, ACCOUNT_PARTNER_NOTICE_SHA256, ACCOUNT_NOTICE_RECEIPT_VERSION, validAccountNotice } from '../terms/account-partner-notice';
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
  partnerAccountNoticeId?: string | null;
  partnerPermissionDerivedAt?: Date | null;
  partnerPermissionDerivedBy?: string | null;
};
type Evidence = Partial<Receipt> & {sellerId?:string|null};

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

/** A seller submission or authorised unchanged admin relist can derive an
 * internal link to a genuine account notice. Reading or accepting Terms never
 * backfills listings. The original account receipt remains intact.
 */
export async function accountPartnerPermission(
  db: Pick<Prisma.TransactionClient, 'termsAcceptance'> & Partial<Pick<Prisma.TransactionClient, 'accountPartnerNotice' | 'user'>>,
  sellerId: string | null | undefined,
  actorId: string | undefined,
  body: Parameters<typeof partnerDisclosureReceipt>[0],
  source?: Evidence,
  submittedAt = new Date(),
  _unchangedClone = false,
): Promise<Receipt> {
  // Reuse is server-derived only. Never accept a client-supplied receipt ID.
  // For privileged actors require an unchanged source belonging to this seller
  // AND the persisted ADMIN role, not a request flag or channel label.
  const admin = _unchangedClone && actorId && actorId !== sellerId && db.user ? await db.user.findUnique({where:{id:actorId},select:{role:true,deletedAt:true}}) : null;
  const adminClone = !!(_unchangedClone && sellerId && actorId && source?.sellerId === sellerId &&
    actorId !== sellerId && admin?.role === 'ADMIN' && !admin.deletedAt);
  if (sellerId && actorId && (actorId === sellerId || adminClone) && db.accountPartnerNotice &&
      body.partnerDistributionAccepted !== false && source?.partnerDisclosureVersion !== PARTNER_PERMISSION_WITHDRAWN) {
    const [notice, terms] = await Promise.all([
      db.accountPartnerNotice.findUnique({where:{userId_version:{userId:sellerId,version:ACCOUNT_PARTNER_NOTICE.version}}}),
      db.termsAcceptance.findUnique({where:{userId_version:{userId:sellerId,version:TERMS_VERSION}}}),
    ]);
    if (validAccountNotice(notice,sellerId,submittedAt) && terms?.userId === sellerId &&
        terms.version === TERMS_VERSION && terms.documentSha256 === TERMS_SHA256 &&
        ['WEB','ANDROID','IOS'].includes(terms.channel) && terms.acceptedAt <= submittedAt) {
      return {partnerDistributionAcceptedAt:notice!.acceptedAt,partnerDisclosureVersion:ACCOUNT_NOTICE_RECEIPT_VERSION,
        partnerDisclosureSha256:ACCOUNT_PARTNER_NOTICE_SHA256,partnerDisclosureChannel:notice!.channel,
        partnerAccountNoticeId:notice!.id,partnerPermissionDerivedAt:submittedAt,partnerPermissionDerivedBy:actorId};
    }
  }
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
      // Acknowledgement of the source notice is distinct from the account photo licence.
      // Prefer the genuine current listing declaration, preserving the separate Terms row.
      const declaration = partnerDisclosureReceipt(body, submittedAt);
      if (validListingPartnerReceipt(declaration)) return declaration;
      return {
        partnerDistributionAcceptedAt: receipt.acceptedAt,
        partnerDisclosureVersion: ACCOUNT_PARTNER_PERMISSION_VERSION,
        partnerDisclosureSha256: receipt.documentSha256,
        partnerDisclosureChannel: receipt.channel,
      };
    }
  }
  if (source?.partnerDisclosureVersion === PARTNER_PERMISSION_WITHDRAWN) return withdrawnPartnerPermission();
  // A new linked listing cannot inherit another listing's acknowledgement.
  // Without a matching seller/account receipt, never create an eligible notice receipt.
  const unverified = partnerDisclosureReceipt(body, submittedAt);
  return { ...unverified, partnerDisclosureVersion: null, partnerDisclosureSha256: null, partnerDisclosureChannel: null };
}

// Stephen's 30 November confirmation accepts the account photo licence, but
// requires a genuine acknowledgement of the source disclosure for each listing.
// The legacy boolean is intentionally ignored: it must never bypass that rule.
export function partnerPermissionWhere(_accountTermsApproved = false, accountNoticeApproved = false): Prisma.ListingWhereInput {
  const legacy: Prisma.ListingWhereInput = {
    partnerDistributionAcceptedAt: { not: null },
    partnerDisclosureChannel: { in: ['WEB', 'ANDROID', 'IOS'] },
    partnerDisclosureVersion: PARTNER_DISCLOSURE.version,
    partnerDisclosureSha256: PARTNER_DISCLOSURE_SHA256,
    seller: { is: { deletedAt: null, partnerNotices:{none:{withdrawnAt:{not:null}}}, termsAcceptances: { some: {
      version: TERMS_VERSION, documentSha256: TERMS_SHA256, channel: { in: ['WEB', 'ANDROID', 'IOS'] },
    } } } },
  };
  if (!accountNoticeApproved) return legacy;
  const {partnerDisclosureVersion, partnerDisclosureSha256, ...common} = legacy;
  return {...common, OR:[{partnerDisclosureVersion,partnerDisclosureSha256}, {
    partnerDisclosureVersion:ACCOUNT_NOTICE_RECEIPT_VERSION, partnerDisclosureSha256:ACCOUNT_PARTNER_NOTICE_SHA256,
    partnerPermissionDerivedAt:{not:null},partnerPermissionDerivedBy:{not:null},
    isLegalRegisteredKeeper:true, NOT:{isDepartedSale:true}, notOwnerRelationship:null,
    partnerAccountNotice:{is:{version:ACCOUNT_PARTNER_NOTICE.version,documentSha256:ACCOUNT_PARTNER_NOTICE_SHA256,
      channel:{in:['WEB','ANDROID','IOS']},withdrawnAt:null}},
  }]};
}

// Added lifecycle hooks must be inert for pre-existing receipt types. In
// particular, rollout with the account route OFF must not invalidate an
// already valid listing receipt merely because its advert is relisted.
export async function relistingAccountNoticePermission(...args: Parameters<typeof accountPartnerPermission>): Promise<Partial<Receipt>> {
  const receipt = await accountPartnerPermission(...args);
  return receipt.partnerDisclosureVersion === ACCOUNT_NOTICE_RECEIPT_VERSION ? receipt : {};
}
