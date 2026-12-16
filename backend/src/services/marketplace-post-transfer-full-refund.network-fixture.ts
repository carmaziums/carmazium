import Stripe from 'stripe';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { PaymentsService } from '../payments/payments.service';
import { ServicesService } from './services.service';
import { PrismaService } from '../prisma/prisma.service';

/** Explicit sandbox only. Real API events are retrieved, then locally signed for loopback HTTP. */
export async function verifyPostTransferFullRefund(db: PrismaService, fixture: any, customer: string) {
    const key = process.env.TRADE_STRIPE_TEST_KEY || '';
    const account = process.env.TRADE_STRIPE_TEST_ACCOUNT;
    const provider = process.env.TRADE_STRIPE_TEST_PROVIDER;
    const url = new URL(process.env.DATABASE_URL || '');
    if (process.env.TRADE_POST_TRANSFER_FULL_REFUND_NETWORK_TEST !== '1' || process.env.TRADE_STRIPE_NETWORK_TEST !== '1'
        || !key.startsWith('sk_test_') || account !== 'acct_1RbThB2ffgrHICc5' || provider !== 'acct_1UiMeIGUkXaDdHT0'
        || url.hostname !== '127.0.0.1' || url.port !== '5432' || url.pathname !== '/carmazium_damage_qa_full_refund_20261205'
        || !process.env.TRADE_STRIPE_EVIDENCE_PATH) throw new Error('Exact isolated sandbox and owned database configuration required');
    const evidencePath = join(dirname(process.env.TRADE_STRIPE_EVIDENCE_PATH), 'sandbox-post-transfer-full-refund.json');
    if (existsSync(evidencePath)) throw new Error('Existing recovery ledger must be reviewed before another money simulation');
    const stripe = new Stripe(key, { timeout: 15000, maxNetworkRetries: 0 });
    const guard = async () => {
        if ((await stripe.accounts.retrieve()).id !== account || (await stripe.balance.retrieve()).livemode !== false)
            throw new Error('Sandbox identity mismatch');
    };
    await guard();
    // A fresh process must never repeat this approved dated scenario.
    const prior = await stripe.paymentIntents.list({ limit: 100, created: { gte: Date.parse('2026-12-05T00:00:00Z') / 1000 } });
    if (prior.has_more || prior.data.some(item => item.metadata.qaPurpose === '20261205-full-refund'))
        throw new Error('Existing or ambiguous dated full-refund run; reconcile its objects first');
    const destination = await stripe.accounts.retrieve(provider);
    if (!destination.payouts_enabled || destination.capabilities?.transfers !== 'active') throw new Error('Existing synthetic provider not ready');
    const run = randomUUID(), started = Math.floor(Date.now() / 1000) - 5;
    const job = await db.serviceJob.findUniqueOrThrow({ where: { id: fixture.b.jobId } });
    const customerRow = await db.user.findUniqueOrThrow({ where: { id: customer } });
    if (!customerRow.email?.endsWith('@invalid.example')) throw new Error('Synthetic local customer required');
    const payment = await db.servicePayment.create({ data: { jobId: job.id, customerId: customer,
        contractorId: job.contractorId!, grossPence: 5000, platformFeeRate: new Prisma.Decimal('0.09'),
        platformFeePence: 450, contractorPence: 4550, status: 'PENDING' } });
    const ledger: any = { checkedAt: new Date().toISOString(), qaRun: run, sandboxIdentityVerified: true, existingSyntheticProviderVerified: true,
        livemode: false, jobId: job.id, paymentId: payment.id, database: url.pathname.slice(1), stage: 'prepared',
        scope: 'Real sandbox charge, source-linked transfer, reversal/refund APIs and canonical events; events locally signed for loopback PaymentsService HTTP. Synthetic local booking and admin invocation.',
        httpSignatureSource: 'locally generated fixture', stripeOriginWebhookDelivery: false, productionWrites: 0,
        notVerified: ['authenticated admin browser', 'real bank payout', 'bank chargeback adjudication', 'live fees or VAT', 'natural network outage'],
        cleanup: { complete: false, localDatabase: 'owned disposable clone; removal recorded separately' } };
    const record = (patch: Record<string, unknown>) => { Object.assign(ledger, patch); writeFileSync(evidencePath, JSON.stringify(ledger, null, 2) + '\n'); };
    record({});
    const originalCreateTransfer = stripe.transfers.create.bind(stripe.transfers);
    const originalCreateReversal = stripe.transfers.createReversal.bind(stripe.transfers);
    const originalCreateRefund = stripe.refunds.create.bind(stripe.refunds);
    const createTransfer = jest.spyOn(stripe.transfers, 'create').mockImplementation(async (args: any, options: any) => {
        await guard(); const result = await originalCreateTransfer(args, options);
        if (result.livemode !== false) throw new Error('Unexpected transfer mode');
        record({ transferId: result.id }); return result;
    });
    const createRefund = jest.spyOn(stripe.refunds, 'create').mockImplementation(async (...args: any[]) => {
        await guard(); const result = await (originalCreateRefund as any)(...args);
        record({ refundId: result.id }); return result;
    });
    let loseReversalResponse = true;
    const createReversal = jest.spyOn(stripe.transfers, 'createReversal').mockImplementation(async (...args: any[]) => {
        await guard(); const result = await (originalCreateReversal as any)(...args);
        record({ reversalId: result.id });
        if (loseReversalResponse) { loseReversalResponse = false; throw new Error('Deliberately lost successful reversal response'); }
        return result;
    });
    let intent: Stripe.PaymentIntent | undefined, server: ReturnType<typeof createServer> | undefined;
    const secret = randomUUID(), httpResults: any[] = [];
    try {
        record({ stage: 'creating-payment', paymentIdempotencyKey: 'cm-20261205-full-refund-' + run });
        await guard();
        intent = await stripe.paymentIntents.create({ amount: 5000, currency: 'gbp', payment_method: 'pm_card_visa',
            payment_method_types: ['card'], confirm: true, description: 'CarMazium TEST ONLY post-transfer full refund ' + run,
            metadata: { qaPurpose: '20261205-full-refund', qaRun: run, serviceJobId: job.id, servicePaymentId: payment.id } },
            { idempotencyKey: 'cm-20261205-full-refund-' + run });
        expect(intent).toMatchObject({ status: 'succeeded', livemode: false, amount_received: 5000, currency: 'gbp' });
        const chargeId = typeof intent.latest_charge === 'string' ? intent.latest_charge : intent.latest_charge!.id;
        record({ stage: 'payment-created', paymentIntentId: intent.id, chargeId });
        const services = new ServicesService(db, { create: async () => ({}) } as any,
            { sendBrandedEmail: async () => ({}) } as any, { getStripeClient: async () => stripe } as any, { get: () => 'false' } as any);
        const notify = jest.spyOn(services as any, 'notifyAdmins').mockResolvedValue(undefined);
        const flags = { get: (name: string) => name === 'STRIPE_SECRET_KEY' ? key : name === 'STRIPE_WEBHOOK_SECRET' ? secret : undefined } as any;
        const webhook = new PaymentsService(db, flags, {} as any, {} as any, {} as any,
            { get: (type: any) => type.name === 'ServicesService' ? services : { handleStripeEvent: async () => ({}) } } as any);
        server = createServer(async (req, res) => {
            if (req.method !== 'POST' || req.url !== '/webhook') { res.writeHead(404).end(); return; }
            const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(Buffer.from(chunk));
            const raw = Buffer.concat(chunks), signature = String(req.headers['stripe-signature'] || '');
            try {
                const event = stripe.webhooks.constructEvent(raw, signature, secret);
                const object: any = event.data.object;
                if (event.livemode || object.metadata?.servicePaymentId !== payment.id || object.metadata?.serviceJobId !== job.id) {
                    res.writeHead(400).end(); return;
                }
                await webhook.handleWebhook(raw, signature); res.writeHead(200).end();
            } catch { res.writeHead(400).end(); }
        });
        await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', resolve));
        const endpoint = 'http://127.0.0.1:' + (server.address() as any).port + '/webhook';
        const eventFor = async (type: Stripe.Event.Type, id: string) => {
            const deadline = Date.now() + 60000;
            while (Date.now() < deadline) {
                const events = await stripe.events.list({ type, limit: 100, created: { gte: started } });
                const event = events.data.find(item => (item.data.object as any).id === id);
                if (event) {
                    const canonical = await stripe.events.retrieve(event.id);
                    expect(canonical.livemode).toBe(false);
                    expect((canonical.data.object as any).id).toBe(id);
                    return canonical;
                }
                await new Promise(resolve => setTimeout(resolve, 500));
            }
            throw new Error('Canonical sandbox event unavailable: ' + type);
        };
        const post = async (event: Stripe.Event, tamper = false) => {
            const payload = JSON.stringify(event), signature = stripe.webhooks.generateTestHeaderString({ payload, secret });
            const response = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': signature },
                body: tamper ? payload + ' ' : payload });
            httpResults.push({ eventId: event.id, type: event.type, tampered: tamper, status: response.status });
            return response.status;
        };
        await services.markPaid(job.id, payment.id, intent.id);
        const quoteBefore = await db.marketplaceQuotationSnapshot.findUniqueOrThrow({ where: { id: fixture.q.id } });
        await services.openDispute(customer, job.id, 'Synthetic initial release for refund recovery');
        record({ stage: 'releasing-original-transfer' });
        const released = await services.adminResolveDispute('synthetic-admin-service-test', job.id, { outcome: 'RELEASE' });
        const transferId = released.transferId!;
        const originalTransfer = await stripe.transfers.retrieve(transferId);
        expect(originalTransfer).toMatchObject({ livemode: false, amount: 4550, currency: 'gbp', destination: provider, source_transaction: chargeId, amount_reversed: 0 });
        expect(createTransfer).toHaveBeenCalledTimes(1);
        await services.openDispute(customer, job.id, 'Synthetic post-transfer full refund');
        const dto = { outcome: 'REFUND', refundAmountPence: 5000, note: 'Synthetic response-loss recovery' } as const;
        record({ stage: 'reversing-with-lost-response' });
        await expect(services.adminResolveDispute('synthetic-admin-service-test', job.id, dto)).rejects.toThrow('Deliberately lost successful reversal response');
        expect(await db.servicePayment.findUniqueOrThrow({ where: { id: payment.id } })).toMatchObject({
            stripeTransferId: 'claim:refund:' + payment.id, originalTransferId: transferId, stripeReversalId: null, stripeRefundId: null, refundAmountPence: 5000 });
        expect(createRefund).not.toHaveBeenCalled();
        const reversalEvent = await eventFor('transfer.reversed', transferId);
        record({ stage: 'recovering-via-canonical-reversal-event', reversalEventId: reversalEvent.id });
        expect(await post(reversalEvent)).toBe(200);
        const state = async () => ({ payment: await db.servicePayment.findUniqueOrThrow({ where: { id: payment.id } }),
            job: await db.serviceJob.findUniqueOrThrow({ where: { id: job.id } }) });
        const final = await state();
        expect(final.payment).toMatchObject({ status: 'REFUNDED', stripeTransferId: transferId, originalTransferId: transferId,
            stripeReversalId: ledger.reversalId, stripeRefundId: ledger.refundId, stripeRefundStatus: 'succeeded', refundAmountPence: 5000,
            grossPence: 5000, platformFeePence: 0, contractorPence: 0 });
        expect(final.job).toMatchObject({ status: 'CANCELLED', agreedAmountPence: 5000, platformFeePence: 450, contractorAmountPence: 4550 });
        const refund = await stripe.refunds.retrieve(final.payment.stripeRefundId!);
        expect(refund).toMatchObject({ amount: 5000, currency: 'gbp', status: 'succeeded', payment_intent: intent.id });
        const settledTransfer = await stripe.transfers.retrieve(transferId);
        expect(settledTransfer).toMatchObject({ amount: 4550, amount_reversed: 4550, reversed: true, source_transaction: chargeId, destination: provider });
        expect(settledTransfer.reversals.data).toHaveLength(1);
        expect(settledTransfer.reversals.data[0].id).toBe(ledger.reversalId);
        const refundEvent = await eventFor('refund.created', refund.id), notificationsBeforeReplay = notify.mock.calls.length;
        record({ stage: 'replaying-after-finalization', refundEventId: refundEvent.id });
        expect(await post(reversalEvent)).toBe(200); expect(await post(reversalEvent)).toBe(200);
        expect(await post(refundEvent)).toBe(200); expect(await post(reversalEvent, true)).toBe(400);
        expect(await state()).toEqual(final); expect(notify.mock.calls.length).toBe(notificationsBeforeReplay);
        await expect(services.adminResolveDispute('synthetic-admin-service-test', job.id, dto)).rejects.toThrow();
        expect(await state()).toEqual(final);
        expect(createReversal).toHaveBeenCalledTimes(1); expect(createRefund).toHaveBeenCalledTimes(1); expect(createTransfer).toHaveBeenCalledTimes(1);
        expect((await stripe.refunds.list({ payment_intent: intent.id, limit: 10 })).data).toHaveLength(1);
        expect((await stripe.transfers.list({ transfer_group: 'service-job-' + job.id, limit: 10 })).data).toHaveLength(1);
        expect(await db.marketplaceQuotationSnapshot.findUniqueOrThrow({ where: { id: fixture.q.id } })).toEqual(quoteBefore);
        record({ stage: 'accepted-before-cleanup', acceptancePassed: true, lostReversalResponseRecovered: true, lateDuplicateReversalUnchanged: true,
            noRepeatedAdminAlert: true, refundCountBeforeCleanup: 1, transferCountBeforeCleanup: 1, reversalCountBeforeCleanup: 1,
            refundPenceBeforeCleanup: 5000, providerPenceBeforeCleanup: 0, platformPenceBeforeCleanup: 0,
            quoteAndAgreementUnchanged: true, httpResults });
        const charge = await stripe.charges.retrieve(chargeId);
        expect(charge).toMatchObject({ amount: 5000, amount_refunded: 5000, refunded: true, livemode: false });
        record({ cleanup: { complete: true, reversalRemainders: [], refundRemainder: null,
            totalCustomerRefundPence: 5000, providerTransferRemainingPence: 0, stripeHistoriesRetained: true,
            localDatabase: 'owned disposable clone; removal recorded separately' } });
    } catch {
        record({ acceptancePassed: false, failureStage: ledger.stage });
        throw new Error('Sandbox post-transfer recovery failed during ' + ledger.stage + '; inspect the sanitized owned-object ledger.');
    } finally {
        if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
        createTransfer.mockRestore(); createReversal.mockRestore(); createRefund.mockRestore();
        // A full refund is its own cleanup. Never create fallback money operations after an ambiguous failure.
        if (!ledger.acceptancePassed) record({ cleanup: { ...ledger.cleanup, complete: false, requiresOwnedObjectReconciliation: true } });
    }
}
