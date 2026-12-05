import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PROVIDER_PROCESSING_POLICY } from './marketplace-provider-fees';
import { PROVIDER_FEE_POLICY_VERSION, PROVIDER_FEE_POLICY_SHA256, PROVIDER_FEE_POLICY_TEXT } from './provider-fee-policy.document';

export const PROVIDER_FEE_SNAPSHOTS_FLAG = 'TRADEXCHANGE_PROVIDER_FEE_POLICY_SNAPSHOTS_ENABLED';
type Provider = { capabilityId: string; businessUserId: string };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Called only inside the quotation transaction after catalogue authority locks.
 * The append-only acceptance is private; publicQuotationDetails excludes it.
 */
export async function quotationProviderFeePolicy(tx: Prisma.TransactionClient, provider: Provider, now = new Date()) {
    const rows = await tx.$queryRaw<any[]>(Prisma.sql`SELECT a.*
        FROM provider_fee_acceptances a
        JOIN contractor_capabilities c ON c."contractorId" = a."contractorId"
        JOIN contractor_profiles p ON p.id = a."contractorId"
        WHERE c.id = ${provider.capabilityId} AND p."userId" = ${provider.businessUserId}
          AND a."actorUserId" = ${provider.businessUserId}
          AND a."policyVersion" = ${PROVIDER_FEE_POLICY_VERSION}`);
    const a = rows[0], acceptedAt = a?.acceptedAt instanceof Date ? a.acceptedAt : new Date(NaN);
    if (rows.length !== 1 || !uuid.test(a?.id ?? '') || !uuid.test(a?.contractorId ?? '') ||
        a.actorUserId !== provider.businessUserId || a.policyVersion !== PROVIDER_FEE_POLICY_VERSION ||
        a.documentSha256 !== PROVIDER_FEE_POLICY_SHA256 || a.documentText !== PROVIDER_FEE_POLICY_TEXT ||
        !['WEB', 'NATIVE'].includes(a.channel) || !Number.isFinite(acceptedAt.getTime()) || acceptedAt > now)
        throw new ConflictException('The provider must accept the current fee policy before a new quotation can be saved.');
    return { acceptanceId: a.id as string, contractorId: a.contractorId as string, actorUserId: a.actorUserId as string,
        termsVersion: PROVIDER_FEE_POLICY_VERSION, documentSha256: PROVIDER_FEE_POLICY_SHA256,
        acceptedAt: acceptedAt.toISOString(), allocationVersion: PROVIDER_PROCESSING_POLICY };
}
export function hasQuotationProviderFeePolicy(details: unknown): boolean {
    return !!details && typeof details === 'object' && Object.prototype.hasOwnProperty.call(details, 'providerFeePolicy');
}
/** Preparation only: never fall through to the legacy 91% settlement, including after a flag rollback.
 * Historical unmarked obligations remain unchanged. Replace this gate only when all payment,
 * settlement, refund and chargeback recovery paths support the snapshotted policy.
 */
export function assertQuotationFeeSettlementReady(details: unknown, requireNewPolicy = false) {
    if (requireNewPolicy || hasQuotationProviderFeePolicy(details))
        throw new ConflictException('Provider fee settlement is awaiting verification. No new reservation, booking or payment has been made.');
}
