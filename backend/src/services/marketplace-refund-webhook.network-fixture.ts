import Stripe from 'stripe';
import { Prisma } from '@prisma/client';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { PaymentsService } from '../payments/payments.service';
import { ServicesService } from './services.service';
import { PrismaService } from '../prisma/prisma.service';

/** Opt-in real sandbox refund recovery. Identity, booking and paid-state setup are fixtures. */
export async function verifyRefundWebhookRecovery(db: PrismaService, f: any, customer: string, mode: 'full' | 'partial') {
    const key = process.env.TRADE_STRIPE_TEST_KEY || '', account = process.env.TRADE_STRIPE_TEST_ACCOUNT;
    const provider = process.env.TRADE_STRIPE_TEST_PROVIDER, cli = process.env.TRADE_STRIPE_CLI;
    if (process.env.TRADE_STRIPE_NETWORK_TEST !== '1' || !key.startsWith('sk_test_') || !account || !provider || !cli
        || !process.env.DATABASE_URL?.includes('@127.0.0.1:5432/carmazium_damage_qa')) throw new Error('Explicit isolated sandbox configuration required');
    const stripe = new Stripe(key);
    if ((await stripe.balance.retrieve()).livemode !== false || (await stripe.accounts.retrieve()).id !== account) throw new Error('Sandbox identity mismatch');
    const destination = await stripe.accounts.retrieve(provider);
    if (!destination.payouts_enabled || destination.capabilities?.transfers !== 'active') throw new Error('Existing sandbox provider not ready');
    const job = await db.serviceJob.findUniqueOrThrow({ where: { id: f.b.jobId } });
    const payment = await db.servicePayment.create({ data: { jobId: job.id, customerId: customer,
        contractorId: job.contractorId!, grossPence: 5000, platformFeeRate: new Prisma.Decimal('0.09'),
        platformFeePence: 450, contractorPence: 4550, status: 'PENDING' } });
    const intent = await stripe.paymentIntents.create({ amount: 5000, currency: 'gbp', payment_method: 'pm_card_visa',
        payment_method_types: ['card'], confirm: true, description: 'CarMazium isolated refund webhook recovery; no real service',
        metadata: { serviceJobId: job.id, servicePaymentId: payment.id } }, { idempotencyKey: 'sandbox-webhook-refund-fixture-' + payment.id });
    expect(intent).toMatchObject({ status: 'succeeded', livemode: false, amount_received: 5000 });
    const services = new ServicesService(db, { create: async () => ({}) } as any,
        { sendBrandedEmail: async () => ({}) } as any, { getStripeClient: async () => stripe } as any, { get: () => 'false' } as any);
    await services.markPaid(job.id, payment.id, intent.id);
    await services.openDispute(customer, job.id, 'Synthetic refund webhook recovery');
    const quoteBefore = await db.marketplaceQuotationSnapshot.findUniqueOrThrow({ where: { id: f.q.id } });
    let webhook: PaymentsService | undefined, captured: { raw: Buffer; signature: string; eventId: string } | undefined;
    let allowDelivery!: () => void;
    const deliveryGate = new Promise<void>(resolve => { allowDelivery = resolve; });
    const statuses: number[] = [];
    const server = createServer(async (req, res) => {
        if (req.method !== 'POST' || req.url !== '/webhook') { res.writeHead(404).end(); return; }
        const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(Buffer.from(chunk));
        const raw = Buffer.concat(chunks), signature = String(req.headers['stripe-signature'] || '');
        let event: any; try { event = JSON.parse(raw.toString()); } catch { res.writeHead(400).end(); return; }
        if (event.data?.object?.metadata?.servicePaymentId !== payment.id) { res.writeHead(200).end(); return; }
        await deliveryGate; // Deterministic lost-response ordering, not a simulated Stripe event.
        try {
            if (!webhook) throw new Error('Listener not ready');
            await webhook.handleWebhook(raw, signature);
            captured ??= { raw, signature, eventId: event.id }; statuses.push(200); res.writeHead(200).end();
        } catch { statuses.push(400); res.writeHead(400).end(); }
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const endpoint = 'http://127.0.0.1:' + (server.address() as any).port + '/webhook';
    const listener = spawn(cli, ['listen', '--events', 'refund.created,refund.updated', '--forward-to', endpoint],
        { env: { ...process.env, STRIPE_API_KEY: key, STRIPE_NO_AUTO_UPDATE: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    const actualCreate = stripe.refunds.create.bind(stripe.refunds);
    let refundId: string | undefined;
    try {
        const secret = await new Promise<string>((resolve, reject) => {
            let output = '';
            const timer = setTimeout(() => reject(new Error('Sandbox forwarder readiness timeout')), 30000);
            const read = (chunk: Buffer) => { output = (output + chunk.toString()).slice(-8000); const value = output.match(/whsec_[A-Za-z0-9]+/)?.[0]; if (value) { clearTimeout(timer); resolve(value); } };
            listener.stdout.on('data', read); listener.stderr.on('data', read);
            listener.once('error', () => { clearTimeout(timer); reject(new Error('Sandbox forwarder failed')); });
            listener.once('exit', () => { clearTimeout(timer); reject(new Error('Sandbox forwarder stopped')); });
        });
        const flags = { get: (name: string) => name === 'STRIPE_SECRET_KEY' ? key : name === 'STRIPE_WEBHOOK_SECRET' ? secret : undefined } as any;
        webhook = new PaymentsService(db, flags, {} as any, {} as any, {} as any,
            { get: (type: any) => type.name === 'WarrantiesService' ? { handleStripeEvent: async () => ({}) } : services } as any);
        const create = jest.spyOn(stripe.refunds, 'create').mockImplementationOnce(async (args?: any, options?: any) => {
            const result = await actualCreate(args, options); refundId = result.id;
            throw new Error('Deliberately lost successful refund response');
        });
        const amount = mode === 'full' ? 5000 : 2000;
        const dto = { outcome: mode === 'full' ? 'REFUND' : 'PARTIAL_REFUND', refundAmountPence: amount, note: 'Synthetic webhook recovery' } as any;
        await expect(services.adminResolveDispute('synthetic-admin-service-test', job.id, dto)).rejects.toThrow('Deliberately lost');
        expect(await db.servicePayment.findUniqueOrThrow({ where: { id: payment.id } })).toMatchObject({
            status: 'PAID', stripeRefundId: null, stripeTransferId: 'claim:refund:' + payment.id, refundAmountPence: amount });
        allowDelivery();
        const deadline = Date.now() + 30000;
        while (!captured && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 200));
        if (!captured) throw new Error('Signed refund HTTP webhook not received');
        const after = await db.servicePayment.findUniqueOrThrow({ where: { id: payment.id } });
        expect(after).toMatchObject({ status: mode === 'full' ? 'REFUNDED' : 'RELEASED', stripeRefundId: refundId,
            stripeRefundStatus: 'succeeded', refundAmountPence: amount, grossPence: 5000,
            platformFeePence: mode === 'full' ? 0 : 270, contractorPence: mode === 'full' ? 0 : 2730 });
        const canonicalRefund = await stripe.refunds.retrieve(refundId!);
        expect(canonicalRefund).toMatchObject({ amount, status: 'succeeded', payment_intent: intent.id });
        const event = await stripe.events.retrieve(captured.eventId);
        expect(event.livemode).toBe(false); expect(event.type).toMatch(/^refund\.(created|updated)$/);
        expect((event.data.object as any).id).toBe(refundId);
        const post = (raw: Buffer) => fetch(endpoint, { method: 'POST', headers: { 'stripe-signature': captured!.signature, 'Content-Type': 'application/json' }, body: Uint8Array.from(raw).buffer });
        expect((await post(captured.raw)).status).toBe(200);
        expect((await post(Buffer.concat([captured.raw, Buffer.from(' ')]))).status).toBe(400);
        await expect(services.adminResolveDispute('synthetic-admin-service-test', job.id, dto)).rejects.toThrow();
        expect(await db.servicePayment.findUniqueOrThrow({ where: { id: payment.id } })).toEqual(after);
        expect(create).toHaveBeenCalledTimes(1);
        expect((await stripe.refunds.list({ payment_intent: intent.id, limit: 10 })).data).toHaveLength(1);
        const chargeId = typeof intent.latest_charge === 'string' ? intent.latest_charge : intent.latest_charge!.id;
        const charge = await stripe.charges.retrieve(chargeId); expect(charge.amount_refunded).toBe(amount);
        const transfers = await stripe.transfers.list({ transfer_group: 'service-job-' + job.id, limit: 10 });
        expect(transfers.data).toHaveLength(mode === 'full' ? 0 : 1);
        if (mode === 'partial') expect(transfers.data[0]).toMatchObject({ id: after.stripeTransferId, amount: 2730, destination: provider, source_transaction: chargeId });
        expect(await db.marketplaceQuotationSnapshot.findUniqueOrThrow({ where: { id: f.q.id } })).toEqual(quoteBefore);
        expect(await db.serviceJob.findUniqueOrThrow({ where: { id: job.id } })).toMatchObject({
            status: mode === 'full' ? 'CANCELLED' : 'RELEASED', agreedAmountPence: 5000, platformFeePence: 450, contractorAmountPence: 4550 });
        const evidence = { verifiedAt: new Date().toISOString(), mode, sandboxAccount: account, jobId: job.id, paymentId: payment.id,
            paymentIntentId: intent.id, chargeId, refundId, eventId: captured.eventId, transferId: mode === 'partial' ? after.stripeTransferId : null,
            scope: 'Real sandbox refund, canonical API reads and signed HTTP delivery into PaymentsService; synthetic local identities, eligibility, routes, paid-state setup and admin service invocation; deliberate response loss and delivery ordering',
            initialClaimRetained: true, signedHttpRecoveredSettlement: true, duplicateHttpUnchanged: true, tamperedHttpRejected: true,
            refundCreateCalls: 1, canonicalRefundCount: 1, transferCount: transfers.data.length, refundPence: amount,
            originalQuoteAndAgreedPriceUnchanged: true, paymentStatus: after.status, httpStatuses: statuses,
            notVerified: ['authenticated admin browser', 'natural network outage', 'chargebacks', 'bank payout', 'commercial terms'], productionWrites: 0 };
        if (process.env.TRADE_STRIPE_EVIDENCE_PATH) writeFileSync(process.env.TRADE_STRIPE_EVIDENCE_PATH.replace(/[^/\\]+$/, 'sandbox-refund-webhook-' + mode + '.json'), JSON.stringify(evidence, null, 2) + '\n');
    } finally {
        allowDelivery(); listener.kill(); await new Promise<void>(resolve => server.close(() => resolve()));
        jest.restoreAllMocks();
    }
}
