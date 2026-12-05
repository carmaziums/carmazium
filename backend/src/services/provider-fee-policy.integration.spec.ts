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
        if (url.hostname !== '127.0.0.1' || url.port !== '5432' ||
            !(url.pathname === '/carmazium_provider_fee_acceptance_qa_20261205' || process.env.CI === 'true' && url.pathname === '/carmazium_damage_qa'))
            throw Error('Exact disposable provider fee acceptance database required');
        db = new PrismaService();
        for (const sql of readFileSync(resolve(__dirname, '../../prisma/migrations/20261205150000_provider_fee_acceptance/migration.sql'), 'utf8').split('-- statement-break'))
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

    it('requires new explicit consent for v2 and preserves the exact v1 receipt', async () => {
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
});
