import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import Stripe from 'stripe';
import { Test } from '@nestjs/testing';
import { raw } from 'express';
import { PrismaService } from '../prisma/prisma.service';
import { ServicesService } from './services.service';
import { PaymentsService } from '../payments/payments.service';
import { PaymentsController } from '../payments/payments.controller';
import { SessionAuthGuard } from '../auth/guards/session-auth.guard';

// Explicit external opt-in; ordinary CI never creates Stripe objects.
const network = process.env.TRADE_BANK_DISPUTE_NETWORK_TEST === '1' ? describe : describe.skip;
network('Existing Stripe sandbox bank-dispute API and locally signed HTTP acceptance', () => {
    let db: PrismaService, stripe: Stripe, app: any, secret = randomUUID(), base = '';
    const owned = new Set<string>(), received: any[] = [], evidence: any[] = [];
    const marker = randomUUID();
    const waitUntil = async (check: () => Promise<boolean>, label: string, ms = 90000) => {
        const until = Date.now() + ms;
        while (Date.now() < until) { if (await check()) return; await new Promise(r => setTimeout(r, 500)); }
        throw Error('Timed out: ' + label);
    };
    beforeAll(async () => {
        const url = new URL(process.env.DATABASE_URL || '');
        if (url.hostname !== '127.0.0.1' || url.port !== '5432' || url.pathname !== '/carmazium_damage_qa') throw Error('Disposable QA database only');
        const key = process.env.STRIPE_SECRET_KEY || '';
        if (!key.startsWith(['sk', 'test', ''].join('_'))) throw Error('Existing sandbox test key required');
        stripe = new Stripe(key, { apiVersion: '2026-02-25.clover', timeout: 15000, maxNetworkRetries: 0 });
        if ((await stripe.accounts.retrieve()).id !== 'acct_1RbThB2ffgrHICc5' || (await stripe.balance.retrieve()).livemode) throw Error('Sandbox identity guard');
        db = new PrismaService();
        let services: ServicesService;
        const payments = new PaymentsService(db, { get: (k: string) => k === 'STRIPE_SECRET_KEY' ? key : k === 'STRIPE_WEBHOOK_SECRET' ? secret : undefined } as any,
            {} as any, {} as any, {} as any, { get: (type: any) => type.name === 'ServicesService' ? services : { handleStripeEvent: async () => undefined } } as any);
        services = new ServicesService(db, {} as any, {} as any, payments, {} as any);
        jest.spyOn(services as any, 'notifyAdmins').mockResolvedValue(undefined);
        const module = await Test.createTestingModule({ controllers: [PaymentsController], providers: [{ provide: PaymentsService, useValue: payments }] })
            .overrideGuard(SessionAuthGuard).useValue({ canActivate: () => false }).compile();
        app = module.createNestApplication({ logger: false, bodyParser: false });
        app.use('/payments/webhook', raw({ type: 'application/json' }), (req: any, res: any, next: any) => {
            req.rawBody = req.body;
            let event: any;
            try { event = stripe.webhooks.constructEvent(req.rawBody, req.headers['stripe-signature'], secret); }
            catch { return next(); } // The actual controller must reject the invalid signature.
            if (event.livemode || !owned.has(event.data.object.payment_intent)) return res.status(200).json({ ignored: true });
            const record = { id: event.id, type: event.type, disputeId: event.data.object.id, payload: Buffer.from(req.rawBody), signature: req.headers['stripe-signature'], status: 0 };
            received.push(record);
            res.on('finish', () => { record.status = res.statusCode; });
            next();
        });
        await app.listen(0, '127.0.0.1');
        base = await app.getUrl();
    }, 60000);
    afterAll(async () => {
        await app?.close(); await db?.$disconnect();
    });
    it.each(['won', 'lost'] as const)('reconciles a real sandbox %s dispute and locally signed duplicate HTTP delivery', async outcome => {
        const emails = ['c', 'p'].map(r => 'bank-network-' + r + '-' + outcome + '-' + marker + '@invalid.example');
        let fixture: any, intent: Stripe.PaymentIntent | undefined;
        try {
            intent = await stripe.paymentIntents.create({ amount: 100, currency: 'gbp', payment_method: 'pm_card_createDispute',
                automatic_payment_methods: { enabled: true, allow_redirects: 'never' },
                description: 'CarMazium isolated bank-dispute acceptance ' + marker,
                metadata: { qaPurpose: 'bank-dispute-reconciliation', qaRun: marker, expectedOutcome: outcome } },
                { idempotencyKey: 'cm-bank-' + marker + '-' + outcome });
            if (intent.livemode) throw Error('Live payment refused');
            fixture = await db.$transaction(async tx => {
                const c = await tx.user.create({ data: { email: emails[0], passwordHash: 'synthetic', role: 'BUYER' } });
                const p = await tx.user.create({ data: { email: emails[1], passwordHash: 'synthetic', role: 'DEALER' } });
                const provider = await tx.contractorProfile.create({ data: { userId: p.id, serviceTypes: [], certifications: [] } });
                const job = await tx.serviceJob.create({ data: { customerId: c.id, contractorId: provider.id, serviceType: 'DELIVERY', title: 'Synthetic sandbox bank dispute QA', status: 'COMPLETED', expiresAt: new Date(), cancelReason: 'Customer reports incomplete delivery' } });
                const payment = await tx.servicePayment.create({ data: { jobId: job.id, customerId: c.id, contractorId: provider.id, grossPence: 100, platformFeeRate: 0.09, platformFeePence: 9, contractorPence: 91, status: 'PAID', stripePaymentIntentId: intent!.id } });
                return { provider, job, payment };
            });
            owned.add(intent.id);
            expect((await stripe.paymentIntents.confirm(intent.id)).status).toBe('succeeded');
            const state = async () => ({ job: await db.serviceJob.findUniqueOrThrow({ where: { id: fixture.job.id } }), payment: await db.servicePayment.findUniqueOrThrow({ where: { id: fixture.payment.id } }) });
            const deliverEvent = async (type: string) => {
                let event: any;
                await waitUntil(async () => {
                    const result = await stripe.events.list({ type, limit: 100, created: { gte: Math.floor(Date.now() / 1000) - 600 } });
                    event = result.data.find((item: any) => item.data.object.payment_intent === intent!.id);
                    return !!event;
                }, 'canonical sandbox event ' + type);
                expect(event.livemode).toBe(false);
                const payload = JSON.stringify(event);
                const signature = stripe.webhooks.generateTestHeaderString({ payload, secret });
                const response = await fetch(base + '/payments/webhook', { method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': signature }, body: payload });
                expect(response.status).toBe(201);
            };
            await deliverEvent('charge.dispute.created');
            await waitUntil(async () => (await state()).payment.externalDisputeStatus === 'needs_response', 'created HTTP reconciliation');
            const first = (await state()).payment;
            const created = received.find(r => r.disputeId === first.externalDisputeId && r.type === 'charge.dispute.created');
            expect(created).toBeDefined();
            const disputed = await stripe.disputes.retrieve(first.externalDisputeId!);
            expect(disputed.livemode).toBe(false);
            expect(disputed.payment_intent).toBe(intent.id);
            await stripe.disputes.update(disputed.id, { evidence: { uncategorized_text: outcome === 'won' ? 'winning_evidence' : 'losing_evidence' }, submit: true });
            await deliverEvent('charge.dispute.closed');
            await waitUntil(async () => (await state()).payment.externalDisputeStatus === outcome, 'closed HTTP reconciliation');
            await waitUntil(async () => received.some(r => r.disputeId === disputed.id && r.type === 'charge.dispute.closed' && r.status >= 200 && r.status < 300), 'closed HTTP response');
            const closed = received.find(r => r.disputeId === disputed.id && r.type === 'charge.dispute.closed' && r.status < 300);
            const replay = (r: any, tamper = false) => fetch(base + '/payments/webhook', { method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': r.signature }, body: tamper ? Buffer.concat([r.payload, Buffer.from(' ')]) : r.payload });
            const before = await state();
            expect((await replay(closed, true)).status).toBe(400);
            expect(await state()).toEqual(before);
            expect((await replay(closed)).status).toBe(201);
            expect((await replay(created)).status).toBe(201);
            expect(await state()).toEqual(before);
            expect(before.job).toMatchObject({ status: 'DISPUTED', cancelReason: 'Customer reports incomplete delivery' });
            expect(before.payment).toMatchObject({ status: 'PAID', grossPence: 100, platformFeePence: 9, contractorPence: 91, stripeTransferId: null, externalDisputeStatus: outcome });
            if (outcome === 'won') {
                // Only simulates an administrator's local resolution; no transfer is made.
                await db.serviceJob.update({ where: { id: fixture.job.id }, data: { status: 'RELEASED' } });
                const resolved = await state();
                expect((await replay(closed)).status).toBe(201);
                expect(await state()).toEqual(resolved);
            }
            evidence.push({ outcome, paymentIntentId: intent.id, disputeId: disputed.id, livemode: false,
                canonicalCreatedRetrieved: true, canonicalClosedRetrieved: true, httpSignatureSource: 'locally generated fixture', tamperedStatus: 400, duplicateUnchanged: true,
                staleCreatedUnchanged: true, customerReasonPreserved: true, transferCreated: false,
                events: received.filter(r => r.disputeId === disputed.id).map(r => ({ id: r.id, type: r.type, httpStatus: r.status })) });
        } finally {
            if (intent) owned.delete(intent.id);
            if (fixture) { await db.serviceJob.delete({ where: { id: fixture.job.id } }); await db.contractorProfile.delete({ where: { id: fixture.provider.id } }); }
            await db.user.deleteMany({ where: { email: { in: emails } } });
            expect(await db.user.count({ where: { email: { in: emails } } })).toBe(0);
        }
        if (evidence.length === 2) writeFileSync(join(__dirname, '../../../docs/trade-exchange-v2/evidence/bank-dispute-network.json'),
            JSON.stringify({ checkedAt: new Date().toISOString(), sandboxAccount: 'acct_1RbThB2ffgrHICc5', cases: evidence, localCleanupVerified: true,
                scope: 'Real Stripe sandbox payment/dispute/event API calls; retrieved events locally signed and posted into actual Nest PaymentsController, PaymentsService and ServicesService. Existing CLI blocked by Windows application control, so no Stripe-origin webhook delivery is claimed. Synthetic local bookings; notification delivery and warranty branch excluded; no hosted checkout, provider transfer or real bank adjudication.' }, null, 2) + '\n');
    }, 180000);
});
