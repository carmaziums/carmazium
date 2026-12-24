import { PROVIDER_FEE_POLICY_V2_VERSION, PROVIDER_FEE_POLICY_V2_SHA256, PROVIDER_FEE_POLICY_V2_TEXT } from './provider-fee-policy.document';
import { prepareCommissionPreviews, commissionPreviews, recordSupplierReceipt, supplierReceipts, reviewPaymentAdjustments } from '../payments/service-payment-fee-accounting';
import { ServicesService } from './services.service';
import { bindServicePaymentFeePolicy, reconcileServicePaymentFeeEvidence } from '../payments/service-payment-fee-accounting';
import { quotationProviderFeePolicy } from './marketplace-fee-policy-snapshot';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SessionAuthGuard } from '../auth/guards/session-auth.guard';
import { PartnerAgreementGuard } from '../partner-agreement/partner-agreement.guard';
import { ProviderFeePolicyService } from './provider-fee-policy.service';
import { ProviderFeePolicyController } from './provider-fee-policy.controller';
import { PROVIDER_FEE_POLICY_V1_VERSION, PROVIDER_FEE_POLICY_V1_TEXT, PROVIDER_FEE_POLICY_V1_SHA256, PROVIDER_FEE_POLICY_VERSION, PROVIDER_FEE_POLICY_SHA256, PROVIDER_FEE_POLICY_TEXT } from './provider-fee-policy.document';
const request = require('supertest');
const integration = process.env.TRADE_POSTGRES_TEST === '1' ? describe : describe.skip;
const flags = { get: (key: string) => key === 'TRADEXCHANGE_PROVIDER_FEE_ACCEPTANCE_ENABLED' ? 'true' : undefined } as any;
integration('Provider fee acceptance PostgreSQL persistence and HTTP boundary', () => {
    let db: PrismaService, service: ProviderFeePolicyService, app: any;
    beforeAll(async () => {
        const url = new URL(process.env.DATABASE_URL || '');
        const isolated = url.port === '55454' && url.pathname === '/carmazium_payment_receipt_qa_20261224';
        if (url.hostname !== '127.0.0.1' || (!isolated && (url.port !== '5432' ||
            !(url.pathname === '/carmazium_provider_fee_acceptance_qa_20261205' || url.pathname === '/carmazium_damage_qa_fee_accounting_20261205' || process.env.CI === 'true' && url.pathname === '/carmazium_damage_qa'))))
            throw Error('Exact disposable provider fee acceptance database required');
        db = new PrismaService();
        for (const sql of readFileSync(resolve(__dirname, '../../prisma/migrations/20261205150000_provider_fee_acceptance/migration.sql'), 'utf8').split('-- statement-break'))
            if (sql.trim()) await db.$executeRawUnsafe(sql);
        for (const sql of readFileSync(resolve(__dirname, '../../prisma/migrations/20261205170000_service_payment_fee_accounting/migration.sql'), 'utf8').split('-- statement-break'))
            if (sql.trim()) await db.$executeRawUnsafe(sql);
        for (const sql of readFileSync(resolve(__dirname, '../../prisma/migrations/20261205200000_supplier_recoveries/migration.sql'), 'utf8').split('-- statement-break'))
            if (sql.trim()) await db.$executeRawUnsafe(sql);
        for (const sql of readFileSync(resolve(__dirname, '../../prisma/migrations/20261205213000_commission_previews/migration.sql'), 'utf8').split('-- statement-break'))
            if (sql.trim()) await db.$executeRawUnsafe(sql);
        for (const sql of readFileSync(resolve(__dirname, '../../prisma/migrations/20261205235000_customer_charge_test_binding/migration.sql'), 'utf8').split('-- statement-break'))
            if (sql.trim()) await db.$executeRawUnsafe(sql);
        for (const sql of readFileSync(resolve(__dirname, '../../prisma/migrations/20261206210000_customer_dispute_consent/migration.sql'), 'utf8').split('-- statement-break'))
            if (sql.trim()) await db.$executeRawUnsafe(sql);
        for (const sql of readFileSync(resolve(__dirname, '../../prisma/migrations/20261206220000_customer_refund_cost_consent/migration.sql'), 'utf8').split('-- statement-break'))
            if (sql.trim()) await db.$executeRawUnsafe(sql);
        for (const sql of readFileSync(resolve(__dirname, '../../prisma/migrations/20261206230000_followup_refunds/migration.sql'), 'utf8').split('-- statement-break'))
            if (sql.trim()) await db.$executeRawUnsafe(sql);
        service = new ProviderFeePolicyService(db, flags);
        // Authentication transport is synthetic; controller, ownership, consent and persistence are real.
        const module = await Test.createTestingModule({ imports: [ThrottlerModule.forRoot([{ ttl: 60000, limit: 1000 }])],
            controllers: [ProviderFeePolicyController], providers: [{ provide: ProviderFeePolicyService, useValue: service }] })
            .overrideGuard(SessionAuthGuard).useValue({ canActivate: (ctx: any) => {
                const req = ctx.switchToHttp().getRequest(); const id = req.headers['x-synthetic-actor'];
                if (!id) return false; req.user = { id }; return true;
            } }).overrideGuard(PartnerAgreementGuard).useValue({ canActivate: () => true }).compile();
        app = module.createNestApplication(); await app.init();
    }, 30000);
    afterAll(async () => { await app?.close(); await db?.$disconnect(); });
    async function owner() {
        const user = await db.user.create({ data: { email: randomUUID() + '@invalid.example', passwordHash: 'SYNTHETIC', role: 'DEALER', isEmailVerified: true } });
        const business = await db.dealerProfile.create({ data: { userId: user.id, companyName: 'Synthetic fee policy QA', vatNumber: randomUUID() } });
        const provider = await db.contractorProfile.create({ data: { userId: user.id, serviceTypes: ['DELIVERY', 'INSPECTION'], certifications: [] } });
        return { user, business, provider };
    }
    const input = (id: string) => ({ expectedActorId: id, version: PROVIDER_FEE_POLICY_VERSION, sha256: PROVIDER_FEE_POLICY_SHA256, accepted: true, channel: 'WEB' });
    const rows = (provider: string) => db.$queryRaw<any[]>(Prisma.sql`SELECT * FROM provider_fee_acceptances WHERE "contractorId" = ${provider}`);

    it('binds only the capability owner current acceptance to a quotation', async () => {
        const a = await owner(), b = await owner();
        const capability = await db.contractorCapability.create({ data: { contractorId: a.provider.id, serviceType: 'DELIVERY' } });
        const scope = { capabilityId: capability.id, businessUserId: a.user.id };
        await expect(quotationProviderFeePolicy(db, scope)).rejects.toThrow('must accept');
        await service.accept(b.user.id, input(b.user.id));
        await expect(quotationProviderFeePolicy(db, scope)).rejects.toThrow('must accept');
        const accepted = await service.accept(a.user.id, input(a.user.id));
        expect(await quotationProviderFeePolicy(db, scope)).toMatchObject({ acceptanceId: accepted.id, contractorId: a.provider.id, actorUserId: a.user.id });
        await expect(quotationProviderFeePolicy(db, { ...scope, businessUserId: b.user.id })).rejects.toThrow('must accept');
    });
    it('requires authentication before returning the private document/account binding', async () => {
        await request(app.getHttpServer()).get('/services/provider-fees').expect(403);
    });
    it('records one immutable receipt across concurrent repeats, without creating any job or payment', async () => {
        const { user, provider } = await owner();
        const jobs = await db.serviceJob.count(), payments = await db.servicePayment.count();
        const results = await Promise.all(Array.from({ length: 8 }, (_, i) => service.accept(user.id, { ...input(user.id), channel: i % 2 ? 'WEB' : 'NATIVE' })));
        expect(new Set(results.map(r => r.id)).size).toBe(1);
        expect(new Set(results.map(r => r.acceptedAt)).size).toBe(1);
        const saved = await rows(provider.id);
        expect(saved).toHaveLength(1); expect(saved[0].documentText).toBe(PROVIDER_FEE_POLICY_TEXT);
        expect(saved[0].documentSha256).toBe(PROVIDER_FEE_POLICY_SHA256);
        expect(saved[0].actorUserId).toBe(user.id);
        expect(await db.serviceJob.count()).toBe(jobs); expect(await db.servicePayment.count()).toBe(payments);
    });

    it('retains v2 while requiring fresh consent for chargeback commission reversal', async () => {
        const { user, provider } = await owner();
        await db.providerFeeAcceptance.create({ data: { id: randomUUID(), contractorId: provider.id, actorUserId: user.id,
            policyVersion: PROVIDER_FEE_POLICY_V2_VERSION, documentSha256: PROVIDER_FEE_POLICY_V2_SHA256,
            documentText: PROVIDER_FEE_POLICY_V2_TEXT, channel: 'WEB' } });
        expect((await service.status(user.id)).acceptance).toBeNull();
        expect(PROVIDER_FEE_POLICY_TEXT).toContain('reverses commission');
        await service.accept(user.id, input(user.id));
        expect(await rows(provider.id)).toHaveLength(2);
    });
    it('requires new explicit consent for current terms and preserves the exact v1 receipt', async () => {
        const { user, provider } = await owner();
        const oldId = randomUUID();
        await db.$executeRaw(Prisma.sql`INSERT INTO provider_fee_acceptances (id, "contractorId", "actorUserId", "policyVersion", "documentSha256", "documentText", channel)
            VALUES (${oldId}, ${provider.id}, ${user.id}, ${PROVIDER_FEE_POLICY_V1_VERSION}, ${PROVIDER_FEE_POLICY_V1_SHA256}, ${PROVIDER_FEE_POLICY_V1_TEXT}, 'WEB')`);
        const [original] = await rows(provider.id);
        expect((await service.status(user.id)).acceptance).toBeNull();
        await request(app.getHttpServer()).put('/services/provider-fees/acceptance').set('x-synthetic-actor', user.id)
            .send({ ...input(user.id), version: PROVIDER_FEE_POLICY_V1_VERSION, sha256: PROVIDER_FEE_POLICY_V1_SHA256 }).expect(409);
        expect(await rows(provider.id)).toEqual([original]);
        const accepted = await service.accept(user.id, input(user.id));
        expect(accepted.id).not.toBe(oldId);
        const saved = await rows(provider.id);
        expect(saved).toHaveLength(2);
        expect(saved.find(r => r.id === oldId)).toEqual(original);
        expect(saved.find(r => r.id === accepted.id).documentText).toBe(PROVIDER_FEE_POLICY_TEXT);
        expect(await service.accept(user.id, { ...input(user.id), channel: 'NATIVE' })).toEqual(accepted);
        expect(await rows(provider.id)).toHaveLength(2);
    });
    it('returns current consent status with private no-store and persists the guarded HTTP request', async () => {
        const { user } = await owner();
        const before = await request(app.getHttpServer()).get('/services/provider-fees').set('x-synthetic-actor', user.id).expect(200);
        expect(before.headers['cache-control']).toBe('private, no-store');
        expect(before.body.data.acceptance).toBeNull(); expect(before.body.data.settlementActivated).toBe(false);
        const accepted = await request(app.getHttpServer()).put('/services/provider-fees/acceptance').set('x-synthetic-actor', user.id).send(input(user.id)).expect(200);
        expect(accepted.headers['cache-control']).toBe('private, no-store');
        const after = await service.status(user.id);
        expect(after.acceptance?.id).toBe(accepted.body.data.id);
        expect(after.settlementActivated).toBe(false);
    });
    it('rejects account-switch and stale disclosure through HTTP without inserting', async () => {
        const { user, provider } = await owner();
        await request(app.getHttpServer()).put('/services/provider-fees/acceptance').set('x-synthetic-actor', user.id).send({ ...input(user.id), expectedActorId: randomUUID() }).expect(409);
        await request(app.getHttpServer()).put('/services/provider-fees/acceptance').set('x-synthetic-actor', user.id).send({ ...input(user.id), sha256: '0'.repeat(64) }).expect(409);
        await request(app.getHttpServer()).put('/services/provider-fees/acceptance').set('x-synthetic-actor', user.id).send({ ...input(user.id), accepted: false }).expect(400);
        expect(await rows(provider.id)).toHaveLength(0);
    });
    it('a staff account cannot use its employer identity, even with an existing staff membership', async () => {
        const { user, business, provider } = await owner();
        const staff = await db.user.create({ data: { email: randomUUID() + '@invalid.example', passwordHash: 'SYNTHETIC', role: 'BUYER', isEmailVerified: true } });
        await db.dealerStaff.create({ data: { userId: staff.id, dealerProfileId: business.id, isActive: true } });
        await expect(service.accept(staff.id, input(staff.id))).rejects.toThrow('must own');
        await expect(service.accept(staff.id, input(user.id))).rejects.toThrow('active account changed');
        expect(await rows(provider.id)).toHaveLength(0); expect(business.userId).toBe(user.id);
    });
    it.each(['user', 'business', 'provider', 'unverified'])('rejects %s becoming unavailable before an idempotent repeat', async kind => {
        const { user, business, provider } = await owner(); await service.accept(user.id, input(user.id));
        if (kind === 'user') await db.user.update({ where: { id: user.id }, data: { deletedAt: new Date() } });
        if (kind === 'business') await db.dealerProfile.update({ where: { id: business.id }, data: { deletedAt: new Date() } });
        if (kind === 'provider') await db.contractorProfile.update({ where: { id: provider.id }, data: { deletedAt: new Date() } });
        if (kind === 'unverified') await db.user.update({ where: { id: user.id }, data: { isEmailVerified: false } });
        await expect(service.accept(user.id, input(user.id))).rejects.toThrow('must own');
        expect(await rows(provider.id)).toHaveLength(1);
    });
    it('database rejects rewriting/deleting consent and binding it to a different provider owner', async () => {
        const a = await owner(), b = await owner();
        await service.accept(a.user.id, input(a.user.id));
        await expect(db.$executeRaw(Prisma.sql`UPDATE provider_fee_acceptances SET channel = 'NATIVE' WHERE "contractorId" = ${a.provider.id}`)).rejects.toThrow();
        await expect(db.$executeRaw(Prisma.sql`DELETE FROM provider_fee_acceptances WHERE "contractorId" = ${a.provider.id}`)).rejects.toThrow();
        await expect(db.$executeRaw(Prisma.sql`INSERT INTO provider_fee_acceptances (id, "contractorId", "actorUserId", "policyVersion", "documentSha256", "documentText", channel)
            VALUES (${randomUUID()}, ${b.provider.id}, ${a.user.id}, ${PROVIDER_FEE_POLICY_VERSION}, ${PROVIDER_FEE_POLICY_SHA256}, ${PROVIDER_FEE_POLICY_TEXT}, 'WEB')`)).rejects.toThrow();
        expect(await rows(b.provider.id)).toHaveLength(0);
    });
    it('database keeps direct client roles blocked and validates document/channel bounds', async () => {
        const [table] = await db.$queryRaw<any[]>(Prisma.sql`SELECT relrowsecurity FROM pg_class WHERE oid = 'provider_fee_acceptances'::regclass`);
        expect(table.relrowsecurity).toBe(true);
        const policies = await db.$queryRaw<any[]>(Prisma.sql`SELECT * FROM pg_policy WHERE polrelid = 'provider_fee_acceptances'::regclass`);
        expect(policies).toHaveLength(0);
        const grants = await db.$queryRaw<any[]>(Prisma.sql`SELECT grantee FROM information_schema.role_table_grants WHERE table_name = 'provider_fee_acceptances' AND grantee IN ('PUBLIC', 'anon', 'authenticated')`);
        expect(grants).toHaveLength(0);
        const { user, provider } = await owner();
        for (const channel of ['ADMIN', '']) {
            await expect(db.$executeRaw(Prisma.sql`INSERT INTO provider_fee_acceptances (id, "contractorId", "actorUserId", "policyVersion", "documentSha256", "documentText", channel)
                VALUES (${randomUUID()}, ${provider.id}, ${user.id}, ${PROVIDER_FEE_POLICY_VERSION}, ${PROVIDER_FEE_POLICY_SHA256}, ${PROVIDER_FEE_POLICY_TEXT}, ${channel})`)).rejects.toThrow();
        }
    });

    async function feePayment(marked = true, corruptProof = false, testMode = true) {
        const o = await owner(), buyer = await owner();
        const accepted = await service.accept(o.user.id, input(o.user.id));
        const cap = await db.contractorCapability.create({ data: { contractorId: o.provider.id, serviceType: 'DELIVERY' } });
        const revision = await db.serviceOfferingRevision.create({ data: { capabilityId: cap.id, category: 'delivery', revision: 1, configuration: {}, createdById: o.user.id } });
        const policy = await quotationProviderFeePolicy(db, { capabilityId: cap.id, businessUserId: o.user.id });
        const q = await db.marketplaceQuotationSnapshot.create({ data: { customerId: buyer.user.id, revisionId: revision.id,
            snapshot: { businessUserId: o.user.id, capabilityId: cap.id, price: { grossPence: 10000, platformFeePence: 900, contractorPence: 9100 } },
            details: marked ? { providerFeePolicy: { ...policy, ...(corruptProof ? { documentSha256: '0'.repeat(64) } : {}) } } : {},
            expiresAt: new Date(Date.now() + 3600000) } });
        const hold = await db.marketplaceCapacityHold.create({ data: { quotationId: q.id, serviceDate: new Date('2027-01-04'),
            startMinute: 540, endMinute: 600, capacityLimit: 1, expiresAt: new Date(Date.now() + 3600000) } });
        const job = await db.serviceJob.create({ data: { customerId: buyer.user.id, contractorId: o.provider.id,
            serviceType: 'DELIVERY', title: 'Synthetic private fee accounting', status: 'ACCEPTED', acceptedAt: new Date(),
            expiresAt: new Date(Date.now() + 3600000), agreedAmountPence: 10000, platformFeeRate: new Prisma.Decimal('0.09'),
            platformFeePence: 900, contractorAmountPence: 9100 } });
        await db.marketplaceBooking.create({ data: { jobId: job.id, holdId: hold.id, mode: 'INSTANT', completionPolicyVersion: 1 } });
        const payment = await db.servicePayment.create({ data: { jobId: job.id, customerId: buyer.user.id, contractorId: o.provider.id,
            grossPence: 10000, platformFeeRate: new Prisma.Decimal('0.09'), platformFeePence: 900, contractorPence: 9100 } });
        const suffix = randomUUID();
        const session: any = { id: (testMode ? 'cs_test_' : 'cs_live_') + suffix, metadata: { type: 'SERVICE_JOB', paymentId: payment.id, jobId: job.id, userId: buyer.user.id },
            mode: 'payment', status: 'complete', payment_status: 'paid', amount_total: 10000, currency: 'gbp', livemode: !testMode, payment_intent: 'pi_' + suffix };
        const balance: any = { id: 'txn_' + suffix, object: 'balance_transaction', source: 'ch_' + suffix, type: 'charge', currency: 'gbp', amount: 10000,
            exchange_rate: null, status: 'available', fee: 170, net: 9830, fee_details: [{ type: 'stripe_fee', application: null, amount: 170, currency: 'gbp' }] };
        const charge: any = { id: 'ch_' + suffix, object: 'charge', payment_intent: session.payment_intent, currency: 'gbp', livemode: !testMode, amount: 10000,
            amount_captured: 10000, paid: true, captured: true, status: 'succeeded', payment_method_details: { type: 'card' },
            application_fee: null, application_fee_amount: null, transfer_data: null, on_behalf_of: null, balance_transaction: balance };
        const intent: any = { id: session.payment_intent, object: 'payment_intent', currency: 'gbp', livemode: !testMode, status: 'succeeded',
            amount: 10000, amount_received: 10000, amount_capturable: 0, latest_charge: charge };
        const stripe = { checkout: { sessions: { retrieve: jest.fn(async () => session) } }, paymentIntents: { retrieve: jest.fn(async () => intent) } };
        return { o, buyer, accepted, q, job, payment, session, balance, charge, intent, stripe,
            bind: (source: 'STANDARD_CARD_BALANCE_TRANSACTION' | 'PAYMENT_FEES_REPORT' | null = 'STANDARD_CARD_BALANCE_TRANSACTION') =>
                db.$transaction(tx => bindServicePaymentFeePolicy(tx, payment.id, { testMode, approvedFeeSource: source })),
            paid: () => db.servicePayment.update({ where: { id: payment.id }, data: { status: 'PAID', paidAt: new Date(),
                stripeCheckoutSessionId: session.id, stripePaymentIntentId: intent.id } }),
            reconcile: () => reconcileServicePaymentFeeEvidence(db, stripe, payment.id, testMode),
        };
    }
    it('reviews a verified allocation without changing payment history and rejects concurrent changes', async () => {
        const f = await feePayment(); await f.bind(); await f.paid(); await f.reconcile();
        const original = await db.servicePayment.findUniqueOrThrow({ where: { id: f.payment.id } });
        const empty = async () => ({ object: 'list', has_more: false, data: [] });
        const charge = { ...f.charge, balance_transaction: f.balance.id, refunded: false, disputed: false, amount_refunded: 0 };
        const stripe: any = { transfers: { list: empty }, refunds: { list: empty }, disputes: { list: empty }, charges: { retrieve: async () => charge } };
        const read = () => reviewPaymentAdjustments(db, f.job.id, true, async () => stripe);
        expect(await read()).toMatchObject({ status: 'ALLOCATION_ONLY', commissionPence: 900, supplierNetBeforeTransfersPence: 8930 });
        expect(await db.servicePayment.findUniqueOrThrow({ where: { id: f.payment.id } })).toEqual(original);
        stripe.charges.retrieve = async () => {
            await db.servicePayment.update({ where: { id: f.payment.id }, data: { externalDisputeId: 'dp_race' } });
            return charge;
        };
        expect(await read()).toEqual({ status: 'REVIEW_REQUIRED', reason: 'PAYMENT_CHANGED' });
    });
    it('blocks new receipt authority after a synthetic live-mode retained dispute fee without rewriting history', async () => {
        const f = await feePayment(true, false, false);
        await f.bind(); await f.paid();
        expect(await f.reconcile()).toMatchObject({status:'VERIFIED'});
        const jobId = f.job.id, paymentId = f.payment.id;
        const empty = {object:'list',has_more:false,data:[]};
        const id = 'dp_' + randomUUID();
        let fee = 0;
        const client = async ():Promise<any> => ({
            transfers:{list:async()=>empty}, refunds:{list:async()=>empty},
            charges:{retrieve:async()=>({...f.charge,balance_transaction:f.balance.id,disputed:true,refunded:false,amount_refunded:0})},
            disputes:{list:async()=>({...empty,data:[{object:'dispute',id,charge:f.charge.id,payment_intent:f.intent.id,
                amount:10000,currency:'gbp',livemode:true,status:'lost',balance_transactions:[{
                    object:'balance_transaction',id:'txn_dispute_'+id,source:id,type:'adjustment',reporting_category:'dispute',
                    currency:'gbp',amount:-10000,net:-10000-fee,status:'available',fee,
                    fee_details:fee?[{type:'stripe_fee',currency:'gbp',amount:fee}]:[],
                }]}]})},
        });
        const read = () => reviewPaymentAdjustments(db,jobId,false,client);
        const first = await read();
        expect(first).toMatchObject({status:'ALLOCATION_ONLY',commissionPence:0,reversedCommissionPence:900,remainingPence:-170});
        if (!('reviewId' in first)) throw Error('Expected principal-only receipt review');
        const write = (body:unknown) => recordSupplierReceipt(db,jobId,false,client,'admin',body);
        const prior = {reference:randomUUID(),amountPence:100,reviewId:first.reviewId};
        const saved = await write(prior);
        const before = await db.servicePayment.findUniqueOrThrow({where:{id:paymentId}});
        const history = await supplierReceipts(db,jobId,false);
        fee = 2000;
        expect(await read()).toEqual({status:'REVIEW_REQUIRED',reason:'DISPUTE_FEE_AUTHORITY_REQUIRED'});
        await expect(write({...prior,reference:randomUUID(),amountPence:70})).rejects.toThrow();
        expect(await write(prior)).toEqual(saved);
        expect(await supplierReceipts(db,jobId,false)).toEqual(history);
        expect(await db.servicePayment.findUniqueOrThrow({where:{id:paymentId}})).toEqual(before);
        const correction = await write({cancelsId:saved.id});
        expect(await write({cancelsId:saved.id})).toEqual(correction);
        expect((await supplierReceipts(db,jobId,false)).reduce((n,r)=>n+r.amountPence,0)).toBe(0);
        expect(await read()).toEqual({status:'REVIEW_REQUIRED',reason:'DISPUTE_FEE_AUTHORITY_REQUIRED'});
    });
    it('serialises external receipts, caps recovery, preserves corrections and isolates payment modes', async () => {
        const f = await feePayment(); await f.bind(); await f.paid(); await f.reconcile();
        const jobId = f.job.id, paymentId = f.payment.id, destination = 'acct_' + randomUUID(), id = 'tr_' + randomUUID();
        await db.user.update({ where: { id: f.o.user.id }, data: { stripeConnectAccountId: destination } });
        await db.servicePayment.update({ where: { id: paymentId }, data: { stripeTransferId: id } });
        const empty = { object: 'list', has_more: false, data: [] };
        const transfer = { id, object: 'transfer', currency: 'gbp', livemode: false, destination,
            source_transaction: f.charge.id, transfer_group: 'service-job-' + jobId, metadata: { serviceJobId: jobId, servicePaymentId: paymentId },
            amount: 9100, amount_reversed: 0, reversed: false, reversals: empty };
        const stripe: any = { transfers: { list: async () => ({ ...empty, data: [transfer] }) },
            refunds: { list: async () => empty }, disputes: { list: async () => empty },
            charges: { retrieve: async () => ({ ...f.charge, balance_transaction: f.balance.id, refunded: false, disputed: false, amount_refunded: 0 }) } };
        const read = async () => {
            const result = await reviewPaymentAdjustments(db, jobId, true, async () => stripe);
            if (!('reviewId' in result)) throw Error(JSON.stringify(result));
            return result;
        };
        const write = (body: unknown) => recordSupplierReceipt(db, jobId, true, async () => stripe, 'admin', body);
        const { reviewId, remainingPence } = await read();
        expect(remainingPence).toBe(-170);
        const a = { reference: randomUUID(), amountPence: 100, reviewId }, b = { ...a, reference: randomUUID() };
        for (const change of [{ amountPence: 171 }, { amountPence: -1 }, { amountPence: 0.5 }, { actorId: 'fake' }, { reference: 'trr_fake' }])
            await expect(write({ ...a, ...change })).rejects.toThrow();
        const results = await Promise.allSettled([write(a), write(b)]);
        expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
        const saved = (await supplierReceipts(db, jobId, true))[0];
        expect(await supplierReceipts(db, jobId, false)).toEqual([]);
        expect(await write({ ...a, reference: saved.reference })).toEqual({ id: saved.id });
        expect(await read()).toMatchObject({ recoveredPence: 100, remainingPence: -70 });
        await expect(write({ ...b, reference: randomUUID(), amountPence: 10 })).rejects.toThrow();
        const correction = () => recordSupplierReceipt(db, jobId, true, async () => { throw Error('offline'); }, 'other', { cancelsId: saved.id });
        const reversal = await correction();
        expect(await correction()).toEqual(reversal);
        await expect(write({ cancelsId: reversal.id })).rejects.toThrow();
        await expect(db.supplierRecovery.delete({ where: { id: saved.id } })).rejects.toThrow();
        await expect(db.supplierRecovery.update({ where: { id: saved.id }, data: { amountPence: 1 } })).rejects.toThrow();
        expect(await read()).toMatchObject({ recoveredPence: 0, remainingPence: -170 });
        await write({ reference: randomUUID(), amountPence: 170, reviewId: (await read()).reviewId });
        expect(await read()).toMatchObject({ remainingPence: 0 });
    });
    async function verifiedCompany(f: Awaited<ReturnType<typeof feePayment>>) {
        await db.dealerProfile.update({where:{id:f.o.business.id},data:{isVerified:true,kyc:{create:{
            status:'APPROVED',companyHouseName:'Original synthetic company',companyRegistrationNumber:'12345678',
            businessRegisteredAddress:'Synthetic billing address',representativeName:'Test',representativePosition:'Director',
            vatNumber:'',personOfSignificantControl:'Test',directorName:'Test',businessWebsite:'https://example.invalid',
        }}}});
    }

    it('restores only the incremental commission when lost principal is later recovered', async () => {
        const f = await feePayment(); await f.bind(); await f.paid(); await f.reconcile(); await verifiedCompany(f);
        const jobId = f.job.id;
        await db.serviceJob.update({where:{id:jobId},data:{completedAt:new Date(),confirmedAt:new Date()}});
        const empty = {object:'list',has_more:false,data:[]};
        const movement = (amount:number,id:string) => ({object:'balance_transaction',id,source:'du_test',
            type:'adjustment',reporting_category:amount<0?'dispute':'dispute_reversal',currency:'gbp',amount,net:amount,
            status:'available',fee:0,fee_details:[]});
        const movements = [movement(-10000,'txn_loss')];
        const client = async ():Promise<any> => ({
            transfers:{list:async()=>empty},refunds:{list:async()=>empty},
            charges:{retrieve:async()=>({...f.charge,balance_transaction:f.balance.id,disputed:true,refunded:false,amount_refunded:0})},
            disputes:{list:async()=>({...empty,data:[{object:'dispute',id:'du_test',charge:f.charge.id,payment_intent:f.intent.id,
                amount:10000,currency:'gbp',livemode:false,status:'lost',balance_transactions:movements}]})},
        });
        const save = async () => {
            const result = await reviewPaymentAdjustments(db,jobId,true,client);
            if (result.status !== 'ALLOCATION_ONLY') throw Error(JSON.stringify(result));
            return prepareCommissionPreviews(db,jobId,true,client,'admin',{reviewId:result.reviewId});
        };
        const initial = await save();
        expect(initial.map(r=>r.amountPence)).toEqual([900,-900]);
        movements.push(movement(4000,'txn_return'));
        const adjusted = await save();
        expect(adjusted[2]).toMatchObject({kind:'ADDITIONAL_CHARGE',amountPence:360,balancePence:360,originalNumber:initial[0].number});
        expect(await save()).toEqual(adjusted);
    });

    it('keeps private sandbox originals, credits only the new difference and preserves the original billing identity', async () => {
        const f = await feePayment(); await f.bind(); await f.paid(); await f.reconcile();
        const jobId = f.job.id, paymentId = f.payment.id;
        const empty = { object:'list', has_more:false, data:[] };
        let refunded = 0;
        const stripe: any = {
            transfers:{ list:async () => empty }, disputes:{ list:async () => empty },
            charges:{ retrieve:async () => ({ ...f.charge, balance_transaction:f.balance.id, disputed:false,
                amount_refunded:refunded, refunded:refunded===10000 }) },
            refunds:{ list:async () => ({ ...empty, data:[4000,6000].slice(0,refunded===0?0:refunded===4000?1:2).map((amount,i)=>({
                object:'refund',id:'re_'+i,charge:f.charge.id,payment_intent:f.intent.id,currency:'gbp',amount,status:'succeeded',
                balance_transaction:{object:'balance_transaction',id:'txn_refund_'+i,source:'re_'+i,type:'refund',currency:'gbp',
                    amount:-amount,net:-amount,fee:0,fee_details:[],status:'available'},
            })) }) },
        };
        const client = async () => stripe;
        const read = async () => {
            const r = await reviewPaymentAdjustments(db,jobId,true,client);
            if (r.status !== 'ALLOCATION_ONLY') throw Error(JSON.stringify(r));
            return { reviewId:r.reviewId };
        };
        const save = (body:unknown, mode=true) => prepareCommissionPreviews(db,jobId,mode,client,'admin',body);
        const update = async (value:number) => {
            refunded=value;
            await db.servicePayment.update({where:{id:paymentId},data:{refundAmountPence:value}});
        };
        const first = await read();
        await expect(save(first,false)).rejects.toThrow();
        await expect(commissionPreviews(db,jobId,false)).rejects.toThrow();
        await expect(save({...first,amountPence:1})).rejects.toThrow();
        await expect(save(first)).rejects.toThrow();
        await db.serviceJob.update({where:{id:jobId},data:{completedAt:new Date(),confirmedAt:new Date()}});
        await expect(save(await read())).rejects.toThrow();
        await verifiedCompany(f);
        await update(4000);
        await expect(save(first)).rejects.toThrow();
        const current = await read();
        const [rows,retry] = await Promise.all([save(current),save(current)]);
        expect(retry).toEqual(rows);
        expect(rows.map(r=>[r.kind,r.amountPence,r.balancePence])).toEqual([['INVOICE',900,900],['CREDIT',-360,540]]);
        expect(rows[1].originalNumber).toBe(rows[0].number);
        await db.dealerKyc.update({where:{dealerProfileId:f.o.business.id},data:{companyHouseName:'Changed company'}});
        await update(10000);
        const full = await save(await read());
        expect(full[2]).toMatchObject({originalNumber:rows[0].number,amountPence:-540,balancePence:0,
            snapshot:{parties:{customer:{name:'Original synthetic company'}},commissionVatPence:0,excludedCosts:{retainedProcessingFeePence:170}}});
        expect(await save(await read())).toEqual(full);
        expect(await commissionPreviews(db,jobId,true)).toEqual(full);
        await expect(db.serviceCommissionPreview.delete({where:{number:rows[0].number}})).rejects.toThrow();
        await expect(db.serviceCommissionPreview.update({where:{number:rows[1].number},data:{amountPence:-1}})).rejects.toThrow();
        await expect(db.serviceCommissionPreview.create({data:{...rows[1],snapshot:{},number:'TEST-invalid',revision:4}})).rejects.toThrow();
    });
    const feeRows = (paymentId: string) => db.$queryRaw<any[]>(Prisma.sql`SELECT * FROM service_payment_fee_evidence WHERE "paymentId"=${paymentId}`);
    const policyRows = (paymentId: string) => db.$queryRaw<any[]>(Prisma.sql`SELECT * FROM service_payment_fee_policies WHERE "paymentId"=${paymentId}`);
    it('binds one policy across concurrent retries before charging and never changes the agreed amount', async () => {
        const f = await feePayment();
        const results = await Promise.all(Array.from({ length: 6 }, () => f.bind()));
        expect(results.every(r => r.status === 'BOUND')).toBe(true);
        const policies = await policyRows(f.payment.id);
        expect(policies).toHaveLength(1);
        expect(policies[0]).toMatchObject({ quotationId: f.q.id, acceptanceId: f.accepted.id, testMode: true });
        expect(await db.servicePayment.findUnique({ where: { id: f.payment.id } })).toEqual(f.payment);
        await f.paid(); expect(await f.bind()).toEqual({ status: 'BOUND' });
        expect(await policyRows(f.payment.id)).toEqual(policies);
        await expect(f.bind('PAYMENT_FEES_REPORT')).rejects.toThrow('requires reconciliation');
    });
    it('leaves legacy payments untouched and makes no Stripe calls', async () => {
        const f = await feePayment(false);
        expect(await f.bind()).toEqual({ status: 'LEGACY_UNCHANGED' });
        await f.paid();
        expect(await f.reconcile()).toEqual({ status: 'LEGACY_UNCHANGED' });
        expect(await policyRows(f.payment.id)).toHaveLength(0); expect(await feeRows(f.payment.id)).toHaveLength(0);
        expect(f.stripe.checkout.sessions.retrieve).not.toHaveBeenCalled();
    });
    it('rejects an altered quotation consent and cannot adopt an already charged marked payment', async () => {
        const corrupt = await feePayment(true, true);
        await expect(corrupt.bind()).rejects.toThrow('requires reconciliation');
        expect(await policyRows(corrupt.payment.id)).toHaveLength(0);
        const charged = await feePayment(); await charged.paid();
        await expect(charged.bind()).rejects.toThrow('requires reconciliation');
        expect(await charged.reconcile()).toEqual({ status: 'REVIEW_REQUIRED', reason: 'ACCOUNTING_BINDING' });
        expect(charged.stripe.checkout.sessions.retrieve).not.toHaveBeenCalled();
    });
    it('persists canonical original fee once across concurrent deliveries and replays a lost acknowledgement', async () => {
        const f = await feePayment(); await f.bind(); await f.paid();
        const before = await db.servicePayment.findUnique({ where: { id: f.payment.id } });
        const results = await Promise.all(Array.from({ length: 6 }, () => f.reconcile()));
        expect(results.every(r => r.status === 'VERIFIED')).toBe(true);
        const saved = await feeRows(f.payment.id); expect(saved).toHaveLength(1);
        expect(saved[0]).toMatchObject({ processingFeePence: 170, grossPence: 10000, chargeId: f.charge.id, balanceTransactionId: f.balance.id });
        expect(await f.reconcile()).toMatchObject({ status: 'VERIFIED', processingFeePence: 170 });
        expect(await feeRows(f.payment.id)).toEqual(saved);
        expect(await db.servicePayment.findUnique({ where: { id: f.payment.id } })).toEqual(before);
    });
    it.each([null, 'PAYMENT_FEES_REPORT'] as const)('does not invent fees for unreviewed source %s', async source => {
        const f = await feePayment(); await f.bind(source); await f.paid();
        expect(await f.reconcile()).toEqual({ status: 'REVIEW_REQUIRED', reason: 'FEE_SOURCE' });
        expect(await feeRows(f.payment.id)).toHaveLength(0); expect(f.stripe.checkout.sessions.retrieve).not.toHaveBeenCalled();
    });
    it('keeps unpaid and missing asynchronous fee evidence pending, then recovers', async () => {
        const f = await feePayment(); await f.bind();
        expect(await f.reconcile()).toEqual({ status: 'PENDING', reason: 'PAYMENT_PENDING' });
        expect(f.stripe.checkout.sessions.retrieve).not.toHaveBeenCalled();
        await f.paid(); f.charge.balance_transaction = null;
        expect(await f.reconcile()).toEqual({ status: 'PENDING', reason: 'BALANCE_TRANSACTION_PENDING' });
        expect(await feeRows(f.payment.id)).toHaveLength(0);
        f.charge.balance_transaction = f.balance;
        expect(await f.reconcile()).toMatchObject({ status: 'VERIFIED' });
    });
    it('rejects a changed payment binding during Stripe reads without writing evidence', async () => {
        const f = await feePayment(); await f.bind(); await f.paid();
        f.stripe.paymentIntents.retrieve.mockImplementationOnce(async () => {
            await db.servicePayment.update({ where: { id: f.payment.id }, data: { stripePaymentIntentId: 'pi_changed_' + randomUUID() } });
            return f.intent;
        });
        expect(await f.reconcile()).toEqual({ status: 'REVIEW_REQUIRED', reason: 'BINDING' });
        expect(await feeRows(f.payment.id)).toHaveLength(0);
    });
    it('rejects an account-mode mismatch before any API read', async () => {
        const f = await feePayment(); await f.bind(); await f.paid();
        expect(await reconcileServicePaymentFeeEvidence(db, f.stripe, f.payment.id, false)).toEqual({ status: 'REVIEW_REQUIRED', reason: 'BINDING' });
        expect(f.stripe.checkout.sessions.retrieve).not.toHaveBeenCalled();
    });
    it('retains original evidence when a later response conflicts instead of overwriting accounting', async () => {
        const f = await feePayment(); await f.bind(); await f.paid(); await f.reconcile();
        const saved = await feeRows(f.payment.id);
        f.balance.fee = 200; f.balance.net = 9800; f.balance.fee_details[0].amount = 200;
        await expect(f.reconcile()).rejects.toThrow('Stored processor fee evidence differs');
        expect(await feeRows(f.payment.id)).toEqual(saved);
    });
    it('database rejects mutable consent/evidence and reassignment of payment identity', async () => {
        const f = await feePayment(); await f.bind(); await f.paid(); await f.reconcile();
        for (const table of ['service_payment_fee_policies', 'service_payment_fee_evidence']) {
            await expect(db.$executeRawUnsafe('UPDATE ' + table + ' SET "paymentId"="paymentId" WHERE "paymentId"=$1', f.payment.id)).rejects.toThrow('append-only');
            await expect(db.$executeRawUnsafe('DELETE FROM ' + table + ' WHERE "paymentId"=$1', f.payment.id)).rejects.toThrow('append-only');
        }
        await expect(db.servicePayment.update({ where: { id: f.payment.id }, data: { grossPence: 10001 } })).rejects.toThrow('immutable');
        await expect(db.servicePayment.update({ where: { id: f.payment.id }, data: { stripePaymentIntentId: 'pi_reassigned' } })).rejects.toThrow('immutable');
        // The original fee remains an original-charge fact after a refund; no fee credit is inferred.
        await db.servicePayment.update({ where: { id: f.payment.id }, data: { status: 'REFUNDED', refundAmountPence: 10000 } });
        expect(await f.reconcile()).toMatchObject({ status: 'VERIFIED', processingFeePence: 170 });
    });
    it('database rejects cross-payment evidence and keeps both accounting tables private', async () => {
        const f = await feePayment(); await f.bind(); await f.paid();
        await expect(db.$executeRaw(Prisma.sql`INSERT INTO service_payment_fee_evidence
            ("paymentId","checkoutSessionId","paymentIntentId","chargeId","balanceTransactionId","grossPence","processingFeePence")
            VALUES (${f.payment.id},'cs_wrong','pi_wrong','ch_wrong','txn_wrong',10000,170)`)).rejects.toThrow('must match');
        const tables = await db.$queryRaw<any[]>(Prisma.sql`SELECT relname,relrowsecurity FROM pg_class WHERE relname IN ('service_payment_fee_policies','service_payment_fee_evidence')`);
        expect(tables).toHaveLength(2); expect(tables.every(t => t.relrowsecurity)).toBe(true);
        const grants = await db.$queryRaw<any[]>(Prisma.sql`SELECT grantee FROM information_schema.role_table_grants
            WHERE table_name IN ('service_payment_fee_policies','service_payment_fee_evidence') AND grantee IN ('PUBLIC','anon','authenticated')`);
        expect(grants).toHaveLength(0);
    });

    it('captures original fee evidence through the normal paid-payment handler without changing provider allocation', async () => {
        const f = await feePayment(); await f.bind();
        await db.servicePayment.update({ where: { id: f.payment.id }, data: { stripeCheckoutSessionId: f.session.id } });
        const notices = { create: jest.fn().mockResolvedValue({}) }, email = { sendBrandedEmail: jest.fn().mockResolvedValue({}) };
        const payments = { getStripeClient: async () => f.stripe, isStripeInTestMode: () => true };
        const services = new ServicesService(db, notices as any, email as any, payments as any, { get: () => undefined } as any);
        await services.markPaid(f.job.id, f.payment.id, f.intent.id);
        expect(await feeRows(f.payment.id)).toHaveLength(1);
        const paid = await db.servicePayment.findUniqueOrThrow({ where: { id: f.payment.id } });
        expect(paid).toMatchObject({ status: 'PAID', grossPence: 10000, contractorPence: 9100, platformFeePence: 900, stripeTransferId: null });
        expect(email.sendBrandedEmail.mock.calls.some(call => JSON.stringify(call).includes('final net amount requires verified payment evidence'))).toBe(true);
        const count = notices.create.mock.calls.length;
        await services.markPaid(f.job.id, f.payment.id, f.intent.id);
        expect(notices.create).toHaveBeenCalledTimes(count);
        expect(await feeRows(f.payment.id)).toHaveLength(1);
        expect(f.stripe.paymentIntents.retrieve).toHaveBeenCalledWith(f.intent.id, { expand: ['latest_charge.balance_transaction'] }, { timeout: 4000, maxNetworkRetries: 0 });
    });
    it('keeps paid state when the balance transaction is delayed and captures it on a repeated paid event', async () => {
        const f = await feePayment(); await f.bind();
        await db.servicePayment.update({ where: { id: f.payment.id }, data: { stripeCheckoutSessionId: f.session.id } });
        f.charge.balance_transaction = null;
        const services = new ServicesService(db, { create: async () => ({}) } as any, { sendBrandedEmail: async () => ({}) } as any,
            { getStripeClient: async () => f.stripe, isStripeInTestMode: () => true } as any, { get: () => undefined } as any);
        await services.markPaid(f.job.id, f.payment.id, f.intent.id);
        expect((await db.servicePayment.findUniqueOrThrow({ where: { id: f.payment.id } })).status).toBe('PAID');
        expect(await feeRows(f.payment.id)).toHaveLength(0);
        f.charge.balance_transaction = f.balance;
        await services.markPaid(f.job.id, f.payment.id, f.intent.id);
        expect(await feeRows(f.payment.id)).toHaveLength(1);
    });
});
