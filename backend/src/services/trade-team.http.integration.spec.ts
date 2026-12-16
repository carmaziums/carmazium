import { Test } from '@nestjs/testing';
import { ValidationPipe } from '@nestjs/common';
import { ThrottlerModule } from '@nestjs/throttler';
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { User } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from '../auth/auth.service';
import { dealerWorkspaceMiddleware } from '../dealers/dealer-workspace-context';
import { PartnerAgreementService } from '../partner-agreement/partner-agreement.service';
import { TradeTeamController } from './trade-team.controller';
import { TradeTeamService } from './trade-team.service';
import { ServicesController } from './services.controller';
import { ServicesService } from './services.service';

const request = require('supertest');
const session = require('express-session');
const signature = require('cookie-signature');
const integration = process.env.TRADE_POSTGRES_TEST === '1' ? describe : describe.skip;
const network = process.env.TRADE_TEAM_AUTH_NETWORK_TEST === '1';

integration('TradeXchange capability and staff HTTP authorization with real PostgreSQL', () => {
    let db: PrismaService;
    let identities: Array<{ email: string; id?: string }> = [];
    const tokens = [process.env.TRADE_TEAM_OWNER_TOKEN, process.env.TRADE_TEAM_STAFF_TOKEN];
    const evidence: Record<string, unknown> = {};
    const completed = new Set<string>();
    const prior = { enforce: process.env.PARTNER_AGREEMENT_ENFORCE, legal: process.env.PARTNER_AGREEMENT_LEGAL_REVIEW_COMPLETE };
    beforeAll(async () => {
        const url = new URL(process.env.DATABASE_URL || '');
        if (url.hostname !== '127.0.0.1' || url.port !== '5432' || url.pathname !== '/carmazium_damage_qa')
            throw new Error('Disposable local database required');
        db = new PrismaService();
        if (network) {
            if (process.env.SUPABASE_URL !== 'https://bwtnzmevjlowwronylxm.supabase.co' || tokens.some(t => !t))
                throw new Error('Both authorised bearer sessions and explicit project required');
            const auth = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
            for (const token of tokens) {
                const { data, error } = await auth.auth.getUser(token);
                if (error || !data.user?.email || !data.user.email_confirmed_at) throw new Error('Authorised confirmed sign-in required');
                identities.push({ id: data.user.id, email: data.user.email.toLowerCase() });
            }
            if (identities[0].id === identities[1].id) throw new Error('Two distinct signed-in accounts required');
            // Never overwrite a retained local account. AuthService uses its real email fallback.
            if (await db.user.count({ where: { OR: identities.flatMap(i => [{ id: i.id }, { email: i.email }]) } }))
                throw new Error('Authorised identity already exists in QA; preserve it and use a clean disposable setup');
        } else {
            identities = ['owner', 'staff'].map(role => ({ email: role + '-' + randomUUID() + '@invalid.example' }));
        }
    }, 30000);
    afterAll(async () => {
        if (prior.enforce === undefined) delete process.env.PARTNER_AGREEMENT_ENFORCE; else process.env.PARTNER_AGREEMENT_ENFORCE = prior.enforce;
        if (prior.legal === undefined) delete process.env.PARTNER_AGREEMENT_LEGAL_REVIEW_COMPLETE; else process.env.PARTNER_AGREEMENT_LEGAL_REVIEW_COMPLETE = prior.legal;
        if (db) {
            if (identities.length) expect(await db.user.count({ where: { email: { in: identities.map(i => i.email) } } })).toBe(0);
            await db.$disconnect();
        }
        if (network && completed.size === 3 && process.env.TRADE_TEAM_AUTH_EVIDENCE_PATH) {
            writeFileSync(process.env.TRADE_TEAM_AUTH_EVIDENCE_PATH, JSON.stringify({
                verifiedAt: new Date().toISOString(), authentication: 'Two distinct existing confirmed Supabase sign-ins; real application bearer verification',
                transport: 'Real Nest HTTP controllers, guards, workspace middleware and validation; no browser/native UI',
                database: 'Local PostgreSQL; synthetic identity projections, business, KYC, membership and job; all writes rolled back',
                evidence, rollbackVerified: true, notifications: 'Mocked; no external messages', productionChanged: false,
                limits: ['Actual account authentication; membership/permissions/eligibility are local test fixtures.',
                    'No storage, Stripe, road routing, commercial acceptance or physical-device verification.'],
            }, null, 2) + '\n');
        }
    });
    async function fixture(run: (f: any) => Promise<void>) {
        const rollback = new Error('Owned QA transaction rollback');
        try {
            await db.$transaction(async tx => {
                // The outer harness owns the connection; Nest must not disconnect an interactive transaction.
                const client = new Proxy(tx, { get(target, key) { return key === 'onModuleDestroy' ? async () => {} : Reflect.get(target, key); } }) as unknown as PrismaService;
                // Existing production schema, replayed only within the rolled-back QA transaction.
                const sql = readFileSync(resolve(__dirname, '../../prisma/manual-migrations/20260913_trade_exchange_team_roles.sql'), 'utf8');
                for (let statement of sql.split(';')) {
                    statement = statement.replace(/--[^\n]*/g, '').trim();
                    if (statement && !/^(BEGIN|COMMIT|REVOKE)\b/i.test(statement)) await tx.$executeRawUnsafe(statement);
                }
                await tx.$executeRawUnsafe('ALTER TABLE trade_service_team_permissions ADD COLUMN IF NOT EXISTS "staffUserId" text, ADD COLUMN IF NOT EXISTS "canView" boolean NOT NULL DEFAULT false, ADD COLUMN IF NOT EXISTS "canChat" boolean NOT NULL DEFAULT false');
                process.env.PARTNER_AGREEMENT_ENFORCE = 'false';
                process.env.PARTNER_AGREEMENT_LEGAL_REVIEW_COMPLETE = 'false';
                const users: User[] = [];
                for (const identity of identities) users.push(await tx.user.create({ data: { email: identity.email, passwordHash: 'SYNTHETIC_QA', role: 'DEALER', isEmailVerified: true } }));
                const [owner, staff] = users;
                const dealer = await tx.dealerProfile.create({ data: { userId: owner.id, companyName: 'Synthetic existing shared business', vatNumber: 'SYNTHETIC-' + randomUUID(), businessAddress: 'Synthetic address', isVerified: true } });
                const kyc = await tx.dealerKyc.create({ data: { dealerProfileId: dealer.id, status: 'APPROVED', companyHouseName: dealer.companyName, representativeName: 'Synthetic Owner', representativePosition: 'Director', vatNumber: dealer.vatNumber, companyRegistrationNumber: 'SYNTHETIC', personOfSignificantControl: 'Synthetic', directorName: 'Synthetic', businessWebsite: 'https://example.invalid', businessRegisteredAddress: 'Synthetic' } });
                await tx.dealerStaff.create({ data: { userId: staff.id, dealerProfileId: dealer.id, role: 'SALES_AGENT', isActive: true } });
                // The real staff account may also own a separate business; scope must never silently switch.
                const personalBusiness = await tx.dealerProfile.create({ data: { userId: staff.id, companyName: 'Synthetic independent business', vatNumber: 'SYNTHETIC-' + randomUUID() } });
                const notify = { create: jest.fn().mockResolvedValue({}) };
                const team = new TradeTeamService(client, notify as any);
                const services = new ServicesService(client, notify as any, { sendBrandedEmail: jest.fn() } as any, {} as any, { get: () => undefined } as any);
                const auth = new AuthService(client, {} as any);
                const mod = await Test.createTestingModule({
                    imports: [ThrottlerModule.forRoot([{ ttl: 60000, limit: 1000 }])],
                    controllers: [TradeTeamController, ServicesController],
                    providers: [{ provide: PrismaService, useValue: client }, { provide: AuthService, useValue: auth },
                        { provide: TradeTeamService, useValue: team }, { provide: ServicesService, useValue: services },
                        { provide: PartnerAgreementService, useValue: new PartnerAgreementService(client) }],
                }).compile();
                const app = mod.createNestApplication({ logger: false });
                const store = new session.MemoryStore(), secret = randomUUID();
                app.use(session({ store, secret, name: 'sid', resave: false, saveUninitialized: false }));
                app.use(dealerWorkspaceMiddleware);
                app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } }));
                await app.init();
                const headers: Record<string, string>[] = [];
                for (let i = 0; i < users.length; i++) {
                    if (network) headers.push({ Authorization: 'Bearer ' + tokens[i] });
                    else {
                        const id = randomUUID();
                        await new Promise<void>((yes, no) => store.set(id, { cookie: { maxAge: 600000 }, userId: users[i].id }, (e: any) => e ? no(e) : yes()));
                        headers.push({ Cookie: 'sid=' + encodeURIComponent('s:' + signature.sign(id, secret)) });
                    }
                }
                const http = (actor: number, method: string, path: string, workspace = 'dealer:' + dealer.id) =>
                    (request(app.getHttpServer()) as any)[method](path).set(headers[actor]).set('x-carmazium-workspace', workspace);
                try {
                    const legacyHttp = (actor: number, method: string, path: string) => (request(app.getHttpServer()) as any)[method](path).set(headers[actor]);
                    await run({ tx, client, owner, staff, dealer, personalBusiness, kyc, team, services, notify, app, http, legacyHttp });
                    expect(await tx.user.count({ where: { id: { in: users.map(u => u.id) }, role: 'DEALER' } })).toBe(2);
                    expect(await tx.dealerProfile.count({ where: { userId: owner.id } })).toBe(1);
                    expect(await tx.dealerKyc.findUnique({ where: { id: kyc.id } })).toEqual(kyc);
                    expect(await tx.contractorProfile.count({ where: { userId: staff.id } })).toBe(0);
                } finally { await app.close(); }
                throw rollback;
            }, { timeout: 120000 });
        } catch (error) { if (error !== rollback) throw error; }
    }

    it('enforces real HTTP ownership/workspace and reuses one business/KYC across capability applications', async () => {
        await fixture(async ({ tx, owner, dealer, http, app, notify }: any) => {
            const path = '/services/team/capabilities/';
            await request(app.getHttpServer()).post(path + 'DELIVERY').expect(401);
            if (network) await request(app.getHttpServer()).post(path + 'DELIVERY').set('Authorization', 'Bearer invalid').expect(401);
            await http(1, 'post', path + 'DELIVERY').expect(403);
            await http(0, 'post', path + 'DELIVERY', 'personal').expect(403);
            await http(0, 'post', path + 'DELIVERY', 'dealer:unrelated').expect(403);
            for (const invalid of ['FINANCE', 'WARRANTY', 'INVALID']) await http(0, 'post', path + invalid).expect(400);
            expect(await tx.contractorProfile.count({ where: { userId: owner.id } })).toBe(0);
            const first = await http(0, 'post', path + 'DELIVERY').expect(201);
            const cap = first.body.data;
            expect(cap.status).toBe('PENDING');
            const count = notify.create.mock.calls.length;
            await http(0, 'post', path + 'DELIVERY').expect(201).expect((r: any) => expect(r.body.data.id).toBe(cap.id));
            expect(notify.create.mock.calls.length).toBe(count);
            await http(0, 'post', path + 'INSPECTION').expect(201);
            expect(await tx.contractorProfile.count({ where: { userId: owner.id } })).toBe(1);
            expect(await tx.contractorCapability.count({ where: { contractorId: cap.contractorId } })).toBe(2);
            await tx.contractorCapability.update({ where: { id: cap.id }, data: { status: 'SUSPENDED' } });
            await http(0, 'post', path + 'DELIVERY').expect(409);
            expect((await tx.contractorCapability.findUniqueOrThrow({ where: { id: cap.id } })).status).toBe('SUSPENDED');
            await tx.contractorCapability.update({ where: { id: cap.id }, data: { status: 'REJECTED', verificationStatus: 'VERIFIED', verificationExpiresAt: new Date(Date.now() + 86400000) } });
            await http(0, 'post', path + 'DELIVERY').expect(201).expect((r: any) => expect(r.body.data).toMatchObject({ id: cap.id, status: 'PENDING', verificationStatus: 'IN_REVIEW', verificationExpiresAt: null }));
            expect((await tx.contractorProfile.findUniqueOrThrow({ where: { id: cap.contractorId } })).businessName).toBe(dealer.companyName);
            evidence.capabilities = { anonymousDenied: true, invalidBearerDenied: network, staffDenied: true, personalAndUnrelatedScopeDenied: true, closedCategoriesDenied: true, oneSharedProfile: true, twoPendingCapabilities: true, suspendedDenied: true, rejectionReapplicationVerified: true, duplicateNoticePrevented: true };
        });
        completed.add('capabilities');
    }, 120000);

    it('checks owner grants, strict booleans, staff action scope, audit identity and immediate revocation through HTTP', async () => {
        await fixture(async ({ tx, owner, staff, dealer, personalBusiness, http }: any) => {
            await http(0, 'post', '/services/team/capabilities/DELIVERY').expect(201);
            const provider = await tx.contractorProfile.findUniqueOrThrow({ where: { userId: owner.id } });
            const permission = { email: staff.email, deliveryEnabled: true, inspectionEnabled: false, canView: true, canChat: false, canQuote: false, canManage: false, canComplete: false };
            const endpoint = '/services/team/permissions';
            await http(1, 'put', endpoint).send(permission).expect(403);
            await http(0, 'put', endpoint).send({ ...permission, canManage: 'false' }).expect(400);
            await http(0, 'put', endpoint).send({ ...permission, unexpected: true }).expect(400);
            await http(0, 'put', endpoint).send({ ...permission, email: 'unrelated@invalid.example' }).expect(403);
            await http(0, 'put', endpoint).send(permission).expect(200);
            const job = await tx.serviceJob.create({ data: { customerId: owner.id, contractorId: provider.id, serviceType: 'DELIVERY', status: 'PAID', title: 'Synthetic permission test, no actual payment', expiresAt: new Date(Date.now() + 86400000) } });
            const start = '/services/jobs/' + job.id + '/start';
            await http(1, 'post', start).expect(403);
            await http(0, 'put', endpoint).send({ ...permission, canManage: true }).expect(200);
            await http(1, 'post', start).expect(403); // Pending business capability cannot authorise staff.
            await tx.contractorCapability.updateMany({ where: { contractorId: provider.id }, data: { status: 'APPROVED' } });
            const inspection = await tx.serviceJob.create({ data: { customerId: owner.id, contractorId: provider.id, serviceType: 'INSPECTION', status: 'PAID', title: 'Synthetic disallowed category', expiresAt: new Date(Date.now() + 86400000) } });
            await tx.contractorCapability.create({ data: { contractorId: provider.id, serviceType: 'INSPECTION', status: 'APPROVED' } });
            await http(1, 'post', '/services/jobs/' + inspection.id + '/start').expect(403);
            await http(1, 'post', start, 'dealer:' + personalBusiness.id).expect(403);
            await http(1, 'post', start, 'personal').expect(403);
            await http(1, 'post', start).expect(201);
            expect((await tx.serviceJob.findUniqueOrThrow({ where: { id: job.id } })).status).toBe('IN_PROGRESS');
            const log = await tx.$queryRawUnsafe('SELECT * FROM trade_service_team_action_log WHERE "jobId" = $1', job.id);
            expect(log).toHaveLength(1);
            expect(log[0]).toMatchObject({ actingUserId: staff.id, contractorProfileId: provider.id, dealerProfileId: dealer.id, action: 'JOB_STARTED' });
            expect(log[0].metadata.permissionSnapshot.canManage).toBe(true);
            await http(1, 'post', '/services/jobs/' + job.id + '/complete').send({}).expect(403);
            await http(0, 'put', endpoint).send(permission).expect(200);
            const next = await tx.serviceJob.create({ data: { customerId: owner.id, contractorId: provider.id, serviceType: 'DELIVERY', status: 'PAID', title: 'Synthetic revoked permission test', expiresAt: new Date(Date.now() + 86400000) } });
            await http(1, 'post', '/services/jobs/' + next.id + '/start').expect(403);
            await http(0, 'put', endpoint).send({ ...permission, canManage: true }).expect(200);
            await tx.contractorCapability.updateMany({ where: { contractorId: provider.id, serviceType: 'DELIVERY' }, data: { status: 'SUSPENDED' } });
            await http(1, 'post', '/services/jobs/' + next.id + '/start').expect(403);
            await tx.contractorCapability.updateMany({ where: { contractorId: provider.id, serviceType: 'DELIVERY' }, data: { status: 'APPROVED' } });
            await tx.dealerStaff.updateMany({ where: { userId: staff.id, dealerProfileId: dealer.id }, data: { isActive: false } });
            await http(1, 'post', '/services/jobs/' + next.id + '/start').expect(403);
            expect((await tx.serviceJob.findUniqueOrThrow({ where: { id: next.id } })).status).toBe('PAID');
            evidence.staff = { selfGrantDenied: true, stringBooleanAndUnknownFieldsDenied: true, unrelatedGrantDenied: true, missingManageDenied: true, pendingAndSuspendedCapabilityDenied: true, disallowedCategoryDenied: true, employerScopeRequired: true, permittedStartPassed: true, authenticatedStaffProjectionRecorded: true, missingCompleteDenied: true, permissionRevocationImmediate: true, membershipRevocationImmediate: true };
        });
        completed.add('staff');
    }, 120000);

    it('enforces the existing agreement guard before new applications without manufacturing legal acceptance', async () => {
        await fixture(async ({ tx, owner, http }: any) => {
            process.env.PARTNER_AGREEMENT_ENFORCE = 'true';
            process.env.PARTNER_AGREEMENT_LEGAL_REVIEW_COMPLETE = 'true';
            await http(0, 'post', '/services/team/capabilities/DELIVERY').expect(403).expect((r: any) => expect(r.body.message).toContain('BUSINESS_AGREEMENT_REQUIRED'));
            expect(await tx.contractorProfile.count({ where: { userId: owner.id } })).toBe(0);
            expect(await tx.partnerAgreementAcceptance.count({ where: { businessOwnerUserId: owner.id } })).toBe(0);
            evidence.agreement = { unsignedNewActivityDenied: true, noCapabilityCreated: true, noAcceptanceFabricated: true };
        });
        completed.add('agreement');
    }, 120000);
    it('preserves legacy customer/provider history and unscoped installed-client HTTP responses', async () => {
        await fixture(async ({ tx, owner, staff, http, legacyHttp, app }: any) => {
            await http(0, 'post', '/services/team/capabilities/DELIVERY').expect(201);
            const provider = await tx.contractorProfile.findUniqueOrThrow({ where: { userId: owner.id } });
            // Routine verification renewal blocks new work without hiding established obligations.
            await tx.contractorCapability.updateMany({ where: { contractorId: provider.id }, data: { status: 'PENDING', verificationStatus: 'REVERIFICATION_REQUIRED', verificationExpiresAt: new Date(Date.now() - 86400000) } });
            const jobs: any[] = [];
            for (const status of ['PAID', 'IN_PROGRESS', 'COMPLETED', 'RELEASED', 'DISPUTED', 'CANCELLED', 'EXPIRED']) {
                const job = await tx.serviceJob.create({ data: { customerId: staff.id, contractorId: provider.id,
                    serviceType: 'DELIVERY', title: 'Synthetic retained ' + status, status,
                    expiresAt: new Date(Date.now() - 86400000), pickupPostcode: 'B19 1ES', deliveryPostcode: 'B1 1AA',
                    vehicles: { create: { registration: 'SYNTHETIC', make: 'Historical', model: 'Fixture' } } } });
                await tx.servicePayment.create({ data: { jobId: job.id, customerId: staff.id, contractorId: provider.id,
                    grossPence: 10000, platformFeeRate: 0.09, platformFeePence: 900, contractorPence: 9100,
                    status: status === 'RELEASED' ? 'RELEASED' : 'PAID',
                    stripePaymentIntentId: 'pi_synthetic_retained_' + job.id } });
                const quote = await tx.serviceQuote.create({data:{jobId:job.id,contractorId:provider.id,submittedById:owner.id,amountPence:10000,status:'ACCEPTED',message:'Retained agreement'}});
                await tx.serviceJob.update({where:{id:job.id},data:{acceptedQuoteId:quote.id,agreedAmountPence:10000,platformFeePence:900,contractorAmountPence:9100}});
                jobs.push(job);
            }
            const snapshot = () => tx.serviceJob.findMany({where:{id:{in:jobs.map(j=>j.id)}},
                orderBy:{id:'asc'},include:{vehicles:true,payment:true,quotes:true}});
            const before = await snapshot();
            const customerList = await legacyHttp(1, 'get', '/services/jobs/my?limit=50').expect(200);
            expect(customerList.body.data.items.map((j:any)=>j.id).sort()).toEqual(jobs.map(j=>j.id).sort());
            const providerList = await legacyHttp(0, 'get', '/services/jobs/assigned?limit=50').expect(200);
            expect(providerList.body.data.items.map((j:any)=>j.id).sort()).toEqual(jobs.map(j=>j.id).sort());
            for (const job of jobs) {
                await request(app.getHttpServer()).get('/services/jobs/' + job.id).expect(401);
                const customer = await legacyHttp(1, 'get', '/services/jobs/' + job.id).expect(200);
                expect(customer.body.data).toMatchObject({id:job.id,customerId:staff.id,contractorId:provider.id,
                    status:job.status,viewerRole:'customer',directBooking:false,requiresCompletionProof:false,
                    customerPermissions:{canBook:true,canPay:true},payment:{grossPence:10000,contractorPence:9100}});
                expect(customer.body.data.vehicles[0].registration).toBe('SYNTHETIC');
                const providerView = await legacyHttp(0, 'get', '/services/jobs/' + job.id).expect(200);
                expect(providerView.body.data).toMatchObject({id:job.id,status:job.status,viewerRole:'contractor',
                    directBooking:false,requiresCompletionProof:false,canQuote:false});
                const personal = await http(1, 'get', '/services/jobs/' + job.id, 'personal').expect(200);
                expect(personal.body.data).toEqual(customer.body.data);
            }
            // An explicit administrative suspension still denies provider access; do not weaken that policy.
            await tx.contractorCapability.updateMany({where:{contractorId:provider.id},data:{status:'SUSPENDED'}});
            await legacyHttp(0, 'get', '/services/jobs/assigned?limit=50').expect(403);
            await legacyHttp(1, 'get', '/services/jobs/' + jobs[0].id).expect(200);
            expect(await snapshot()).toEqual(before);
            expect(await tx.marketplaceBooking.count({where:{jobId:{in:jobs.map(j=>j.id)}}})).toBe(0);
        });
    }, 120000);

});
