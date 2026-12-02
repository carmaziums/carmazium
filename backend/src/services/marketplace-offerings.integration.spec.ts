import { ConflictException, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { MarketplaceOfferingsService } from './marketplace-offerings.service';
import { draftFixture } from './marketplace-offering.test-fixture';

const integration = process.env.TRADE_POSTGRES_TEST === '1' ? describe : describe.skip;
integration('Provider drafts: actual PostgreSQL ownership, concurrency and immutable history', () => {
    let db: PrismaService, service: MarketplaceOfferingsService, owner: string, outsider: string, cap: string;
    beforeAll(async () => {
        if (!process.env.DATABASE_URL?.includes('@127.0.0.1:5432/carmazium_damage_qa')) throw new Error('Disposable CI Postgres only.');
        db = new PrismaService();
        // db push prepares the complete disposable schema; replay the production
        // migration here as well to test its constraints, private grants and trigger.
        await db.$executeRawUnsafe('DROP TABLE IF EXISTS service_offering_revisions');
        await db.$executeRawUnsafe('DROP FUNCTION IF EXISTS reject_service_offering_revision_change()');
        const sql = readFileSync(resolve(__dirname, '../../prisma/migrations/20261202150000_service_offering_drafts/migration.sql'), 'utf8');
        for (const statement of sql.split('-- statement-break')) await db.$executeRawUnsafe(statement);
        service = new MarketplaceOfferingsService(db, { get: () => 'true' } as any);
    });
    beforeEach(async () => {
        const id = randomUUID();
        owner = (await db.user.create({ data: { email: `draft-owner-${id}@invalid.example`, passwordHash: 'synthetic', role: 'DEALER' } })).id;
        outsider = (await db.user.create({ data: { email: `draft-outsider-${id}@invalid.example`, passwordHash: 'synthetic', role: 'BUYER' } })).id;
        await db.dealerProfile.create({ data: { userId: owner, companyName: 'Synthetic draft business', vatNumber: `SYNTHETIC-${id}` } });
        const p = await db.contractorProfile.create({ data: { userId: owner, serviceTypes: [], certifications: [] } });
        cap = (await db.contractorCapability.create({ data: { contractorId: p.id, serviceType: 'DELIVERY' } })).id;
    });
    afterAll(async () => { await db?.$disconnect(); });
    const save = (expectedRevision = 0, configuration = draftFixture()) => service.save(owner, cap, 'delivery', { expectedRevision, configuration });

    it('reuses the shared business and pending capability, saves a private draft and assigns its price version', async () => {
        const result = await save();
        expect(result).toMatchObject({ capabilityId: cap, revision: 1, status: 'DRAFT', published: false, missingFields: [] });
        expect(result.configuration.pricing?.version).toBe(`${cap}:delivery:1`);
        expect(await service.listMine(owner)).toHaveLength(1);
        expect(await db.dealerProfile.count({ where: { userId: owner } })).toBe(1);
        expect(await db.contractorCapability.findUnique({ where: { id: cap } })).toMatchObject({ status: 'PENDING', verificationStatus: 'NOT_SUBMITTED' });
    });
    it('denies another account without leaking or changing the provider configuration', async () => {
        await save();
        expect(await service.listMine(outsider)).toEqual([]);
        await expect(service.save(outsider, cap, 'delivery', { expectedRevision: 1, configuration: draftFixture() })).rejects.toBeInstanceOf(NotFoundException);
        expect((await service.listMine(owner))[0].revision).toBe(1);
    });
    it('denies a service category mismatch and soft-deleted shared profile', async () => {
        const inspection = draftFixture(); inspection.pricing = null; inspection.destinationCoverage = null;
        await expect(service.save(owner, cap, 'inspection', { expectedRevision: 0, configuration: inspection })).rejects.toBeInstanceOf(NotFoundException);
        await db.dealerProfile.update({ where: { userId: owner }, data: { deletedAt: new Date() } });
        await expect(save()).rejects.toBeInstanceOf(NotFoundException);
    });
    it('does not confuse an active sales-agent membership with business ownership', async () => {
        const business = await db.dealerProfile.findUniqueOrThrow({ where: { userId: owner } });
        await db.user.update({ where: { id: outsider }, data: { role: 'DEALER' } });
        await db.dealerStaff.create({ data: { userId: outsider, dealerProfileId: business.id, role: 'SALES_AGENT', isActive: true } });
        await save();
        expect(await service.listMine(outsider)).toEqual([]);
        await expect(service.save(outsider, cap, 'delivery', { expectedRevision: 1, configuration: draftFixture() })).rejects.toBeInstanceOf(NotFoundException);
    });
    it('serializes concurrent initial saves and reports a conflict instead of losing an update', async () => {
        const results = await Promise.allSettled([save(), save()]);
        expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
        const rejected = results.find(r => r.status === 'rejected') as PromiseRejectedResult;
        expect(rejected.reason).toBeInstanceOf(ConflictException);
        expect((await service.listMine(owner))[0].revision).toBe(1);
    });
    it('retains earlier prices and rejects direct update/delete of history', async () => {
        const first = await save(); const changed = draftFixture(); changed.pricing!.minimumPence = 9000;
        await save(1, changed);
        const rows = await db.$queryRaw<any[]>(Prisma.sql`SELECT revision, configuration FROM service_offering_revisions WHERE "capabilityId" = ${cap} ORDER BY revision`);
        expect(rows.map(r => r.configuration.pricing.minimumPence)).toEqual([5000, 9000]);
        await expect(db.$executeRaw(Prisma.sql`UPDATE service_offering_revisions SET revision = 10 WHERE id = ${first.id}`)).rejects.toThrow('append-only');
        await expect(db.$executeRaw(Prisma.sql`DELETE FROM service_offering_revisions WHERE id = ${first.id}`)).rejects.toThrow('append-only');
        await expect(save(1)).rejects.toBeInstanceOf(ConflictException);
        expect((await service.listMine(owner))[0].revision).toBe(2);
    });
    it('isolates delivery, collection and recovery settings under one existing capability', async () => {
        await save();
        await service.save(owner, cap, 'recovery', { expectedRevision: 0, configuration: draftFixture() });
        expect((await service.listMine(owner)).map(r => r.category).sort()).toEqual(['delivery', 'recovery']);
        expect(await db.contractorCapability.count({ where: { contractor: { userId: owner } } })).toBe(1);
    });
    it('enables RLS without public policies or PUBLIC table grants', async () => {
        const [state] = await db.$queryRaw<any[]>(Prisma.sql`SELECT relrowsecurity, (SELECT COUNT(*)::int FROM pg_policy WHERE polrelid = c.oid) AS policies, (SELECT COUNT(*)::int FROM aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) WHERE grantee = 0) AS publicgrants FROM pg_class c WHERE c.oid = 'service_offering_revisions'::regclass`);
        expect(state).toMatchObject({ relrowsecurity: true, policies: 0, publicgrants: 0 });
    });
});
