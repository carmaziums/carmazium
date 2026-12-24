import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ThrottlerModule } from '@nestjs/throttler';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Stripe from 'stripe';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from '../auth/auth.service';
import { PaymentsService } from '../payments/payments.service';
import { PaymentsController } from '../payments/payments.controller';
import { NotificationsService } from '../notifications/notifications.service';
import { PartnerAgreementService } from '../partner-agreement/partner-agreement.service';
import { ServicesController } from './services.controller';
import { ServicesService } from './services.service';
import { AdminServiceOperationsController } from './service-operations.controller';
import { ServiceOperationsService } from './service-operations.service';
import { BusinessOperatingBaseService } from './business-operating-base.service';
import { TradeTeamService } from './trade-team.service';

const request = require('supertest');
const session = require('express-session');
const signature = require('cookie-signature');
const integration = process.env.TRADE_POSTGRES_TEST === '1' ? describe : describe.skip;

/** Real HTTP, guards, DTOs, operations, PostgreSQL and signature verification.
 * Only the external identity/Stripe/notification transport boundaries are synthetic.
 * No external credentials, network API writes, existing QA host or runtime session. */
integration('TradeXchange administrator settlement HTTP boundaries', () => {
    let db: PrismaService, admin: any, customer: any, providerUser: any, provider: any;
    let app: INestApplication, stripe: any, services: ServicesService, operations: ServiceOperationsService;
    let notifications: NotificationsService, identity: jest.Mock, gateway: any;
    let cookies: Record<string, string>, webhookSecret: string;
    let currentFixture: any;
    let payoutLookup = false;
    const sdk = new Stripe('sk_test_synthetic_local_signatures_only');
    const email = { sendBrandedEmail: jest.fn().mockResolvedValue({}) };
    const priorIdentityEnvironment: Record<string, string | undefined> = {};
    const initialEmailFlag = process.env.NOTIFICATION_EMAILS_ENABLED;
    const snapshot = (id: string) => db.serviceJob.findUniqueOrThrow({ where: { id }, include: { payment: true } });
    const adminPath = (id: string) => '/admin/services/operations/jobs/' + id;

    beforeAll(async () => {
        const url = new URL(process.env.DATABASE_URL || 'invalid:');
        const allowed = (url.port === '55453' && url.pathname === '/carmazium_payment_http_qa_20261224')
            || (url.port === '5432' && url.pathname === '/carmazium_damage_qa_settlement_http_20261205')
            || (process.env.CI === 'true' && url.port === '5432' && url.pathname === '/carmazium_damage_qa');
        if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.hostname !== '127.0.0.1' || !allowed)
            throw new Error('Exact owned local settlement HTTP clone or disposable CI database required');
        db = new PrismaService();
        if (process.env.CI !== 'true' && (await db.user.count() || await db.serviceJob.count()))
            throw new Error('Fresh schema-only HTTP clone required; never reuse a previous fixture run blindly');
        const cases = readFileSync(resolve(__dirname, '../../prisma/manual-migrations/20260913_trade_exchange_admin_operations.sql'), 'utf8');
        await db.$executeRawUnsafe(cases.slice(cases.indexOf('CREATE TABLE'), cases.indexOf('CREATE INDEX')));
        await db.$executeRawUnsafe('ALTER TABLE service_case_entries ADD COLUMN IF NOT EXISTS "storagePath" text, ADD COLUMN IF NOT EXISTS "evidenceType" text, ADD COLUMN IF NOT EXISTS "evidenceStatus" text, ADD COLUMN IF NOT EXISTS "evidenceIssuer" text, ADD COLUMN IF NOT EXISTS "evidenceReference" text, ADD COLUMN IF NOT EXISTS "evidenceValidFrom" timestamp(3), ADD COLUMN IF NOT EXISTS "evidenceExpiresAt" timestamp(3), ADD COLUMN IF NOT EXISTS "evidenceReviewedAt" timestamp(3), ADD COLUMN IF NOT EXISTS "evidenceReviewedById" text, ADD COLUMN IF NOT EXISTS "evidenceReviewNote" text');
        const baseline = readFileSync(resolve(__dirname, '../../prisma/manual-migrations/20260919_tradexchange_admin_disputes_reviews_ops.sql'), 'utf8');
        await db.$executeRawUnsafe(baseline.slice(0, baseline.indexOf('create index')));
        const auditTable = baseline.indexOf('create table if not exists public.service_payment_audit_events');
        await db.$executeRawUnsafe(baseline.slice(auditTable, baseline.indexOf('create index', auditTable)));
        const auditFunction = baseline.indexOf('create or replace function public.tradexchange_record_payment_audit()');
        const auditTrigger = baseline.indexOf('drop trigger if exists service_payments_audit_status', auditFunction);
        await db.$executeRawUnsafe(baseline.slice(auditFunction, auditTrigger));
        for (const sql of baseline.slice(auditTrigger).split(';').filter(x => x.trim())) await db.$executeRawUnsafe(sql);
        await db.$executeRawUnsafe('ALTER TABLE service_jobs DROP CONSTRAINT IF EXISTS service_jobs_purchase_source_service_type');
        const audit = readFileSync(resolve(__dirname, '../../prisma/manual-migrations/20261107_tradexchange_audit_settlement_and_job_changes.sql'), 'utf8');
        for (const sql of audit.split(';').filter(x => x.trim())) await db.$executeRawUnsafe(sql);
        const actor = (role: any) => db.user.create({ data: { email: 'settlement-http-' + randomUUID() + '@invalid.example', passwordHash: 'synthetic', role, isEmailVerified: true } });
        admin = await actor('ADMIN'); customer = await actor('BUYER'); providerUser = await actor('CONTRACTOR');
        providerUser = await db.user.update({ where: { id: providerUser.id }, data: { stripeConnectAccountId: 'acct_syntheticHttp', stripeConnectOnboardingComplete: true } });
        provider = await db.contractorProfile.create({ data: { userId: providerUser.id, businessName: 'Synthetic HTTP provider', serviceTypes: ['DELIVERY'], certifications: [] } });
        process.env.NOTIFICATION_EMAILS_ENABLED = 'false';
        for (const key of ['SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_KEY', 'SUPABASE_ANON_KEY', 'NEXT_PUBLIC_SUPABASE_ANON_KEY']) {
            priorIdentityEnvironment[key] = process.env[key]; delete process.env[key];
        }
        process.env.SUPABASE_URL = 'https://synthetic.invalid';
        process.env.SUPABASE_ANON_KEY = 'synthetic-local-identity-boundary';
    }, 30000);

    beforeEach(async () => {
        currentFixture = undefined;
        payoutLookup = false;
        jest.spyOn(global, 'fetch').mockRejectedValue(new Error('External fetch is prohibited in the synthetic HTTP fixture'));
        gateway = { sendNotification: jest.fn(), isUserConnected: () => true };
        notifications = new NotificationsService(db, { get: () => gateway } as any, email as any);
        stripe = {
            webhooks: sdk.webhooks,
            paymentIntents: { retrieve: jest.fn(async (id: string) => {
                if (id !== currentFixture.intent.id) throw new Error('Unexpected synthetic intent');
                return currentFixture.intent;
            }) },
            charges: { retrieve: jest.fn(async (id: string) => {
                if (id !== currentFixture.charge.id) throw new Error('Unexpected synthetic charge');
                return currentFixture.charge;
            }) },
            transfers: {
                retrieve: jest.fn(async (id: string) => {
                    if (id !== currentFixture.transfer.id) throw new Error('Unexpected synthetic transfer');
                    return currentFixture.transfer;
                }),
                create: jest.fn(async () => { throw new Error('Unexpected new provider transfer'); }),
                createReversal: jest.fn(async (id: string, args: any, options: any) => {
                    const f = currentFixture;
                    if (id !== f.transfer.id || options.idempotencyKey !== 'service-job-reversal-' + f.payment.id)
                        throw new Error('Unexpected reversal identity');
                    if (!f.transfer.reversals.data.length) {
                        f.transfer.reversals.data.push({ id: 'trr_' + randomUUID(), ...args, currency: 'gbp', transfer: id });
                        f.transfer.amount_reversed = args.amount;
                        f.transfer.reversed = args.amount === f.transfer.amount;
                    }
                    if (f.loseReversalResponse) { f.loseReversalResponse = false; throw new Error('Synthetic reversal response lost; reconciliation required'); }
                    return f.transfer.reversals.data[0];
                }),
            },
            refunds: {
                retrieve: jest.fn(async (id: string) => {
                    if (id !== currentFixture.refund?.id) throw new Error('Unexpected synthetic refund');
                    return currentFixture.refund;
                }),
                create: jest.fn(async (args: any, options: any) => {
                    const f = currentFixture;
                    if (args.payment_intent !== f.intent.id || options.idempotencyKey !== 'service-job-refund-' + f.payment.id)
                        throw new Error('Unexpected refund identity');
                    if (!f.refund) f.refund = { id: 're_' + randomUUID(), ...args, status: 'succeeded', currency: 'gbp', charge: f.charge.id };
                    return f.refund;
                }),
            },
        };
        const payments = { getStripeClient: async () => stripe, isStripeInTestMode: () => true };
        const lookupConfig = {get:(key:string)=>payoutLookup ? ({
            TRADEXCHANGE_PAYOUT_MATCH_ENABLED:'true',STRIPE_SECRET_KEY:'sk_test_local',
        } as Record<string,string>)[key] : undefined} as any;
        services = new ServicesService(db, notifications, email as any, payments as any, lookupConfig);
        operations = new ServiceOperationsService(db, services, notifications, lookupConfig);
        const auth = new AuthService(db, email as any);
        identity = jest.fn(async (token: string) => {
            const actor = token === 'synthetic-admin-current' ? admin : token === 'synthetic-customer-current' ? customer : null;
            return { data: { user: actor ? { id: actor.id, email: actor.email, email_confirmed_at: new Date().toISOString() } : null }, error: null };
        });
        // The provider boundary alone is replaced; both application auth guards and their
        // current database role/account checks execute normally.
        (auth as any).supabase = { auth: { getUser: identity } };
        webhookSecret = randomUUID();
        const config: Record<string,string> = { STRIPE_WEBHOOK_SECRET: webhookSecret, STRIPE_SECRET_KEY:'sk_test_local',
            TRADEXCHANGE_PAYOUT_MONITOR_ENABLED:'true', TRADEXCHANGE_CONNECT_PAYOUT_WEBHOOK_SECRET:'whsec_'+webhookSecret };
        const webhook = new PaymentsService(db, { get: (key: string) => config[key] } as any,
            {} as any, {} as any, {} as any, { get: (type: any) => type.name === 'ServicesService' ? services : { handleStripeEvent: async () => ({}) } } as any);
        (webhook as any).getStripe = async () => stripe;
        const client = new Proxy(db, { get: (target, key) => key === 'onModuleDestroy' ? async () => {} : Reflect.get(target, key) });
        const module = await Test.createTestingModule({
            imports: [ThrottlerModule.forRoot([{ ttl: 60000, limit: 1000 }])],
            controllers: [AdminServiceOperationsController, ServicesController, PaymentsController],
            providers: [
                { provide: PrismaService, useValue: client }, { provide: AuthService, useValue: auth },
                { provide: ServiceOperationsService, useValue: operations }, { provide: ServicesService, useValue: services },
                { provide: PaymentsService, useValue: webhook }, { provide: BusinessOperatingBaseService, useValue: {} },
                { provide: TradeTeamService, useValue: new TradeTeamService(db, notifications) },
                { provide: PartnerAgreementService, useValue: new PartnerAgreementService(db) },
            ],
        }).compile();
        app = module.createNestApplication({ logger: false, rawBody: true });
        const store = new session.MemoryStore(), secret = randomUUID();
        app.use(session({ store, secret, name: 'sid', resave: false, saveUninitialized: false }));
        app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } }));
        cookies = {};
        for (const actor of [admin, customer, providerUser]) {
            const id = randomUUID();
            await new Promise<void>((yes, no) => store.set(id, { cookie: { maxAge: 600000 }, userId: actor.id,
                ...(actor.id === admin.id ? { cachedAt: Date.now(), cachedUser: { id: actor.id, email: actor.email, role: actor.role } } : {}) }, (e: any) => e ? no(e) : yes()));
            cookies[actor.id] = 'sid=' + encodeURIComponent('s:' + signature.sign(id, secret));
        }
        await app.listen(0, '127.0.0.1');
    });
    afterEach(async () => { if (app) await app.close(); jest.restoreAllMocks(); });
    afterAll(async () => {
        if (initialEmailFlag === undefined) delete process.env.NOTIFICATION_EMAILS_ENABLED; else process.env.NOTIFICATION_EMAILS_ENABLED = initialEmailFlag;
        for (const [key, value] of Object.entries(priorIdentityEnvironment)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
        if (db) await db.$disconnect();
    });

    function http(actor: any, method: string, path: string, token?: string | null) {
        let call = (request(app.getHttpServer()) as any)[method](path);
        if (actor) call = call.set('Cookie', cookies[actor.id]);
        if (token !== null && actor?.id === admin.id) call = call.set('Authorization', 'Bearer ' + (token ?? 'synthetic-admin-current'));
        return call;
    }
    async function fixture(released = true) {
        const job = await db.serviceJob.create({ data: { customerId: customer.id, contractorId: provider.id, serviceType: 'DELIVERY',
            title: 'Synthetic administrator HTTP settlement', status: released ? 'RELEASED' : 'COMPLETED',
            agreedAmountPence: 5000, platformFeePence: 450, contractorAmountPence: 4550,
            pickupPostcode: 'B1 1AA', deliveryPostcode: 'B2 2BB', completedAt: new Date(), expiresAt: new Date(Date.now() + 86400000) } });
        let payment = await db.servicePayment.create({ data: { jobId: job.id, customerId: customer.id, contractorId: provider.id,
            grossPence: 5000, platformFeeRate: .09, platformFeePence: 450, contractorPence: 4550, status: 'PAID',
            stripePaymentIntentId: 'pi_' + randomUUID(), stripeCheckoutSessionId: 'cs_test_' + randomUUID(),
            stripeTransferId: released ? 'tr_' + randomUUID() : null } });
        if (released) payment = await db.servicePayment.update({ where: { id: payment.id }, data: { status: 'RELEASED', releasedAt: new Date() } });
        const metadata = { serviceJobId: job.id, servicePaymentId: payment.id }, chargeId = 'ch_' + randomUUID();
        currentFixture = { job, payment, metadata, refund: null, loseReversalResponse: false,
            intent: { id: payment.stripePaymentIntentId, latest_charge: chargeId, status: 'succeeded', amount: 5000, amount_received: 5000, currency: 'gbp', livemode: false },
            charge: { id: chargeId, payment_intent: payment.stripePaymentIntentId, amount: 5000, amount_captured: 5000, currency: 'gbp', livemode: false, paid: true, status: 'succeeded' },
            transfer: { id: payment.stripeTransferId, amount: 4550, amount_reversed: 0, currency: 'gbp', destination: providerUser.stripeConnectAccountId,
                source_transaction: chargeId, transfer_group: 'service-job-' + job.id, metadata, livemode: false, reversed: false, reversals: { data: [], has_more: false } } };
        return currentFixture;
    }
    async function payoutFixture() {
        const f=await fixture(), before=await snapshot(f.job.id);
        const path=adminPath(f.job.id)+'/payout-match';
        const body={payoutId:'po_fixture'};
        const post=(actor=admin,input:object=body)=>http(actor,'post',path).send(input);
        Object.assign(f.transfer,{object:'transfer',destination_payment:'py_credit'});
        const payout={object:'payout',id:body.payoutId,automatic:true,reconciliation_status:'completed',
            currency:'gbp',livemode:false,status:'paid',amount:8300,destination:'privateBank'};
        stripe.payouts={retrieve:jest.fn().mockResolvedValue(payout)};
        const row={id:'txn_match',object:'balance_transaction',type:'payment',source:'py_credit',amount:4550,fee:0,net:4550,exchange_rate:null as number | null,currency:'gbp',status:'available'};
        stripe.balanceTransactions={list:jest.fn(async(params:any)=>params.starting_after
            ? {object:'list',data:[row],has_more:false}
            : {object:'list',data:[{...row,id:'txn_other',source:'py_other'}],has_more:true})};
        return {f,before,body,post,payout,row};
    }
    it('limits connected payout checks to administrators and rejects caller account overrides',async()=>{
        const {f,post,body}=await payoutFixture();
        await post().expect(404);
        payoutLookup=true;
        expect((await detail(f)).payoutLookupAvailable).toBe(true);
        await post(customer).expect(403);
        await post(providerUser).expect(403);
        await post(admin,{...body,account:'acct_other'}).expect(400);
        expect(stripe.transfers.retrieve).not.toHaveBeenCalled();
    });
    it('checks paginated payout inclusion and rechecks the latest outcome without changing the job',async()=>{
        const {f,before,body,post,payout}=await payoutFixture();
        payoutLookup=true;
        stripe.payouts.retrieve.mockResolvedValueOnce(payout).mockResolvedValueOnce({...payout,status:'failed'});
        const match=(await post().expect(200)).body.data;
        expect(match).toEqual({payoutId:body.payoutId,live:false,status:'failed',creditPence:4550,checkedAt:expect.any(String)});
        expect(stripe.balanceTransactions.list).toHaveBeenLastCalledWith({payout:body.payoutId,limit:100,starting_after:'txn_other'},
            expect.objectContaining({stripeAccount:providerUser.stripeConnectAccountId}));
        expect(await snapshot(f.job.id)).toEqual(before);
        noNewMoney();
    });
    it('rejects manual, unavailable, unrelated and mismatched payout evidence',async()=>{
        const {f,before,post,payout,row}=await payoutFixture();
        payoutLookup=true;
        stripe.payouts.retrieve.mockResolvedValueOnce({...payout,automatic:false});
        await post().expect(409);
        stripe.payouts.retrieve.mockRejectedValueOnce(Error('private outage'));
        await post().expect(503);
        row.amount++;
        await post().expect(409);
        row.amount--;
        row.source='py_unrelated';
        await post().expect(409);
        f.transfer.destination='acct_other';
        await post().expect(409);
        expect(await snapshot(f.job.id)).toEqual(before);
        noNewMoney();
    });
    it('distinguishes gross credit from net and rejects invalid fee or currency conversion evidence',async()=>{
        const {f,before,post,row}=await payoutFixture();
        payoutLookup=true;
        row.fee=150; row.net=4400;
        expect((await post().expect(200)).body.data.creditPence).toBe(4550);
        row.net=4550;
        await post().expect(409);
        row.fee=0; row.exchange_rate=1.05;
        await post().expect(409);
        row.exchange_rate=null;
        expect(await snapshot(f.job.id)).toEqual(before);
        noNewMoney();
    });
    it('isolates signed connected payout alerts, concurrent replay and later failure from released booking money', async () => {
        const f = await fixture();
        const original = await snapshot(f.job.id);
        const account = providerUser.stripeConnectAccountId;
        const payout = {object:'payout', id:'po_'+randomUUID().replace(/-/g,''), amount:8000, currency:'gbp',
            status:'paid', livemode:false, destination:'privateBankFixture'};
        stripe.payouts = {retrieve:jest.fn().mockResolvedValue(payout)};
        const payload = JSON.stringify({id:'evt_synthetic',object:'event',type:'payout.paid',account,livemode:false,data:{object:payout}});
        const send = (secret='whsec_'+webhookSecret) => request(app.getHttpServer()).post('/payments/webhook/connect-payouts')
            .set('Content-Type','application/json').set('stripe-signature',sdk.webhooks.generateTestHeaderString({payload,secret})).send(payload);
        await send(webhookSecret).expect(400);
        expect(stripe.payouts.retrieve).not.toHaveBeenCalled();
        // A platform payout must not be treated as a supplier payout even if
        // a correctly signed message reaches this separate test endpoint.
        const platformPayload = JSON.stringify({id:'evt_platform_synthetic',object:'event',type:'payout.paid',livemode:false,data:{object:payout}});
        await request(app.getHttpServer()).post('/payments/webhook/connect-payouts')
            .set('Content-Type','application/json').set('stripe-signature',sdk.webhooks.generateTestHeaderString({payload:platformPayload,secret:'whsec_'+webhookSecret}))
            .send(platformPayload).expect(400);
        expect(stripe.payouts.retrieve).not.toHaveBeenCalled();
        // Observed sandbox discrepancy: signed paid report versus nonterminal
        // canonical account read. Request redelivery; do not report paid yet.
        stripe.payouts.retrieve.mockResolvedValueOnce({...payout,status:'in_transit'});
        await send().expect(503);
        expect(await db.notification.count({where:{message:{contains:payout.id}}})).toBe(0);
        expect(await snapshot(f.job.id)).toEqual(original);
        noNewMoney();
        await Promise.all([send().expect(200),send().expect(200)]);
        stripe.payouts.retrieve.mockRejectedValueOnce(Error('synthetic outage')).mockResolvedValue({...payout,status:'failed'});
        await send().expect(503);
        await Promise.all([send().expect(200),send().expect(200)]);
        expect(stripe.payouts.retrieve).toHaveBeenCalledWith(payout.id,{},{stripeAccount:account,timeout:4000,maxNetworkRetries:0});
        const notes = await db.notification.findMany({where:{message:{contains:payout.id},userId:{in:[admin.id,customer.id,providerUser.id]}}});
        expect(notes).toHaveLength(2);
        expect(notes.every(note=>note.userId===admin.id)).toBe(true);
        expect(notes.map(note=>(note.data as any).status).sort()).toEqual(['failed','paid']);
        expect(JSON.stringify(notes)).not.toContain('privateBankFixture');
        expect(await snapshot(f.job.id)).toEqual(original);
        expect(stripe.transfers.create).not.toHaveBeenCalled();
        expect(stripe.transfers.createReversal).not.toHaveBeenCalled();
        expect(stripe.refunds.create).not.toHaveBeenCalled();
    });
    it('keeps negative payout funding and contradictory signed money out of supplier settlement', async () => {
        const f = await fixture();
        const original = await snapshot(f.job.id);
        const account = providerUser.stripeConnectAccountId;
        const payout = {object:'payout', id:'po_'+randomUUID().replace(/-/g,''), amount:-8000,
            currency:'gbp', status:'paid', livemode:false};
        stripe.payouts = {retrieve:jest.fn().mockResolvedValue(payout)};
        const send = (object: any) => {
            const payload = JSON.stringify({id:'evt_'+randomUUID(),object:'event',type:'payout.paid',account,livemode:false,data:{object}});
            return request(app.getHttpServer()).post('/payments/webhook/connect-payouts')
                .set('Content-Type','application/json').set('stripe-signature',sdk.webhooks.generateTestHeaderString({payload,secret:'whsec_'+webhookSecret})).send(payload);
        };
        await send({...payout,amount:0}).expect(400);
        await send({...payout,amount:-8000.5}).expect(400);
        expect(stripe.payouts.retrieve).not.toHaveBeenCalled();
        await send({...payout,amount:8000}).expect(503);
        expect(await db.notification.count({where:{message:{contains:payout.id}}})).toBe(0);
        await Promise.all([send(payout).expect(200),send(payout).expect(200)]);
        const notes = await db.notification.findMany({where:{message:{contains:payout.id},userId:{in:[admin.id,customer.id,providerUser.id]}}});
        expect(notes).toHaveLength(1);
        expect(notes[0].userId).toBe(admin.id);
        expect(notes[0].title).toContain('negative payout (balance funding)');
        expect(notes[0].message).toContain('Do not treat this as supplier bank credit');
        expect(await snapshot(f.job.id)).toEqual(original);
        noNewMoney();
    });
    async function dispute(f: any) {
        await http(customer, 'post', '/services/jobs/' + f.job.id + '/dispute').send({ reason: 'Synthetic customer evidence for manual administrator decision' }).expect(201);
    }
    async function webhook(type: string, object: any, tamper = false) {
        const payload = JSON.stringify({ id: 'evt_' + randomUUID(), object: 'event', type, livemode: false, data: { object } });
        const header = sdk.webhooks.generateTestHeaderString({ payload, secret: webhookSecret });
        return request(app.getHttpServer()).post('/payments/webhook').set('Content-Type', 'application/json').set('stripe-signature', header).send(tamper ? payload + ' ' : payload);
    }
    async function detail(f: any) {
        const response = await http(admin, 'get', adminPath(f.job.id), null).expect(200);
        return response.body.data;
    }
    function noNewMoney() {
        expect(stripe.refunds.create).not.toHaveBeenCalled();
        expect(stripe.transfers.createReversal).not.toHaveBeenCalled();
        expect(stripe.transfers.create).not.toHaveBeenCalled();
    }

    it('protects receipt reads and writes and refuses to apply new charges to historical jobs', async () => {
        const f = await fixture();
        const base = adminPath(f.job.id), path = base + '/supplier-receipts';
        const body = { reference: 'BANK-123', amountPence: 100, reviewId: 'a'.repeat(64) };
        for (const url of [path, base + '/payment-allocation', base + '/commission-previews']) {
            await http(null, 'get', url).expect(401);
            await http(customer, 'get', url).expect(403);
            await http(providerUser, 'get', url).expect(403);
            await http(admin, 'get', url).expect('Cache-Control', /no-store/).expect(200);
        }
        const previews = base + '/commission-previews';
        await http(customer,'post',previews).send(body).expect(403);
        await http(admin,'post',previews,null).send(body).expect(401);
        await http(admin,'post',previews).send({reviewId:'a'.repeat(64)}).expect(409);
        await http(null, 'post', path).send(body).expect(401);
        await http(customer, 'post', path).send(body).expect(403);
        await http(providerUser, 'post', path).send(body).expect(403);
        await http(admin, 'post', path, null).send(body).expect(401);
        await http(admin, 'post', path, 'synthetic-customer-current').send(body).expect(401);
        await http(admin, 'post', path).send({ ...body, actorId: customer.id }).expect(400);
        await http(admin, 'post', path).send(body).expect(409);
        expect((await http(admin, 'get', path).expect(200)).body.data).toEqual([]);
    });

    it('requires authenticated current administrator authority and a matching bearer identity before settlement', async () => {
        const f = await fixture(); await dispute(f);
        const path = adminPath(f.job.id) + '/resolve', body = { outcome: 'REFUND' };
        await http(null, 'post', path).send(body).expect(401);
        await http(customer, 'post', path).send(body).expect(403);
        await http(providerUser, 'post', path).send(body).expect(403);
        await http(admin, 'post', path, null).send(body).expect(401);
        await http(admin, 'post', path, 'synthetic-customer-current').send(body).expect(401);
        await http(customer, 'get', adminPath(f.job.id)).expect(403);
        noNewMoney();
        expect((await detail(f)).settlementOperations).toHaveLength(0);
    });

    it.each(['demoted', 'locked', 'deleted'] as const)('rejects a cached admin session after its current database account is %s', async state => {
        const f = await fixture(); await dispute(f);
        const data = state === 'demoted' ? { role: 'BUYER' as const } : state === 'locked' ? { lockoutUntil: new Date(Date.now() + 60000) } : { deletedAt: new Date() };
        await db.user.update({ where: { id: admin.id }, data });
        try {
            await http(admin, 'post', adminPath(f.job.id) + '/resolve').send({ outcome: 'REFUND' }).expect(403);
            noNewMoney();
            expect(await db.$queryRawUnsafe<any[]>('SELECT id FROM service_settlement_operations WHERE "jobId"=$1', f.job.id)).toHaveLength(0);
        } finally { await db.user.update({ where: { id: admin.id }, data: { role: 'ADMIN', lockoutUntil: null, deletedAt: null } }); }
    });

    it('returns retryable identity unavailability without creating a settlement operation', async () => {
        const f = await fixture(); await dispute(f);
        identity.mockRejectedValueOnce({ name: 'AuthRetryableFetchError', message: 'synthetic identity timeout' });
        await http(admin, 'post', adminPath(f.job.id) + '/resolve').send({ outcome: 'REFUND' }).expect(503);
        noNewMoney(); expect((await detail(f)).settlementOperations).toHaveLength(0);
    });

    it.each([
        { outcome: 'UNKNOWN' }, { outcome: 'PARTIAL_REFUND', refundAmountPence: 1.5 },
        { outcome: 'PARTIAL_REFUND', refundAmountPence: 0 }, { outcome: 'REFUND', adminId: 'forged-admin' },
        { outcome: 'REFUND', note: 'x'.repeat(1001) },
    ])('validates the actual settlement request before any financial operation: %j', async body => {
        const f = await fixture(); await dispute(f);
        await http(admin, 'post', adminPath(f.job.id) + '/resolve').send(body).expect(400);
        noNewMoney(); expect((await detail(f)).settlementOperations).toHaveLength(0);
    });

    it('exposes uncertain reversal, recovers by signed HTTP and records one authenticated audited resolution', async () => {
        const f = await fixture(); await dispute(f); f.loseReversalResponse = true;
        const path = adminPath(f.job.id) + '/resolve', body = { outcome: 'PARTIAL_REFUND', refundAmountPence: 2000, note: 'Synthetic reviewed evidence' };
        await http(admin, 'post', path).send(body).expect(500);
        const held = await detail(f);
        expect(held.payment.stripeTransferId).toBe('claim:refund:' + f.payment.id);
        expect(held.settlementOperations).toEqual([expect.objectContaining({ adminId: admin.id, status: 'REQUIRES_RECONCILIATION', outcome: 'PARTIAL_REFUND', attemptCount: 1 })]);
        expect(stripe.refunds.create).not.toHaveBeenCalled();
        expect(f.transfer.reversals.data).toHaveLength(1);
        expect((await webhook('transfer.reversed', { id: f.transfer.id, metadata: f.metadata })).status).toBe(201);
        const settled = await snapshot(f.job.id);
        expect(settled.payment).toMatchObject({ status: 'RELEASED', stripeTransferId: f.transfer.id, stripeRefundStatus: 'succeeded', refundAmountPence: 2000, contractorPence: 2730, platformFeePence: 270 });
        expect(settled).toMatchObject({ agreedAmountPence: 5000, contractorAmountPence: 4550, platformFeePence: 450 });
        const recovered = await http(admin, 'post', path).send(body).expect(201);
        expect(recovered.body.data).toMatchObject({ success: true, alreadyResolved: true });
        await http(admin, 'post', path).send(body).expect(201);
        const complete = await detail(f);
        expect(complete.settlementOperations).toHaveLength(1);
        expect(complete.settlementOperations[0]).toMatchObject({ status: 'SUCCEEDED', adminId: admin.id });
        expect(complete.caseEntries.filter((x: any) => x.kind === 'RESOLUTION')).toHaveLength(1);
        expect(complete.paymentAuditEvents.some((x: any) => x.toStatus === 'RELEASED')).toBe(true);
        expect((await webhook('transfer.reversed', { id: f.transfer.id, metadata: f.metadata })).status).toBe(201);
        expect((await webhook('transfer.reversed', { id: f.transfer.id, metadata: f.metadata }, true)).status).toBe(400);
        expect(await snapshot(f.job.id)).toEqual(settled);
        expect(stripe.transfers.createReversal).toHaveBeenCalledTimes(1);
        expect(stripe.refunds.create).toHaveBeenCalledTimes(1);
        expect(stripe.transfers.create).not.toHaveBeenCalled();
    });

    it('propagates failed-refund notification persistence as HTTP500, then deduplicates signed retry and blocks admin repayment', async () => {
        const f = await fixture(false); await dispute(f);
        const path = adminPath(f.job.id) + '/resolve';
        await http(admin, 'post', path).send({ outcome: 'REFUND', note: 'Synthetic full refund decision' }).expect(201);
        const succeeded = await detail(f);
        expect(succeeded.payment.status).toBe('REFUNDED');
        f.refund.status = 'failed';
        const create = jest.spyOn(notifications, 'create').mockRejectedValueOnce(new Error('Synthetic notification database unavailable'));
        expect((await webhook('refund.failed', { id: f.refund.id, metadata: f.metadata })).status).toBe(500);
        const failed = await detail(f);
        expect(failed.payment.stripeRefundStatus).toBe('failed');
        expect(failed.caseEntries.filter((x: any) => x.label === 'Refund failed — review required')).toHaveLength(1);
        expect(failed.settlementOperations[0].status).toBe('SUCCEEDED');
        f.refund.status = 'succeeded'; // The recorded review stays sticky after a later observation.
        expect((await webhook('refund.updated', { id: f.refund.id, metadata: f.metadata })).status).toBe(201);
        expect((await webhook('refund.updated', { id: f.refund.id, metadata: f.metadata })).status).toBe(201);
        expect(await db.notification.count({ where: { userId: admin.id, entityId: f.job.id, type: 'SERVICE_REFUND_FAILED' } })).toBe(1);
        expect(gateway.sendNotification.mock.calls.filter((x: any[]) => x[0] === admin.id && x[1].type === 'SERVICE_REFUND_FAILED')).toHaveLength(1);
        const rejected = await http(admin, 'post', path).send({ outcome: 'REFUND' }).expect(400);
        expect(rejected.body.message).toContain('manual Stripe reconciliation');
        expect((await detail(f)).payment).toEqual(failed.payment);
        expect(stripe.refunds.create).toHaveBeenCalledTimes(1);
        expect(stripe.transfers.createReversal).not.toHaveBeenCalled();
        create.mockRestore();
    });

    it('retains the real per-route settlement throttle without producing additional money', async () => {
        const f = await fixture(false); await dispute(f);
        const path = adminPath(f.job.id) + '/resolve', body = { outcome: 'REFUND' };
        for (let i = 0; i < 5; i++) await http(admin, 'post', path).send(body).expect(201);
        await http(admin, 'post', path).send(body).expect(429);
        expect(stripe.refunds.create).toHaveBeenCalledTimes(1);
        expect((await detail(f)).settlementOperations).toHaveLength(1);
    });
});
