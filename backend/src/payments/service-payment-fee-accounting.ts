import { PriorRefund, RefundReview, reconcileSandboxRefund } from './sandbox-customer-refund';
import { selectPendingRefundOperation, captureFollowupApproval, assertFollowupApproval, selectInitialRefundOperation, captureInitialRefundApproval, assertInitialRefundApproval, initialRefundFailureUpdate, followupRefundFailureUpdate } from './followup-refund-operation';
import { PROVIDER_FEE_POLICY_V2_VERSION, PROVIDER_FEE_POLICY_V2_SHA256, PROVIDER_FEE_POLICY_V2_TEXT } from '../services/provider-fee-policy.document';
import { reviewedRecovery, reviewCustomerChargePosition } from './customer-charge-review';
import { verifiedMovements, reviewAdjustments, reviewTransferPosition } from './service-adjustment-review';
import { appendCommissionPreviews } from './service-commission-preview';
import { createHash, randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PROVIDER_PROCESSING_POLICY } from '../services/marketplace-provider-fees';
import { PROVIDER_FEE_POLICY_VERSION, PROVIDER_FEE_POLICY_SHA256, PROVIDER_FEE_POLICY_TEXT } from '../services/provider-fee-policy.document';
import { customerChargeRefund, CUSTOMER_CHARGE_POLICY, hasCustomerCharge, storedCustomerCharge } from '../services/marketplace-customer-charge';
import { customerChargeTerms, reviewsWholeRefundFee } from '../services/provider-fee-policy.document';
import { splitMarketplaceGross } from '../services/marketplace-money';
import { assertSandboxDatabase, customerCheckoutTest, quotationProviderFeePolicy, assertSandboxQuotation, hasQuotationProviderFeePolicy } from '../services/marketplace-fee-policy-snapshot';
import { readServiceProcessingFeeEvidence, ServiceProcessingFeeBinding, ServiceProcessingFeeEvidence } from './service-processing-fee-evidence';

type Db = Prisma.TransactionClient;
type Context = { payment: any; job: any; quotation: any; acceptance: any; policy: any; capabilityContractorId: string | null };
type Source = ServiceProcessingFeeBinding['approvedFeeSource'];
export type FeePolicyOptions = { testMode: boolean; approvedFeeSource: Source };
const conflict = () => new ConflictException('Payment fee accounting requires reconciliation.');
const equal = (a: Record<string, unknown>, b: Record<string, unknown>) =>
    Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(k => Object.prototype.hasOwnProperty.call(b, k) && a[k] === b[k]);
const iso = (value: unknown) => {
    // PostgreSQL timestamp(3) JSON has no zone; these stored timestamps are UTC.
    const text = typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?$/.test(value) ? value + 'Z' : value;
    const date = text instanceof Date ? text : new Date(typeof text === 'string' ? text : NaN);
    return Number.isFinite(date.getTime()) ? date.toISOString() : null;
};
async function context(tx: Db, paymentId: string): Promise<Context> {
    const rows = await tx.$queryRaw<Context[]>(Prisma.sql`SELECT to_jsonb(p) AS payment, to_jsonb(j) AS job,
        to_jsonb(q) AS quotation, to_jsonb(a) AS acceptance, to_jsonb(f) AS policy,
        c."contractorId" AS "capabilityContractorId"
        FROM service_payments p JOIN service_jobs j ON j.id=p."jobId"
        LEFT JOIN marketplace_bookings b ON b."jobId"=j.id
        LEFT JOIN marketplace_capacity_holds h ON h.id=b."holdId"
        LEFT JOIN marketplace_quotation_snapshots q ON q.id=h."quotationId"
        LEFT JOIN service_offering_revisions r ON r.id=q."revisionId"
        LEFT JOIN contractor_capabilities c ON c.id=r."capabilityId"
        LEFT JOIN provider_fee_acceptances a ON a.id=COALESCE(q.details->'customerChargeConsent'->>'acceptanceId',q.details->'providerFeePolicy'->>'acceptanceId')
        LEFT JOIN service_payment_fee_policies f ON f."paymentId"=p.id WHERE p.id=${paymentId}`);
    if (rows.length !== 1) throw conflict();
    return rows[0];
}
function assertConsent(c: Context, historical = false) {
    const { payment: p, job: j, quotation: q, acceptance: a } = c;
    const proof = q?.details?.providerFeePolicy, acceptedAt = iso(a?.acceptedAt), quotedAt = iso(q?.createdAt);
    const previous = historical && a?.policyVersion === PROVIDER_FEE_POLICY_V2_VERSION;
    const version = previous ? PROVIDER_FEE_POLICY_V2_VERSION : PROVIDER_FEE_POLICY_VERSION;
    const hash = previous ? PROVIDER_FEE_POLICY_V2_SHA256 : PROVIDER_FEE_POLICY_SHA256;
    const terms = previous ? PROVIDER_FEE_POLICY_V2_TEXT : PROVIDER_FEE_POLICY_TEXT;
    if (!proof || typeof proof !== 'object' || Array.isArray(proof) || !a || !acceptedAt || !quotedAt ||
        acceptedAt > quotedAt || a.policyVersion !== version || a.documentSha256 !== hash ||
        a.documentText !== terms || !['WEB','NATIVE'].includes(a.channel) ||
        p.customerId !== j.customerId || p.customerId !== q.customerId || p.contractorId !== j.contractorId ||
        p.contractorId !== a.contractorId || p.contractorId !== c.capabilityContractorId ||
        p.grossPence !== j.agreedAmountPence || p.grossPence !== q.snapshot?.price?.grossPence ||
        q.snapshot?.businessUserId !== a.actorUserId || !equal(proof, {
            acceptanceId: a.id, contractorId: a.contractorId, actorUserId: a.actorUserId,
            termsVersion: a.policyVersion, documentSha256: a.documentSha256, acceptedAt, allocationVersion: PROVIDER_PROCESSING_POLICY,
        })) throw conflict();
}
function assertPolicy(c: Context) {
    assertConsent(c, true);
    const f = c.policy;
    if (!f || f.paymentId !== c.payment.id || f.quotationId !== c.quotation.id || f.acceptanceId !== c.acceptance.id ||
        f.allocationVersion !== PROVIDER_PROCESSING_POLICY || typeof f.testMode !== 'boolean' ||
        ![null, 'STANDARD_CARD_BALANCE_TRANSACTION', 'PAYMENT_FEES_REPORT'].includes(f.approvedFeeSource)) throw conflict();
}
function assertCustomerPolicy(c: Context, requireBinding=true) {
    const {payment:p,job:j,quotation:q,acceptance:a,policy:f}=c;
    const terms=customerChargeTerms(a?.policyVersion),proof=q?.details?.customerChargeConsent;
    const price=storedCustomerCharge(q?.snapshot);
    if (!a || !proof || q.details.customerChargePolicy!==CUSTOMER_CHARGE_POLICY || hasQuotationProviderFeePolicy(q.details) ||
        a.policyVersion!==terms.version || a.documentSha256!==terms.sha256 || a.documentText!==terms.text ||
        a.contractorId!==p.contractorId || a.actorUserId!==q.snapshot.businessUserId ||
        p.contractorId!==j.contractorId || p.contractorId!==c.capabilityContractorId ||
        p.customerId!==j.customerId || p.customerId!==q.customerId ||
        price.grossPence!==p.grossPence || price.grossPence!==j.agreedAmountPence ||
        price.platformFeePence!==p.platformFeePence || price.platformFeePence!==j.platformFeePence ||
        price.contractorPence!==p.contractorPence || price.contractorPence!==j.contractorAmountPence ||
        !equal(proof,{acceptanceId:a.id,contractorId:a.contractorId,actorUserId:a.actorUserId,
            termsVersion:terms.version,documentSha256:terms.sha256,acceptedAt:iso(a.acceptedAt),allocationVersion:CUSTOMER_CHARGE_POLICY}))
        throw conflict();
    if (requireBinding && (!f || f.paymentId!==p.id || f.quotationId!==q.id || f.acceptanceId!==a.id ||
        f.allocationVersion!==CUSTOMER_CHARGE_POLICY || f.testMode!==true ||
        f.approvedFeeSource!=='STANDARD_CARD_BALANCE_TRANSACTION')) throw conflict();
    return {...price,currency:'GBP'};
}

export async function customerCheckoutPrice(db:Db,paymentId:string) {
    return assertCustomerPolicy(await context(db,paymentId));
}

async function lockPayment(tx: Db, c: Context) {
    // Same job-then-payment order as settlement, refunds and dispute reconciliation.
    await tx.$queryRaw(Prisma.sql`SELECT id FROM service_jobs WHERE id=${c.job.id} FOR UPDATE`);
    await tx.$queryRaw(Prisma.sql`SELECT id FROM service_payments WHERE id=${c.payment.id} FOR UPDATE`);
}
/** Only inside payment creation's transaction, before Stripe receives anything.
 * No historical backfill: a marked payment without its policy cannot be adopted after charging.
 */
