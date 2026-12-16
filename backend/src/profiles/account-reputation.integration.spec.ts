import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ProfilesService } from './profiles.service';
import { SellersService } from '../sellers/sellers.service';
import { ServicesService } from '../services/services.service';

const integration = process.env.TRADE_POSTGRES_TEST === '1' ? describe : describe.skip;
// These migration files end top-level statements at line boundaries. Preserve
// function/DO bodies; splitting blindly on semicolons corrupts their SQL.
function statements(sql: string) {
    const result: string[] = []; let current = '', body = false;
    for (const line of sql.split(/\r?\n/)) {
        current += line + '\n';
        if ((line.match(/\$\$/g)?.length ?? 0) % 2) body = !body;
        if (!body && line.trim().endsWith(';')) { result.push(current); current = ''; }
    }
    if (current.trim() && !current.trim().startsWith('--')) throw new Error('Unterminated migration');
    return result;
}
integration('One account reputation: real PostgreSQL and existing API compatibility', () => {
    let db: PrismaService, profiles: ProfilesService, services: ServicesService;
    let owner: any, customer: any, provider: any, seeded: any;
    const migration = readFileSync(resolve(__dirname, '../../prisma/migrations/20261202235000_unified_account_reputation/migration.sql'), 'utf8');
    async function migrate() {
        const sql = statements(migration).filter(s => !/^\s*(BEGIN|COMMIT);\s*$/i.test(s) && !s.trim().endsWith('BEGIN;'));
        await db.$transaction(async tx => { for (const s of sql) await tx.$executeRawUnsafe(s); }, { timeout: 30000 });
    }
    async function user(role: 'DEALER' | 'BUYER' = 'BUYER') {
        return db.user.create({ data: { email: `reputation-${randomUUID()}@invalid.example`, passwordHash: 'synthetic', role, isEmailVerified: true, showPublicProfile: true } });
    }
    async function job(who = customer, status: 'RELEASED' | 'COMPLETED' = 'RELEASED') {
        const j = await db.serviceJob.create({ data: {
            customerId: who.id, contractorId: provider.id, serviceType: 'DELIVERY', title: 'Synthetic account rating',
            status, pickupPostcode: 'B1 1AA', deliveryPostcode: 'B2 2BB', workPostcodeArea: 'B',
            expiresAt: new Date(Date.now() + 86400000), completedAt: new Date(),
        } });
        await db.servicePayment.create({ data: { jobId: j.id, customerId: who.id, contractorId: provider.id,
            grossPence: 10000, platformFeeRate: .09, platformFeePence: 900, contractorPence: 9100,
            status: status === 'RELEASED' ? 'RELEASED' : 'PAID' } });
        return j;
    }
    async function setup() {
        owner = await user('DEALER'); customer = await user();
        provider = await db.contractorProfile.create({ data: { userId: owner.id, serviceTypes: ['DELIVERY', 'INSPECTION'], certifications: [] } });
    }
    async function cache() { return db.contractorProfile.findUniqueOrThrow({ where: { id: provider.id } }); }
    beforeAll(async () => {
        if (!process.env.DATABASE_URL?.includes('@127.0.0.1:5432/carmazium_damage_qa')) throw new Error('Disposable CI Postgres only.');
        db = new PrismaService();
        for (const role of ['anon', 'authenticated']) await db.$executeRawUnsafe(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='${role}') THEN CREATE ROLE ${role}; END IF; END $$;`);
        const baseline = readFileSync(resolve(__dirname, '../../prisma/manual-migrations/20260919_tradexchange_admin_disputes_reviews_ops.sql'), 'utf8');
        const portion = baseline.slice(baseline.indexOf('create table if not exists public.service_reviews'), baseline.indexOf('create table if not exists public.service_payment_audit_events'));
        for (const s of statements(portion)) await db.$executeRawUnsafe(s);
        profiles = new ProfilesService(db);
        services = new ServicesService(db, {} as any, {} as any, {} as any, { get: () => undefined } as any);
        await setup();
        const j = await job();
        seeded = await services.createServiceReview(customer.id, j.id, { rating: 5, comment: 'Historical synthetic review' });
        await migrate();
    }, 30000);
    afterAll(async () => { await db?.$disconnect(); });

    it('backfills without deleting legacy review IDs, authors or timestamps', async () => {
        const canonical = await db.sellerReview.findUniqueOrThrow({ where: { id: `service-review:${seeded.id}` } });
        expect(canonical).toMatchObject({ reviewerId: customer.id, rating: 5, comment: seeded.comment });
        expect(await cache()).toMatchObject({ rating: 5, totalReviews: 1 });
        const preserved = await db.$queryRaw<any[]>(Prisma.sql`SELECT sr."createdAt"::timestamp(3) = r."createdAt" AS preserved
          FROM service_reviews sr JOIN seller_reviews r ON r.id = 'service-review:' || sr.id WHERE sr.id = ${seeded.id}`);
        expect(preserved[0].preserved).toBe(true);
    });
    it('adds service feedback to the existing account average on every profile API', async () => {
        await setup(); const sp = await db.sellerProfile.create({ data: { userId: owner.id } });
        const previous = await user();
        await db.sellerReview.create({ data: { sellerId: sp.id, reviewerId: previous.id, listingId: 'synthetic-vehicle-history', rating: 4 } });
        await services.createServiceReview(customer.id, (await job()).id, { rating: 2 });
        expect(await cache()).toMatchObject({ rating: 3, totalReviews: 2 });
        expect((await profiles.getPublicProfile(owner.id)).rating).toMatchObject({ average: 3, count: 2 });
        expect(await new SellersService(db, profiles).getPublicProfile(owner.id)).toMatchObject({ averageRating: 3, reviewCount: 2 });
        expect(await db.sellerProfile.count({ where: { userId: owner.id } })).toBe(1);
    });
    it('edits from the profile through the same service receipt without double counting', async () => {
        await setup(); const j = await job();
        const first = await services.createServiceReview(customer.id, j.id, { rating: 2 });
        const edited = await profiles.submitReview(customer.id, owner.id, { rating: 5, comment: 'Updated experience' });
        expect(edited.id).toBe(`service-review:${first.id}`);
        expect(await cache()).toMatchObject({ rating: 5, totalReviews: 1 });
        const legacy = await db.$queryRaw<any[]>(Prisma.sql`SELECT rating, comment FROM service_reviews WHERE "jobId" = ${j.id}`);
        expect(legacy).toEqual([{ rating: 5, comment: 'Updated experience' }]);
        await expect(services.createServiceReview(customer.id, j.id, { rating: 4 })).rejects.toThrow('already been reviewed');
    });
    it('creates from the profile first and prevents a duplicate job-screen rating', async () => {
        await setup(); const j = await job();
        await profiles.submitReview(customer.id, owner.id, { rating: 4 });
        await expect(services.createServiceReview(customer.id, j.id, { rating: 3 })).rejects.toThrow('already been reviewed');
        expect(await cache()).toMatchObject({ rating: 4, totalReviews: 1 });
    });
    it('keeps old API score fields identical and rejects a stale weighted-cache write', async () => {
        await setup(); await services.createServiceReview(customer.id, (await job()).id, { rating: 4 });
        const sp = await db.sellerProfile.findUniqueOrThrow({ where: { userId: owner.id } });
        expect(sp.reliabilityScore).toBe(4);
        await db.sellerProfile.update({ where: { id: sp.id }, data: { reliabilityScore: 1.7 } });
        expect((await db.sellerProfile.findUniqueOrThrow({ where: { id: sp.id } })).reliabilityScore).toBe(4);
        await db.contractorProfile.update({ where: { id: provider.id }, data: { rating: 1, totalReviews: 999 } });
        expect(await cache()).toMatchObject({ rating: 4, totalReviews: 1 });
        expect(await cache()).toMatchObject({ rating: 4, totalReviews: 1 });
    });
    it('enforces completed interactions through the legacy seller-review API', async () => {
        await setup(); const sp = await db.sellerProfile.create({ data: { userId: owner.id } });
        const sellers = new SellersService(db, profiles);
        await expect(sellers.submitReview(customer.id, { sellerId: sp.id, rating: 5 })).rejects.toThrow('completed CarMazium');
        await job();
        await expect(sellers.submitReview(customer.id, { sellerId: sp.id, listingId: 'unrelated-listing', rating: 5 })).rejects.toThrow('completed CarMazium');
        await sellers.submitReview(customer.id, { sellerId: sp.id, rating: 5 });
        expect(await cache()).toMatchObject({ rating: 5, totalReviews: 1 });
    });
    it('serialises concurrent reviewers and rounds the shared average consistently', async () => {
        await setup();
        const people = await Promise.all([user(), user(), user()]);
        const jobs = await Promise.all(people.map(p => job(p)));
        await Promise.all(jobs.map((j, i) => services.createServiceReview(people[i].id, j.id, { rating: [5, 4, 1][i] })));
        expect(await cache()).toMatchObject({ rating: 3.3, totalReviews: 3 });
        expect((await profiles.getPublicProfile(owner.id)).rating).toMatchObject({ average: 3.3, count: 3 });
    });
    it('rejects an outsider, self review and work that is not financially released', async () => {
        await setup(); const j = await job(customer, 'COMPLETED'); const outsider = await user();
        await expect(services.createServiceReview(outsider.id, j.id, { rating: 5 })).rejects.toThrow('Only the customer');
        await expect(services.createServiceReview(customer.id, j.id, { rating: 5 })).rejects.toThrow('payment has been released');
        await expect(profiles.submitReview(customer.id, owner.id, { rating: 5 })).rejects.toThrow('completed CarMazium');
        await expect(profiles.submitReview(owner.id, owner.id, { rating: 5 })).rejects.toThrow('own profile');
        expect(await cache()).toMatchObject({ rating: 0, totalReviews: 0 });
    });
    it('inherits existing account reviews when adding provider capabilities', async () => {
        const account = await user('DEALER'), reviewer = await user();
        const sp = await db.sellerProfile.create({ data: { userId: account.id } });
        await db.sellerReview.create({ data: { sellerId: sp.id, reviewerId: reviewer.id, rating: 4 } });
        const added = await db.contractorProfile.create({ data: { userId: account.id, serviceTypes: ['INSPECTION'], certifications: [] } });
        expect(added).toMatchObject({ rating: 4, totalReviews: 1 });
    });
    it('retains historical feedback and denies direct unauthenticated/client mutations', async () => {
        await setup(); const review = await services.createServiceReview(customer.id, (await job()).id, { rating: 5 });
        await expect(db.$executeRaw(Prisma.sql`DELETE FROM service_reviews WHERE id = ${review.id}`)).rejects.toThrow('history cannot be deleted');
        const permissions = await db.$queryRaw<any[]>`SELECT has_table_privilege('anon','seller_reviews','INSERT') AS anon_insert,
          has_table_privilege('authenticated','seller_reviews','INSERT') AS client_insert,
          has_table_privilege('authenticated','seller_reviews','UPDATE') AS client_update,
          has_table_privilege('authenticated','seller_reviews','DELETE') AS client_delete`;
        expect(permissions[0]).toEqual({ anon_insert: false, client_insert: false, client_update: false, client_delete: false });
        expect(await cache()).toMatchObject({ rating: 5, totalReviews: 1 });
    });
    it('replays idempotently and refuses ambiguous historical duplication atomically', async () => {
        const count = await db.sellerReview.count(); await migrate(); expect(await db.sellerReview.count()).toBe(count);
        const sp = await db.sellerProfile.findUniqueOrThrow({ where: { userId: owner.id } });
        const ambiguous = await db.sellerReview.create({ data: { sellerId: sp.id, reviewerId: customer.id, rating: 5 } });
        try {
            await expect(migrate()).rejects.toThrow('provenance must be reconciled');
            expect(await db.sellerReview.count()).toBe(count + 1);
        } finally { await db.sellerReview.delete({ where: { id: ambiguous.id } }); }
    });
});
