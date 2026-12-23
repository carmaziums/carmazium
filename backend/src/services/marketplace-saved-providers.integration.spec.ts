import { ConflictException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from '../auth/auth.service';
import { dealerWorkspaceMiddleware } from '../dealers/dealer-workspace-context';
import { MarketplaceCatalogueService } from './marketplace-catalogue.service';
import { MarketplaceReservationsService } from './marketplace-reservations.service';
import { MarketplaceBookingsService } from './marketplace-bookings.service';
import { MarketplaceSavedProvidersService } from './marketplace-saved-providers.service';
import { MarketplaceSavedProvidersController } from './marketplace-saved-providers.controller';
import { draftFixture } from './marketplace-offering.test-fixture';
const request = require('supertest');
const integration = process.env.TRADE_POSTGRES_TEST === '1' ? describe : describe.skip;
const deferred = () => { let resolve!: () => void; const promise = new Promise<void>(r => { resolve = r; }); return { promise, resolve }; };
const flags = { get: (key: string) => ['TRADEXCHANGE_MARKETPLACE_ENABLED', 'TRADEXCHANGE_ROUTE_SNAPSHOT_APPROVED'].includes(key) ? 'true' : undefined } as any;
integration('Personal saved providers: PostgreSQL, canonical catalogue and guarded HTTP', () => {
    let db: PrismaService;
    beforeAll(async () => {
        const url = new URL(process.env.DATABASE_URL || '');
        if (url.hostname !== '127.0.0.1' || url.port !== '5432' ||
            !(url.pathname === '/carmazium_damage_qa_saved_providers_20261205' || process.env.CI === 'true' && url.pathname === '/carmazium_damage_qa'))
            throw Error('Exact disposable saved-provider database only');
        db = new PrismaService();
        for (const name of ['20261205040000_business_operating_base_phase_one', '20261205050000_business_operating_base_withdrawal', '20261205060000_saved_marketplace_providers']) {
            for (const sql of readFileSync(resolve(__dirname, '../../prisma/migrations', name, 'migration.sql'), 'utf8').split('-- statement-break'))
                if (sql.trim()) await db.$executeRawUnsafe(sql);
        }
    }, 30000);
    afterAll(async () => { await db?.$disconnect(); });
    const person = () => db.user.create({ data: { email: randomUUID() + '@invalid.example', passwordHash: 'SYNTHETIC', role: 'BUYER', isEmailVerified: true } });
    async function businesses(n = 1, prefix = 'Saved-' + randomUUID(), eligible = true) {
        const rows = Array.from({ length: n }, (_, i) => ({ id: randomUUID(), businessId: randomUUID(), contractorId: randomUUID(),
            capabilityId: randomUUID(), revisionId: randomUUID(), i, name: prefix + '-' + String(i).padStart(4, '0') }));
        await db.$transaction(async tx => {
            await tx.user.createMany({ data: rows.map(r => ({ id: r.id, email: r.id + '@invalid.example', passwordHash: 'SYNTHETIC', role: 'DEALER', isEmailVerified: true, showPublicProfile: true })) });
            await tx.dealerProfile.createMany({ data: rows.map(r => ({ id: r.businessId, userId: r.id, companyName: r.name,
                vatNumber: r.id, isVerified: true, deliveryServicesEnabled: true, businessAddress: 'Private synthetic address B19 1ES' })) });
            if (!eligible) return;
            await tx.dealerKyc.createMany({ data: rows.map(r => ({ dealerProfileId: r.businessId, status: 'APPROVED', companyHouseName: 'Synthetic',
                representativeName: 'Synthetic', representativePosition: 'Owner', vatNumber: r.id, companyRegistrationNumber: r.id,
                personOfSignificantControl: 'Synthetic', directorName: 'Synthetic', businessWebsite: 'https://example.invalid', businessRegisteredAddress: 'Private proof address' })) });
            await tx.contractorProfile.createMany({ data: rows.map(r => ({ id: r.contractorId, userId: r.id, serviceTypes: ['DELIVERY'], certifications: [] })) });
            await tx.contractorCapability.createMany({ data: rows.map(r => ({ id: r.capabilityId, contractorId: r.contractorId, serviceType: 'DELIVERY',
                status: 'APPROVED', verificationStatus: 'VERIFIED', verificationExpiresAt: new Date(Date.now() + 86400000 * 365) })) });
            await tx.serviceOfferingRevision.createMany({ data: rows.map(r => {
                const configuration = draftFixture(); configuration.collectionCoverage = { kind: 'UK_NATIONWIDE' };
                configuration.pricing!.model = { kind: 'FIXED', pricePence: 5000 + (n - r.i) * 100 };
                configuration.pricing!.minimumPence = 0; configuration.pricing!.basePence = 0; configuration.pricing!.billableLegs = [];
                return { id: r.revisionId, capabilityId: r.capabilityId, category: 'delivery', revision: 1, configuration: configuration as any, createdById: r.id };
            }) });
            await tx.serviceOfferingPublication.createMany({ data: rows.map(r => ({ revisionId: r.revisionId, actorUserId: r.id, action: 'PUBLISH' })) });
        }, { timeout: 30000 });
        return rows;
    }
    function services() {
        const catalogue = new MarketplaceCatalogueService(db, flags);
        const route = jest.spyOn((catalogue as any).routing, 'postcodeRoute').mockImplementation(async (...args: any[]) => ({ collectionPostcode: args[0], destinationPostcode: args[1], precision: 'POSTCODE_ESTIMATE', distanceMillimetres: 1609344, attribution: 'Synthetic route only' }));
        return { catalogue, route, saved: new MarketplaceSavedProvidersService(db, flags, catalogue) };
    }
    async function seed(actor: string, ids: string[]) {
        if (ids.length) await db.$executeRaw(Prisma.sql`INSERT INTO saved_marketplace_providers ("userId", "businessId")
            VALUES ${Prisma.join(ids.map(id => Prisma.sql`(${actor}, ${id})`))}`);
    }
    const comparison = (name?: string) => ({ category: 'delivery', collectionPostcode: 'B19 1ES', destinationPostcode: 'SW1A 1AA',
        vehicleType: 'CAR', vehicleCondition: 'RUNNING', ...(name ? { name } : {}) });
    it('installs exact composite authority, foreign keys, index and default-deny RLS', async () => {
        const [table] = await db.$queryRaw<any[]>(Prisma.sql`SELECT relrowsecurity FROM pg_class WHERE oid = 'saved_marketplace_providers'::regclass`);
        expect(table.relrowsecurity).toBe(true);
        const constraints = await db.$queryRaw<any[]>(Prisma.sql`SELECT conname, contype, confdeltype FROM pg_constraint WHERE conrelid = 'saved_marketplace_providers'::regclass`);
        expect(constraints.map(r => r.conname)).toEqual(expect.arrayContaining(['saved_marketplace_providers_pkey', 'saved_marketplace_providers_userId_fkey', 'saved_marketplace_providers_businessId_fkey']));
        expect(constraints.filter(r => r.contype === 'f').every(r => r.confdeltype === 'c')).toBe(true);
        const policies = await db.$queryRaw<any[]>(Prisma.sql`SELECT * FROM pg_policy WHERE polrelid = 'saved_marketplace_providers'::regclass`);
        expect(policies).toEqual([]);
        const grants = await db.$queryRaw<any[]>(Prisma.sql`SELECT grantee FROM information_schema.role_table_grants WHERE table_name = 'saved_marketplace_providers' AND grantee IN ('PUBLIC', 'anon', 'authenticated')`);
        expect(grants).toEqual([]);
        const indexes = await db.$queryRaw<any[]>(Prisma.sql`SELECT indexname FROM pg_indexes WHERE tablename = 'saved_marketplace_providers'`);
        expect(indexes.map(r => r.indexname)).toContain('saved_marketplace_providers_businessId_idx');
    });
    it('concurrent repeated saves create one business bookmark and preserve creation time', async () => {
        const actor = await person(), [p] = await businesses(), { saved } = services(), body = { expectedActorId: actor.id };
        await Promise.all(Array.from({ length: 8 }, () => saved.save(actor.id, p.businessId, body)));
        const before = await db.$queryRaw<any[]>(Prisma.sql`SELECT * FROM saved_marketplace_providers WHERE "userId" = ${actor.id}`);
        expect(before).toHaveLength(1);
        await saved.save(actor.id, p.businessId, body);
        expect(await db.$queryRaw<any[]>(Prisma.sql`SELECT * FROM saved_marketplace_providers WHERE "userId" = ${actor.id}`)).toEqual(before);
        expect(await saved.ids(actor.id)).toEqual({ businessIds: [p.businessId] });
        await expect(saved.save(actor.id, p.id, body)).rejects.toBeInstanceOf(NotFoundException);
    });
    it('serializes the 500 limit under competing additions and still allows idempotent save/removal', async () => {
        const actor = await person(), old = await businesses(499, undefined, false), fresh = await businesses(2), { saved } = services();
        await seed(actor.id, old.map(r => r.businessId));
        const results = await Promise.allSettled(fresh.map(p => saved.save(actor.id, p.businessId, { expectedActorId: actor.id })));
        expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
        const rejected = results.find(r => r.status === 'rejected') as PromiseRejectedResult;
        expect(rejected.reason).toBeInstanceOf(ConflictException);
        expect((await saved.ids(actor.id)).businessIds).toHaveLength(500);
        await expect(saved.save(actor.id, old[0].businessId, { expectedActorId: actor.id })).resolves.toMatchObject({ saved: true });
        await saved.remove(actor.id, old[0].businessId, { expectedActorId: actor.id });
        expect((await saved.ids(actor.id)).businessIds).toHaveLength(499);
    }, 45000);
    it('serializes a removal behind an in-flight save without losing the later removal', async () => {
        const actor = await person(), [p] = await businesses(), { saved, catalogue } = services(), entered = deferred(), release = deferred();
        const original = catalogue.lockSaveableBusiness.bind(catalogue);
        jest.spyOn(catalogue, 'lockSaveableBusiness').mockImplementation(async (...args) => { await original(...args); entered.resolve(); await release.promise; });
        const save = saved.save(actor.id, p.businessId, { expectedActorId: actor.id }); await entered.promise;
        let removed = false;
        const remove = saved.remove(actor.id, p.businessId, { expectedActorId: actor.id }).then(value => { removed = true; return value; });
        try { await new Promise(resolve => setTimeout(resolve, 40)); expect(removed).toBe(false); } finally { release.resolve(); }
        await save; await remove; expect(await saved.ids(actor.id)).toEqual({ businessIds: [] });
    });
    it.each(['hidden', 'deleted', 'kyc', 'paused'] as const)('retains only private membership after provider becomes %s', async state => {
        const actor = await person(), outsider = await person(), [p] = await businesses(), { saved } = services();
        await saved.save(actor.id, p.businessId, { expectedActorId: actor.id });
        if (state === 'hidden') await db.user.update({ where: { id: p.id }, data: { showPublicProfile: false } });
        if (state === 'deleted') await db.dealerProfile.update({ where: { id: p.businessId }, data: { deletedAt: new Date() } });
        if (state === 'kyc') await db.dealerKyc.update({ where: { dealerProfileId: p.businessId }, data: { status: 'PENDING' } });
        if (state === 'paused') await db.serviceOfferingPublication.create({ data: { revisionId: p.revisionId, actorUserId: p.id, action: 'PAUSE' } });
        expect(await saved.ids(actor.id)).toEqual({ businessIds: [p.businessId] });
        expect(await saved.list(actor.id, {})).toMatchObject({ total: 0, items: [] });
        expect(await saved.compare(actor.id, comparison())).toMatchObject({ total: 0, items: [] });
        await expect(saved.save(outsider.id, p.businessId, { expectedActorId: outsider.id })).rejects.toBeInstanceOf(NotFoundException);
        await expect(saved.save(actor.id, p.businessId, { expectedActorId: actor.id })).resolves.toMatchObject({ saved: true });
        await saved.remove(actor.id, p.businessId, { expectedActorId: actor.id });
        await saved.remove(actor.id, p.businessId, { expectedActorId: actor.id });
        expect(await saved.ids(actor.id)).toEqual({ businessIds: [] });
    });
    it('rejects visibility withdrawn between initial eligibility and canonical admission locks', async () => {
        const actor = await person(), [p] = await businesses(), { saved, catalogue } = services();
        const original = (catalogue as any).lockedRow.bind(catalogue);
        jest.spyOn(catalogue as any, 'lockedRow').mockImplementation(async (...args) => {
            await db.user.update({ where: { id: p.id }, data: { showPublicProfile: false } }); return original(...args);
        });
        await expect(saved.save(actor.id, p.businessId, { expectedActorId: actor.id })).rejects.toBeInstanceOf(NotFoundException);
        expect(await saved.ids(actor.id)).toEqual({ businessIds: [] });
    });
    it('filters saved membership before the 501 candidate cap and globally orders all saved prices before pagination', async () => {
        const actor = await person(), prefix = 'Saved-scale-' + randomUUID(), providers = await businesses(523, prefix), { saved, catalogue } = services();
        const selected = providers.slice(501); await seed(actor.id, selected.map(r => r.businessId));
        await expect(catalogue.list({ category: 'delivery', name: prefix })).rejects.toThrow('Narrow');
        const first = await saved.list(actor.id, { category: 'delivery', name: prefix });
        const second = await saved.list(actor.id, { category: 'delivery', name: prefix, page: '2' });
        expect(first.total).toBe(22); expect(first.items).toHaveLength(20); expect(second.items).toHaveLength(2);
        expect([...first.items, ...second.items].map(r => r.businessId)).toEqual(selected.map(r => r.businessId));
        const priced = await saved.compare(actor.id, comparison(prefix));
        expect(priced.total).toBe(22); expect(priced.items).toHaveLength(20);
        expect(priced.items.map(r => r.provider.businessId)).toEqual(selected.slice().reverse().slice(0, 20).map(r => r.businessId));
        expect(JSON.stringify(priced)).not.toMatch(/Private synthetic address|Private proof address|savedByActorId|operatingBaseAuthority/);
    }, 45000);
    it('ranks a newly saved cheaper provider and excludes bookmarks belonging only to someone else', async () => {
        const actor = await person(), other = await person(), [first, cheaper, privateOnly] = await businesses(3);
        const { saved, route } = services();
        await seed(actor.id, [first.businessId]);
        await seed(other.id, [privateOnly.businessId]);
        route.mockImplementation(async (...args: any[]) => {
            await saved.save(actor.id, cheaper.businessId, { expectedActorId: actor.id });
            return { collectionPostcode: args[0], destinationPostcode: args[1], precision: 'POSTCODE_ESTIMATE', distanceMillimetres: 1609344, attribution: 'Synthetic' };
        });
        const result = await saved.compare(actor.id, comparison());
        expect(result.items.map(item => item.provider.businessId)).toEqual([cheaper.businessId, first.businessId]);
        expect(result.total).toBe(2);
        expect(route).toHaveBeenCalledTimes(1);
    });
    it('rechecks saved membership after routing before returning prices', async () => {
        const actor = await person(), [p] = await businesses(), { saved, route } = services();
        await saved.save(actor.id, p.businessId, { expectedActorId: actor.id });
        route.mockImplementation(async (...args: any[]) => { await saved.remove(actor.id, p.businessId, { expectedActorId: actor.id }); return { collectionPostcode: args[0], destinationPostcode: args[1], precision: 'POSTCODE_ESTIMATE', distanceMillimetres: 1609344, attribution: 'Synthetic' }; });
        expect(await saved.compare(actor.id, comparison())).toMatchObject({ items: [], total: 0 });
    });
    it('hard deletion removes dangling bookmarks through the canonical business foreign key', async () => {
        const actor = await person(), [p] = await businesses(1, undefined, false), { saved } = services();
        await seed(actor.id, [p.businessId]); await db.dealerProfile.delete({ where: { id: p.businessId } });
        expect(await saved.ids(actor.id)).toEqual({ businessIds: [] });
    });
    it('mutual provider bookmarks fail with a controlled conflict instead of a lock cycle', async () => {
        const [a, b] = await businesses(2), { saved, catalogue } = services(), entered = deferred(), release = deferred();
        const original = catalogue.lockSaveableBusiness.bind(catalogue); let calls = 0;
        jest.spyOn(catalogue, 'lockSaveableBusiness').mockImplementation(async (...args) => {
            if (++calls === 2) entered.resolve(); await release.promise; return original(...args);
        });
        const operations = [saved.save(a.id, b.businessId, { expectedActorId: a.id }), saved.save(b.id, a.businessId, { expectedActorId: b.id })];
        const resultsPromise = Promise.allSettled(operations);
        await entered.promise; release.resolve();
        let timer: NodeJS.Timeout | undefined;
        const results = await Promise.race([resultsPromise, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Error('Unexpected bookmark lock cycle')), 3000); })]).finally(() => clearTimeout(timer));
        const rejected = results.filter(r => r.status === 'rejected') as PromiseRejectedResult[];
        expect(rejected.length).toBeGreaterThan(0);
        expect(rejected.every(r => r.reason instanceof ConflictException)).toBe(true);
        await saved.save(a.id, b.businessId, { expectedActorId: a.id });
        await saved.save(b.id, a.businessId, { expectedActorId: b.id });
        expect(await saved.ids(a.id)).toEqual({ businessIds: [b.businessId] });
        expect(await saved.ids(b.id)).toEqual({ businessIds: [a.businessId] });
    });
    it('bookmark add/remove never changes an existing booking, quotation or idempotent recovery', async () => {
        const actor = await person(), [p] = await businesses();
        const bookingFlags = { get: (key: string) => ['TRADEXCHANGE_MARKETPLACE_ENABLED', 'TRADEXCHANGE_ROUTE_SNAPSHOT_APPROVED',
            'TRADEXCHANGE_DIRECT_BOOKINGS_ENABLED', 'TRADEXCHANGE_CAPACITY_HOLDS_ENABLED'].includes(key) ? 'true' : undefined } as any;
        const catalogue = new MarketplaceCatalogueService(db, bookingFlags);
        jest.spyOn((catalogue as any).routing, 'addressRoute').mockImplementation(async (...args: any[]) => ({ collectionPostcode: args[0], destinationPostcode: args[1], precision: 'ADDRESS_ESTIMATE', distanceMillimetres: 1609344, attribution: 'Synthetic' }));
        const saved = new MarketplaceSavedProvidersService(db, bookingFlags, catalogue);
        const holds = new MarketplaceReservationsService(db, bookingFlags, catalogue);
        const bookings = new MarketplaceBookingsService(db, bookingFlags, catalogue, holds, {} as any, {} as any);
        const { category: _category, ...journey } = comparison();
        const quote = await catalogue.quote(actor.id, p.revisionId, { ...journey, collectionAddress: '10 Synthetic Road B19 1ES', destinationAddress: '20 Synthetic Road SW1A 1AA' });
        const next = new Date(); next.setUTCDate(next.getUTCDate() + ((8 - next.getUTCDay()) % 7 || 7));
        const hold = await holds.reserve(actor.id, quote.id, { date: next.toISOString().slice(0, 10), startMinute: 540, endMinute: 1020, acceptedGrossPence: quote.price.grossPence });
        const input = { acceptedGrossPence: quote.price.grossPence, vehicleRegistration: 'TEST 123', vehicleDetails: 'Synthetic saved-provider vehicle' };
        const booking = await bookings.create(actor.id, hold.id, input);
        const before = await db.serviceJob.findUniqueOrThrow({ where: { id: booking.jobId } });
        const snapshot = await db.marketplaceQuotationSnapshot.findUniqueOrThrow({ where: { id: quote.id } });
        await saved.save(actor.id, p.businessId, { expectedActorId: actor.id });
        await saved.remove(actor.id, p.businessId, { expectedActorId: actor.id });
        expect((await bookings.create(actor.id, hold.id, input)).jobId).toBe(booking.jobId);
        expect(await db.serviceJob.findUniqueOrThrow({ where: { id: booking.jobId } })).toEqual(before);
        expect(await db.marketplaceQuotationSnapshot.findUniqueOrThrow({ where: { id: quote.id } })).toEqual(snapshot);
        expect(await db.servicePayment.count({ where: { jobId: booking.jobId } })).toBe(0);
    });
    async function httpFixture() {
        const actor = await person(), employee = await person(), [p] = await businesses(), { saved } = services();
        const employer = await db.dealerProfile.create({ data: { userId: actor.id, companyName: 'Synthetic employer', vatNumber: randomUUID() } });
        await db.dealerStaff.create({ data: { userId: employee.id, dealerProfileId: employer.id, role: 'SALES_AGENT', isActive: true } });
        const auth = { verifySupabaseToken: async (token: string) => [actor, employee].find(u => u.id === token) ?? null };
        const mod = await Test.createTestingModule({ imports: [ThrottlerModule.forRoot([{ ttl: 60000, limit: 1000 }])],
            controllers: [MarketplaceSavedProvidersController], providers: [{ provide: MarketplaceSavedProvidersService, useValue: saved }, { provide: AuthService, useValue: auth }] }).compile();
        const app = mod.createNestApplication({ logger: false }); app.use(dealerWorkspaceMiddleware); await app.init();
        const http = (user: typeof actor, method: string, suffix = '') => request(app.getHttpServer())[method]('/services/marketplace/saved-providers' + suffix)
            .set('Authorization', 'Bearer ' + user.id).set('x-carmazium-workspace', 'dealer:' + employer.id);
        return { app, http, actor, employee, p, saved };
    }
    it('HTTP rejects stale saved pages and returns the new order on a fresh comparison', async () => {
        const f = await httpFixture();
        try {
            const providers = await businesses(21);
            await seed(f.employee.id, providers.map(p => p.businessId));
            const compare = (extra = {}) => f.http(f.employee, 'post', '/comparison').send({ ...comparison(), ...extra });
            const first = (await compare().expect(201)).body.data;
            expect(first.total).toBe(21);
            expect(first.comparisonVersion).toMatch(/^[a-f0-9]{64}$/);
            const next = { page: '2', comparisonVersion: first.comparisonVersion };
            const second = (await compare(next).expect(201)).body.data;
            expect(second.items.map((i: any) => i.provider.businessId)).toEqual([providers[0].businessId]);
            await f.http(f.employee, 'delete', '/' + providers[20].businessId)
                .send({ expectedActorId: f.employee.id }).expect(200);
            const stale = await compare(next).expect(409);
            expect(stale.body.message).toMatch(/Compare again/);
            expect(stale.body.data).toBeUndefined();
            const refreshed = (await compare().expect(201)).body.data;
            expect(refreshed.total).toBe(20);
            expect(refreshed.comparisonVersion).not.toBe(first.comparisonVersion);
            expect(refreshed.items[0].provider.businessId).toBe(providers[19].businessId);
        } finally { await f.app.close(); }
    });
    it('HTTP guard rejects guests and private responses never include public provider fields', async () => {
        const f = await httpFixture();
        try {
            await request(f.app.getHttpServer()).get('/services/marketplace/saved-providers').expect(401);
            await request(f.app.getHttpServer()).put('/services/marketplace/saved-providers/' + f.p.businessId).send({ expectedActorId: f.actor.id }).expect(401);
            const response = await f.http(f.actor, 'put', '/' + f.p.businessId).send({ expectedActorId: f.actor.id }).expect(200);
            expect(response.headers['cache-control']).toBe('private, no-store');
            expect(response.body.data).toEqual({ businessId: f.p.businessId, saved: true });
            const ids = await f.http(f.actor, 'get').expect(200);
            expect(ids.body.data).toEqual({ businessIds: [f.p.businessId] });
        } finally { await f.app.close(); }
    });
    it('HTTP uses the personal actor, never employer workspace or purchase permissions', async () => {
        const f = await httpFixture();
        try {
            await f.http(f.actor, 'put', '/' + f.p.businessId).send({ expectedActorId: f.actor.id }).expect(200);
            expect((await f.http(f.employee, 'get').expect(200)).body.data).toEqual({ businessIds: [] });
            await f.http(f.employee, 'delete', '/' + f.p.businessId).send({ expectedActorId: f.actor.id }).expect(409);
            await f.http(f.employee, 'put', '/' + f.p.businessId).send({ expectedActorId: f.employee.id }).expect(200);
            await f.http(f.employee, 'delete', '/' + f.p.businessId).send({ expectedActorId: f.employee.id }).expect(200);
            expect((await f.saved.ids(f.actor.id)).businessIds).toEqual([f.p.businessId]);
        } finally { await f.app.close(); }
    });
    it('HTTP rejects injected actor filters and malformed mutation preconditions before writes', async () => {
        const f = await httpFixture();
        try {
            for (const suffix of ['?savedByActorId=' + f.actor.id, '/providers?savedByActorId=' + f.actor.id, '/providers?expectedActorId=' + f.actor.id])
                await f.http(f.actor, 'get', suffix).expect(400);
            await f.http(f.actor, 'post', '/comparison').send({ ...comparison(), savedByActorId: f.actor.id }).expect(400);
            for (const body of [{}, { expectedActorId: 'owner' }, { expectedActorId: f.actor.id, workspace: 'other' }])
                await f.http(f.actor, 'put', '/' + f.p.businessId).send(body).expect(400);
            await f.http(f.actor, 'delete', '/' + f.p.businessId + '?savedByActorId=' + f.actor.id).send({ expectedActorId: f.actor.id }).expect(400);
            expect(await f.saved.ids(f.actor.id)).toEqual({ businessIds: [] });
        } finally { await f.app.close(); }
    });
});
