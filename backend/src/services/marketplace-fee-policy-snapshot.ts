import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PROVIDER_PROCESSING_POLICY } from './marketplace-provider-fees';
import { CUSTOMER_CHARGE_POLICY, CUSTOMER_CHARGE_PREVIEW, hasCustomerCharge } from './marketplace-customer-charge';
import { customerChargeTerms, providerFeePolicyDocument } from './provider-fee-policy.document';

export const PROVIDER_FEE_SNAPSHOTS_FLAG = 'TRADEXCHANGE_PROVIDER_FEE_POLICY_SNAPSHOTS_ENABLED';
type Provider = { capabilityId: string; businessUserId: string };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Called only inside the quotation transaction after catalogue authority locks.
 * The append-only acceptance is private; publicQuotationDetails excludes it.
 */
export async function quotationProviderFeePolicy(tx: Prisma.TransactionClient, provider: Provider, now = new Date(), customerCharge = false, acceptedVersion?: string) {
    const policy = customerCharge ? customerChargeTerms(acceptedVersion) : providerFeePolicyDocument();
    const rows = await tx.$queryRaw<any[]>(Prisma.sql`SELECT a.*
        FROM provider_fee_acceptances a
        JOIN contractor_capabilities c ON c."contractorId" = a."contractorId"
        JOIN contractor_profiles p ON p.id = a."contractorId"
        WHERE c.id = ${provider.capabilityId} AND p."userId" = ${provider.businessUserId}
          AND a."actorUserId" = ${provider.businessUserId}
          AND a."policyVersion" = ${policy.version}`);
    const a = rows[0], acceptedAt = a?.acceptedAt instanceof Date ? a.acceptedAt : new Date(NaN);
    if (rows.length !== 1 || !uuid.test(a?.id ?? '') || !uuid.test(a?.contractorId ?? '') ||
        a.actorUserId !== provider.businessUserId || a.policyVersion !== policy.version ||
        a.documentSha256 !== policy.sha256 || a.documentText !== policy.text ||
        !['WEB', 'NATIVE'].includes(a.channel) || !Number.isFinite(acceptedAt.getTime()) || acceptedAt > now)
        throw new ConflictException('The provider must accept the current fee policy before a new quotation can be saved.');
    return { acceptanceId: a.id as string, contractorId: a.contractorId as string, actorUserId: a.actorUserId as string,
        termsVersion: policy.version, documentSha256: policy.sha256,
        acceptedAt: acceptedAt.toISOString(), allocationVersion: customerCharge ? CUSTOMER_CHARGE_POLICY : PROVIDER_PROCESSING_POLICY };
}
export function hasQuotationProviderFeePolicy(details: unknown): boolean {
    return !!details && typeof details === 'object' && Object.prototype.hasOwnProperty.call(details, 'providerFeePolicy');
}
/** Preparation only: never fall through to the legacy 91% settlement, including after a flag rollback.
 * Historical unmarked obligations remain unchanged. Replace this gate only when all payment,
 * settlement, refund and chargeback recovery paths support the snapshotted policy.
 */
export function assertQuotationFeeSettlementReady(details: unknown, requireNewPolicy = false) {
    if (requireNewPolicy || hasCustomerCharge(details) || hasQuotationProviderFeePolicy(details))
        throw new ConflictException('Provider fee settlement is awaiting verification. This action has not moved any money.');
}

// Only a deliberately configured local QA process can exercise the new agreement.
// Real reservations and all historical settlement gates remain independent.
type Settings = { get(key: string): unknown };
export function providerFeeSandbox(config: Settings): boolean {
    if (process.env.NODE_ENV === 'production' || config.get('NODE_ENV') !== 'test' ||
        config.get('TRADEXCHANGE_PROVIDER_FEE_SANDBOX_ENABLED') !== 'true' ||
        config.get(PROVIDER_FEE_SNAPSHOTS_FLAG) !== 'true' ||
        config.get('TRADEXCHANGE_SANDBOX_CHECKOUT_ENABLED') !== 'true' ||
        config.get('TRADEXCHANGE_DIRECT_BOOKINGS_ENABLED') !== 'true' ||
        config.get('TRADEXCHANGE_MARKETPLACE_ENABLED') !== 'true' ||
        config.get('TRADEXCHANGE_PROCESSING_FEE_SOURCE') !== 'STANDARD_CARD_BALANCE_TRANSACTION' ||
        !String(config.get('STRIPE_SECRET_KEY')).startsWith('sk_test_')) return false;
    try {
        const url = new URL(String(config.get('DATABASE_URL')));
        return ['postgresql:', 'postgres:'].includes(url.protocol) && url.hostname === '127.0.0.1' &&
            url.port === '5432' && /^\/carmazium_(damage_qa|native_checkout_qa)(_[a-z0-9_]+)?$/.test(url.pathname) &&
            Array.from(url.searchParams.keys()).every(k => ['schema','connection_limit','pool_timeout'].includes(k));
    } catch { return false; }
}

export function customerCheckoutTest(config:Settings) {
    return providerFeeSandbox(config) && config.get(CUSTOMER_CHARGE_PREVIEW)==='true' &&
        config.get('TRADEXCHANGE_CUSTOMER_CHARGE_BOOKING_TEST')==='true' &&
        config.get('TRADEXCHANGE_CUSTOMER_CHARGE_CHECKOUT_TEST')==='true';
}

export async function assertSandboxDatabase(tx: Prisma.TransactionClient, config: Settings) {
    if (!providerFeeSandbox(config)) throw new ConflictException('Sandbox configuration required.');
    const db = await tx.$queryRaw<{name:string}[]>(Prisma.sql`SELECT current_database() AS name`);
    if ('/' + db[0]?.name !== new URL(String(config.get('DATABASE_URL'))).pathname)
        throw new ConflictException('The sandbox database does not match the configured test database.');
}

export async function assertSandboxQuotation(tx: Prisma.TransactionClient, config: Settings, details: unknown,
    provider: Provider, requireMarked = false) {
    if (!hasQuotationProviderFeePolicy(details) || !providerFeeSandbox(config)) {
        assertQuotationFeeSettlementReady(details, requireMarked);
        return;
    }
    await assertSandboxDatabase(tx,config);
    const expected = await quotationProviderFeePolicy(tx,provider);
    const proof = (details as any).providerFeePolicy;
    if (!proof || Object.keys(proof).length !== Object.keys(expected).length ||
        Object.entries(expected).some(([key,value]) => proof[key] !== value))
        throw new ConflictException('Calculate a new quotation with the current provider agreement.');
}
