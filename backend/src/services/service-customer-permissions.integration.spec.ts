import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from '../auth/auth.service';
import { PartnerAgreementGuard } from '../partner-agreement/partner-agreement.guard';
import { dealerWorkspaceMiddleware, dealerWorkspaceRequests } from '../dealers/dealer-workspace-context';
import { ServiceCustomerPermissionsService } from './service-customer-permissions.service';
import { ServiceCustomerPermissionsController } from './service-customer-permissions.controller';
const request = require('supertest'), session = require('express-session'), signature = require('cookie-signature');
const integration = process.env.TRADE_POSTGRES_TEST === '1' ? describe : describe.skip;

integration('Explicit owner grants for customer-side service purchases', () => {
    let db: PrismaService, service: ServiceCustomerPermissionsService, app: any, store: any;
    let owner: any, staff: any, outsider: any, business: any, other: any, member: any, headers: Record<string, string>[];
    const secret = randomUUID(), enabled = { value: true };
    beforeAll(async () => {
        const url = new URL(process.env.DATABASE_URL || '');
        if (url.hostname !== '127.0.0.1' || url.port !== '5432' || url.pathname !== '/carmazium_damage_qa') throw Error('Disposable CI database only');
        db = new PrismaService();
        await db.$executeRawUnsafe('DROP TRIGGER IF EXISTS service_customer_membership_revoke ON dealer_staff');
        await db.$executeRawUnsafe('DROP FUNCTION IF EXISTS revoke_service_customer_membership_grants()');
        await db.$executeRawUnsafe('DROP TABLE IF EXISTS service_customer_permission_events');
        await db.$executeRawUnsafe('DROP FUNCTION IF EXISTS retain_service_customer_permission_event()');
        await db.$executeRawUnsafe('DROP TABLE IF EXISTS service_customer_permissions');
        const sql = readFileSync(resolve(__dirname, '../../prisma/migrations/20261204210000_service_customer_permissions/migration.sql'), 'utf8');
        for (const statement of sql.split('-- statement-break')) await db.$executeRawUnsafe(statement);
        const config = { get: () => enabled.value ? 'true' : 'false' };
        service = new ServiceCustomerPermissionsService(db, config as any);
        const module = await Test.createTestingModule({
            imports: [ThrottlerModule.forRoot([{ ttl: 60000, limit: 1000 }])],
            controllers: [ServiceCustomerPermissionsController],
            providers: [{ provide: PrismaService, useValue: db }, { provide: ConfigService, useValue: config },
                { provide: AuthService, useValue: new AuthService(db, {} as any) },
                { provide: ServiceCustomerPermissionsService, useValue: service }],
        }).overrideGuard(PartnerAgreementGuard).useValue({ canActivate: () => true })
            .overrideGuard(ThrottlerGuard).useValue({ canActivate: () => true }).compile();
        app = module.createNestApplication({ logger: false }); store = new session.MemoryStore();
        app.use(session({ store, secret, name: 'sid', resave: false, saveUninitialized: false }));
        app.use(dealerWorkspaceMiddleware); await app.init();
    });
    beforeEach(async () => {
        enabled.value = true;
        const users: Awaited<ReturnType<PrismaService['user']['create']>>[] = [];
        for (const name of ['owner', 'staff', 'outsider']) users.push(await db.user.create({ data: {
            email: 'customer-grant-' + name + '-' + randomUUID() + '@invalid.example', passwordHash: 'SYNTHETIC', role: 'DEALER', isEmailVerified: true,
        } }));
        [owner, staff, outsider] = users;
        business = await db.dealerProfile.create({ data: { userId: owner.id, companyName: 'Synthetic grant business', vatNumber: randomUUID() } });
        other = await db.dealerProfile.create({ data: { userId: outsider.id, companyName: 'Other synthetic business', vatNumber: randomUUID() } });
        member = await db.dealerStaff.create({ data: { userId: staff.id, dealerProfileId: business.id, role: 'ADMIN' } });
        headers = [];
        for (const user of users) {
            const sid = randomUUID();
            await new Promise<void>((yes, no) => store.set(sid, { cookie: { maxAge: 600000 }, userId: user.id }, (e: any) => e ? no(e) : yes()));
            headers.push({ Cookie: 'sid=' + encodeURIComponent('s:' + signature.sign(sid, secret)) });
        }
    });
    afterAll(async () => { await app?.close(); await db?.$disconnect(); });
    const path = '/services/customer-permissions';
    const http = (actor: number, method: 'get' | 'put', suffix: string, workspace?: string) =>
        request(app.getHttpServer())[method](path + suffix).set(headers[actor]).set('x-carmazium-workspace', workspace ?? 'dealer:' + business.id);
    const scope = (userId: string, work: string | undefined, action: 'BOOK' | 'PAY' = 'BOOK') =>
        dealerWorkspaceRequests.run({ user: { id: userId }, headers: work ? { 'x-carmazium-workspace': work } : {} }, () => service.resolve(userId, action));
    const save = (canBook: boolean, canPay: boolean, expectedRevision = 0) => http(0, 'put', '/staff/' + member.id).send({ canBook, canPay, expectedRevision });

    it('requires authentication and the actual business owner, not a staff Admin or unrelated owner', async () => {
        await request(app.getHttpServer()).get(path + '/team').expect(401);
        await http(1, 'get', '/team').expect(403);
        await http(1, 'put', '/staff/' + member.id).send({ canBook: true, canPay: true, expectedRevision: 0 }).expect(403);
        await http(2, 'put', '/staff/' + member.id, 'dealer:' + other.id).send({ canBook: true, canPay: true, expectedRevision: 0 }).expect(404);
        await http(0, 'get', '/team', 'personal').expect(403);
        await http(0, 'get', '/team', 'dealer:missing').expect(403);
        const result = await http(0, 'get', '/team').expect(200);
        expect(result.body.data).toMatchObject({ businessId: business.id, ownerUserId: owner.id, delegationActive: false,
            members: [{ staffId: member.id, canBook: false, canPay: false, revision: 0 }] });
    });
    it.each(['ADMIN', 'SALES_AGENT', 'FINANCE_MANAGER'] as const)('gives %s no automatic booking/payment rights', async role => {
        await db.dealerStaff.update({ where: { id: member.id }, data: { role } });
        await expect(scope(staff.id, 'dealer:' + business.id)).rejects.toBeInstanceOf(ForbiddenException);
        await expect(scope(staff.id, 'dealer:' + business.id, 'PAY')).rejects.toBeInstanceOf(ForbiddenException);
    });
    it.each([
        { canBook: 'false', canPay: false, expectedRevision: 0 }, { canBook: true, canPay: 'true', expectedRevision: 0 },
        { canBook: false, canPay: true, expectedRevision: 0 }, { canBook: true, canPay: false, expectedRevision: '0' },
        { canBook: true, canPay: false, expectedRevision: -1 }, { canBook: true, canPay: false, expectedRevision: 0, ownerId: 'other' },
    ])('rejects malformed or injected grants: %j', async body => {
        await http(0, 'put', '/staff/' + member.id).send(body).expect(400);
        expect(await db.$queryRaw<any[]>(Prisma.sql`SELECT * FROM service_customer_permissions WHERE "staffId" = ${member.id}`)).toEqual([]);
    });
    it('separates booking/payment grants, retains canonical identity and records each owner change', async () => {
        await save(true, false).expect(200);
        expect(await scope(staff.id, 'dealer:' + business.id)).toMatchObject({ actingUserId: staff.id, customerId: owner.id, isStaff: true, revision: 1 });
        await expect(scope(staff.id, 'dealer:' + business.id, 'PAY')).rejects.toBeInstanceOf(ForbiddenException);
        await save(true, true, 1).expect(200);
        expect((await scope(staff.id, 'dealer:' + business.id, 'PAY')).customerId).toBe(owner.id);
        await save(false, false, 2).expect(200);
        await expect(scope(staff.id, 'dealer:' + business.id)).rejects.toBeInstanceOf(ForbiddenException);
        const events = await db.$queryRaw<any[]>(Prisma.sql`SELECT * FROM service_customer_permission_events WHERE "staffId" = ${member.id} ORDER BY revision`);
        expect(events.map(e => [e.revision, e.canBook, e.canPay])).toEqual([[1, true, false], [2, true, true], [3, false, false]]);
        expect(events.every(e => e.actorUserId === owner.id && e.businessOwnerUserId === owner.id)).toBe(true);
        expect(await db.servicePayment.count({ where: { customerId: { in: [owner.id, staff.id] } } })).toBe(0);
    });
    it('isolates personal, employer and independent-business scopes', async () => {
        const own = await db.dealerProfile.create({ data: { userId: staff.id, companyName: 'Independent staff business', vatNumber: randomUUID() } });
        await save(true, true).expect(200);
        expect((await scope(staff.id, undefined, 'PAY')).customerId).toBe(staff.id);
        expect((await scope(staff.id, 'personal', 'PAY')).customerId).toBe(staff.id);
        expect((await scope(staff.id, 'dealer:' + own.id, 'PAY')).customerId).toBe(staff.id);
        expect((await scope(staff.id, 'dealer:' + business.id, 'PAY')).customerId).toBe(owner.id);
        await expect(scope(staff.id, 'dealer:' + other.id)).rejects.toBeInstanceOf(ForbiddenException);
    });
    it('invalidates grants on removal and re-addition even when membership timestamps are unchanged', async () => {
        await save(true, true).expect(200);
        const stamp = member.updatedAt;
        await db.dealerStaff.update({ where: { id: member.id }, data: { isActive: false, updatedAt: stamp } });
        await expect(scope(staff.id, 'dealer:' + business.id)).rejects.toBeInstanceOf(ForbiddenException);
        await db.dealerStaff.update({ where: { id: member.id }, data: { isActive: true, updatedAt: stamp } });
        await expect(scope(staff.id, 'dealer:' + business.id, 'PAY')).rejects.toBeInstanceOf(ForbiddenException);
        const result = await http(0, 'get', '/team').expect(200);
        expect(result.body.data.members[0]).toMatchObject({ canBook: false, canPay: false, revision: 3 });
        await save(true, false, 3).expect(200);
        expect((await scope(staff.id, 'dealer:' + business.id)).customerId).toBe(owner.id);
    });
    it('rejects stale and competing saves without losing audit history', async () => {
        const results = await Promise.all([save(true, false), save(true, true)]);
        expect(results.map(r => r.status).sort()).toEqual([200, 409]);
        await save(false, false, 0).expect(409);
        expect((await db.$queryRaw<any[]>(Prisma.sql`SELECT * FROM service_customer_permission_events WHERE "staffId" = ${member.id}`)).length).toBe(1);
    });
    it('fails closed for deleted businesses, inactive staff, invalid workspaces and disabled preview', async () => {
        await save(true, true).expect(200);
        await expect(scope(staff.id, 'invalid')).rejects.toBeInstanceOf(ForbiddenException);
        await db.dealerStaff.update({ where: { id: member.id }, data: { isActive: false } });
        await save(true, true, 2).expect(404);
        await db.dealerProfile.update({ where: { id: business.id }, data: { deletedAt: new Date() } });
        await http(0, 'get', '/team').expect(403);
        enabled.value = false;
        await http(0, 'get', '/team').expect(404);
    });
    it('retains permission history and keeps both tables private', async () => {
        await save(true, false).expect(200);
        await expect(db.$executeRaw(Prisma.sql`DELETE FROM service_customer_permission_events WHERE "staffId" = ${member.id}`)).rejects.toThrow('append-only');
        const tables = await db.$queryRaw<any[]>(Prisma.sql`SELECT relname, relrowsecurity FROM pg_class WHERE relname IN ('service_customer_permissions','service_customer_permission_events')`);
        expect(tables).toHaveLength(2); expect(tables.every(t => t.relrowsecurity)).toBe(true);
    });
});