export async function bindServicePaymentFeePolicy(tx: Db, paymentId: string, options: FeePolicyOptions) {
    const before = await context(tx, paymentId);
    if (hasCustomerCharge(before.quotation?.details)) {
        if (options.testMode!==true || options.approvedFeeSource!=='STANDARD_CARD_BALANCE_TRANSACTION') throw conflict();
        await lockPayment(tx,before);
        const c=await context(tx,paymentId);
        assertCustomerPolicy(c,false);
        if (!c.policy) await tx.$executeRaw(Prisma.sql`INSERT INTO service_payment_fee_policies
            ("paymentId","quotationId","acceptanceId","allocationVersion","testMode","approvedFeeSource")
            VALUES (${paymentId},${c.quotation.id},${c.acceptance.id},${CUSTOMER_CHARGE_POLICY},true,'STANDARD_CARD_BALANCE_TRANSACTION')`);
        assertCustomerPolicy(await context(tx,paymentId));
        return {status:'BOUND' as const};
    }
    if (!hasQuotationProviderFeePolicy(before.quotation?.details)) {
        if (before.policy) throw conflict();
        return { status: 'LEGACY_UNCHANGED' as const };
    }
    if (typeof options.testMode !== 'boolean' || ![null,'STANDARD_CARD_BALANCE_TRANSACTION','PAYMENT_FEES_REPORT'].includes(options.approvedFeeSource)) throw conflict();
    await lockPayment(tx, before);
    const c = await context(tx, paymentId);
    assertConsent(c);
    if (c.policy) {
        assertPolicy(c);
        if (c.policy.testMode !== options.testMode || c.policy.approvedFeeSource !== options.approvedFeeSource) throw conflict();
        return { status: 'BOUND' as const };
    }
    const p = c.payment;
    if (p.status !== 'PENDING' || p.stripeCheckoutSessionId || p.stripePaymentIntentId || p.stripeTransferId ||
        p.stripeRefundId || p.settlementStartedAt || p.refundAmountPence !== 0) throw conflict();
    await tx.$executeRaw(Prisma.sql`INSERT INTO service_payment_fee_policies
        ("paymentId","quotationId","acceptanceId","allocationVersion","testMode","approvedFeeSource")
        VALUES (${paymentId},${c.quotation.id},${c.acceptance.id},${PROVIDER_PROCESSING_POLICY},${options.testMode},${options.approvedFeeSource})`);
    assertPolicy(await context(tx, paymentId));
    return { status: 'BOUND' as const };
}
type Reader = Parameters<typeof readServiceProcessingFeeEvidence>[0];
export type DurableFeeResult = ServiceProcessingFeeEvidence | { status: 'PENDING'; reason: 'PAYMENT_PENDING' }
    | { status: 'REVIEW_REQUIRED'; reason: 'ACCOUNTING_BINDING' };
function binding(c: Context, allowCustomerEvidence=false): ServiceProcessingFeeBinding {
    if (allowCustomerEvidence && hasCustomerCharge(c.quotation?.details)) assertCustomerPolicy(c);
    else assertPolicy(c);
    const p = c.payment, f = c.policy;
    return { policyVersion: f.allocationVersion, paymentId: p.id, jobId: p.jobId, customerId: p.customerId,
        checkoutSessionId: p.stripeCheckoutSessionId, paymentIntentId: p.stripePaymentIntentId,
        grossPence: p.grossPence, testMode: f.testMode, approvedFeeSource: f.approvedFeeSource };
}
/** Read-only Stripe calls followed by one private immutable evidence write.
 * This never authorises a transfer/refund, assumes a fee credit, or changes gross/net amounts.
 * It remains callable for existing records independently of new-booking feature flags.
 */
export async function reconcileServicePaymentFeeEvidence(db: PrismaService, stripe: Reader, paymentId: string, testMode: boolean): Promise<DurableFeeResult> {
    const before = await context(db, paymentId);
    if (!hasCustomerCharge(before.quotation?.details) && !hasQuotationProviderFeePolicy(before.quotation?.details) && !before.policy) return { status: 'LEGACY_UNCHANGED' };
    let original: ServiceProcessingFeeBinding;
    try { original = binding(before,true); } catch { return { status: 'REVIEW_REQUIRED', reason: 'ACCOUNTING_BINDING' }; }
    if (original.testMode !== testMode) return { status: 'REVIEW_REQUIRED', reason: 'BINDING' };
    if (before.payment.status === 'PENDING') return { status: 'PENDING', reason: 'PAYMENT_PENDING' };
    if (!['PAID','RELEASED','REFUNDED'].includes(before.payment.status)) return { status: 'REVIEW_REQUIRED', reason: 'PAYMENT' };
    const evidence = await readServiceProcessingFeeEvidence(stripe, original);
    if (evidence.status !== 'VERIFIED') return evidence;
    return db.$transaction(async tx => {
        await lockPayment(tx, before);
        const current = await context(tx, paymentId);
        let checked: ServiceProcessingFeeBinding;
        try { checked = binding(current,true); } catch { return { status: 'REVIEW_REQUIRED' as const, reason: 'ACCOUNTING_BINDING' as const }; }
        if (!equal(original, checked) || !['PAID','RELEASED','REFUNDED'].includes(current.payment.status))
            return { status: 'REVIEW_REQUIRED' as const, reason: 'BINDING' as const };
        const expected = { paymentId, checkoutSessionId: checked.checkoutSessionId, paymentIntentId: evidence.paymentIntentId,
            chargeId: evidence.chargeId, balanceTransactionId: evidence.balanceTransactionId, grossPence: evidence.grossPence,
            processingFeePence: evidence.processingFeePence };
        const read = () => tx.$queryRaw<any[]>(Prisma.sql`SELECT "paymentId","checkoutSessionId","paymentIntentId","chargeId",
            "balanceTransactionId","grossPence","processingFeePence" FROM service_payment_fee_evidence WHERE "paymentId"=${paymentId}`);
        let saved = await read();
        if (!saved.length) {
            await tx.$executeRaw(Prisma.sql`INSERT INTO service_payment_fee_evidence
                ("paymentId","checkoutSessionId","paymentIntentId","chargeId","balanceTransactionId","grossPence","processingFeePence")
                VALUES (${paymentId},${checked.checkoutSessionId},${evidence.paymentIntentId},${evidence.chargeId},
                    ${evidence.balanceTransactionId},${evidence.grossPence},${evidence.processingFeePence})`);
            saved = await read();
        }
        if (saved.length !== 1 || !equal(saved[0], expected))
            throw new ConflictException('Stored processor fee evidence differs; manual reconciliation is required.');
        return evidence;
    });
}

function inspectPayment(jobId: string, testMode: boolean) {
    return async (tx: Db) => {
        const payment = await tx.servicePayment.findUnique({ where: { jobId }, select: { id: true, contractor: { select: { user: { select: { stripeConnectAccountId: true } } } }, feePolicy: { include: { evidence: true } } } });
        if (!payment) return null;
        const c = await context(tx, payment.id);
        if (!payment.feePolicy && !hasQuotationProviderFeePolicy(c.quotation?.details)) return null;
        assertConsent(c);
        const b = binding(c), e = payment.feePolicy?.evidence;
        if (!e || b.testMode !== testMode || b.approvedFeeSource !== 'STANDARD_CARD_BALANCE_TRANSACTION' ||
            !['PAID','RELEASED','REFUNDED'].includes(c.payment.status) ||
            e.paymentIntentId !== b.paymentIntentId || e.checkoutSessionId !== b.checkoutSessionId ||
            e.grossPence !== b.grossPence) throw conflict();
        const receipts = await tx.supplierRecovery.findMany({ where: { paymentId: payment.id }, orderBy: [{ recordedAt: 'asc' }, { id: 'asc' }] });
        return { e, receipts, scope: { jobId, paymentId: payment.id, chargeId: e.chargeId, grossPence: e.grossPence, testMode,
            destination: payment.contractor.user.stripeConnectAccountId, released: !!c.payment.releasedAt || c.payment.status === 'RELEASED',
            transferIds: [c.payment.originalTransferId, c.payment.stripeTransferId, c.payment.settlementTransferId].filter(Boolean),
            reversalId: c.payment.stripeReversalId }, updatedAt: c.payment.updatedAt, refund: c.payment.refundAmountPence,
            dispute: c.payment.externalDisputeId, disputeStatus: c.payment.externalDisputeStatus,
            refundStatus: c.payment.stripeRefundStatus, refundId: c.payment.stripeRefundId };
    };
}

const fingerprint = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** Administrator diagnostic only. Stripe is read outside database locks. */
export async function reviewPaymentAdjustments(db: PrismaService, jobId: string, testMode: boolean,
    client: () => Promise<import('stripe').default>) {
    const inspect = inspectPayment(jobId, testMode);
    const snapshot = () => db.$transaction(inspect, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    const before = await snapshot();
    if (!before) return { status: 'NO_POLICY_PAYMENT' as const };
    const options = { timeout: 5000, maxNetworkRetries: 0 };
    const charge = before.e.chargeId;
    try {
        const stripe = await client();
        const [transfers, refunds, disputes] = await Promise.all([
            stripe.transfers.list({ transfer_group: 'service-job-' + jobId, limit: 100 }, options),
            stripe.refunds.list({ charge, limit: 100, expand: ['data.balance_transaction'] }, options),
            stripe.disputes.list({ charge, limit: 100 }, options),
        ]);
        const current = await stripe.charges.retrieve(charge, {}, options);
        if (JSON.stringify(await snapshot()) !== JSON.stringify(before))
            return { status: 'REVIEW_REQUIRED' as const, reason: 'PAYMENT_CHANGED' };
        if (current.balance_transaction !== before.e.balanceTransactionId ||
            current.amount_refunded !== before.refund ||
            (before.refundId && !refunds.data.some(r => r.id === before.refundId && r.status === before.refundStatus)) ||
            (before.dispute && !disputes.data.some(d => d.id === before.dispute && d.status === before.disputeStatus)))
            return { status: 'REVIEW_REQUIRED' as const, reason: 'LOCAL_HISTORY' };
        const allocation = reviewAdjustments({ ...before.e, testMode }, current, refunds, disputes);
        if (allocation.status !== 'ALLOCATION_ONLY') return allocation;
        const position = reviewTransferPosition(before.scope, transfers, allocation.supplierNetBeforeTransfersPence);
        if (position.status !== 'ALLOCATION_ONLY') return position;
        const recoveredPence = before.receipts.reduce((sum, r) => sum + r.amountPence, 0);
        const remainingPence = position.differenceBeforeOtherRecoveriesPence + recoveredPence;
        if (!Number.isSafeInteger(remainingPence) || recoveredPence < 0) throw conflict();
        const snapshotId = fingerprint(before);
        return { ...allocation, ...position, sandbox: testMode, recoveredPence, remainingPence, receipts: before.receipts, snapshotId,
            reviewId: fingerprint({ snapshotId, allocation, position }) };
    } catch { throw new ConflictException('Payment adjustment evidence could not be verified. Retry the review.'); }
}

export async function supplierReceipts(db: Db, jobId: string, testMode: boolean) {
    return db.supplierRecovery.findMany({
        where: { evidence: { policy: { testMode, payment: { jobId } } } },
        orderBy: [{ recordedAt: 'asc' }, { id: 'asc' }],
        select: { id: true, reference: true, amountPence: true, recordedAt: true, cancelsId: true, actorId: true },
    });
}

export async function recordSupplierReceipt(db: PrismaService, jobId: string, testMode: boolean,
    client: () => Promise<import('stripe').default>, actorId: string, input: unknown, config?: SandboxConfig) {
    const invalid = () => new BadRequestException('Enter a cleared external bank receipt or select one receipt to correct.');
    if (!actorId || !input || typeof input !== 'object' || Array.isArray(input)) throw invalid();
    const body = input as Record<string, unknown>;
    const keys = Object.keys(body).sort().join(',');
    const cancel = keys === 'cancelsId' && typeof body.cancelsId === 'string' && /^[a-f0-9-]{36}$/.test(body.cancelsId)
        ? body.cancelsId : null;
    const reference = typeof body.reference === 'string' ? body.reference.trim().toUpperCase() : '';
    const amount = body.amountPence;
    if (!cancel && (keys !== 'amountPence,reference,reviewId' || typeof amount !== 'number' ||
        !Number.isInteger(amount) || amount <= 0 || amount > 2147483647 ||
        !/^[A-Z0-9][A-Z0-9-]{5,63}$/.test(reference) || /^(TRR?|TXN|CH|RE|DP|PO)-/.test(reference) ||
        typeof body.reviewId !== 'string' || !/^[a-f0-9]{64}$/.test(body.reviewId))) throw invalid();
    const stale = () => new ConflictException('Refresh the supplier balance and receipt history before recording this amount.');
    // Corrections undo bookkeeping only, even when Stripe is temporarily unavailable.
    const candidate = !cancel && config && testMode ? await db.servicePayment.findUnique({
        where:{jobId},select:{id:true,feePolicy:{select:{allocationVersion:true}}},
    }) : null;
    const customer = candidate?.feePolicy?.allocationVersion === CUSTOMER_CHARGE_POLICY;
    // Read Stripe before taking locks. Bind the reviewed balance to the complete
    // local snapshot, including cancelled receipts, then compare again under lock.
    const display = customer && config && candidate
        ? await customerSettlementReview(db,config,candidate.id,await client(),undefined,true) : null;
    const recovery = display?.recovery;
    const review = cancel || customer ? null : await reviewPaymentAdjustments(db, jobId, testMode, client);
    try {
        return await db.$transaction(async tx => {
            const p = await tx.servicePayment.findUnique({ where: { jobId }, select: { id: true } });
            if (!p) throw stale();
            await lockPayment(tx, await context(tx, p.id));
            const policy = await tx.servicePaymentFeePolicy.findUnique({ where: { paymentId: p.id } });
            if (policy?.testMode !== testMode) throw stale();
            const paymentId = p.id;
            const currentCustomer = policy.allocationVersion === CUSTOMER_CHARGE_POLICY;
            if (currentCustomer) {
                if (!testMode || !config || !customerCheckoutTest(config)) throw stale();
                await assertSandboxDatabase(tx,config);
                const actor=await tx.user.findUnique({where:{id:actorId},select:{role:true,deletedAt:true,lockoutUntil:true}});
                if (!actor || actor.role!=='ADMIN' || actor.deletedAt ||
                    (actor.lockoutUntil && actor.lockoutUntil.getTime()>Date.now())) throw stale();
            }
            if (cancel) {
                const original = await tx.supplierRecovery.findUnique({ where: { id: cancel } });
                if (!original || original.paymentId !== paymentId || original.cancelsId) throw stale();
                const prior = await tx.supplierRecovery.findUnique({ where: { cancelsId: cancel } });
                if (prior) return { id: prior.id };
                return tx.supplierRecovery.create({ data: { paymentId, actorId, cancelsId: cancel,
                    amountPence: -original.amountPence }, select: { id: true } });
            }
            const prior = await tx.supplierRecovery.findUnique({ where: { reference } });
            if (prior) {
                if (prior.paymentId !== paymentId || prior.amountPence !== amount ||
                    await tx.supplierRecovery.findUnique({ where: { cancelsId: prior.id } })) throw stale();
                return { id: prior.id };
            }
            if (currentCustomer) {
                if (!config || !recovery || recovery.reviewId!==body.reviewId || typeof amount!=='number' ||
                    amount > -recovery.remainingPence) throw stale();
                const c=await context(tx,paymentId);
                if (c.payment.refundedAt) {
                    const fresh=await completedRefundSnapshot(tx,config,paymentId);
                    if (!fresh.reviewCost || fingerprint(fresh)!==recovery.snapshotId) throw stale();
                } else {
                    const owner=await tx.user.findUniqueOrThrow({where:{id:c.acceptance.actorUserId},select:{stripeConnectAccountId:true}});
                    const fresh=await settlementSnapshot(tx,config,paymentId,owner.stripeConnectAccountId ?? '',true,true);
                    if (fingerprint(fresh)!==recovery.snapshotId) throw stale();
                }
            } else if (!review || !('reviewId' in review) || review.reviewId !== body.reviewId ||
                typeof amount !== 'number' || amount > -review.remainingPence ||
                fingerprint(await inspectPayment(jobId, testMode)(tx)) !== review.snapshotId) throw stale();
            return tx.supplierRecovery.create({ data: { paymentId, actorId, reference, amountPence: amount }, select: { id: true } });
        }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
    } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw stale();
        throw error;
    }
}

export async function commissionPreviews(db: PrismaService, jobId: string, testMode: boolean) {
    if (!testMode) throw new ConflictException('Commission previews are sandbox only.');
    return db.serviceCommissionPreview.findMany({
        where:{ evidence:{ policy:{ testMode:true, payment:{ jobId } } } }, orderBy:{ revision:'asc' },
    });
}

export async function prepareCommissionPreviews(db: PrismaService, jobId: string, testMode: boolean,
    client: () => Promise<import('stripe').default>, actorId: string, body: unknown) {
    if (!testMode) throw new ConflictException('Commission previews are sandbox only.');
    const id = (body as {reviewId?:unknown} | null)?.reviewId;
    if (!actorId || !body || Object.keys(body).length !== 1 || typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id))
        throw new BadRequestException('A current supplier balance review is required.');
    const review = await reviewPaymentAdjustments(db, jobId, true, client);
    if (review.status !== 'ALLOCATION_ONLY' || review.reviewId !== id) throw conflict();
    return db.$transaction(async tx => {
        const payment = await tx.servicePayment.findUniqueOrThrow({ where:{ jobId }, select:{ id:true } });
        await lockPayment(tx, await context(tx,payment.id));
        if (fingerprint(await inspectPayment(jobId,true)(tx)) !== review.snapshotId) throw conflict();
        return appendCommissionPreviews(tx,payment.id,actorId,review);
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
}

// The QA path never adopts an unmarked payment or falls back to the historical split.
type SandboxConfig = { get(key:string): unknown };
export async function assertSandboxPayment(db: Db, config: SandboxConfig, paymentId: string) {
    const c = await context(db,paymentId);
    return checkProviderSandbox(db,config,c);
}

async function checkProviderSandbox(db:Db,config:SandboxConfig,c:Context) {
    assertConsent(c);
    const b = binding(c);
    if (!b.testMode || b.approvedFeeSource !== 'STANDARD_CARD_BALANCE_TRANSACTION') throw conflict();
    await assertSandboxQuotation(db,config,c.quotation.details,{
        capabilityId:(await db.marketplaceQuotationSnapshot.findUniqueOrThrow({
            where:{id:c.quotation.id},select:{revision:{select:{capabilityId:true}}},
        })).revision.capabilityId, businessUserId:c.acceptance.actorUserId,
    },true);
    return { c,b };
}

async function settlementSnapshot(db: Db, config: SandboxConfig, paymentId: string, destination: string, released=false, adminDisplay=false, refundClaim?:string) {
    const c = await context(db,paymentId);
    const customer = hasCustomerCharge(c.quotation?.details);
    const b = binding(c,true);
    if (customer) {
        if (!customerCheckoutTest(config) || config.get('TRADEXCHANGE_CUSTOMER_CHARGE_RELEASE_TEST') !== 'true') throw conflict();
        await assertSandboxDatabase(db,config);
        const {revision} = await db.marketplaceQuotationSnapshot.findUniqueOrThrow({
            where:{id:c.quotation.id},select:{revision:{select:{capabilityId:true}}},
        });
        const consent = await quotationProviderFeePolicy(db,{capabilityId:revision.capabilityId,
            businessUserId:c.acceptance.actorUserId},new Date(c.quotation.createdAt),true,c.acceptance.policyVersion);
        if (!equal(consent,c.quotation.details.customerChargeConsent)) throw conflict();
    } else {
        await checkProviderSandbox(db,config,c);
    }
    // Only the matching refund retry may look through its own held-payment lock.
    const p = !released && refundClaim && c.payment.stripeTransferId===refundClaim
        ? {...c.payment,stripeTransferId:null} : c.payment;
    const provider = await db.contractorProfile.findUniqueOrThrow({where:{id:p.contractorId},
        select:{deletedAt:true,user:{select:{id:true,deletedAt:true,stripeConnectAccountId:true}}}});
    if (adminDisplay && !released && c.payment.settlementStartedAt &&
        (!refundClaim || c.payment.stripeTransferId!==refundClaim)) throw conflict();
    const e = await db.servicePaymentFeeEvidence.findUnique({where:{paymentId}});
    // Only display and evidence reconciliation can inspect a final bank dispute.
    const dispute = released && customer && p.externalDisputeId && ['lost','won'].includes(p.externalDisputeStatus)
        ? {id:String(p.externalDisputeId),status:String(p.externalDisputeStatus),
            supplierBearsWonFee:['customer-service-charge-v2','customer-service-charge-v3'].includes(c.acceptance.policyVersion)} : null;
    const internalReview = adminDisplay && customer && c.job.status === 'DISPUTED' &&
        !p.externalDisputeId && !p.externalDisputeStatus;
    if (!e || e.paymentIntentId !== b.paymentIntentId || e.checkoutSessionId !== b.checkoutSessionId ||
        e.grossPence !== b.grossPence || provider.deletedAt || provider.user.deletedAt ||
        provider.user.id !== c.acceptance.actorUserId || provider.user.stripeConnectAccountId !== destination ||
        !destination.startsWith('acct_') || p.status !== (released?'RELEASED':'PAID') || c.job.status !== (dispute || internalReview?'DISPUTED':released?'RELEASED':'COMPLETED') ||
        ((!internalReview || released) && (!c.job.startedAt || !c.job.completedAt)) || (!dispute && (p.externalDisputeId || p.externalDisputeStatus)) ||
        p.stripeRefundId || p.stripeRefundStatus || p.refundAmountPence !== 0 || p.refundedAt ||
        p.originalTransferId || (p.stripeReversalId != null && dispute?.status !== 'lost' && !dispute?.supplierBearsWonFee) || !!p.releasedAt !== released ||
        (!dispute && await db.supplierRecovery.count({where:{paymentId}}))) throw conflict();
    const history = dispute ? {receipts:await supplierReceipts(db,c.job.id,true)} : {};
    const price = customer ? storedCustomerCharge(c.quotation.snapshot) : null;
    const split = price ?? splitMarketplaceGross(b.grossPence);
    const amount = split.contractorPence - (customer ? 0 : e.processingFeePence);
    if (amount <= 0 || split.contractorPence !== p.contractorPence || split.platformFeePence !== p.platformFeePence ||
        c.job.contractorAmountPence !== p.contractorPence || c.job.platformFeePence !== p.platformFeePence) throw conflict();
    const claim = 'claim:qa-net:' + fingerprint({paymentId,destination,amount,charge:e.chargeId});
    if (released ? (!p.settlementTransferId || p.stripeTransferId !== p.settlementTransferId)
        : (p.stripeTransferId && p.stripeTransferId !== claim)) throw conflict();
    return { ...history,internalReview,dispute,reversalId:p.stripeReversalId ?? null,price,b,e,amount,claim,destination,held:p.stripeTransferId,stored:p.settlementTransferId as string|null };
}

export function sandboxReleasePlan(db: Db, config: SandboxConfig, paymentId: string, destination: string) {
    return settlementSnapshot(db,config,paymentId,destination);
}

type Plan = Awaited<ReturnType<typeof sandboxReleasePlan>>;
async function inspectSandboxShare(stripe: import('stripe').default, plan: Plan, mode: 'release' | 'statement' | 'record' = 'release') {
    if ((plan.dispute || plan.reversalId != null) && mode === 'release') throw conflict();
    const {b,e,amount,destination,stored} = plan;
    if ((await stripe.balance.retrieve()).livemode !== false) throw conflict();
    const fee = await readServiceProcessingFeeEvidence(stripe,b);
    if (fee.status !== 'VERIFIED' || fee.chargeId !== e.chargeId || fee.balanceTransactionId !== e.balanceTransactionId ||
        fee.processingFeePence !== e.processingFeePence) throw conflict();
    const group = 'service-job-' + b.jobId;
    const [refunds, disputes, transfers, charge] = await Promise.all([
        stripe.refunds.list({charge:e.chargeId,limit:1}),stripe.disputes.list({charge:e.chargeId,limit:1}),
        stripe.transfers.list({transfer_group:group,limit:2}),stripe.charges.retrieve(e.chargeId),
    ]);
    if (refunds.object !== 'list' || refunds.has_more !== false || refunds.data.length ||
        disputes.object !== 'list' || disputes.has_more !== false || disputes.data.length !== (plan.dispute ? 1 : 0) ||
        charge.id !== e.chargeId || charge.livemode !== false || charge.amount_refunded !== 0 ||
        charge.refunded !== false || charge.disputed !== !!plan.dispute || transfers.object !== 'list' ||
        transfers.has_more !== false || transfers.data.length > 1) throw conflict();
    // Only the event handler may discover a candidate. Statement reads always
    // require the recorded ID, and release never accepts a reversal.
    const reversalId = mode === 'record'
        ? transfers.data[0]?.reversals?.data?.[0]?.id ?? null
        : plan.reversalId;
    const verify = (t: import('stripe').default.Transfer) => {
        if (t.metadata?.releaseClaim !== plan.claim) throw conflict();
        const position = reviewTransferPosition({jobId:b.jobId,paymentId:b.paymentId,chargeId:e.chargeId,
            grossPence:b.grossPence,testMode:true,destination,released:true,transferIds:[stored ?? t.id],reversalId},
            {object:'list',has_more:false,data:[t]},amount);
        if (position.status !== 'ALLOCATION_ONLY' || position.transferredPence !== amount) throw conflict();
        if (reversalId == null) {
            if (position.reversedPence !== 0) throw conflict();
        } else if (!reversalId || !position.reversedPence || t.reversals?.data.length !== 1) {
            throw conflict();
        }
        return t;
    };
    const existing = transfers.data.length ? verify(transfers.data[0]) : null;
    if (stored && !existing) throw conflict();
    if (!plan.dispute) return {existing,verify,group,bank:null};
    const d=disputes.data[0];
    if (d.id!==plan.dispute.id || d.status!==plan.dispute.status || charge.balance_transaction!==e.balanceTransactionId)
        throw conflict();
    const bank=verifiedMovements({...e,testMode:true},charge,refunds,disputes,plan.dispute.supplierBearsWonFee);
    // A partial loss needs a verified service/charge breakdown. Never infer one.
    if (bank.status!=='VERIFIED' || bank.lost!==(d.status==='lost'?b.grossPence:0)) throw conflict();
    let reversed = 0;
    if (reversalId != null) {
        // A win permits recovery only up to its verified retained fee. A later fee credit can reopen review.
        // The transfer list binds the reversal to this payment and checks its total.
        const reversal = existing?.reversals?.data[0];
        const txn = reversal?.balance_transaction;
        if (!existing || !reversal || (!bank.lost && (!plan.dispute.supplierBearsWonFee || reversal.amount > bank.disputeFees)) ||
            reversal.id !== reversalId || reversal.source_refund !== null ||
            typeof txn !== 'string' || !txn.startsWith('txn_') || txn === e.balanceTransactionId ||
            d.balance_transactions.some(row => row.id === txn)) throw conflict();
        const credit = await stripe.balanceTransactions.retrieve(txn, {}, {timeout:5000,maxNetworkRetries:0});
        if (credit.object !== 'balance_transaction' || credit.id !== txn || credit.source !== existing.id ||
            credit.reporting_category !== 'transfer_reversal' ||
            credit.type !== 'transfer_refund' || credit.currency !== 'gbp' || credit.status !== 'available' ||
            credit.amount !== reversal.amount || credit.net !== reversal.amount || credit.fee !== 0 ||
            !Array.isArray(credit.fee_details) || credit.fee_details.length) throw conflict();
        reversed = reversal.amount;
    }
    return {existing,verify,group,bank:{...bank,reversed,reversalId}};
}

/** Record evidence only. Either event can arrive first, and a replay may supply
 * a credit that was still pending on the first delivery. Never move money here. */
export async function recordSandboxDisputeReversal(
    db: PrismaService, config: SandboxConfig, paymentId: string, stripe: import('stripe').default,
    event: {transferId:string} | {disputeId:string},
) {
    if (!customerCheckoutTest(config) || config.get('TRADEXCHANGE_CUSTOMER_CHARGE_RELEASE_TEST') !== 'true') return;
    try {
        const before = await context(db,paymentId);
        const p = before.payment;
        if (!hasCustomerCharge(before.quotation?.details) || !['lost','won'].includes(p.externalDisputeStatus) ||
            !p.externalDisputeId || !p.settlementTransferId || p.stripeReversalId != null ||
            ('transferId' in event ? event.transferId !== p.settlementTransferId : event.disputeId !== p.externalDisputeId)) return;
        const provider = await db.user.findUniqueOrThrow({where:{id:before.acceptance.actorUserId},
            select:{stripeConnectAccountId:true}});
        const snapshot = (tx: Db) => settlementSnapshot(tx,config,paymentId,provider.stripeConnectAccountId ?? '',true);
        const plan = await snapshot(db);
        if (!plan.dispute || plan.dispute.status !== p.externalDisputeStatus ||
            (plan.dispute.status === 'won' && !plan.dispute.supplierBearsWonFee) || plan.dispute.id !== p.externalDisputeId ||
            plan.stored !== p.settlementTransferId || plan.reversalId != null) return;
        // Do all external reads before taking row locks. The same verifier used by
        // the statement checks the complete transfer, dispute and available credit.
        const {bank} = await inspectSandboxShare(stripe,plan,'record');
        if (!bank?.reversed || !bank.reversalId) return;
        await db.$transaction(async tx => {
            await lockPayment(tx,before);
            if (fingerprint(await snapshot(tx)) !== fingerprint(plan)) return;
            await tx.servicePayment.updateMany({
                where:{id:paymentId,jobId:before.job.id,stripeReversalId:null,
                    settlementTransferId:plan.stored,externalDisputeId:p.externalDisputeId,externalDisputeStatus:p.externalDisputeStatus},
                data:{stripeReversalId:bank.reversalId},
            });
        });
    } catch (error) {
        // Incomplete or conflicting evidence stays in the existing review flow.
        // Let transport and database failures propagate for webhook retry.
        if (!(error instanceof ConflictException)) throw error;
    }
}

export async function assertUntransferred(stripe: import('stripe').default, plan:Plan) {
    if ((await inspectSandboxShare(stripe,plan)).existing) throw conflict();
}

export async function customerSettlementRows(db:Db,config:SandboxConfig,paymentId:string,stripe:import('stripe').default) {
    return (await customerSettlementReview(db,config,paymentId,stripe))?.supplierRows ?? null;
}

export async function customerSettlementReview(db:Db,config:SandboxConfig,paymentId:string,stripe:import('stripe').default,serviceRefundPence?:number,adminDisplay=false) {
    const c=await context(db,paymentId);
    if (!hasCustomerCharge(c.quotation?.details)) return null;
    const provider=await db.user.findUniqueOrThrow({where:{id:c.acceptance.actorUserId},select:{stripeConnectAccountId:true}});
    if (c.payment.refundedAt) {
        return completedRefundReview(db,config,paymentId,stripe,adminDisplay,serviceRefundPence);
    }
    const released=c.payment.status==='RELEASED';
    const snapshot=()=>settlementSnapshot(db,config,paymentId,provider.stripeConnectAccountId ?? '',released,adminDisplay);
    const plan=await snapshot();
    const {existing,bank}=await inspectSandboxShare(stripe,plan,'statement');
    if (!plan.price || !!existing!==released || (!released && plan.held) ||
        fingerprint(await snapshot())!==fingerprint(plan)) throw conflict();
    const paid=existing?.amount ?? 0;
    const price=plan.price;
    const lost=!!bank?.lost;
    const commission=lost?0:price.platformFeePence;
    const charge=lost?0:price.customerServiceChargePence;
    const processing=plan.e.processingFeePence;
    // No earlier refunds can pass the statement checks. Refuse to project a
    // refund against a dispute or infer retained processing credits.
    if (serviceRefundPence !== undefined && bank) throw conflict();
    const refund = serviceRefundPence === undefined ? null :
        customerChargeRefund({...price,currency:'GBP'},0,serviceRefundPence);
    const project=(rows:[string,number][])=>({
        recovery:undefined,
        status:'CUSTOMER_CHARGE_REVIEW' as const, currency:'gbp' as const, sandbox:true as const,
        checkedAt:new Date().toISOString(),
        executionReference:adminDisplay && refund && plan.internalReview && !bank && refundExecutionEnabled(config)
            ? refundReference(plan,refund.serviceRefundPence) : null,
        revisedTransferPence:refund && !released ? refund.remainingSupplierPence : 0,
        heldPayment:!released,
        refundableServicePence:bank ? 0 : price.supplierPricePence,
        wholeFeeOnRefund:refund ? reviewsWholeRefundFee(c.acceptance.policyVersion,!refund.remainingCustomerPence) : undefined,
        refundRows:refund ? [
            {label:'Service refund',pence:refund.serviceRefundPence},
            {label:'Customer service charge returned',pence:refund.chargeRefundPence},
            {label:'Total returned to customer',pence:refund.customerRefundPence},
            {label:'Commission credit',pence:refund.commissionCreditPence},
            {label:'Reduction in supplier share',pence:refund.supplierReductionPence},
            {label:'Supplier share after refund',pence:refund.remainingSupplierPence},
            released ? {label:'Already transferred above the revised share',pence:Math.max(0,paid-refund.remainingSupplierPence)}
                : {label:'Payment to release to the supplier after the refund',pence:refund.remainingSupplierPence},
        ] : null,
        supplierRows:rows.map(([label,pence])=>({label,pence:pence || 0})),
        platformRows:[
            {label:'Customer service charge retained',pence:charge},
            {label:'Commission retained',pence:commission},
            {label:'Processing cost',pence:processing ? -processing : 0},
            {label:'Platform share before other costs and unrecovered balances',pence:charge+commission-processing},
        ],
    });
    if (bank) {
        // The customer charge belongs to the platform. Reverse the entire commission
        // on a full loss. Never collect a shortfall or deduct ordinary processing here.
        const net=(lost?0:plan.amount)-bank.disputeFees;
        const rows:[string,number][]=[
            ['Original service price',plan.price.supplierPricePence],
            ['Lost service amount',lost?-plan.price.supplierPricePence:0],
            ['Original commission',-plan.price.platformFeePence],
            ['Commission credit',plan.price.platformFeePence-commission],
            ['Retained dispute fee',-bank.disputeFees],
            ['Net supplier share',net],
            ['Transferred to Stripe balance',-paid],
        ];
        if (bank.reversed) rows.push(['Verified transfer reversal',bank.reversed]);
        const receipts=plan.receipts ?? [];
        const recovered=receipts.reduce((sum,r)=>sum+r.amountPence,0);
        if (!Number.isSafeInteger(recovered) || recovered<0) throw conflict();
        const beforeReceipts=net-paid+bank.reversed;
        const remaining=beforeReceipts+recovered;
        if (receipts.length) rows.push(['Net external receipts',recovered]);
        rows.push([remaining < 0 ? 'Supplier shortfall for review' :
            remaining > 0 ? 'Excess recovery for review' : 'Remaining balance',remaining]);
        // Reconcile the economic share against actual movements for this booking.
        // Unrecovered supplier amounts are not cash. Never count the fee twice.
        const result=project(rows);
        const movementNet=plan.b.grossPence-bank.lost-processing-bank.disputeFees-paid+bank.reversed;
        if (movementNet!==charge+commission-processing+beforeReceipts) throw conflict();
        result.platformRows.push(
            {label:'Supplier balance before external receipts',pence:beforeReceipts},
            {label:'Net Stripe movements for this booking before other costs and external receipts',pence:movementNet},
        );
        if (receipts.length) result.platformRows.push(
            {label:'Net external receipts',pence:recovered},
            {label:'Booking total including external receipts before other costs',pence:movementNet+recovered},
        );
        if (!adminDisplay) return result;
        const snapshotId=fingerprint(plan);
        const reviewId=fingerprint({snapshotId,bank,paid,remaining});
        return {...result,recovery:{snapshotId,reviewId,remainingPence:remaining,receipts}};
    }
    // No adjustments remain in the ordinary statement path.
    const position=reviewCustomerChargePosition({...plan.price,currency:'GBP'},{
        processingPence:plan.e.processingFeePence,transferredPence:paid,reversedPence:0,
        chargedPence:plan.b.grossPence,refundedPence:0,disputed:false,refunds:[],
    });
    if (position.status!=='RECONCILED') throw conflict();
    const rows:[string,number][]=[
        ['Customer payment',plan.b.grossPence],
        ['Customer service charge',-plan.price.customerServiceChargePence],
        ['Commission',-plan.price.platformFeePence],
        ['Net supplier share',plan.amount],
        ['Transferred to Stripe balance',-paid],
        ['Remaining balance',position.supplierDifferenceBeforeCostsPence],
    ];
    return project(rows);
}

export async function transferSandboxShare(stripe: import('stripe').default, plan: Plan, authorize: () => Promise<void>) {
    const {b,e,amount,destination}=plan;
    const {existing,verify,group}=await inspectSandboxShare(stripe,plan);
    if (existing) return existing;
    await authorize();
    return verify(await stripe.transfers.create({amount,currency:'gbp',destination,source_transaction:e.chargeId,
        transfer_group:group,metadata:{serviceJobId:b.jobId,servicePaymentId:b.paymentId,releaseClaim:plan.claim}},
        {idempotencyKey:'service-job-qa-net-'+b.paymentId}));
}

const refundMoney=(pence:number)=>new Intl.NumberFormat('en-GB',{style:'currency',currency:'GBP'}).format(pence/100);

// Keep legacy production reads independent of sandbox-only migrations.
export function refundHistory(config:SandboxConfig) {
    if (!config?.get || !customerCheckoutTest(config)) return Prisma.sql`"service_settlement_operations"`;
    const fields=Prisma.sql`id,"jobId","paymentId","adminId",outcome,status,note,"externalReference",
        error,"attemptCount","completedAt","createdAt","updatedAt"`;
    return Prisma.sql`(SELECT ${fields} FROM service_settlement_operations
        UNION ALL SELECT ${fields} FROM service_followup_refunds)`;
}

export function refundExecutionEnabled(config:SandboxConfig) {
    return customerCheckoutTest(config) && config.get('TRADEXCHANGE_CUSTOMER_CHARGE_RELEASE_TEST')==='true' &&
        config.get('TRADEXCHANGE_CUSTOMER_CHARGE_REFUND_TEST')==='true';
}
function refundReference(plan:Plan,service:number) {
    if (!plan.price) throw conflict();
    const refund=customerChargeRefund({...plan.price,currency:'GBP'},0,service);
    // Bind newly authorised supplier payments to the exact amounts, including
    // rounding. Preserve existing references for operations with no new transfer.
    const binding=!plan.stored && refund.remainingSupplierPence>0
        ? {plan,service,customer:refund.customerRefundPence,release:refund.remainingSupplierPence}
        : {plan,service};
    return 'qa-refund-v1:'+service+':'+fingerprint(binding);
}

type RefundOperation={id:string;status:string;externalReference:string|null;createdAt:Date;outcome:string};
type InitialRefundOperation=RefundOperation & {jobId:string;paymentId:string;adminId:string;completedAt:Date|null;attemptCount:number};
export async function executeSandboxCustomerRefund(db:PrismaService,config:SandboxConfig,stripe:import('stripe').default,
    jobId:string,adminId:string,input:unknown,ready:(destination:string)=>Promise<boolean>) {
    const body=input as {reference?:unknown;confirm?:unknown;approveTransferPence?:unknown};
    const reconcileOnly=body?.confirm==='RECONCILE_EXISTING';
    // Disabling new refund writes must not strand an already completed Stripe operation.
    const permitted=()=>reconcileOnly
        ? customerCheckoutTest(config) && config.get('TRADEXCHANGE_CUSTOMER_CHARGE_RELEASE_TEST')==='true'
        : refundExecutionEnabled(config);
    if (!permitted() || (!reconcileOnly && body?.confirm!=='SANDBOX_REFUND') ||
        typeof body.reference!=='string' || !/^qa-refund-v1:[1-9][0-9]{0,9}:[a-f0-9]{64}$/.test(body.reference))
        throw new BadRequestException('A confirmed sandbox refund calculation is required.');
    const reference=body.reference, service=Number(reference.split(':')[1]);
    await assertSandboxDatabase(db,config);
    const payment=await db.servicePayment.findUniqueOrThrow({where:{jobId},select:{id:true,
        contractor:{select:{user:{select:{stripeConnectAccountId:true}}}}}});
    const paymentId=payment.id,destination=payment.contractor.user.stripeConnectAccountId ?? '';
    const before=await context(db,paymentId);
    if (before.payment.refundedAt) return executeFollowup(db,config,stripe,jobId,paymentId,adminId,reference,service,
        reconcileOnly,body.approveTransferPence,permitted);
    const refundClaim='claim:qa-return:'+fingerprint({paymentId,reference});
    const scoped=async(tx:Db)=>{
        await lockPayment(tx,before);
        if (!permitted()) throw conflict();
        // The HTTP guard authenticates the request. Re-read the acting administrator
        // before each Stripe write and before closure, including after network waits.
        const actor=await tx.user.findUnique({where:{id:adminId},
            select:{role:true,deletedAt:true,lockoutUntil:true}});
        if (!actor || actor.role!=='ADMIN' || actor.deletedAt ||
            (actor.lockoutUntil && actor.lockoutUntil.getTime()>Date.now())) throw conflict();
        const released=before.payment.status==='RELEASED';
        const plan=await settlementSnapshot(tx,config,paymentId,destination,released,true,refundClaim);
        if (!plan.internalReview || !plan.price || (!released && (plan.held || plan.stored)) || plan.dispute || plan.b.jobId!==jobId ||
            refundReference(plan,service)!==reference) throw conflict();
        const refund=customerChargeRefund({...plan.price,currency:'GBP'},0,service);
        const outcome=refund.remainingCustomerPence===0?'REFUND':'PARTIAL_REFUND';
        const rows=await tx.$queryRaw<InitialRefundOperation[]>(Prisma.sql`
            SELECT id,status,"externalReference","createdAt",outcome,"jobId","paymentId","adminId","completedAt","attemptCount" FROM service_settlement_operations
            WHERE "paymentId"=${paymentId} AND "jobId"=${jobId} FOR UPDATE`);
        const op=selectInitialRefundOperation(rows,jobId,paymentId,reference,outcome);
        if (!released) {
            const current=await tx.servicePayment.findUniqueOrThrow({where:{id:paymentId},select:{stripeTransferId:true}});
            if (current.stripeTransferId!==(op ? refundClaim : null)) throw conflict();
        }
        return {op,plan,refund,outcome};
    };
    const {op,plan,refund}=await db.$transaction(async tx=>{
        const state=await scoped(tx);
        if (state.op) {
            const [attempt]=await tx.$queryRaw<{attemptCount:number}[]>(Prisma.sql`UPDATE service_settlement_operations SET
                "attemptCount"="attemptCount"+1,"updatedAt"=CURRENT_TIMESTAMP WHERE id=${state.op.id} RETURNING "attemptCount"`);
            if (!attempt) throw conflict();
            return {...state,op:{...state.op,attemptCount:attempt.attemptCount}};
        }
        // Reconciliation may finish an existing operation but must never open one.
        if (reconcileOnly) throw conflict();
        const revised=state.plan.stored ? 0 : state.refund.remainingSupplierPence;
        // A fresh administrator decision must explicitly approve the exact revised
        // share. A retry can only resume the original immutable amount and destination.
        if (body.approveTransferPence!==revised) throw conflict();
        if (!state.plan.stored) {
            const held=await tx.servicePayment.updateMany({where:{id:paymentId,status:'PAID',stripeTransferId:null},
                data:{stripeTransferId:refundClaim,settlementStartedAt:new Date()}});
            if (held.count!==1) throw conflict();
        }
        const recovery=state.plan.stored ? state.refund.supplierReductionPence : 0;
        const note='Requested sandbox refund of '+refundMoney(state.refund.customerRefundPence)+' including '+
            refundMoney(state.refund.chargeRefundPence)+' of the customer service charge. Planned transfer reversal '+
            refundMoney(recovery)+'. Approved new supplier transfer '+refundMoney(revised)+'.';
        const [op]=await tx.$queryRaw<InitialRefundOperation[]>(Prisma.sql`
            INSERT INTO service_settlement_operations ("jobId","paymentId","adminId",outcome,status,note,"externalReference","updatedAt")
            VALUES (${jobId},${paymentId},${adminId},${state.outcome},'STARTED',${note},${reference},CURRENT_TIMESTAMP)
            RETURNING id,status,"externalReference","createdAt",outcome,"jobId","paymentId","adminId","completedAt","attemptCount"`);
        return {...state,op};
    });
    const approvalBinding=captureInitialRefundApproval(op);
    const recheck=async(tx:Db)=>{
        assertInitialRefundApproval(approvalBinding,(await scoped(tx)).op);
    };
    try {
        const settled=await reconcileSandboxRefund(stripe,{
            binding:plan.b,operationId:op.id,createdAt:op.createdAt,chargeId:plan.e.chargeId,
            feeId:plan.e.balanceTransactionId,processing:plan.e.processingFeePence,transferId:plan.stored,
            destination,releaseClaim:plan.claim,transferred:plan.stored ? plan.amount : 0,
            revisedTransfer:plan.stored ? 0 : refund.remainingSupplierPence,
            returnToCustomer:refund.customerRefundPence,recoverFromTransfer:plan.stored ? refund.supplierReductionPence : 0,
        },reconcileOnly ? undefined : ()=>db.$transaction(recheck),reconcileOnly ? undefined : ready);
        await db.$transaction(async tx=>{
            await recheck(tx);
            const full=refund.remainingCustomerPence===0;
            // Preserve the original policy-bound amounts. Refunds are separate movements.
            await tx.servicePayment.update({where:{id:paymentId},data:{
                status:full?'REFUNDED':'RELEASED',stripeTransferId:settled.transferId,
                settlementTransferId:settled.transferId,originalTransferId:plan.stored,
                ...(!full && !plan.stored ? {releasedAt:new Date()} : {}),
                stripeReversalId:settled.reversalId,stripeRefundId:settled.refundId,stripeRefundStatus:'succeeded',
                refundAmountPence:refund.customerRefundPence,refundedAt:new Date(),
            }});
            await tx.serviceJob.update({where:{id:jobId},data:{
                status:full?'CANCELLED':'RELEASED',...(full?{cancelledAt:new Date()}:{}),
            }});
            if (full) await tx.marketplaceBookingEvent.create({data:{jobId,actorUserId:adminId,action:'CANCELLED'}});
            const release=!plan.stored && settled.transferId
                ? ' Released '+refundMoney(refund.remainingSupplierPence)+' to the supplier Stripe balance.' : '';
            const resolution='Sandbox refund confirmed for '+refundMoney(refund.customerRefundPence)+
                ', including '+refundMoney(refund.chargeRefundPence)+' of the customer service charge.'+
                (plan.stored ? ' Verified transfer reversal '+refundMoney(refund.supplierReductionPence)+'.' : release)+
                (reconcileOnly ? ' Closed from existing Stripe records without requesting a payment.' : '');
            // The operation retains the original approver. The case records who
            // completed reconciliation, even when a different administrator did it.
            await tx.$executeRaw(Prisma.sql`
                INSERT INTO service_case_entries (id,scope,"entityId","submittedById",kind,label,note)
                VALUES (${'sandbox-refund-'+op.id},'DISPUTE',${jobId},${adminId},'RESOLUTION',
                    'Sandbox refund confirmed',${resolution})`);
            const detail=' Confirmed.'+release+' Commission credit '+refundMoney(refund.commissionCreditPence)+
                '. Processing credit '+refundMoney(settled.processingCredit)+'. Review retained costs separately.';
            await tx.$executeRaw(Prisma.sql`UPDATE service_settlement_operations SET status='SUCCEEDED',
                "externalReference"=${settled.refundId},note=note || ${detail},error=NULL,
                "completedAt"=CURRENT_TIMESTAMP,"updatedAt"=CURRENT_TIMESTAMP WHERE id=${op.id}`);
        });
        return {status:'SUCCEEDED' as const,customerRefundPence:refund.customerRefundPence,
            releasedPence:plan.stored ? 0 : refund.remainingSupplierPence};
    } catch (error) {
        const guidance=error instanceof RefundReview ? error.guidance : 'Check Stripe and resume this same sandbox operation.';
        await db.$executeRaw(initialRefundFailureUpdate(approvalBinding,op.attemptCount,guidance));
        throw new ConflictException('Check the payment history and resume the same sandbox operation. Do not start a second refund.');
    }
}

// Recover the service component from the recorded customer total. The total
// increases strictly with each service penny, including at rounding boundaries.
function refundFromTotal(price:ReturnType<typeof storedCustomerCharge>,total:number) {
    let low=1,high=price.supplierPricePence;
    while (low<=high) {
        const service=low+Math.floor((high-low)/2);
        const refund=customerChargeRefund({...price,currency:'GBP'},0,service);
        if (refund.customerRefundPence===total) return refund;
        if (refund.customerRefundPence<total) low=service+1;
        else high=service-1;
    }
    throw conflict();
}

type Followup=RefundOperation & {priorPence:number;previousReversal:string|null;servicePence:number;approval:string;jobId:string;paymentId:string;adminId:string;completedAt:Date|null;attemptCount:number};
async function completedRefundSnapshot(db:Db,config:SandboxConfig,paymentId:string,allowPending=false) {
    if (!customerCheckoutTest(config)) throw conflict();
    await assertSandboxDatabase(db,config);
    const c=await context(db,paymentId),p=c.payment,b=binding(c,true);
    const price=storedCustomerCharge(c.quotation.snapshot);
    const refund=refundFromTotal(price,p.refundAmountPence);
    const full=!refund.remainingCustomerPence;
    const reviewCost=reviewsWholeRefundFee(c.acceptance.policyVersion,full);
    const status=p.externalDisputeStatus;
    const bank: {id:string;status:'won'|'lost'}|undefined =
        !full && !allowPending && c.acceptance.policyVersion==='customer-service-charge-v3' &&
        p.externalDisputeId && (status==='won' || status==='lost')
            ? {id:p.externalDisputeId,status} : undefined;
    const provider=await db.contractorProfile.findUniqueOrThrow({where:{id:p.contractorId},
        select:{deletedAt:true,user:{select:{id:true,deletedAt:true,stripeConnectAccountId:true}}}});
    const destination=provider.user.stripeConnectAccountId;
    const e=await db.servicePaymentFeeEvidence.findUniqueOrThrow({where:{paymentId}});
    const ops=await db.$queryRaw<RefundOperation[]>(Prisma.sql`
        SELECT id,status,"externalReference","createdAt",outcome FROM service_settlement_operations
        WHERE "paymentId"=${paymentId} AND "jobId"=${b.jobId}`);
    const op=ops[0];
    const later=await db.$queryRaw<Followup[]>(Prisma.sql`
        SELECT * FROM service_followup_refunds WHERE "paymentId"=${paymentId} ORDER BY "priorPence"`);
    const pending=later.filter(r=>r.status!=='SUCCEEDED');
    if (pending.length && (!allowPending || pending.length!==1 || pending[0]!==later[later.length-1])) throw conflict();
    selectPendingRefundOperation(pending,b.jobId);
    const done=later.filter(r=>r.status==='SUCCEEDED');
    const last=done[done.length-1] ?? op;
    if (ops.length!==1 || op.status!=='SUCCEEDED' || !op.externalReference || last.externalReference!==p.stripeRefundId ||
        last.outcome!==(full?'REFUND':'PARTIAL_REFUND') || !p.refundedAt || (!!p.releasedAt!==!!p.stripeTransferId) ||
        !p.stripeRefundId || p.stripeRefundStatus!=='succeeded' || (!bank && (p.externalDisputeId || p.externalDisputeStatus)) ||
        p.status!==(full?'REFUNDED':'RELEASED') || c.job.status!==(bank?'DISPUTED':full?'CANCELLED':'RELEASED') ||
        (!full && !p.stripeTransferId) || (p.originalTransferId && p.originalTransferId!==p.stripeTransferId) ||
        p.stripeTransferId!==p.settlementTransferId ||
        !destination || provider.deletedAt || provider.user.deletedAt || provider.user.id!==c.acceptance.actorUserId ||
        e.grossPence!==b.grossPence || e.paymentIntentId!==b.paymentIntentId || e.checkoutSessionId!==b.checkoutSessionId ||
        (!reviewCost && await db.supplierRecovery.count({where:{paymentId}}))) throw conflict();
    const receipts=reviewCost ? await supplierReceipts(db,c.job.id,true) : [];
    const amount=price.contractorPence;
    const releaseClaim='claim:qa-net:'+fingerprint({paymentId,destination,amount,charge:e.chargeId});
    const first=refundFromTotal(price,done[0]?.priorPence ?? p.refundAmountPence);
    if (op.outcome!==(first.remainingCustomerPence?'PARTIAL_REFUND':'REFUND')) throw conflict();
    const revised=p.originalTransferId ? 0 : first.remainingSupplierPence;
    const history:PriorRefund[]=[{operationId:op.id,refundId:op.externalReference,
        reversalId:done.length ? done[0].previousReversal : p.stripeReversalId,
        customer:first.customerRefundPence,reversed:p.originalTransferId ? first.supplierReductionPence : 0,revisedTransfer:revised}];
    let through=first;
    for (const [i,row] of done.entries()) {
        if (!row.externalReference || row.jobId!==b.jobId || row.priorPence!==through.cumulativeCustomerRefundPence) throw conflict();
        through=customerChargeRefund({...price,currency:'GBP'},through.cumulativeServiceRefundPence,row.servicePence);
        if (row.outcome!==(through.remainingCustomerPence?'PARTIAL_REFUND':'REFUND')) throw conflict();
        history.push({operationId:row.id,refundId:row.externalReference,
            reversalId:i+1<done.length ? done[i+1].previousReversal : p.stripeReversalId,
            customer:through.customerRefundPence,reversed:through.supplierReductionPence,revisedTransfer:0});
    }
    if (through.cumulativeCustomerRefundPence!==p.refundAmountPence || history.length>100) throw conflict();
    const current=history[history.length-1];
    const sent=p.originalTransferId ? amount : revised;
    const reversed=history.reduce((n,r)=>n+r.reversed,0);
    if (sent-reversed!==refund.remainingSupplierPence) throw conflict();
    return {price,refund,receipts,reviewCost,history,sent,reversed,transferId:p.stripeTransferId,refundId:p.stripeRefundId,reversalId:p.stripeReversalId,scope:{
        ...(bank ? {finalDispute:bank} : {}),binding:b,operationId:last.id,createdAt:last.createdAt,chargeId:e.chargeId,feeId:e.balanceTransactionId,
        processing:e.processingFeePence,transferId:done.length ? p.stripeTransferId : p.originalTransferId,destination,releaseClaim,
        transferred:done.length ? sent : p.originalTransferId ? amount : 0,prior:history.slice(0,-1),
        revisedTransfer:current.revisedTransfer,returnToCustomer:current.customer,recoverFromTransfer:current.reversed,
    }};
}

async function completedRefundReview(db:Db,config:SandboxConfig,paymentId:string,stripe:import('stripe').default,adminDisplay=false,service?:number) {
    const snapshot=await completedRefundSnapshot(db,config,paymentId);
    const {price,refund,scope}=snapshot;
    // Without write authority the adapter can only inspect existing Stripe movements.
    const result=await reconcileSandboxRefund(stripe,scope);
    if (result.transferId!==snapshot.transferId || result.refundId!==snapshot.refundId || result.reversalId!==snapshot.reversalId ||
        fingerprint(await completedRefundSnapshot(db,config,paymentId))!==fingerprint(snapshot)) throw conflict();
    // One cumulative position per payment. Never multiply the retained cost
    // by the refunded fraction or add a second fee for an earlier receipt.
    const {reviewCost}=snapshot;
    const available=adminDisplay && !scope.finalDispute && snapshot.history.length<100 ? price.supplierPricePence-refund.serviceRefundPence : 0;
    if (service!==undefined && (!available || service>available)) throw conflict();
    const next=service===undefined ? null : customerChargeRefund({...price,currency:'GBP'},refund.serviceRefundPence,service);
    const receipts=snapshot.receipts;
    const costs=reviewedRecovery(scope.processing,result.processingCredit,receipts);
    const {retained,recovered}=costs;
    const bank=result.bank;
    const lost=bank?.status==='lost';
    const commission=lost ? 0 : refund.remainingCommissionPence;
    const charge=lost ? 0 : refund.remainingChargePence;
    const remainingPence=costs.remainingPence-(lost ? refund.remainingSupplierPence : 0)-(bank?.fees ?? 0);
    // Cross-check against cash movements independently of the allocation.
    const net=refund.remainingCustomerPence-(bank?.lost ?? 0)-retained-(bank?.fees ?? 0)
        -snapshot.sent+snapshot.reversed+recovered;
    if (net!==commission+charge+remainingPence) throw conflict();
    const snapshotId=fingerprint(snapshot);
    const reviewId=fingerprint({snapshotId,result,remainingPence});
    return {
        refundCostReview:reviewCost ? 'WHOLE_FEE' as const : 'EARLIER_TERMS' as const,
        recovery:adminDisplay && reviewCost ? {snapshotId,reviewId,remainingPence,receipts} : undefined,
        status:'CUSTOMER_CHARGE_REVIEW' as const,currency:'gbp' as const,sandbox:true as const,
        checkedAt:new Date().toISOString(),revisedTransferPence:0,heldPayment:false,refundableServicePence:available,
        bankOutcome:bank?.status,additionalRefund:true,wholeFeeOnRefund:next ? reviewCost || !next.remainingCustomerPence : undefined,
        executionReference:next && refundExecutionEnabled(config) ? followupReference(snapshot,next.serviceRefundPence) : null,
        refundRows:next ? [
            {label:'Previously refunded to customer',pence:refund.customerRefundPence},
            {label:'Additional service refund',pence:next.serviceRefundPence},
            {label:'Additional customer charge returned',pence:next.chargeRefundPence},
            {label:'Send to customer now',pence:next.customerRefundPence},
            {label:'Total refunded after this request',pence:next.cumulativeCustomerRefundPence},
            {label:'Additional commission credit',pence:next.commissionCreditPence},
            {label:'Reverse from existing supplier transfer',pence:next.supplierReductionPence},
            {label:'Supplier share after this request',pence:next.remainingSupplierPence},
        ] : null,
        customerRows:[
            {label:'Original service price',pence:price.supplierPricePence},
            {label:'Original customer service charge',pence:price.customerServiceChargePence},
            {label:'Original payment',pence:price.grossPence},
            {label:'Service amount refunded',pence:refund.serviceRefundPence},
            {label:'Customer service charge refunded',pence:refund.chargeRefundPence},
            ...(snapshot.history.length>1 ? snapshot.history.map((item,index)=>({
                label:'Refund '+(index+1)+' including service charge',pence:item.customer,
            })) : []),
            {label:'Total refunded',pence:refund.customerRefundPence},
            ...(bank ? [{label:'Amount credited in the bank dispute',pence:bank.lost}] : []),
            {label:'Remaining payment',pence:refund.remainingCustomerPence-(bank?.lost ?? 0)},
        ],
        supplierRows:[
            {label:'Original service price',pence:price.supplierPricePence},
            {label:'Service refunded',pence:-refund.serviceRefundPence},
            {label:'Original commission',pence:-price.platformFeePence},
            {label:'Commission credit',pence:refund.commissionCreditPence},
            ...(lost ? [
                {label:'Remaining service amount lost in bank dispute',pence:-(price.supplierPricePence-refund.serviceRefundPence)},
                {label:'Additional commission credit on bank loss',pence:refund.remainingCommissionPence},
            ] : []),
            {label:'Revised supplier share',pence:lost ? 0 : refund.remainingSupplierPence},
            {label:snapshot.history[0].revisedTransfer ? 'Revised share transferred to Stripe balance' : 'Transferred to Stripe balance',
                pence:-snapshot.sent},
            ...(snapshot.reversed ? [{label:'Verified transfer reversals',pence:snapshot.reversed}] : []),
            ...(reviewCost ? [
                ...(bank ? [{label:lost?'Retained dispute fee on loss':'Retained dispute fee on win',pence:-bank.fees || 0}] : []),
                {label:'Processing cost retained after credits, for review',pence:-retained || 0},
                {label:'Net external receipts',pence:recovered},
                {label:remainingPence>0 ? 'Excess recovery for review' : bank ? 'Supplier balance for review' : 'Remaining processing cost for review',pence:remainingPence},
            ] : [{label:'Remaining balance before retained cost review',pence:0}]),
        ],
        platformRows:[
            {label:'Customer refund including service charge',pence:refund.customerRefundPence},
            {label:'Service charge returned within refund',pence:refund.chargeRefundPence},
            ...(bank ? [
                {label:'Principal lost in bank dispute',pence:-bank.lost || 0},
                {label:'Retained dispute fee',pence:-bank.fees || 0},
            ] : []),
            {label:'Customer service charge retained',pence:charge},
            {label:'Commission retained',pence:commission},
            {label:'Original processing cost',pence:-scope.processing || 0},
            {label:'Verified processing credit',pence:result.processingCredit},
            {label:'Net processing cost for review',pence:-retained || 0},
            {label:'Platform share before recovery and other costs',pence:charge+commission-retained-(bank?.fees ?? 0)-(lost ? refund.remainingSupplierPence : 0)},
            ...(reviewCost ? [
                {label:'Net external receipts',pence:recovered},
                {label:'Booking total including external receipts before other costs',pence:net},
            ] : []),
        ],
    };
}

export async function verifiedCustomerRefundRows(db:Db,config:SandboxConfig,paymentId:string,stripe:import('stripe').default) {
    return (await completedRefundReview(db,config,paymentId,stripe)).customerRows;
}

export async function confirmedSandboxRefundReplay(db:Db,config:SandboxConfig,paymentId:string,
    transferId:string,stripe:import('stripe').default) {
    if (!customerCheckoutTest(config)) return false;
    try {
        const c=await context(db,paymentId);
        if (!hasCustomerCharge(c.quotation?.details) || !c.payment.refundedAt ||
            c.payment.settlementTransferId!==transferId) return false;
        await completedRefundReview(db,config,paymentId,stripe);
        return true;
    } catch { return false; }
}

// The receipt ledger changes only external recovery. It cannot change a refund
// amount or invalidate an already approved retry while Stripe is settling.
type CompletedSnapshot=Awaited<ReturnType<typeof completedRefundSnapshot>>;
function followupReference(snapshot:CompletedSnapshot,service:number) {
    const {receipts:ignored,...payment}=snapshot;
    return 'qa-refund-v1:'+service+':'+fingerprint({kind:'additional',payment,service});
}

async function executeFollowup(db:PrismaService,config:SandboxConfig,stripe:import('stripe').default,
    jobId:string,paymentId:string,adminId:string,reference:string,service:number,reconcileOnly:boolean,
    approveTransferPence:unknown,permitted:()=>boolean) {
    const before=await context(db,paymentId);
    const scoped=async(tx:Db)=>{
        await lockPayment(tx,before);
        const actor=await tx.user.findUnique({where:{id:adminId},select:{role:true,deletedAt:true,lockoutUntil:true}});
        if (!permitted() || !actor || actor.role!=='ADMIN' || actor.deletedAt ||
            (actor.lockoutUntil && actor.lockoutUntil.getTime()>Date.now())) throw conflict();
        const snapshot=await completedRefundSnapshot(tx,config,paymentId,true);
        if (snapshot.scope.binding.jobId!==jobId || !snapshot.transferId || snapshot.history.length>=100 ||
            service>snapshot.price.supplierPricePence-snapshot.refund.serviceRefundPence ||
            followupReference(snapshot,service)!==reference) throw conflict();
        const next=customerChargeRefund({...snapshot.price,currency:'GBP'},snapshot.refund.serviceRefundPence,service);
        const outcome=next.remainingCustomerPence?'PARTIAL_REFUND':'REFUND';
        const pendingRows=await tx.$queryRaw<Followup[]>(Prisma.sql`
            SELECT * FROM service_followup_refunds WHERE "paymentId"=${paymentId} AND status<>'SUCCEEDED' FOR UPDATE`);
        const op=selectPendingRefundOperation(pendingRows,jobId);
        if (op && (op.jobId!==jobId || op.approval!==reference || op.externalReference!==reference ||
            op.priorPence!==snapshot.refund.customerRefundPence || op.servicePence!==service ||
            op.previousReversal!==snapshot.reversalId || op.outcome!==outcome)) throw conflict();
        return {snapshot,next,outcome,op};
    };
    const {snapshot,next,op}=await db.$transaction(async tx=>{
        const state=await scoped(tx);
        if (state.op) {
            const [attempt]=await tx.$queryRaw<{attemptCount:number}[]>(Prisma.sql`UPDATE service_followup_refunds SET "attemptCount"="attemptCount"+1,
                "updatedAt"=CURRENT_TIMESTAMP WHERE id=${state.op.id} RETURNING "attemptCount"`);
            if (!attempt) throw conflict();
            return {...state,op:{...state.op,attemptCount:attempt.attemptCount}};
        }
        if (reconcileOnly || approveTransferPence!==0) throw conflict();
        const note='Additional sandbox refund '+refundMoney(state.next.customerRefundPence)+
            ' including '+refundMoney(state.next.chargeRefundPence)+' of the customer charge. Reverse '+
            refundMoney(state.next.supplierReductionPence)+' from the existing transfer. No new supplier payment.';
        const [op]=await tx.$queryRaw<Followup[]>(Prisma.sql`
            INSERT INTO service_followup_refunds (id,"jobId","paymentId","adminId","priorPence","previousReversal",
                "servicePence",outcome,status,approval,"externalReference",note)
            VALUES (${randomUUID()},${jobId},${paymentId},${adminId},${state.snapshot.refund.customerRefundPence},
                ${state.snapshot.reversalId},${service},${state.outcome},'STARTED',${reference},${reference},${note}) RETURNING *`);
        return {...state,op};
    });
    const approvalBinding=captureFollowupApproval(op);
    const recheck=async(tx:Db)=>{
        assertFollowupApproval(approvalBinding,(await scoped(tx)).op);
    };
    try {
        const result=await reconcileSandboxRefund(stripe,{
            ...snapshot.scope,operationId:op.id,createdAt:op.createdAt,prior:snapshot.history,
            transferId:snapshot.transferId,transferred:snapshot.sent,revisedTransfer:0,
            returnToCustomer:next.customerRefundPence,recoverFromTransfer:next.supplierReductionPence,
        },reconcileOnly ? undefined : ()=>db.$transaction(recheck));
        await db.$transaction(async tx=>{
            await recheck(tx);
            const full=!next.remainingCustomerPence;
            await tx.servicePayment.update({where:{id:paymentId},data:{
                status:full?'REFUNDED':'RELEASED',refundAmountPence:next.cumulativeCustomerRefundPence,
                stripeRefundId:result.refundId,stripeReversalId:result.reversalId,stripeRefundStatus:'succeeded',refundedAt:new Date(),
            }});
            if (full) {
                await tx.serviceJob.update({where:{id:jobId},data:{status:'CANCELLED',cancelledAt:new Date()}});
                await tx.marketplaceBookingEvent.create({data:{jobId,actorUserId:adminId,action:'CANCELLED'}});
            }
            const note='Additional sandbox refund confirmed for '+refundMoney(next.customerRefundPence)+
                '. Total refunded '+refundMoney(next.cumulativeCustomerRefundPence)+'. Additional commission credit '+
                refundMoney(next.commissionCreditPence)+'. Verified transfer reversal '+refundMoney(next.supplierReductionPence)+'.'+
                (reconcileOnly?' Closed using existing Stripe records.':'');
            await tx.$executeRaw(Prisma.sql`INSERT INTO service_case_entries (id,scope,"entityId","submittedById",kind,label,note)
                VALUES (${'sandbox-refund-'+op.id},'DISPUTE',${jobId},${adminId},'RESOLUTION','Additional sandbox refund confirmed',${note})`);
            await tx.$executeRaw(Prisma.sql`UPDATE service_followup_refunds SET status='SUCCEEDED',
                "externalReference"=${result.refundId},note=note || ' ' || ${note},error=NULL,
                "completedAt"=CURRENT_TIMESTAMP,"updatedAt"=CURRENT_TIMESTAMP WHERE id=${op.id}`);
            // Reject any local chain that would not reproduce the verified movements.
            await completedRefundSnapshot(tx,config,paymentId);
        });
        return {status:'SUCCEEDED' as const,customerRefundPence:next.customerRefundPence,releasedPence:0};
    } catch (error) {
        const guidance=error instanceof RefundReview ? error.guidance : 'Check Stripe and resume this same sandbox operation.';
        await db.$executeRaw(followupRefundFailureUpdate(approvalBinding,op.attemptCount,guidance));
        throw new ConflictException('Check the payment history and resume the existing additional refund.');
    }
}
