import { ServicesController } from './services.controller';
import { TradeTeamService } from './trade-team.service';
import { Test } from '@nestjs/testing';
import { ValidationPipe } from '@nestjs/common';
import { ThrottlerModule } from '@nestjs/throttler';
import { AuthService } from '../auth/auth.service';
import { PartnerAgreementService } from '../partner-agreement/partner-agreement.service';
import { MarketplaceCatalogueController } from './marketplace-catalogue.controller';
import { ServiceCustomerPermissionsController } from './service-customer-permissions.controller';
import { ServiceOperationsService } from './service-operations.service';
import { ServiceCustomerPermissionsService } from './service-customer-permissions.service';
import { dealerWorkspaceMiddleware, dealerWorkspaceRequests } from '../dealers/dealer-workspace-context';
import Stripe from 'stripe';
import { issueCompletionCode } from './marketplace-completion';
import { PaymentsService } from '../payments/payments.service';
import { ServicesService } from './services.service';
import { assertServiceCheckoutReceipt } from '../payments/service-checkout-receipt';
import { ServicesLifecycleService } from './services-lifecycle.service';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { MarketplaceOfferingsService } from './marketplace-offerings.service';
import { MarketplaceBookingsService } from './marketplace-bookings.service';
import { lockLegacyServiceCapacity } from './marketplace-legacy-capacity';
import { MarketplaceReservationsService } from './marketplace-reservations.service';
import { MarketplaceCatalogueService } from './marketplace-catalogue.service';
import { catalogueCoveragePredicate, catalogueVehiclePredicate, catalogueVehicleConditionPredicate } from './marketplace-catalogue-filters';
import { draftFixture } from './marketplace-offering.test-fixture';

const request = require('supertest');
const session = require('express-session');
const signature = require('cookie-signature');

const integration = process.env.TRADE_POSTGRES_TEST === '1' ? describe : describe.skip;
integration('Provider drafts: actual PostgreSQL ownership, concurrency and immutable history', () => {
    let db: PrismaService, service: MarketplaceOfferingsService, owner: string, outsider: string, cap: string;
    beforeAll(async () => {
        const database = new URL(process.env.DATABASE_URL || '');
        if (database.hostname !== '127.0.0.1' || database.port !== '5432'
            || !['/carmazium_damage_qa_release_notice_20261206', '/carmazium_damage_qa_fee_accounting_20261205', '/carmazium_damage_qa', '/carmazium_damage_qa_payment_recovery_20261205', '/carmazium_damage_qa_radius_regression_20261205', '/carmazium_damage_qa_full_refund_20261205'].includes(database.pathname))
            throw new Error('Exact disposable CI/payment-recovery Postgres only.');
        db = new PrismaService();
        // Owned disposable test reset: remove dependent fee tables before recreating immutable quotations.
        await db.$executeRawUnsafe('DROP TRIGGER IF EXISTS service_payments_fee_binding_immutable ON service_payments');
        await db.$executeRawUnsafe('DROP TABLE IF EXISTS service_commission_previews');
        await db.$executeRawUnsafe('DROP TABLE IF EXISTS service_followup_refunds');
        await db.$executeRawUnsafe('DROP TABLE IF EXISTS supplier_recoveries');
        await db.$executeRawUnsafe('DROP TABLE IF EXISTS service_payment_fee_evidence');
        await db.$executeRawUnsafe('DROP TABLE IF EXISTS service_payment_fee_policies');
        // db push prepares the complete disposable schema; replay the production
        // migration here as well to test its constraints, private grants and trigger.
        await db.$executeRawUnsafe('DROP TRIGGER IF EXISTS service_job_direct_no_reopen ON service_jobs');
        await db.$executeRawUnsafe('DROP TRIGGER IF EXISTS service_quote_direct_no_bidding ON service_quotes');
        await db.$executeRawUnsafe('DROP FUNCTION IF EXISTS prevent_direct_booking_bidding()');
        await db.$executeRawUnsafe('DROP TABLE IF EXISTS marketplace_completion_proofs');
        await db.$executeRawUnsafe('DROP TABLE IF EXISTS marketplace_completion_challenges');
        await db.$executeRawUnsafe('DROP TABLE IF EXISTS marketplace_booking_events');
        await db.$executeRawUnsafe('DROP TABLE IF EXISTS marketplace_bookings');
        await db.$executeRawUnsafe('DROP TABLE IF EXISTS marketplace_capacity_cancellations');
        await db.$executeRawUnsafe('DROP TABLE IF EXISTS marketplace_capacity_holds');
        await db.$executeRawUnsafe('DROP TABLE IF EXISTS marketplace_quotation_snapshots');
        await db.$executeRawUnsafe('DROP TABLE IF EXISTS service_offering_publications');
        await db.$executeRawUnsafe('DROP FUNCTION IF EXISTS reject_marketplace_history_change()');
        await db.$executeRawUnsafe('DROP TABLE IF EXISTS service_offering_revisions');
        await db.$executeRawUnsafe('DROP FUNCTION IF EXISTS reject_service_offering_revision_change()');
        const sql = readFileSync(resolve(__dirname, '../../prisma/migrations/20261202150000_service_offering_drafts/migration.sql'), 'utf8');
        for (const statement of sql.split('-- statement-break')) await db.$executeRawUnsafe(statement);
        const marketplaceSql = readFileSync(resolve(__dirname, '../../prisma/migrations/20261202180000_marketplace_publication_quotes/migration.sql'), 'utf8');
        for (const statement of marketplaceSql.split('-- statement-break')) await db.$executeRawUnsafe(statement);
        const holdSql = readFileSync(resolve(__dirname, '../../prisma/migrations/20261202220000_marketplace_capacity_holds/migration.sql'), 'utf8');
        for (const statement of holdSql.split('-- statement-break')) await db.$executeRawUnsafe(statement);
        const bookingSql = readFileSync(resolve(__dirname, '../../prisma/migrations/20261202223000_marketplace_direct_bookings/migration.sql'), 'utf8');
        for (const statement of bookingSql.split('-- statement-break')) await db.$executeRawUnsafe(statement);
        for (const sql of readFileSync(resolve(__dirname, '../../prisma/migrations/20261205150000_provider_fee_acceptance/migration.sql'), 'utf8').split('-- statement-break'))
            if (sql.trim()) await db.$executeRawUnsafe(sql);
        const feeAccountingSql = readFileSync(resolve(__dirname, '../../prisma/migrations/20261205170000_service_payment_fee_accounting/migration.sql'), 'utf8');
        for (const statement of feeAccountingSql.split('-- statement-break')) if (statement.trim()) await db.$executeRawUnsafe(statement);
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
        // Existing private document storage is prepared independently of Jest suite order.
        const caseSql = readFileSync(resolve(__dirname, '../../prisma/manual-migrations/20260913_trade_exchange_admin_operations.sql'), 'utf8');
        for (let statement of caseSql.split(';')) {
            statement = statement.replace(/--[^\n]*/g, '').trim();
            if (statement && !/^(BEGIN|COMMIT|REVOKE)\b/i.test(statement)) await db.$executeRawUnsafe(statement);
        }
        await db.$executeRawUnsafe('ALTER TABLE service_case_entries ADD COLUMN IF NOT EXISTS "storagePath" TEXT');
        // Exercise actual evidence readers/writers without depending on another suite's schema setup.
        const evidenceSql = readFileSync(resolve(__dirname, '../../prisma/manual-migrations/20260919_tradexchange_provider_verification.sql'), 'utf8');
        const evidenceColumns = evidenceSql.indexOf('alter table public.service_case_entries');
        if (evidenceColumns < 0) throw new Error('Missing production evidence schema');
        await db.$executeRawUnsafe(evidenceSql.slice(evidenceColumns, evidenceSql.indexOf(';', evidenceColumns) + 1));
        await db.$executeRawUnsafe('DROP TRIGGER IF EXISTS service_completion_evidence_immutable ON service_case_entries');
        await db.$executeRawUnsafe('DROP FUNCTION IF EXISTS retain_completion_evidence()');
        await db.$executeRawUnsafe('DROP TRIGGER IF EXISTS service_completion_evidence_insert_guard ON service_case_entries');
        await db.$executeRawUnsafe('DROP FUNCTION IF EXISTS guard_completion_evidence_insert()');
        const completionSql = readFileSync(resolve(__dirname, '../../prisma/migrations/20261203024500_marketplace_completion_proofs/migration.sql'), 'utf8');
        for (const statement of completionSql.split('-- statement-break')) await db.$executeRawUnsafe(statement);
        const coverageIndex = readFileSync(resolve(__dirname, '../../prisma/migrations/20261203235000_marketplace_coverage_index/migration.sql'), 'utf8');
        await db.$executeRawUnsafe(coverageIndex);
        await db.$executeRawUnsafe('DROP TABLE IF EXISTS marketplace_discovery_locations');
        const discoveryIndex = readFileSync(resolve(__dirname, '../../prisma/migrations/20261204090000_marketplace_discovery_index/migration.sql'), 'utf8');
        for (const statement of discoveryIndex.split('-- statement-break')) await db.$executeRawUnsafe(statement);
        for (const [table, migration] of [
            ['service_customer_permissions', '20261204210000_service_customer_permissions'],
            ['service_customer_action_events', '20261204215000_service_customer_action_events'],
        ]) {
            const [exists] = await db.$queryRawUnsafe<any[]>('SELECT to_regclass($1)::text AS name', table);
            if (!exists.name) for (const statement of readFileSync(resolve(__dirname, '../../prisma/migrations/' + migration + '/migration.sql'), 'utf8').split('-- statement-break'))
                await db.$executeRawUnsafe(statement);
        }
        // Prepare only the production review table/validation; preserve unified rating triggers.
        const reviewSql = readFileSync(resolve(__dirname, '../../prisma/manual-migrations/20260919_tradexchange_admin_disputes_reviews_ops.sql'), 'utf8');
        await db.$executeRawUnsafe(reviewSql.slice(reviewSql.indexOf('create table if not exists public.service_settlement_operations'),
            reviewSql.indexOf('create index if not exists service_settlement_operations_job_created_idx')));
        const auditSql=readFileSync(resolve(__dirname,'../../prisma/manual-migrations/20261107_tradexchange_audit_settlement_and_job_changes.sql'),'utf8');
        for (const statement of auditSql.match(/ALTER TABLE public\.service_settlement_operations [^;]+;/g) ?? [])
            await db.$executeRawUnsafe(statement);
        await db.$executeRawUnsafe(reviewSql.slice(reviewSql.indexOf('create table if not exists public.service_reviews'), reviewSql.indexOf('create index if not exists service_reviews_contractor')));
        await db.$executeRawUnsafe(reviewSql.slice(reviewSql.indexOf('create or replace function public.tradexchange_validate_service_review'), reviewSql.indexOf('drop trigger if exists service_reviews_validate')));
        await db.$executeRawUnsafe('drop trigger if exists service_reviews_validate on public.service_reviews');
        await db.$executeRawUnsafe(reviewSql.slice(reviewSql.indexOf('create trigger service_reviews_validate'), reviewSql.indexOf('create or replace function public.tradexchange_refresh_contractor_rating')));
        await db.$executeRawUnsafe(readFileSync(resolve(__dirname, '../../prisma/migrations/20261204223000_service_customer_lifecycle_actions/migration.sql'), 'utf8'));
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


    it('keeps concurrent first capability applications on one existing identity', async () => {
        const { applyExistingProfileCapability } = await import('./capability-application');
        const profile = await db.contractorProfile.findUniqueOrThrow({ where: { userId: owner } });
        let reads = 0, release!: () => void;
        const barrier = new Promise<void>(resolve => { release = resolve; });
        const delegate = new Proxy(db.contractorCapability, { get(target, property) {
            if (property === 'findUnique') return async (args: any) => {
                const result = await target.findUnique(args);
                if (++reads === 2) release();
                if (reads <= 2) await barrier;
                return result;
            };
            const value = Reflect.get(target, property); return typeof value === 'function' ? value.bind(target) : value;
        } });
        const client = { contractorCapability: delegate };
        const results = await Promise.all([applyExistingProfileCapability(client, profile.id, 'INSPECTION'), applyExistingProfileCapability(client, profile.id, 'INSPECTION')]);
        expect(new Set(results.map(r => r.capability.id)).size).toBe(1);
        expect(results.filter(r => r.changed)).toHaveLength(1);
        expect(await db.contractorCapability.count({ where: { contractorId: profile.id, serviceType: 'INSPECTION' } })).toBe(1);
        expect(await db.contractorProfile.count({ where: { userId: owner } })).toBe(1);
        expect(await db.dealerProfile.count({ where: { userId: owner } })).toBe(1);
        expect((await db.user.findUniqueOrThrow({ where: { id: owner } })).role).toBe('DEALER');
        expect(await db.dealerKyc.count({ where: { dealerProfile: { userId: owner } } })).toBe(0);
    });

    it('allows one concurrent rejected-to-pending transition and clears only service verification', async () => {
        const { applyExistingProfileCapability } = await import('./capability-application');
        await eligibleBusiness();
        const profile = await db.contractorProfile.findUniqueOrThrow({ where: { userId: owner } });
        await db.contractorCapability.update({ where: { id: cap }, data: { status: 'REJECTED', verificationStatus: 'VERIFIED', verificationCompletedAt: new Date(), verificationExpiresAt: new Date(Date.now() + 86400000), reviewNote: 'Historical rejection' } });
        const kyc = await db.dealerKyc.findFirstOrThrow({ where: { dealerProfile: { userId: owner } } });
        let reads = 0, release!: () => void; const barrier = new Promise<void>(resolve => { release = resolve; });
        const delegate = new Proxy(db.contractorCapability, { get(target, property) {
            if (property === 'findUnique') return async (args: any) => { const result = await target.findUnique(args); const n = ++reads; if (n === 2) release(); if (n <= 2) await barrier; return result; };
            const value = Reflect.get(target, property); return typeof value === 'function' ? value.bind(target) : value;
        } });
        const results = await Promise.all([applyExistingProfileCapability({ contractorCapability: delegate }, profile.id, 'DELIVERY'), applyExistingProfileCapability({ contractorCapability: delegate }, profile.id, 'DELIVERY')]);
        expect(results.filter(r => r.changed)).toHaveLength(1);
        expect(results.every(r => r.capability.id === cap && r.capability.status === 'PENDING')).toBe(true);
        expect(await db.contractorCapability.findUniqueOrThrow({ where: { id: cap } })).toMatchObject({ verificationStatus: 'IN_REVIEW', verificationCompletedAt: null, verificationExpiresAt: null, reviewedAt: null, reviewNote: null });
        expect(await db.dealerKyc.findUniqueOrThrow({ where: { id: kyc.id } })).toEqual(kyc);
        expect((await catalogue().readiness(owner, (await save()).id)).eligible).toBe(false);
    });

    it.each(['APPROVED', 'SUSPENDED', 'REJECTED'] as const)('preserves a concurrent admin %s decision over an old reapplication', async status => {
        const { applyExistingProfileCapability } = await import('./capability-application');
        const profile = await db.contractorProfile.findUniqueOrThrow({ where: { userId: owner } });
        const rejected = await db.contractorCapability.update({ where: { id: cap }, data: { status: 'REJECTED' } });
        const delegate = new Proxy(db.contractorCapability, { get(target, property) {
            if (property === 'updateMany') return async (args: any) => {
                await db.contractorCapability.update({ where: { id: cap }, data: { status, reviewNote: 'Admin decision wins', updatedAt: new Date(rejected.updatedAt.getTime() + 1000) } });
                return target.updateMany(args);
            };
            const value = Reflect.get(target, property); return typeof value === 'function' ? value.bind(target) : value;
        } });
        const request = applyExistingProfileCapability({ contractorCapability: delegate }, profile.id, 'DELIVERY');
        if (status === 'APPROVED') expect(await request).toMatchObject({ changed: false, capability: { status: 'APPROVED' } });
        else await expect(request).rejects.toThrow(status === 'SUSPENDED' ? 'suspended' : 'Reload before reapplying');
        expect(await db.contractorCapability.findUniqueOrThrow({ where: { id: cap } })).toMatchObject({ status, reviewNote: 'Admin decision wins' });
    });

    it('blocks suspended self-reactivation through the actual legacy provider service', async () => {
        await db.user.update({ where: { id: owner }, data: { role: 'CONTRACTOR' } });
        const suspended = await db.contractorCapability.update({ where: { id: cap }, data: { status: 'SUSPENDED', reviewNote: 'Suspended by administrator' } });
        const services = new ServicesService(db, {} as any, {} as any, {} as any, { get: () => 'false' } as any);
        await expect(services.applyCapability(owner, { serviceType: 'DELIVERY' })).rejects.toThrow('suspended');
        expect(await db.contractorCapability.findUniqueOrThrow({ where: { id: cap } })).toEqual(suspended);
    });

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
    const sharedInput = () => ({ expectedRevisions: { delivery: 0, collection: 0, recovery: 0 }, settings: { defaults: draftFixture(), overrides: { recovery: { pricing: { ...draftFixture().pricing!, model: { kind: 'MILEAGE', pencePerMile: 175 } } } } } });
    it('atomically saves shared defaults and explicit overrides without changing published prices or identity', async () => {
        await eligibleBusiness();
        const input = sharedInput(); input.settings.defaults.collectionCoverage = { kind: 'POSTCODE_AREAS', areas: ['B'] };
        const first = await service.saveTransport(owner, cap, input);
        expect(first.map(r => r.category)).toEqual(['delivery', 'collection', 'recovery']);
        expect(first.map(r => (r.configuration.pricing!.model as any).pencePerMile)).toEqual([125, 125, 175]);
        expect(first[0].configuration.transportSettings).toBeDefined();
        expect(first[1].configuration.transportSettings).toBeUndefined();
        await catalogue().publish(owner, first[0].id, 'PUBLISH');
        input.expectedRevisions = { delivery: 1, collection: 1, recovery: 1 }; input.settings.defaults.pricing!.minimumPence = 6000;
        const second = await service.saveTransport(owner, cap, input);
        expect(second[0].configuration.pricing!.minimumPence).toBe(6000);
        expect(second[2].configuration.pricing!.minimumPence).toBe(5000); // explicit pricing override
        expect((await catalogue().list({ businessUserId: owner })).items[0].pricing!.minimumPence).toBe(5000);
        expect(await db.dealerProfile.count({ where: { userId: owner } })).toBe(1);
        await expect(service.save(owner, cap, 'collection', { expectedRevision: 2, configuration: draftFixture() })).rejects.toBeInstanceOf(ConflictException);
    });
    it('denies shared-save outsiders and rolls back all services on any stale revision', async () => {
        const input = sharedInput();
        await expect(service.saveTransport(outsider, cap, input)).rejects.toBeInstanceOf(NotFoundException);
        await service.saveTransport(owner, cap, input);
        input.expectedRevisions = { delivery: 1, collection: 0, recovery: 1 };
        await expect(service.saveTransport(owner, cap, input)).rejects.toBeInstanceOf(ConflictException);
        expect((await service.listMine(owner)).map(r => r.revision)).toEqual([1,1,1]);
    });
    it('serializes simultaneous shared saves with one complete winner', async () => {
        const results = await Promise.allSettled([service.saveTransport(owner, cap, sharedInput()), service.saveTransport(owner, cap, sharedInput())]);
        expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
        expect((results.find(r => r.status === 'rejected') as PromiseRejectedResult).reason).toBeInstanceOf(ConflictException);
        expect((await service.listMine(owner)).map(r => r.revision)).toEqual([1,1,1]);
    });
    it('enables RLS without public policies or PUBLIC table grants', async () => {
        const [state] = await db.$queryRaw<any[]>(Prisma.sql`SELECT relrowsecurity, (SELECT COUNT(*)::int FROM pg_policy WHERE polrelid = c.oid) AS policies, (SELECT COUNT(*)::int FROM aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) WHERE grantee = 0) AS publicgrants FROM pg_class c WHERE c.oid = 'service_offering_revisions'::regclass`);
        expect(state).toMatchObject({ relrowsecurity: true, policies: 0, publicgrants: 0 });
    });
    const catalogue = () => new MarketplaceCatalogueService(db, { get: (key: string) => key === 'TRADEXCHANGE_MARKETPLACE_ENABLED' ? 'true' : undefined } as any);
    async function eligibleBusiness() {
        await db.user.update({ where: { id: owner }, data: { isEmailVerified: true } });
        const business = await db.dealerProfile.update({ where: { userId: owner }, data: { isVerified: true, businessAddress: 'Synthetic private street B19 1ES' } });
        await db.dealerKyc.create({ data: { dealerProfileId: business.id, status: 'APPROVED', companyHouseName: 'Synthetic', representativeName: 'Synthetic', representativePosition: 'Director', vatNumber: business.vatNumber, companyRegistrationNumber: 'Synthetic', personOfSignificantControl: 'Synthetic', directorName: 'Synthetic', businessWebsite: 'https://example.invalid', businessRegisteredAddress: 'Synthetic' } });
        await db.contractorCapability.update({ where: { id: cap }, data: { status: 'APPROVED', verificationStatus: 'VERIFIED', verificationExpiresAt: new Date(Date.now() + 86_400_000) } });
    }


    it('filters postcode coverage and vehicles before the safety cap and paginates only matching published providers', async () => {
        const prefix = 'Coverage-scale-' + randomUUID();
        const rollback = new Error('Rollback synthetic coverage fixtures');
        await expect(db.$transaction(async tx => {
            const providers = Array.from({ length: 532 }, (_, i) => ({
                id: randomUUID(), businessId: randomUUID(), contractorId: randomUUID(), capId: randomUUID(),
                revisionId: randomUUID(), i, name: prefix + (i < 501 ? '-A-' : '-Z-') + String(i).padStart(4, '0'),
            }));
            await tx.user.createMany({ data: providers.map(p => ({ id: p.id, email: p.id + '@invalid.example', passwordHash: 'synthetic', role: 'DEALER', isEmailVerified: true })) });
            await tx.dealerProfile.createMany({ data: providers.map(p => ({ id: p.businessId, userId: p.id, companyName: p.name,
                vatNumber: p.id, isVerified: true, businessAddress: 'Synthetic private street B19 1ES', deliveryServicesEnabled: p.i !== 530 })) });
            await tx.dealerKyc.createMany({ data: providers.map(p => ({ dealerProfileId: p.businessId, status: 'APPROVED',
                companyHouseName: 'Synthetic', representativeName: 'Synthetic', representativePosition: 'Director', vatNumber: p.id,
                companyRegistrationNumber: p.id, personOfSignificantControl: 'Synthetic', directorName: 'Synthetic',
                businessWebsite: 'https://example.invalid', businessRegisteredAddress: 'Synthetic' })) });
            await tx.contractorProfile.createMany({ data: providers.map(p => ({ id: p.contractorId, userId: p.id, serviceTypes: [], certifications: [] })) });
            await tx.contractorCapability.createMany({ data: providers.map(p => ({ id: p.capId, contractorId: p.contractorId,
                serviceType: p.i === 531 ? 'INSPECTION' : 'DELIVERY', status: 'APPROVED', verificationStatus: 'VERIFIED',
                verificationExpiresAt: new Date(Date.now() + 86_400_000) })) });
            const configurations = providers.map(p => {
                const c = draftFixture();
                c.collectionCoverage = { kind: 'POSTCODE_AREAS', areas: [p.i < 501 ? 'SW' : p.i === 529 ? 'BA' : 'B'] };
                c.destinationCoverage = p.i < 501 || p.i === 526 ? { kind: 'UK_NATIONWIDE' } :
                    { kind: 'POSTCODE_AREAS', areas: [p.i === 527 ? 'M' : 'SW'] };
                c.vehicleTypes = p.i === 528 ? ['VAN'] : ['CAR'];
                c.pricing!.billableLegs = [];
                c.pricing!.model = { kind: 'FIXED', pricePence: p.i === 526 ? 9000 : p.i >= 501 && p.i <= 525 ? 8000 - (p.i - 501) * 100 : 6000 };
                if (p.i === 526) c.collectionCoverage = { kind: 'UK_NATIONWIDE' };
                if (p.i === 531) {
                    c.inspectionPackages = [{ id: 'full', name: 'Synthetic inspection', description: '', includedChecks: ['Brakes'],
                        durationMinutes: 60, vehicleTypes: ['CAR'], pricing: { ...c.pricing!, billableLegs: [] } }];
                    c.pricing = null; c.destinationCoverage = null;
                }
                return c;
            });
            await tx.serviceOfferingRevision.createMany({ data: providers.map((p, i) => ({ id: p.revisionId,
                capabilityId: p.capId, category: p.i === 531 ? 'inspection' : 'delivery', revision: 1,
                configuration: configurations[i] as any, createdById: p.id })) });
            await tx.serviceOfferingPublication.createMany({ data: providers.map(p => ({ revisionId: p.revisionId, actorUserId: p.id, action: 'PUBLISH' })) });
            const market = new MarketplaceCatalogueService(tx as any, { get: (key: string) =>
                ['TRADEXCHANGE_MARKETPLACE_ENABLED', 'TRADEXCHANGE_ROUTE_SNAPSHOT_APPROVED'].includes(key) ? 'true' : undefined } as any);
            const route = jest.spyOn((market as any).routing, 'postcodeRoute').mockImplementation(async (...args: any[]) => ({ collectionPostcode: args[0], destinationPostcode: args[1], precision: 'POSTCODE_ESTIMATE', distanceMillimetres: 1609344, attribution: 'Synthetic route' }));
            const filters = { name: prefix, category: 'delivery', collectionPostcode: 'b191es', destinationPostcode: 'sw1a1aa', vehicleType: 'CAR' };
            const first = await market.list(filters), second = await market.list({ ...filters, page: '2' });
            expect(first.total).toBe(26); expect(first.items).toHaveLength(20); expect(second.items).toHaveLength(6);
            expect([...first.items, ...second.items].map(p => p.id)).toEqual(providers.slice(501, 527).map(p => p.revisionId));
            expect(new Set([...first.items, ...second.items].map(p => p.id)).size).toBe(26);
            expect((await market.list({ ...filters, page: '3' })).items).toEqual([]);
            expect((await market.list({ ...filters, destinationPostcode: 'M1 1AE' })).items.map(p => p.id)).toEqual([providers[526].revisionId, providers[527].revisionId]);
            expect((await market.list({ ...filters, vehicleType: 'VAN' })).items.map(p => p.id)).toEqual([providers[528].revisionId]);
            expect((await market.list({ ...filters, category: 'inspection' })).items.map(p => p.id)).toEqual([providers[531].revisionId]);
            expect((await market.list({ ...filters, name: prefix + "' OR 1=1 --" })).items).toEqual([]);
            await expect(market.list({ name: prefix })).rejects.toThrow('Narrow your service or business search.');
            const before = await tx.marketplaceQuotationSnapshot.count();
            const comparison = await market.compare({ ...filters, vehicleCondition: 'RUNNING' });
            const comparison2 = await market.compare({ ...filters, vehicleCondition: 'RUNNING', page: '2' });
            expect(comparison.total).toBe(26);
            expect([...comparison.items, ...comparison2.items].map(p => p.provider.id)).toEqual([
                ...providers.slice(501, 526).reverse().map(p => p.revisionId), providers[526].revisionId,
            ]);
            expect(comparison.items[0].price.grossPence).toBe(5600);
            expect(comparison2.items.at(-1)!.price.grossPence).toBe(9000);
            expect(route).toHaveBeenCalledTimes(2);
            expect(await tx.marketplaceQuotationSnapshot.count()).toBe(before);
            expect(JSON.stringify(first)).not.toContain('Synthetic private street');
            // Retail/Postcodes.io discovery operates on existing shared addresses.
            // Synthetic coordinates here; the public network smoke test is separate.
            await tx.dealerProfile.update({ where: { id: providers[526].businessId }, data: { businessAddress: 'Synthetic private street SW1A 1AA' } });
            const geographical = new MarketplaceCatalogueService(tx as any, { get: (key: string) =>
                ['TRADEXCHANGE_MARKETPLACE_ENABLED', 'TRADEXCHANGE_DISCOVERY_GEOGRAPHY_ENABLED', 'TRADEXCHANGE_ROUTE_SNAPSHOT_APPROVED'].includes(key) ? 'true' : undefined } as any);
            const { MarketplaceDiscovery } = await import('./marketplace-discovery');
            (geographical as any).discovery = new MarketplaceDiscovery(true, { post: jest.fn(async (_url, body: any) => ({
                data: { status: 200, result: body.postcodes.map((query: string) => ({ query, result: {
                    postcode: query, latitude: query === 'B19 1ES' ? 52.5 : 51.5, longitude: query === 'B19 1ES' ? -1.9 : -0.14,
                    region: query === 'B19 1ES' ? 'West Midlands' : 'London', admin_county: null,
                    admin_district: query === 'B19 1ES' ? 'Birmingham' : 'Westminster', country: 'England',
                } })) },
            })) } as any);
            jest.spyOn((geographical as any).routing, 'postcodeRoute').mockImplementation(async (...args: any[]) => ({ collectionPostcode: args[0], destinationPostcode: args[1], precision: 'POSTCODE_ESTIMATE', distanceMillimetres: 1609344, attribution: 'Synthetic route' }));
            const near = { ...filters, nearPostcode: 'B19 1ES', radiusMiles: '5', region: 'West Midlands', county: 'Birmingham', sort: 'nearest' };
            const near1 = await geographical.list(near), near2 = await geographical.list({ ...near, page: '2' });
            expect(near1.total).toBe(25); expect(near1.items).toHaveLength(20); expect(near2.items).toHaveLength(5);
            expect([...near1.items, ...near2.items].map(p => p.id)).toEqual(providers.slice(501, 526).map(p => p.revisionId));
            expect((await geographical.list({ ...filters, region: 'London' })).items.map(p => p.id)).toEqual([providers[526].revisionId]);
            const nearPrices1 = await geographical.compare({ ...near, vehicleCondition: 'RUNNING' });
            const nearPrices2 = await geographical.compare({ ...near, vehicleCondition: 'RUNNING', page: '2' });
            expect([...nearPrices1.items, ...nearPrices2.items].map(p => p.provider.id)).toEqual(providers.slice(501, 526).reverse().map(p => p.revisionId));
            expect(nearPrices1.items[0].price.grossPence).toBe(5600);
            expect(await tx.marketplaceQuotationSnapshot.count()).toBe(before);
            expect(JSON.stringify(near1)).not.toMatch(/Synthetic private street|latitude|longitude|B19 1ES/);
            // Indexed path must narrow BEFORE the 500-candidate cap, without provider HTTP lookups.
            await tx.dealerProfile.updateMany({ where: { id: { in: providers.filter(p => p.i < 501).map(p => p.businessId) } }, data: { businessAddress: 'Synthetic private street SW1A 1AA' } });
            await tx.$executeRaw(Prisma.sql`INSERT INTO marketplace_discovery_locations
                ("businessId", "sourceHash", postcode, latitude, longitude, region, county, district, country, "fetchedAt", "expiresAt")
                SELECT id, md5(COALESCE("businessAddress", '')), CASE WHEN "businessAddress" LIKE '%B19 1ES' THEN 'B19 1ES' ELSE 'SW1A 1AA' END,
                    CASE WHEN "businessAddress" LIKE '%B19 1ES' THEN 52.5 ELSE 51.5 END,
                    CASE WHEN "businessAddress" LIKE '%B19 1ES' THEN -1.9 ELSE -0.14 END,
                    CASE WHEN "businessAddress" LIKE '%B19 1ES' THEN 'West Midlands' ELSE 'London' END, NULL,
                    CASE WHEN "businessAddress" LIKE '%B19 1ES' THEN 'Birmingham' ELSE 'Westminster' END, 'England', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP + INTERVAL '15 minutes'
                FROM dealer_profiles WHERE "companyName" LIKE ${prefix + '%'} `);
            const indexed = new MarketplaceCatalogueService(tx as any, { get: (key: string) =>
                ['TRADEXCHANGE_MARKETPLACE_ENABLED', 'TRADEXCHANGE_DISCOVERY_GEOGRAPHY_ENABLED', 'TRADEXCHANGE_DISCOVERY_INDEX_ENABLED', 'TRADEXCHANGE_ROUTE_SNAPSHOT_APPROVED'].includes(key) ? 'true' : undefined } as any);
            const forbiddenLookup = jest.spyOn((indexed as any).discovery, 'resolvePostcodes').mockRejectedValue(new Error('No provider lookup in indexed requests'));
            jest.spyOn((indexed as any).routing, 'postcodeRoute').mockImplementation(async (...args: any[]) => ({ collectionPostcode: args[0], destinationPostcode: args[1], precision: 'POSTCODE_ESTIMATE', distanceMillimetres: 1609344, attribution: 'Synthetic route' }));
            const indexedFilters = { name: prefix, category: 'delivery', latitude: '52.5', longitude: '-1.9', radiusMiles: '5', region: 'west MIDLANDS', county: 'birmingham', sort: 'nearest' };
            const indexed1 = await indexed.list(indexedFilters), indexed2 = await indexed.list({ ...indexedFilters, page: '2' });
            expect(indexed1.total).toBe(28); expect(indexed1.items).toHaveLength(20); expect(indexed2.items).toHaveLength(8);
            expect(new Set([...indexed1.items, ...indexed2.items].map(p => p.id)).size).toBe(28);
            expect([...indexed1.items, ...indexed2.items].map(p => p.id)).not.toContain(providers[526].revisionId);
            const prices = await indexed.compare({ ...filters, ...indexedFilters, vehicleCondition: 'RUNNING' });
            expect(prices.total).toBe(25); expect(prices.items[0].price.grossPence).toBe(5600);
            expect(forbiddenLookup).not.toHaveBeenCalled();
            expect(await tx.marketplaceQuotationSnapshot.count()).toBe(before);
            expect(JSON.stringify(indexed1)).not.toMatch(/sourceHash|latitude|longitude|B19 1ES|Synthetic private street/);
            // Even a changed OUTSIDE-radius candidate must not silently disappear as stale data.
            await tx.dealerProfile.update({ where: { id: providers[0].businessId }, data: { businessAddress: 'Changed B19 1ES' } });
            await expect(indexed.list(indexedFilters)).rejects.toThrow('location index needs refreshing');
            await tx.dealerProfile.update({ where: { id: providers[0].businessId }, data: { businessAddress: 'Synthetic private street SW1A 1AA' } });
            await tx.$executeRaw(Prisma.sql`UPDATE marketplace_discovery_locations SET "fetchedAt" = CURRENT_TIMESTAMP - INTERVAL '20 minutes', "expiresAt" = CURRENT_TIMESTAMP - INTERVAL '5 minutes' WHERE "businessId" = ${providers[0].businessId}`);
            await expect(indexed.list(indexedFilters)).rejects.toThrow('location index needs refreshing');
            await tx.$executeRaw(Prisma.sql`DELETE FROM marketplace_discovery_locations WHERE "businessId" = ${providers[0].businessId}`);
            await expect(indexed.list(indexedFilters)).rejects.toThrow('location index needs refreshing');


            throw rollback;
        }, { timeout: 120_000 })).rejects.toBe(rollback);
        expect(await db.dealerProfile.count({ where: { companyName: { startsWith: prefix } } })).toBe(0);
    }, 150_000);


    it('refreshes the same profile with bounded cursors and rejects address changes during external lookup', async () => {
        const { MarketplaceDiscovery } = await import('./marketplace-discovery');
        const { refreshDiscoveryIndex } = await import('./marketplace-discovery-index');
        const rollback = new Error('Rollback cache-refresh fixtures');
        await expect(db.$transaction(async tx => {
            const prefix = 'zz-geoidx-' + randomUUID(), id = prefix + '-a';
            await tx.dealerProfile.update({ where: { userId: owner }, data: { id, businessAddress: 'Original B19 1ES' } });
            const d = new MarketplaceDiscovery(true);
            const located = new Map([['B19 1ES', { postcode: 'B19 1ES', latitude: 52.5, longitude: -1.9, region: 'West Midlands', county: null, district: 'Birmingham', country: 'England' }]]);
            const lookup = jest.spyOn(d, 'resolvePostcodes').mockResolvedValue(located);
            expect(await refreshDiscoveryIndex(tx, d, prefix, 1)).toEqual({ scanned: 1, written: 1, nextCursor: id });
            const [cached] = await tx.$queryRaw<any[]>(Prisma.sql`SELECT * FROM marketplace_discovery_locations WHERE "businessId" = ${id}`);
            expect(cached).toMatchObject({ postcode: 'B19 1ES', latitude: 52.5, district: 'Birmingham' });
            expect(new Date(cached.expiresAt).getTime() - new Date(cached.fetchedAt).getTime()).toBe(900000);
            lookup.mockImplementationOnce(async () => { await tx.dealerProfile.update({ where: { id }, data: { businessAddress: 'Edited SW1A 1AA' } }); return located; });
            expect(await refreshDiscoveryIndex(tx, d, prefix, 1)).toMatchObject({ written: 0 });
            const [stale] = await tx.$queryRaw<any[]>(Prisma.sql`SELECT g."sourceHash" = md5(b."businessAddress") AS current FROM marketplace_discovery_locations g JOIN dealer_profiles b ON b.id = g."businessId" WHERE b.id = ${id}`);
            expect(stale.current).toBe(false);
            await tx.dealerProfile.update({ where: { id }, data: { businessAddress: 'Unsupported BT1 1AA' } });
            lookup.mockResolvedValue(new Map());
            expect(await refreshDiscoveryIndex(tx, d, prefix, 1)).toMatchObject({ written: 1 });
            expect(lookup).toHaveBeenLastCalledWith([]);
            const [negative] = await tx.$queryRaw<any[]>(Prisma.sql`SELECT * FROM marketplace_discovery_locations WHERE "businessId" = ${id}`);
            expect(negative).toMatchObject({ postcode: null, latitude: null, region: null });
            expect(new Date(negative.expiresAt).getTime() - new Date(negative.fetchedAt).getTime()).toBe(120000);
            expect(await refreshDiscoveryIndex(tx, d, id, 1)).toEqual({ scanned: 0, written: 0, nextCursor: null });
            throw rollback;
        }, { timeout: 30000 })).rejects.toBe(rollback);
    });

    it('uses location/region indexes at scale, matches retail distances and preserves private grants', async () => {
        const { discoveryLocationPredicate, discoveryDistanceSql } = await import('./marketplace-discovery-index');
        const { MarketplaceDiscovery } = await import('./marketplace-discovery');
        const { providerDiscoveryMiles } = await import('./marketplace-coverage');
        const rollback = new Error('Rollback location-index plan fixtures');
        await expect(db.$transaction(async tx => {
            const prefix = 'geo-plan-' + randomUUID();
            const ids = Array.from({ length: 6000 }, (_, n) => prefix + '-' + n);
            await tx.user.createMany({ data: ids.map(id => ({ id, email: id + '@invalid.example', passwordHash: 'synthetic', role: 'DEALER' })) });
            await tx.dealerProfile.createMany({ data: ids.map(id => ({ id, userId: id, vatNumber: id, companyName: prefix, businessAddress: 'Synthetic B19 1ES' })) });
            await tx.$executeRaw(Prisma.sql`INSERT INTO marketplace_discovery_locations
                ("businessId", "sourceHash", postcode, latitude, longitude, region, county, district, country, "fetchedAt", "expiresAt")
                SELECT id, md5("businessAddress"), 'B19 1ES', CASE WHEN id = ${ids[0]} THEN 52.5 ELSE 55.0 END, -1.9,
                    CASE WHEN id = ${ids[0]} THEN 'West Midlands' ELSE 'North East' END, NULL, 'Synthetic council', 'England', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP + INTERVAL '15 minutes'
                FROM dealer_profiles WHERE "companyName" = ${prefix}`);
            await tx.$executeRawUnsafe('ANALYZE marketplace_discovery_locations');
            const d = new MarketplaceDiscovery(true), centre = { latitude: 52.5, longitude: -1.9 };
            const predicate = discoveryLocationPredicate(d.parse({ latitude: '52.5', longitude: '-1.9', radiusMiles: '5' }), centre);
            const plan = await tx.$queryRaw<any[]>(Prisma.sql`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) SELECT g."businessId" FROM marketplace_discovery_locations g WHERE ${predicate}`);
            expect(JSON.stringify(plan)).toContain('marketplace_discovery_locations_lat_lon_idx');
            const regionPlan = await tx.$queryRaw<any[]>(Prisma.sql`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) SELECT g."businessId" FROM marketplace_discovery_locations g WHERE ${discoveryLocationPredicate(d.parse({ region: 'WEST MIDLANDS' }), null)}`);
            expect(JSON.stringify(regionPlan)).toContain('marketplace_discovery_locations_region_idx');
            const found = await tx.$queryRaw<any[]>(Prisma.sql`SELECT g."businessId" FROM marketplace_discovery_locations g WHERE ${predicate}`);
            expect(found.map(r => r.businessId)).toEqual([ids[0]]);
            // Conservative box contains this corner, but its actual distance is outside five miles.
            await tx.$executeRaw(Prisma.sql`UPDATE marketplace_discovery_locations SET latitude = 52.56, longitude = -1.8 WHERE "businessId" = ${ids[0]}`);
            expect(await tx.$queryRaw(Prisma.sql`SELECT g."businessId" FROM marketplace_discovery_locations g WHERE ${predicate}`)).toEqual([]);
            const [distance] = await tx.$queryRaw<any[]>(Prisma.sql`SELECT ${discoveryDistanceSql(centre)} AS miles FROM marketplace_discovery_locations g WHERE g."businessId" = ${ids[0]}`);
            expect(distance.miles).toBeCloseTo(providerDiscoveryMiles(centre, { latitude: 52.56, longitude: -1.8 }), 10);
            const [security] = await tx.$queryRaw<any[]>(Prisma.sql`SELECT relrowsecurity,
                (SELECT COUNT(*)::int FROM pg_policy WHERE polrelid = c.oid) AS policies,
                (SELECT COUNT(*)::int FROM information_schema.role_table_grants WHERE table_name = 'marketplace_discovery_locations' AND grantee IN ('PUBLIC', 'anon', 'authenticated')) AS publicgrants
                FROM pg_class c WHERE c.oid = 'marketplace_discovery_locations'::regclass`);
            expect(security).toMatchObject({ relrowsecurity: true, policies: 0, publicgrants: 0 });
            throw rollback;
        }, { timeout: 120000 })).rejects.toBe(rollback);
    }, 150000);


    (process.env.TRADE_DISCOVERY_NETWORK_TEST === '1' ? it : it.skip)('indexes an actual GB postcode response and uses it for a private local catalogue query', async () => {
        await eligibleBusiness();
        const { MarketplaceDiscovery } = await import('./marketplace-discovery');
        const { refreshDiscoveryIndex } = await import('./marketplace-discovery-index');
        const rollback = new Error('Rollback real-postcode isolated fixture');
        await expect(db.$transaction(async tx => {
            const prefix = 'zzz-geoidx-network-' + randomUUID(), id = prefix + '-a';
            await tx.dealerProfile.update({ where: { userId: owner }, data: { id, businessAddress: 'Synthetic test business B19 1ES' } });
            const discovery = new MarketplaceDiscovery(true);
            expect(await refreshDiscoveryIndex(tx, discovery, prefix, 1)).toMatchObject({ scanned: 1, written: 1 });
            const [cached] = await tx.$queryRaw<any[]>(Prisma.sql`SELECT postcode, country, region, latitude, longitude FROM marketplace_discovery_locations WHERE "businessId" = ${id}`);
            expect(cached).toMatchObject({ postcode: 'B19 1ES', country: 'England', region: 'West Midlands' });
            expect(cached.latitude).toBeGreaterThan(52); expect(cached.latitude).toBeLessThan(53);
            const configuration = draftFixture(); configuration.collectionCoverage = { kind: 'POSTCODE_AREAS', areas: ['B'] };
            const revisionId = randomUUID();
            await tx.serviceOfferingRevision.create({ data: { id: revisionId, capabilityId: cap, category: 'delivery', revision: 1, configuration: configuration as any, createdById: owner } });
            await tx.serviceOfferingPublication.create({ data: { revisionId, actorUserId: owner, action: 'PUBLISH' } });
            const market = new MarketplaceCatalogueService(tx as any, { get: (key: string) => ['TRADEXCHANGE_MARKETPLACE_ENABLED', 'TRADEXCHANGE_DISCOVERY_GEOGRAPHY_ENABLED', 'TRADEXCHANGE_DISCOVERY_INDEX_ENABLED'].includes(key) ? 'true' : undefined } as any);
            (market as any).discovery = discovery;
            const result = await market.list({ businessUserId: owner, nearPostcode: 'B19 1ES', radiusMiles: '5', region: 'West Midlands' });
            expect(result.total).toBe(1); expect(result.items[0]).toMatchObject({ id: revisionId, discoveryDistanceMiles: 0, discoveryDistrict: 'Birmingham' });
            expect(JSON.stringify(result)).not.toMatch(/latitude|longitude|sourceHash|B19 1ES|Synthetic test business/);
            throw rollback;
        }, { timeout: 30000 })).rejects.toBe(rollback);
    }, 45000);

    it('uses exact postcode-area containment for both endpoints and never infers radius or incomplete coverage', async () => {
        const coverages = [
            { kind: 'UK_NATIONWIDE' }, { kind: 'POSTCODE_AREAS', areas: ['B', 'SW'] },
            { kind: 'POSTCODE_AREAS', areas: ['BA', 'BR'] }, { kind: 'POSTCODE_AREAS', areas: [] },
            { kind: 'BASE_RADIUS', miles: 100 }, null, { kind: 'POSTCODE_AREAS', areas: ['GIR'] },
        ];
        for (const field of ['collectionCoverage', 'destinationCoverage'] as const) {
            for (const [postcode, expected] of [['B19 1ES', [0, 1]], ['BA1 1AA', [0, 2]], ['GIR 0AA', [0, 6]]] as const) {
                const rows = await db.$queryRaw<{ id: number }[]>(Prisma.sql`
                    SELECT r.id FROM jsonb_to_recordset(${JSON.stringify(coverages.map((c, id) => ({ id, configuration: { [field]: c } })))}::jsonb)
                    AS r(id integer, configuration jsonb) WHERE ${catalogueCoveragePredicate(field, postcode)} ORDER BY r.id`);
                expect(rows.map(r => r.id)).toEqual(expected);
            }
        }
    });

    it('builds a usable GIN coverage index without changing immutable configurations, RLS or grants', async () => {
        await eligibleBusiness();
        const rollback = new Error('Rollback synthetic index-plan fixtures');
        await expect(db.$transaction(async tx => {
            const common = draftFixture(); common.collectionCoverage = { kind: 'POSTCODE_AREAS', areas: ['SW'] };
            const rare = draftFixture(); rare.collectionCoverage = { kind: 'POSTCODE_AREAS', areas: ['GIR'] };
            const prefix = 'index-' + randomUUID();
            await tx.$executeRaw(Prisma.sql`INSERT INTO service_offering_revisions
                (id, "capabilityId", category, revision, configuration, "createdById")
                SELECT ${prefix} || n::text, ${cap}, 'delivery', n,
                    CASE WHEN n = 6000 THEN ${JSON.stringify(rare)}::jsonb ELSE ${JSON.stringify(common)}::jsonb END, ${owner}
                FROM generate_series(1, 6000) n`);
            // Flush this test's bulk-load pending list, as normal vacuum maintenance does.
            // Do not force planner settings: the selective query must choose the index.
            await tx.$queryRawUnsafe("SELECT gin_clean_pending_list('service_offering_revisions_coverage_gin_idx'::regclass)");
            await tx.$executeRawUnsafe('ANALYZE service_offering_revisions');
            const predicate = Prisma.sql`${catalogueCoveragePredicate('collectionCoverage', 'GIR 0AA')}
                AND ${catalogueVehiclePredicate('CAR')}`;
            const plan = await tx.$queryRaw<any[]>(Prisma.sql`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
                SELECT r.id FROM service_offering_revisions r WHERE ${predicate}`);
            expect(JSON.stringify(plan)).toContain('service_offering_revisions_coverage_gin_idx');
            const found = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT r.id FROM service_offering_revisions r WHERE ${predicate}`);
            expect(found.map(r => r.id)).toEqual([prefix + '6000']);
            const [state] = await tx.$queryRaw<any[]>(Prisma.sql`SELECT c.relrowsecurity,
                (SELECT count(*)::integer FROM pg_policy WHERE polrelid = c.oid) AS policies,
                (SELECT count(*)::integer FROM information_schema.role_table_grants WHERE table_name = 'service_offering_revisions' AND grantee = 'PUBLIC') AS publicgrants
                FROM pg_class c WHERE c.oid = 'service_offering_revisions'::regclass`);
            expect(state).toMatchObject({ relrowsecurity: true, policies: 0, publicgrants: 0 });
            await expect(tx.$executeRaw(Prisma.sql`UPDATE service_offering_revisions SET configuration = '{}'::jsonb WHERE id = ${prefix + '6000'}`)).rejects.toThrow('append-only');
            throw rollback;
        }, { timeout: 120_000 })).rejects.toBe(rollback);
    }, 150_000);

    it('counts settled live-mode jobs once across services and excludes incomplete, sandbox, refunded and mismatched records', async () => {
        await eligibleBusiness();
        const configuration = draftFixture(); configuration.collectionCoverage = {kind:'POSTCODE_AREAS',areas:['B']};
        const revision = await save(0, configuration); const market = catalogue(); await market.publish(owner, revision.id, 'PUBLISH');
        const contractorId = (await db.contractorCapability.findUniqueOrThrow({ where: { id: cap } })).contractorId;
        const time = new Date();
        // All records and Stripe-shaped identifiers are synthetic local fixtures: no Stripe call or real-money acceptance.
        const add = async (jobPatch: Record<string, any> = {}, paymentPatch: Record<string, any> | null = {}) => {
            const id = randomUUID();
            const job = await db.serviceJob.create({ data: {
                customerId: outsider, contractorId, serviceType: 'DELIVERY', status: 'RELEASED',
                title: 'Synthetic statistics fixture', expiresAt: time, acceptedAt: time, startedAt: time,
                completedAt: time, confirmedAt: time, agreedAmountPence: 10000,
                platformFeeRate: new Prisma.Decimal('0.09'), platformFeePence: 900, contractorAmountPence: 9100,
                ...jobPatch,
            } });
            if (paymentPatch !== null) await db.servicePayment.create({ data: {
                jobId: job.id, customerId: job.customerId, contractorId, grossPence: 10000,
                platformFeeRate: new Prisma.Decimal('0.09'), platformFeePence: 900, contractorPence: 9100,
                status: 'RELEASED', paidAt: time, releasedAt: time,
                stripeCheckoutSessionId: 'cs_live_synthetic_' + id, stripePaymentIntentId: 'pi_synthetic_' + id,
                stripeTransferId: 'tr_synthetic_' + id, ...paymentPatch,
            } });
            return job;
        };
        const count = async () => (await market.list({ businessUserId: owner })).items[0].completedJobs;
        expect(await count()).toBe(0);
        const transport = await add();
        await db.serviceJobVehicle.createMany({ data: [{jobId: transport.id, registration:'SYNTHETIC1'}, {jobId:transport.id,registration:'SYNTHETIC2'}] });
        await add({serviceType:'INSPECTION'});
        expect(await count()).toBe(2);
        for (const patch of [{status:'OPEN'},{status:'COMPLETED'},{status:'CANCELLED'},{status:'DISPUTED'},
            {completedAt:null},{confirmedAt:null},{cancelledAt:time},{customerId:owner},{agreedAmountPence:9999}]) await add(patch);
        await add({}, null);
        for (const patch of [{status:'PENDING'},{status:'PAID'},{status:'REFUNDED'},
            {stripeCheckoutSessionId:'cs_test_synthetic_'+randomUUID()},{stripeCheckoutSessionId:null},
            {stripeCheckoutSessionId:'cs_live-invalid_'+randomUUID()},{stripePaymentIntentId:null},{stripeTransferId:'invalid_synthetic_'+randomUUID()},
            {paidAt:null},{releasedAt:null},{grossPence:0},{customerId:owner},
            {refundAmountPence:1},{stripeRefundId:'re_synthetic_'+randomUUID()},
            {stripeRefundStatus:'pending'},{externalDisputeId:'dp_synthetic_'+randomUUID()},
            {externalDisputeStatus:'needs_response'}]) await add({},patch);
        expect(await count()).toBe(2);
        const recovery = await service.save(owner, cap, 'recovery', {expectedRevision:0,configuration});
        await market.publish(owner,recovery.id,'PUBLISH');
        expect((await market.list({businessUserId:owner})).items.map(item=>item.completedJobs)).toEqual([2,2]);
        await db.servicePayment.update({where:{jobId:transport.id},data:{refundAmountPence:100}});
        expect(await count()).toBe(1);
        const output=await market.list({businessUserId:owner});
        expect(JSON.stringify(output)).not.toContain(transport.id);
        expect(JSON.stringify(output)).not.toContain('cs_live_');
        expect(output.items[0].rating).toEqual({average:null,count:0});
    });

    it.each(['delivery', 'collection', 'recovery', 'inspection'] as const)('compares published %s prices without changing quotations or history', async category => {
        await eligibleBusiness();
        const name = 'Comparison-' + randomUUID();
        await db.dealerProfile.update({ where: { userId: owner }, data: { companyName: name } });
        const configuration = draftFixture();
        configuration.collectionCoverage = { kind: 'POSTCODE_AREAS', areas: ['B'] };
        if (category === 'inspection') {
            await db.contractorCapability.update({ where: { id: cap }, data: { serviceType: 'INSPECTION' } });
            configuration.inspectionPackages = [{ id: 'full', name: 'Full inspection', description: 'Synthetic checks',
                includedChecks: ['Brakes', 'Engine'], durationMinutes: 60, vehicleTypes: ['CAR'],
                pricing: { ...configuration.pricing!, model: { kind: 'FIXED', pricePence: 20000 }, billableLegs: [] } }];
            configuration.pricing = null; configuration.destinationCoverage = null;
        }
        const revision = await service.save(owner, cap, category, { expectedRevision: 0, configuration });
        const market = new MarketplaceCatalogueService(db, { get: (key: string) =>
            ['TRADEXCHANGE_MARKETPLACE_ENABLED', 'TRADEXCHANGE_ROUTE_SNAPSHOT_APPROVED'].includes(key) ? 'true' : undefined } as any);
        const route = jest.spyOn((market as any).routing, 'postcodeRoute').mockImplementation(async (...args: any[]) => ({ collectionPostcode: args[0], destinationPostcode: args[1], precision: 'POSTCODE_ESTIMATE', distanceMillimetres: 50 * 1609344, attribution: 'Synthetic comparison route' }));
        const input = { category, name, collectionPostcode: 'B19 1ES', vehicleType: 'CAR',
            ...(category !== 'inspection' ? { destinationPostcode: 'SW1A 1AA', vehicleCondition: 'RUNNING' } : {}) };
        expect((await market.compare(input)).items).toEqual([]);
        await market.publish(owner, revision.id, 'PUBLISH');
        const before = await db.$queryRaw<any[]>(Prisma.sql`SELECT snapshot, details FROM marketplace_quotation_snapshots ORDER BY id`);
        const result = await market.compare(input);
        expect(result.total).toBe(1);
        expect(result.items[0]).toMatchObject({ provider: { id: revision.id, businessUserId: owner }, price: { grossPence: category === 'inspection' ? 20000 : 6250 } });
        expect(result.items[0].price.pricingVersion).toBe(category === 'inspection' ? revision.configuration.inspectionPackages[0].pricing.version : revision.configuration.pricing!.version);
        expect(await db.$queryRaw<any[]>(Prisma.sql`SELECT snapshot, details FROM marketplace_quotation_snapshots ORDER BY id`)).toEqual(before);
        expect((await service.listMine(owner)).filter(row => row.category === category)).toHaveLength(1);
        if (category === 'inspection') expect(route).not.toHaveBeenCalled();
        else expect(route).toHaveBeenCalledTimes(1);
        const flags=(market as any).config;
        const original=flags.get.bind(flags);
        flags.get=(key:string)=>key==='TRADEXCHANGE_CUSTOMER_CHARGE_PREVIEW_ENABLED' ? 'true' : original(key);
        const preview=await market.compare(input);
        expect(preview.items[0]).toMatchObject({provider:{customerServiceChargePercent:3},
            price:category==='inspection' ? {supplierPricePence:20000,customerServiceChargePence:600,grossPence:20600}
                : {supplierPricePence:6250,customerServiceChargePence:188,grossPence:6438}});
        await market.publish(owner, revision.id, 'PAUSE');
        expect((await market.compare(input)).items).toEqual([]);
    });

    it('requires explicit publication, preserves published prices across new drafts, and removes paused/expired providers', async () => {
        await eligibleBusiness(); const config = draftFixture(); config.collectionCoverage = { kind: 'POSTCODE_AREAS', areas: ['B'] };
        const first = await save(0, config); const market = catalogue();
        expect((await market.list({ businessUserId: owner })).items).toEqual([]);
        await expect(market.publish(outsider, first.id, 'PUBLISH')).rejects.toBeInstanceOf(NotFoundException);
        await market.publish(owner, first.id, 'PUBLISH');
        expect((await market.list({ businessUserId: owner, collectionPostcode: 'B19 1ES' })).items[0]).toMatchObject({ id: first.id, operatingArea: 'B19' });
        config.pricing!.minimumPence = 9000; const second = await save(1, config);
        expect((await market.list({ businessUserId: owner })).items[0].pricing!.minimumPence).toBe(5000);
        await expect(market.publish(owner, first.id, 'PUBLISH')).rejects.toBeInstanceOf(ConflictException);
        await market.publish(owner, second.id, 'PUBLISH');
        expect((await market.list({ businessUserId: owner })).items).toHaveLength(1);
        expect((await market.list({ businessUserId: owner })).items[0].pricing!.minimumPence).toBe(9000);
        await db.contractorCapability.update({ where: { id: cap }, data: { verificationExpiresAt: new Date(0) } });
        expect((await market.list({ businessUserId: owner })).items).toEqual([]);
        await market.publish(owner, second.id, 'PAUSE');
        await expect(db.$executeRaw(Prisma.sql`DELETE FROM service_offering_publications WHERE "revisionId" = ${second.id}`)).rejects.toThrow('append-only');
    });

    it.each(['pause', 'insurance', 'kyc', 'publication-kyc'])('serializes %s against the final quotation/publication eligibility check', async change => {
        await eligibleBusiness();
        const configuration = draftFixture(); configuration.collectionCoverage = { kind: 'POSTCODE_AREAS', areas: ['B'] };
        const revision = await save(0, configuration);
        const market = new MarketplaceCatalogueService(db, { get: (key: string) =>
            ['TRADEXCHANGE_MARKETPLACE_ENABLED', 'TRADEXCHANGE_ROUTE_SNAPSHOT_APPROVED'].includes(key) ? 'true' : undefined } as any);
        if (change !== 'publication-kyc') await market.publish(owner, revision.id, 'PUBLISH');
        const route = jest.spyOn((market as any).routing, 'postcodeRoute').mockImplementation(async (...args: any[]) => ({ collectionPostcode: args[0], destinationPostcode: args[1], precision: 'POSTCODE_ESTIMATE', distanceMillimetres: 80_467_200, attribution: 'Synthetic route, no network request', }));
        let release!: () => void, acquired!: () => void;
        const hold = new Promise<void>(resolve => { release = resolve; });
        const ready = new Promise<void>(resolve => { acquired = resolve; });
        // Keep the real writer lock held until the competing admission has
        // returned its controlled NOWAIT conflict and proven it wrote nothing.
        const blocker = db.$transaction(async tx => {
            if (change === 'kyc' || change === 'publication-kyc') {
                const business = await tx.dealerProfile.findUniqueOrThrow({ where: { userId: owner } });
                await tx.dealerKyc.update({ where: { dealerProfileId: business.id }, data: { status: 'PENDING' } });
            } else {
                await tx.$queryRaw(Prisma.sql`SELECT id FROM contractor_capabilities WHERE id = ${cap} FOR UPDATE`);
                if (change === 'insurance') await tx.contractorCapability.update({ where: { id: cap }, data: { verificationStatus: 'REVERIFICATION_REQUIRED' } });
                else await tx.$executeRaw(Prisma.sql`INSERT INTO service_offering_publications ("revisionId", "actorUserId", action) VALUES (${revision.id}, ${owner}, 'PAUSE')`);
            }
            acquired(); await hold;
        }, { timeout: 10_000 });
        await ready;
        const request = () => change === 'publication-kyc'
            ? market.publish(owner, revision.id, 'PUBLISH')
            : market.quote(outsider, revision.id, { collectionPostcode: 'B19 1ES', destinationPostcode: 'SW1A 1AA', vehicleType: 'CAR', vehicleCondition: 'RUNNING' });
        const operation = request().then(value => ({ ok: true, value }), error => ({ ok: false, error }));
        const assertNoAdmissionWrites = async () => {
            expect(await db.marketplaceQuotationSnapshot.count({ where: { revisionId: revision.id } })).toBe(0);
            expect(await db.marketplaceCapacityHold.count({ where: { quotation: { revisionId: revision.id } } })).toBe(0);
            if (change === 'publication-kyc') {
                const [published] = await db.$queryRaw<{ count: number }[]>(Prisma.sql`SELECT COUNT(*)::int AS count
                    FROM service_offering_publications WHERE "revisionId" = ${revision.id} AND action = 'PUBLISH'`);
                expect(published.count).toBe(0);
            }
        };
        let deadline: ReturnType<typeof setTimeout> | undefined;
        try {
            const result = await Promise.race([operation, new Promise<never>((_, reject) => {
                deadline = setTimeout(() => reject(new Error('Admission waited while an eligibility writer held its lock')), 3000);
            })]);
            expect(result).toMatchObject({ ok: false, error: expect.any(ConflictException) });
            if ('error' in result) expect(result.error.message).toContain('details are changing');
            await assertNoAdmissionWrites(); // The writer is still uncommitted here.
        } finally {
            clearTimeout(deadline); release(); await blocker; await operation;
        }
        // A retry is evaluated against the committed change, not stale eligibility.
        if (change === 'pause') await expect(request()).rejects.toBeInstanceOf(NotFoundException);
        else if (change === 'publication-kyc') await expect(request()).rejects.toThrow('businessVerification');
        else await expect(request()).rejects.toThrow('not currently eligible');
        await assertNoAdmissionWrites();
        if (change === 'publication-kyc') {
            expect(route).not.toHaveBeenCalled();
            expect((await market.list({ businessUserId: owner })).items).toEqual([]);
        } else expect(route).toHaveBeenCalledTimes(1);
    });


    it.each(['delivery', 'collection', 'recovery'] as const)('retains the postcode minimum and independently stores full-address repricing for %s', async category => {
        await eligibleBusiness();
        const configuration = draftFixture(); configuration.collectionCoverage = { kind: 'POSTCODE_AREAS', areas: ['B'] };
        const revision = await service.save(owner, cap, category, { expectedRevision: 0, configuration });
        const market = new MarketplaceCatalogueService(db, { get: (key: string) =>
            ['TRADEXCHANGE_MARKETPLACE_ENABLED', 'TRADEXCHANGE_ROUTE_SNAPSHOT_APPROVED'].includes(key) ? 'true' : undefined } as any);
        await market.publish(owner, revision.id, 'PUBLISH');
        jest.spyOn((market as any).routing, 'postcodeRoute').mockImplementation(async (...args: any[]) => ({ collectionPostcode: args[0], destinationPostcode: args[1], precision: 'POSTCODE_ESTIMATE', distanceMillimetres: 2 * 1609344, attribution: 'Synthetic route' }));
        jest.spyOn((market as any).routing, 'addressRoute').mockImplementation(async (...args: any[]) => ({ collectionPostcode: args[0], destinationPostcode: args[1], precision: 'ADDRESS_ESTIMATE', distanceMillimetres: 50 * 1609344, attribution: 'Synthetic route' }));
        const request = { collectionPostcode: 'B19 1ES', destinationPostcode: 'SW1A 1AA', vehicleType: 'CAR', vehicleCondition: 'RUNNING' };
        const first = await market.quote(outsider, revision.id, request);
        const second = await market.quote(outsider, revision.id, { ...request, collectionAddress: '10 Example Road B19 1ES', destinationAddress: '20 Example Street SW1A 1AA' });
        expect(first.price.grossPence).toBe(5000); expect(second.price.grossPence).toBe(6250);
        const records = await db.$queryRaw<any[]>(Prisma.sql`SELECT id, snapshot, details FROM marketplace_quotation_snapshots WHERE "revisionId" = ${revision.id}`);
        expect(records).toHaveLength(2);
        expect(records.find(r => r.id === first.id).snapshot.price.grossPence).toBe(5000);
        expect(records.find(r => r.id === second.id).details).toMatchObject({ precision: 'ADDRESS_ESTIMATE', collectionAddress: '10 Example Road B19 1ES' });
        expect(first.bookingAvailable).toBe(false); expect(second.bookingAvailable).toBe(false);
    });

    it('persists a private immutable inspection estimate after property verification without a road leg or payment', async () => {
        await eligibleBusiness();
        const inspectionCap = await db.contractorCapability.create({ data: { contractorId: (await db.contractorCapability.findUniqueOrThrow({ where: { id: cap } })).contractorId, serviceType: 'INSPECTION', status: 'APPROVED', verificationStatus: 'VERIFIED', verificationExpiresAt: new Date(Date.now() + 86_400_000) } });
        const config = draftFixture(); const pricing = { ...config.pricing!, model: { kind: 'FIXED' as const, pricePence: 20000 }, billableLegs: [] };
        config.pricing = null; config.collectionCoverage = { kind: 'POSTCODE_AREAS', areas: ['B'] }; config.destinationCoverage = null;
        config.inspectionPackages = [{ id: 'basic', name: 'Synthetic package', description: 'Synthetic', includedChecks: ['Brakes'], durationMinutes: 60, vehicleTypes: ['CAR'], pricing }];
        const saved = await service.save(owner, inspectionCap.id, 'inspection', { expectedRevision: 0, configuration: config });
        const market = catalogue(); await market.publish(owner, saved.id, 'PUBLISH');
        const verify = jest.spyOn((market as any).routing, 'verifyAddress').mockResolvedValue({ attribution: 'Synthetic address verification' });
        const quote = await market.quote(outsider, saved.id, { collectionPostcode: 'B19 1ES', vehicleType: 'CAR', packageId: 'basic', preferredDate: '2099-01-05', collectionAddress: '10 Example Road B19 1ES' });
        expect(quote.price).toMatchObject({ grossPence: 20000, platformFeePence: 1800, contractorPence: 18200 });
        const [stored] = await db.$queryRaw<any[]>(Prisma.sql`SELECT snapshot, "customerId" FROM marketplace_quotation_snapshots WHERE id = ${quote.id}`);
        expect(stored.customerId).toBe(outsider); expect(stored.snapshot.price.grossPence).toBe(20000);
        await expect(db.$executeRaw(Prisma.sql`UPDATE marketplace_quotation_snapshots SET snapshot = '{}'::jsonb WHERE id = ${quote.id}`)).rejects.toThrow('append-only');
        expect(quote.bookingAvailable).toBe(false);
        for (const table of ['marketplace_quotation_snapshots', 'service_offering_publications']) {
            const [state] = await db.$queryRaw<any[]>(Prisma.sql`SELECT relrowsecurity, (SELECT COUNT(*)::int FROM pg_policy WHERE polrelid = c.oid) AS policies FROM pg_class c WHERE c.oid = ${table}::regclass`);
            expect(state).toMatchObject({ relrowsecurity: true, policies: 0 });
        }
    });


    async function reservationFixture(capacity = 1, bookingMode: 'INSTANT' | 'PROVIDER_CONFIRMED' = 'PROVIDER_CONFIRMED', staffEnabled = false, vehicleCondition: 'RUNNING' | 'NON_RUNNING' | 'DAMAGED' = 'RUNNING') {
        await eligibleBusiness();
        await db.contractorCapability.update({ where: { id: cap }, data: { verificationExpiresAt: new Date(Date.now() + 365 * 86400000) } });
        const config = draftFixture(); config.collectionCoverage = { kind: 'POSTCODE_AREAS', areas: ['B'] };
        if (vehicleCondition !== 'RUNNING') config.transportVehicleConditions = { version: 1, supported: [vehicleCondition] };
        config.availability!.bookingMode = bookingMode;
        config.availability!.weekly = [{ day: 1, startMinute: 540, endMinute: 1020, capacity }];
        const revision = await save(0, config);
        const flags = { get: (key: string) => ['TRADEXCHANGE_MARKETPLACE_ENABLED', 'TRADEXCHANGE_CAPACITY_HOLDS_ENABLED', 'TRADEXCHANGE_ROUTE_SNAPSHOT_APPROVED', ...(staffEnabled ? ['TRADEXCHANGE_STAFF_PURCHASES_ENABLED'] : [])].includes(key) ? 'true' : undefined } as any;
        const market = new MarketplaceCatalogueService(db, flags); await market.publish(owner, revision.id, 'PUBLISH');
        jest.spyOn((market as any).routing, 'addressRoute').mockImplementation(async (...args: any[]) => ({ collectionPostcode: args[0], destinationPostcode: args[1], precision: 'ADDRESS_ESTIMATE', distanceMillimetres: 2 * 1609344, attribution: 'Synthetic non-billable route' }));
        const next = new Date(); next.setUTCDate(next.getUTCDate() + ((8 - next.getUTCDay()) % 7 || 7));
        const date = next.toISOString().slice(0, 10);
        const quote = (customerId = outsider, revisionId = revision.id) => market.quote(customerId, revisionId, {
            collectionPostcode: 'B19 1ES', destinationPostcode: 'SW1A 1AA', vehicleType: 'CAR', vehicleCondition,
            collectionAddress: '10 Synthetic Road B19 1ES', destinationAddress: '20 Synthetic Road SW1A 1AA',
        });
        return { market, revision, quote, config, date, holds: new MarketplaceReservationsService(db, flags, market),
            request: { date, startMinute: 540, endMinute: 1020, acceptedGrossPence: 5000 } };
    }
    it('compares actual remaining windows and invalidates pagination when the final place is held',async()=>{
        const f=await reservationFixture();
        const route=jest.spyOn((f.market as any).routing,'postcodeRoute').mockImplementation(async (...args: any[]) => ({ collectionPostcode: args[0], destinationPostcode: args[1], precision: 'POSTCODE_ESTIMATE', distanceMillimetres:2*1609344,attribution:'Synthetic route' }));
        const name='Calendar '+randomUUID();
        await db.dealerProfile.update({where:{userId:owner},data:{companyName:name}});
        const input={name,category:'delivery',collectionPostcode:'B19 1ES',destinationPostcode:'SW1A 1AA',
            vehicleType:'CAR',vehicleCondition:'RUNNING',preferredDate:f.date,comparisonOrder:'earliest'};
        const before=await f.market.compare(input);
        expect(before).toMatchObject({availability:'PROVISIONAL_WINDOWS',bookingAvailable:false,reservationAvailable:false});
        const selected=before.items.find(item=>item.provider.id===f.revision.id);
        expect(selected?.window?.date).toBe(f.date);
        expect(selected?.window).not.toHaveProperty('remaining');
        const quote=await f.quote();
        // Take the last place while the external route is in flight.
        let holdId = '';
        route.mockImplementationOnce(async (...args: any[]) => {
            holdId = (await f.holds.reserve(outsider,quote.id,f.request)).id;
            return { collectionPostcode: args[0], destinationPostcode: args[1], precision: 'POSTCODE_ESTIMATE', distanceMillimetres:2*1609344,attribution:'Synthetic route'};
        });
        expect((await f.market.compare(input)).items).toHaveLength(0);
        expect(holdId).not.toBe('');
        route.mockClear();
        await expect(f.market.compare({...input,comparisonVersion:before.comparisonVersion})).rejects.toThrow('changed');
        expect((await f.market.compare(input)).items.some(item=>item.provider.id===f.revision.id)).toBe(false);
        expect(route).not.toHaveBeenCalled();
        await f.holds.cancel(outsider,holdId);
        expect((await f.market.compare(input)).items.find(item=>item.provider.id===f.revision.id)?.window).toEqual(selected?.window);
    });
    it('holds the last capacity once under concurrent requests, retries idempotently, and cancels without erasing history', async () => {
        const f = await reservationFixture();
        const customer2 = (await db.user.create({ data: { email: randomUUID() + '@invalid.example', passwordHash: 'synthetic', role: 'BUYER' } })).id;
        const a = await f.quote(), b = await f.quote(customer2);
        const results = await Promise.allSettled([f.holds.reserve(outsider, a.id, f.request), f.holds.reserve(customer2, b.id, f.request)]);
        expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
        expect((results.find(r => r.status === 'rejected') as PromiseRejectedResult).reason).toBeInstanceOf(ConflictException);
        const index = results.findIndex(r => r.status === 'fulfilled'), customer = index === 0 ? outsider : customer2, q = index === 0 ? a : b;
        const held = (results[index] as PromiseFulfilledResult<any>).value;
        expect(held).toMatchObject({ status: 'HELD', bookingAvailable: false, paymentAvailable: false });
        expect((await f.holds.reserve(customer, q.id, f.request)).id).toBe(held.id);
        await expect(f.holds.cancel(owner, held.id)).rejects.toBeInstanceOf(NotFoundException);
        await f.holds.cancel(customer, held.id); await f.holds.cancel(customer, held.id);
        expect((await f.holds.availability(outsider, a.id, f.date)).windows[0].remaining).toBe(1);
        await expect(f.holds.reserve(customer, q.id, f.request)).rejects.toBeInstanceOf(ConflictException);
        await expect(db.$executeRaw(Prisma.sql`DELETE FROM marketplace_capacity_holds WHERE id = ${held.id}`)).rejects.toThrow('append-only');
        await expect(db.$executeRaw(Prisma.sql`DELETE FROM marketplace_capacity_cancellations WHERE "holdId" = ${held.id}`)).rejects.toThrow('append-only');
    });
    it('shares capacity between delivery and recovery, respects legacy obligations, and keeps cancellations available after suspension', async () => {
        const f = await reservationFixture();
        const recovery = await service.save(owner, cap, 'recovery', { expectedRevision: 0, configuration: f.config });
        await f.market.publish(owner, recovery.id, 'PUBLISH');
        const a = await f.quote(), b = await f.quote(outsider, recovery.id);
        const held = await f.holds.reserve(outsider, a.id, f.request);
        expect((await f.holds.availability(outsider, b.id, f.date)).windows[0].remaining).toBe(0);
        await db.contractorCapability.update({ where: { id: cap }, data: { verificationStatus: 'REVERIFICATION_REQUIRED' } });
        await expect(f.holds.availability(outsider, b.id, f.date)).rejects.toBeInstanceOf(ConflictException);
        await f.holds.cancel(outsider, held.id);
        await db.contractorCapability.update({ where: { id: cap }, data: { verificationStatus: 'VERIFIED' } });
        const contractorId = (await db.contractorCapability.findUniqueOrThrow({ where: { id: cap } })).contractorId;
        await db.serviceJob.create({ data: { customerId: outsider, contractorId, serviceType: 'DELIVERY', status: 'ACCEPTED', title: 'Synthetic outstanding obligation', expiresAt: new Date(Date.now() + 86400000) } });
        expect((await f.holds.availability(outsider, b.id, f.date)).windows[0].remaining).toBe(0);
    });
    it('rejects price tampering, foreign quotations, unsupported windows and providers reserving their own work', async () => {
        const f = await reservationFixture(), q = await f.quote();
        await expect(f.holds.reserve(outsider, q.id, { ...f.request, acceptedGrossPence: 1 })).rejects.toBeInstanceOf(ConflictException);
        await expect(f.holds.reserve(owner, q.id, f.request)).rejects.toBeInstanceOf(NotFoundException);
        await expect(f.holds.reserve(outsider, q.id, { ...f.request, startMinute: 500 })).rejects.toBeInstanceOf(ConflictException);
        const own = await f.quote(owner);
        await expect(f.holds.reserve(owner, own.id, f.request)).rejects.toBeInstanceOf(ConflictException);
        const disabled = new MarketplaceReservationsService(db, { get: () => undefined } as any, f.market);
        await expect(disabled.availability(outsider, q.id, f.date)).rejects.toBeInstanceOf(NotFoundException);
        expect(await db.marketplaceCapacityHold.count({ where: { quotationId: q.id } })).toBe(0);
    });
    it('does not reuse elapsed holds, reserve against postcode estimates or retain capacity after expiry', async () => {
        const f = await reservationFixture(), q = await f.quote();
        const pastQuote = await db.marketplaceQuotationSnapshot.create({ data: { customerId: outsider, revisionId: f.revision.id, snapshot: q as any,
            details: { precision: 'ADDRESS_ESTIMATE' }, createdAt: new Date(Date.now() - 120000), expiresAt: new Date(Date.now() - 60000) } });
        await expect(f.holds.reserve(outsider, pastQuote.id, f.request)).rejects.toBeInstanceOf(ConflictException);
        const estimate = await db.marketplaceQuotationSnapshot.create({ data: { customerId: outsider, revisionId: f.revision.id, snapshot: q as any,
            details: { precision: 'POSTCODE_ESTIMATE' }, expiresAt: new Date(Date.now() + 60000) } });
        await expect(f.holds.reserve(outsider, estimate.id, f.request)).rejects.toBeInstanceOf(ConflictException);
        await db.marketplaceCapacityHold.create({ data: { quotationId: q.id, serviceDate: new Date(f.date), startMinute: 540, endMinute: 1020, capacityLimit: 1,
            createdAt: new Date(Date.now() - 120000), expiresAt: new Date(Date.now() - 60000) } });
        expect((await f.holds.availability(outsider, q.id, f.date)).windows[0].remaining).toBe(1);
        await expect(f.holds.reserve(outsider, q.id, f.request)).rejects.toBeInstanceOf(ConflictException);
        for (const table of ['marketplace_capacity_holds', 'marketplace_capacity_cancellations']) {
            const [state] = await db.$queryRaw<any[]>(Prisma.sql`SELECT relrowsecurity, (SELECT COUNT(*)::int FROM pg_policy WHERE polrelid = c.oid) AS policies,
                (SELECT COUNT(*)::int FROM aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) WHERE grantee = 0) AS publicgrants
                FROM pg_class c WHERE c.oid = ${table}::regclass`);
            expect(state).toMatchObject({ relrowsecurity: true, policies: 0, publicgrants: 0 });
        }
    });


    it('supports inspection package holds and rejects a package longer than the published window', async () => {
        const f = await reservationFixture();
        const transport = await db.contractorCapability.findUniqueOrThrow({ where: { id: cap } });
        const inspection = await db.contractorCapability.create({ data: { contractorId: transport.contractorId, serviceType: 'INSPECTION', status: 'APPROVED', verificationStatus: 'VERIFIED', verificationExpiresAt: transport.verificationExpiresAt } });
        const config = draftFixture(); const pricing = { ...config.pricing!, model: { kind: 'FIXED' as const, pricePence: 20000 }, billableLegs: [] };
        config.pricing = null; config.collectionCoverage = { kind: 'POSTCODE_AREAS', areas: ['B'] }; config.destinationCoverage = null;
        config.inspectionPackages = [
            { id: 'basic', name: 'Basic', description: 'Synthetic', includedChecks: ['Brakes'], durationMinutes: 60, vehicleTypes: ['CAR'], pricing },
            { id: 'extended', name: 'Extended', description: 'Synthetic', includedChecks: ['Brakes'], durationMinutes: 600, vehicleTypes: ['CAR'], pricing },
        ];
        const revision = await service.save(owner, inspection.id, 'inspection', { expectedRevision: 0, configuration: config });
        await f.market.publish(owner, revision.id, 'PUBLISH');
        jest.spyOn((f.market as any).routing, 'verifyAddress').mockResolvedValue({ attribution: 'Synthetic address verification' });
        const quote = (packageId: string) => f.market.quote(outsider, revision.id, { collectionPostcode: 'B19 1ES', vehicleType: 'CAR', packageId, collectionAddress: '10 Synthetic Road B19 1ES' });
        const extended = await quote('extended');
        expect((await f.holds.availability(outsider, extended.id, f.date)).windows).toEqual([]);
        await expect(f.holds.reserve(outsider, extended.id, { ...f.request, acceptedGrossPence: 20000 })).rejects.toBeInstanceOf(ConflictException);
        const basic = await quote('basic'), held = await f.holds.reserve(outsider, basic.id, { ...f.request, acceptedGrossPence: 20000 });
        expect(held.status).toBe('HELD');
        await f.holds.cancel(outsider, held.id);
    });
    it('rechecks insurance for the service date and observes publication changes before accepting capacity', async () => {
        const f = await reservationFixture(), quote = await f.quote();
        await db.contractorCapability.update({ where: { id: cap }, data: { verificationExpiresAt: new Date(Date.now() + 3600000) } });
        expect((await f.holds.availability(outsider, quote.id, f.date)).windows).toEqual([]);
        await expect(f.holds.reserve(outsider, quote.id, f.request)).rejects.toBeInstanceOf(ConflictException);
        await db.contractorCapability.update({ where: { id: cap }, data: { verificationExpiresAt: new Date(Date.now() + 365 * 86400000) } });
        await f.market.publish(owner, f.revision.id, 'PAUSE');
        await expect(f.holds.reserve(outsider, quote.id, f.request)).rejects.toBeInstanceOf(NotFoundException);
        expect(await db.marketplaceCapacityHold.count({ where: { quotationId: quote.id } })).toBe(0);
    });


    function bookingService(f: Awaited<ReturnType<typeof reservationFixture>>) {
        return new MarketplaceBookingsService(db, { get: () => 'true' } as any, f.market, f.holds, { isStripeInTestMode: () => false } as any, {} as any);
    }
    const vehicleBooking = { acceptedGrossPence: 5000, vehicleRegistration: 'TEST 123', vehicleDetails: 'Synthetic passenger car' };

    it('preserves comparison-to-property price continuity through exact accepted capacity and booking', async () => {
        const f = await reservationFixture(), bookings = bookingService(f);
        const name = 'Repricing journey ' + randomUUID();
        await db.dealerProfile.update({ where: { userId: owner }, data: { companyName: name } });
        const journey = { collectionPostcode: 'B19 1ES', destinationPostcode: 'SW1A 1AA', vehicleType: 'CAR', vehicleCondition: 'RUNNING' };
        jest.spyOn((f.market as any).routing, 'postcodeRoute').mockImplementation(async (...args: any[]) => ({
            collectionPostcode: args[0], destinationPostcode: args[1], precision: 'POSTCODE_ESTIMATE',
            distanceMillimetres: 2 * 1609344, attribution: 'Synthetic route',
        }));
        const route = jest.spyOn((f.market as any).routing, 'addressRoute');
        const property = { ...journey, collectionAddress: '10 Synthetic Road B19 1ES', destinationAddress: '20 Synthetic Road SW1A 1AA' };
        const comparison = await f.market.compare({ ...journey, name, category: 'delivery', preferredDate: f.date });
        expect(comparison.items.find(item => item.provider.id === f.revision.id)?.price.grossPence).toBe(5000);
        expect(await db.marketplaceQuotationSnapshot.count({ where: { revisionId: f.revision.id } })).toBe(0);
        const estimate = await f.market.quote(outsider, f.revision.id, journey);
        route.mockResolvedValueOnce({ collectionPostcode: 'B20 3AA', destinationPostcode: journey.destinationPostcode,
            precision: 'ADDRESS_ESTIMATE', distanceMillimetres: 50 * 1609344, attribution: 'Synthetic route' });
        await expect(f.market.quote(outsider, f.revision.id, property)).rejects.toBeInstanceOf(ServiceUnavailableException);
        route.mockRejectedValueOnce(new ServiceUnavailableException('Synthetic unavailable route'));
        await expect(f.market.quote(outsider, f.revision.id, property)).rejects.toBeInstanceOf(ServiceUnavailableException);
        expect(await db.marketplaceQuotationSnapshot.count({ where: { revisionId: f.revision.id } })).toBe(1);
        route.mockImplementation(async (...args: any[]) => ({
            collectionPostcode: args[0], destinationPostcode: args[1], precision: 'ADDRESS_ESTIMATE',
            distanceMillimetres: 50 * 1609344, attribution: 'Synthetic route',
        }));
        const final = await f.market.quote(outsider, f.revision.id, property);
        expect(estimate.price.grossPence).toBe(5000);
        expect(final.price.grossPence).toBe(6250);
        await expect(f.holds.reserve(outsider, estimate.id, f.request)).rejects.toBeInstanceOf(ConflictException);
        await expect(f.holds.reserve(outsider, final.id, f.request)).rejects.toBeInstanceOf(ConflictException);
        const exact = { ...f.request, acceptedGrossPence: final.price.grossPence };
        await db.contractorCapability.update({ where: { id: cap }, data: { verificationStatus: 'REVERIFICATION_REQUIRED' } });
        await expect(f.holds.reserve(outsider, final.id, exact)).rejects.toBeInstanceOf(ConflictException);
        expect(await db.marketplaceCapacityHold.count({ where: { quotationId: { in: [estimate.id, final.id] } } })).toBe(0);
        await db.contractorCapability.update({ where: { id: cap }, data: { verificationStatus: 'VERIFIED' } });
        const hold = await f.holds.reserve(outsider, final.id, exact);
        expect((await f.holds.reserve(outsider, final.id, exact)).id).toBe(hold.id);
        await expect(bookings.create(outsider, hold.id, vehicleBooking)).rejects.toBeInstanceOf(ConflictException);
        const accepted = { ...vehicleBooking, acceptedGrossPence: final.price.grossPence };
        const booking = await bookings.create(outsider, hold.id, accepted);
        expect(booking).toMatchObject({ grossPence: 6250, platformFeePence: final.price.platformFeePence, providerPence: final.price.contractorPence, paymentAvailable: false });
        expect((await bookings.create(outsider, hold.id, accepted)).jobId).toBe(booking.jobId);
        expect(await db.servicePayment.count({ where: { jobId: booking.jobId } })).toBe(0);
        expect(await db.serviceQuote.count({ where: { jobId: booking.jobId } })).toBe(0);
        const original = await db.marketplaceQuotationSnapshot.findUniqueOrThrow({ where: { id: estimate.id } });
        const repriced = await db.marketplaceQuotationSnapshot.findUniqueOrThrow({ where: { id: final.id } });
        expect((original.snapshot as any).price).toEqual(estimate.price);
        expect((repriced.snapshot as any).price).toEqual(final.price);
        expect(original.details).toMatchObject({ precision: 'POSTCODE_ESTIMATE' });
        expect(repriced.details).toMatchObject({ precision: 'ADDRESS_ESTIMATE' });
    });

    async function selectedPurchase(kind: 'auction' | 'offer') {
        const listing = await db.listing.create({ data: { sellerId: owner, title: 'Synthetic purchased vehicle', slug: randomUUID(),
            price: 1000, images: [], videoUrls: [], vrm: 'TEST123', status: kind === 'auction' ? 'SOLD' : 'OFFER_ACCEPTED' } });
        if (kind === 'offer') {
            const offer = await db.offer.create({ data: { listingId: listing.id, buyerId: outsider, sellerId: owner, amount: 1000, status: 'ACCEPTED' } });
            return { listingId: listing.id, sourceOfferId: offer.id };
        }
        await db.sale.create({ data: { listingId: listing.id, sellerId: owner, buyerId: outsider, soldPrice: 1000 } });
        const auction = await db.auction.create({ data: { listingId: listing.id, startTime: new Date(Date.now() - 7200000), endTime: new Date(Date.now() - 3600000),
            reservePrice: 1000, startingBid: 100, minIncrement: 10, status: 'ENDED', winnerId: outsider, buyerFeePaid: true } });
        return { listingId: listing.id, sourceAuctionId: auction.id };
    }

    it.each(['auction', 'offer'] as const)('retains the %s purchase source and recovers the same booking after eligibility changes', async kind => {
        const f = await reservationFixture(), bookings = bookingService(f), purchase = await selectedPurchase(kind);
        const context = await bookings.purchaseContext(outsider, { category: 'delivery', listingId: purchase.listingId });
        expect(context).toMatchObject({ ...purchase, vehicleRegistration: 'TEST123', existingJob: null });
        const readOnly = new MarketplaceBookingsService(db, { get: (key: string) => key === 'TRADEXCHANGE_MARKETPLACE_ENABLED' ? 'true' : 'false' } as any, f.market, f.holds, {} as any, {} as any);
        expect(await readOnly.purchaseContext(outsider, { category: 'delivery', ...purchase })).toEqual(context);
        await expect(readOnly.create(outsider, randomUUID(), {})).rejects.toBeInstanceOf(NotFoundException);
        await expect(bookings.purchaseContext(owner, { category: 'delivery', ...purchase })).rejects.toBeInstanceOf(ForbiddenException);
        expect(await db.serviceJob.count({ where: { customerId: outsider } })).toBe(0);
        const quote = await f.quote(), hold = await f.holds.reserve(outsider, quote.id, f.request);
        const input = { ...vehicleBooking, ...purchase }, result = await bookings.create(outsider, hold.id, input);
        expect(await db.serviceJob.findUnique({ where: { id: result.jobId } })).toMatchObject({
            customerId: outsider, sourceAuctionId: purchase.sourceAuctionId ?? null, sourceOfferId: purchase.sourceOfferId ?? null,
        });
        expect((await bookings.purchaseContext(outsider, { category: 'delivery', ...purchase })).existingJob?.id).toBe(result.jobId);
        await expect(bookings.create(outsider, hold.id, { ...vehicleBooking, listingId: purchase.listingId })).rejects.toBeInstanceOf(ConflictException);
        if (purchase.sourceAuctionId) await db.auction.update({ where: { id: purchase.sourceAuctionId }, data: { buyerFeePaid: false } });
        else await db.offer.update({ where: { id: purchase.sourceOfferId! }, data: { status: 'REJECTED' } });
        expect((await bookings.create(outsider, hold.id, input)).jobId).toBe(result.jobId);
        expect(await db.servicePayment.count({ where: { jobId: result.jobId } })).toBe(0);
        expect(await db.serviceQuote.count({ where: { jobId: result.jobId } })).toBe(0);
    });


    it('honours the delivery pause between quote, hold and purchase booking while preserving recovery and cancellation', async () => {
        const f = await reservationFixture(), bookings = bookingService(f), purchase = await selectedPurchase('offer');
        const quote = await f.quote(), held = await f.holds.reserve(outsider, quote.id, f.request);
        const input = { ...vehicleBooking, ...purchase }, before = process.env.NEXT_PUBLIC_FEATURE_DELIVERY;
        try {
            process.env.NEXT_PUBLIC_FEATURE_DELIVERY = 'false';
            await expect(bookings.purchaseContext(outsider, { category: 'delivery', ...purchase })).rejects.toBeInstanceOf(ServiceUnavailableException);
            await expect(f.holds.availability(outsider, quote.id, f.date)).rejects.toBeInstanceOf(ServiceUnavailableException);
            await expect(f.holds.reserve(outsider, quote.id, f.request)).rejects.toBeInstanceOf(ServiceUnavailableException);
            await expect(bookings.create(outsider, held.id, input)).rejects.toBeInstanceOf(ServiceUnavailableException);
            expect(await db.marketplaceBooking.count({ where: { holdId: held.id } })).toBe(0);
            process.env.NEXT_PUBLIC_FEATURE_DELIVERY = 'true';
            const booked = await bookings.create(outsider, held.id, input);
            process.env.NEXT_PUBLIC_FEATURE_DELIVERY = 'false';
            expect((await bookings.purchaseContext(outsider, { category: 'delivery', ...purchase })).existingJob?.id).toBe(booked.jobId);
            expect((await bookings.create(outsider, held.id, input)).jobId).toBe(booked.jobId);
            expect((await bookings.get(outsider, booked.jobId)).jobId).toBe(booked.jobId);
            expect((await bookings.act(outsider, booked.jobId, 'CANCEL')).status).toBe('CANCELLED');
            expect(await db.servicePayment.count({ where: { jobId: booked.jobId } })).toBe(0);
        } finally { if (before === undefined) delete process.env.NEXT_PUBLIC_FEATURE_DELIVERY; else process.env.NEXT_PUBLIC_FEATURE_DELIVERY = before; }
    });

    it('serializes competing purchase bookings and preserves the unused hold', async () => {
        const f = await reservationFixture(2), bookings = bookingService(f), purchase = await selectedPurchase('auction');
        const q1 = await f.quote(), q2 = await f.quote();
        const h1 = await f.holds.reserve(outsider, q1.id, f.request);
        await expect(f.holds.reserve(outsider, q2.id, f.request)).rejects.toBeInstanceOf(ConflictException);
        // Same-provider/day duplicate holds are already prohibited. Compete two
        // legitimate dates to exercise the purchase-wide conversion guard.
        const nextWeek = new Date(f.date); nextWeek.setUTCDate(nextWeek.getUTCDate() + 7);
        const h2 = await f.holds.reserve(outsider, q2.id, { ...f.request, date: nextWeek.toISOString().slice(0, 10) });
        const results = await Promise.allSettled([h1, h2].map(h => bookings.create(outsider, h.id, { ...vehicleBooking, ...purchase })));
        expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
        const failed = results.find(r => r.status === 'rejected') as PromiseRejectedResult;
        expect(failed.reason).toBeInstanceOf(ConflictException);
        expect(await db.serviceJob.count({ where: { sourceAuctionId: purchase.sourceAuctionId } })).toBe(1);
        const unused = results[0].status === 'rejected' ? h1 : h2;
        expect((await f.holds.cancel(outsider, unused.id)).status).toBe('CANCELLED');
    });

    it('rechecks purchase state at conversion and does not bind a different listing', async () => {
        const f = await reservationFixture(), bookings = bookingService(f), purchase = await selectedPurchase('auction');
        const quote = await f.quote(), held = await f.holds.reserve(outsider, quote.id, f.request);
        await expect(bookings.create(outsider, held.id, { ...vehicleBooking, ...purchase, listingId: randomUUID() })).rejects.toBeInstanceOf(ConflictException);
        await db.auction.update({ where: { id: purchase.sourceAuctionId }, data: { buyerFeePaid: false } });
        await expect(bookings.create(outsider, held.id, { ...vehicleBooking, ...purchase })).rejects.toBeInstanceOf(ConflictException);
        expect(await db.marketplaceBooking.count({ where: { holdId: held.id } })).toBe(0);
        expect((await f.holds.cancel(outsider, held.id)).status).toBe('CANCELLED');
    });

    it('retains auction inspection linkage for the existing refusal query and rejects approved handover', async () => {
        const f = await reservationFixture(), purchase = await selectedPurchase('auction'), bookings = bookingService(f);
        const transport = await db.contractorCapability.findUniqueOrThrow({ where: { id: cap } });
        const inspection = await db.contractorCapability.create({ data: { contractorId: transport.contractorId, serviceType: 'INSPECTION', status: 'APPROVED',
            verificationStatus: 'VERIFIED', verificationExpiresAt: transport.verificationExpiresAt } });
        const config = draftFixture(), pricing = { ...config.pricing!, model: { kind: 'FIXED' as const, pricePence: 20000 }, billableLegs: [] };
        config.pricing = null; config.collectionCoverage = { kind: 'POSTCODE_AREAS', areas: ['B'] }; config.destinationCoverage = null;
        config.inspectionPackages = [{ id: 'basic', name: 'Basic', description: 'Synthetic', includedChecks: ['Brakes'], durationMinutes: 60, vehicleTypes: ['CAR'], pricing }];
        const revision = await service.save(owner, inspection.id, 'inspection', { expectedRevision: 0, configuration: config });
        await f.market.publish(owner, revision.id, 'PUBLISH');
        jest.spyOn((f.market as any).routing, 'verifyAddress').mockResolvedValue({ attribution: 'Synthetic address verification' });
        const quote = await f.market.quote(outsider, revision.id, { collectionPostcode: 'B19 1ES', vehicleType: 'CAR', packageId: 'basic', collectionAddress: '10 Synthetic Road B19 1ES' });
        const held = await f.holds.reserve(outsider, quote.id, { ...f.request, acceptedGrossPence: 20000 });
        const inspectionFlag = process.env.NEXT_PUBLIC_FEATURE_INSPECTION; process.env.NEXT_PUBLIC_FEATURE_INSPECTION = 'false';
        try {
            await expect(bookings.purchaseContext(outsider, { category: 'inspection', ...purchase })).rejects.toBeInstanceOf(ServiceUnavailableException);
            await expect(bookings.create(outsider, held.id, { ...vehicleBooking, ...purchase, acceptedGrossPence: 20000 })).rejects.toBeInstanceOf(ServiceUnavailableException);
        } finally { if (inspectionFlag === undefined) delete process.env.NEXT_PUBLIC_FEATURE_INSPECTION; else process.env.NEXT_PUBLIC_FEATURE_INSPECTION = inspectionFlag; }
        await db.auction.update({ where: { id: purchase.sourceAuctionId }, data: { sellerBonusReleased: true } });
        await expect(bookings.create(outsider, held.id, { ...vehicleBooking, ...purchase, acceptedGrossPence: 20000 })).rejects.toBeInstanceOf(ConflictException);
        await db.auction.update({ where: { id: purchase.sourceAuctionId }, data: { sellerBonusReleased: false } });
        const result = await bookings.create(outsider, held.id, { ...vehicleBooking, ...purchase, acceptedGrossPence: 20000 });
        // Synthetic completed state only: verifies the unchanged refusal relation,
        // not a real completed inspection, refund or buyer refusal.
        await db.serviceJob.update({ where: { id: result.jobId }, data: { status: 'COMPLETED', inspectionOutcome: 'FAULTS_FOUND', completedAt: new Date() } });
        const linked = await db.auction.findUniqueOrThrow({ where: { id: purchase.sourceAuctionId }, include: { serviceJobs: {
            where: { customerId: outsider, serviceType: 'INSPECTION', status: { in: ['COMPLETED', 'RELEASED'] }, inspectionOutcome: 'FAULTS_FOUND' },
        } } });
        expect(linked.serviceJobs.map(j => j.id)).toEqual([result.jobId]);
        expect(await db.servicePayment.count({ where: { jobId: result.jobId } })).toBe(0);
    });


    it('links an authorised vehicle using server metadata and recovers one booking after the listing changes', async () => {
        const f = await reservationFixture(), q = await f.quote(), bookings = bookingService(f);
        const h = await f.holds.reserve(outsider, q.id, f.request);
        const listing = await db.listing.create({ data: { sellerId: outsider, title: 'Synthetic linked vehicle', slug: randomUUID(), price: 1000, images: [], videoUrls: [], vrm: 'TEST123', make: 'Server make', model: 'Server model', year: 2020 } });
        const input = { ...vehicleBooking, listingId: listing.id };
        await expect(bookings.create(outsider, h.id, { ...input, vehicleRegistration: 'WRONG' })).rejects.toBeInstanceOf(ConflictException);
        await expect(bookings.create(outsider, h.id, { ...input, listingId: 'invalid' })).rejects.toBeInstanceOf(BadRequestException);
        const attempts = await Promise.all([bookings.create(outsider, h.id, input), bookings.create(outsider, h.id, input)]);
        expect(attempts[0].jobId).toBe(attempts[1].jobId);
        const jobId = attempts[0].jobId;
        expect(await db.serviceJobVehicle.findFirst({ where: { jobId } })).toMatchObject({ listingId: listing.id, registration: 'TEST123', make: 'Server make', model: 'Server model', year: 2020 });
        await db.listing.update({ where: { id: listing.id }, data: { deletedAt: new Date(), vrm: 'CHANGED' } });
        expect((await bookings.create(outsider, h.id, input)).jobId).toBe(jobId);
        await expect(bookings.create(outsider, h.id, vehicleBooking)).rejects.toBeInstanceOf(ConflictException);
        await expect(bookings.create(outsider, h.id, { ...input, listingId: randomUUID() })).rejects.toBeInstanceOf(ConflictException);
        expect(await db.marketplaceBookingEvent.count({ where: { jobId } })).toBe(1);
        expect(await db.servicePayment.count({ where: { jobId } })).toBe(0);
    });
    it('rejects unrelated and deleted transport listing links without consuming the hold', async () => {
        const f = await reservationFixture(), q = await f.quote(), bookings = bookingService(f);
        const h = await f.holds.reserve(outsider, q.id, f.request);
        const listing = await db.listing.create({ data: { sellerId: owner, title: 'Synthetic unrelated vehicle', slug: randomUUID(), price: 1000, images: [], videoUrls: [], vrm: 'TEST123', status: 'ACTIVE' } });
        await expect(bookings.create(outsider, h.id, { ...vehicleBooking, listingId: listing.id })).rejects.toBeInstanceOf(ForbiddenException);
        await db.listing.update({ where: { id: listing.id }, data: { deletedAt: new Date() } });
        await expect(bookings.create(outsider, h.id, { ...vehicleBooking, listingId: listing.id })).rejects.toBeInstanceOf(BadRequestException);
        expect(await db.marketplaceBooking.count({ where: { holdId: h.id } })).toBe(0);
        expect((await bookings.create(outsider, h.id, vehicleBooking)).jobId).toBeTruthy();
    });
    it('converts a hold into one existing job, confirms the provider, retains its snapshot and never creates a bid/payment', async () => {
        const f = await reservationFixture(), q = await f.quote();
        const h = await f.holds.reserve(outsider, q.id, f.request), bookings = bookingService(f);
        const attempts = await Promise.all([bookings.create(outsider, h.id, vehicleBooking), bookings.create(outsider, h.id, vehicleBooking)]);
        expect(attempts[0].jobId).toBe(attempts[1].jobId);
        const b = attempts[0]; expect(b.status).toBe('AWAITING_PROVIDER');
        expect(await db.serviceQuote.count({ where: { jobId: b.jobId } })).toBe(0);
        expect(await db.servicePayment.count({ where: { jobId: b.jobId } })).toBe(0);
        expect(await db.marketplaceBookingEvent.count({ where: { jobId: b.jobId } })).toBe(1);
        expect((await f.holds.availability(outsider, q.id, f.date)).windows[0].remaining).toBe(0);
        await expect(f.holds.cancel(outsider, h.id)).rejects.toBeInstanceOf(ConflictException);
        await expect(bookings.act(outsider, b.jobId, 'CONFIRM')).rejects.toBeInstanceOf(NotFoundException);
        const changed = { ...f.config, pricing: { ...f.config.pricing!, minimumPence: 9000 } };
        const revision = await save(1, changed); await f.market.publish(owner, revision.id, 'PUBLISH');
        // A new published price does not invalidate an already committed booking or retry.
        expect((await bookings.create(outsider, h.id, vehicleBooking)).jobId).toBe(b.jobId);
        const confirmed = await bookings.act(owner, b.jobId, 'CONFIRM');
        expect(confirmed).toMatchObject({ status: 'AWAITING_PAYMENT', grossPence: 5000, platformFeePence: 450, providerPence: 4550, paymentAvailable: false });
        await bookings.act(owner, b.jobId, 'CONFIRM');
        expect(await db.marketplaceBookingEvent.count({ where: { jobId: b.jobId } })).toBe(2);
        const unrelated = (await db.user.create({ data: { email: randomUUID() + '@invalid.example', passwordHash: 'synthetic' } })).id;
        await expect(bookings.get(unrelated, b.jobId)).rejects.toBeInstanceOf(NotFoundException);
        await expect(bookings.create(outsider, h.id, { ...vehicleBooking, acceptedGrossPence: 1 })).rejects.toBeInstanceOf(ConflictException);
    });
    it('declines a direct booking without reopening bidding, erasing money snapshots or permitting new competitive quotes', async () => {
        const f = await reservationFixture(), q = await f.quote(), bookings = bookingService(f);
        const h = await f.holds.reserve(outsider, q.id, f.request), b = await bookings.create(outsider, h.id, vehicleBooking);
        expect((await bookings.act(owner, b.jobId, 'DECLINE')).status).toBe('CANCELLED');
        expect((await bookings.act(owner, b.jobId, 'DECLINE')).status).toBe('CANCELLED');
        const job = await db.serviceJob.findUniqueOrThrow({ where: { id: b.jobId } });
        expect(job).toMatchObject({ status: 'CANCELLED', agreedAmountPence: 5000, platformFeePence: 450, contractorAmountPence: 4550 });
        expect((await f.holds.availability(outsider, q.id, f.date)).windows[0].remaining).toBe(1);
        await expect(db.serviceJob.update({ where: { id: job.id }, data: { status: 'OPEN' } })).rejects.toThrow('cannot reopen for bidding');
        await expect(db.serviceQuote.create({ data: { jobId: job.id, contractorId: job.contractorId!, submittedById: owner, amountPence: 100 } })).rejects.toThrow('do not accept competitive quotes');
        await expect(db.$executeRaw(Prisma.sql`DELETE FROM marketplace_bookings WHERE "jobId" = ${job.id}`)).rejects.toThrow('append-only');
        await expect(db.$executeRaw(Prisma.sql`DELETE FROM marketplace_booking_events WHERE "jobId" = ${job.id}`)).rejects.toThrow('append-only');
    });
    it('supports instant booking and expires unpaid reservations to EXPIRED, never OPEN', async () => {
        const f = await reservationFixture(1, 'INSTANT'), q = await f.quote(), bookings = bookingService(f);
        const h = await f.holds.reserve(outsider, q.id, f.request), b = await bookings.create(outsider, h.id, vehicleBooking);
        expect(b.status).toBe('AWAITING_PAYMENT');
        await db.serviceJob.update({ where: { id: b.jobId }, data: { expiresAt: new Date(Date.now() - 1000) } });
        expect(await bookings.expireUnpaid()).toBe(1);
        expect(await bookings.expireUnpaid()).toBe(0);
        expect((await bookings.get(outsider, b.jobId)).status).toBe('EXPIRED');
        await expect(bookings.act(owner, b.jobId, 'CONFIRM')).rejects.toBeInstanceOf(ConflictException);
        expect(await db.servicePayment.count({ where: { jobId: b.jobId } })).toBe(0);
    });
    it('coordinates legacy acceptance with held and committed direct capacity', async () => {
        const f = await reservationFixture(), q = await f.quote(), bookings = bookingService(f);
        const h = await f.holds.reserve(outsider, q.id, f.request);
        const capRow = await db.contractorCapability.findUniqueOrThrow({ where: { id: cap } });
        const requestedFor = new Date(f.date + 'T12:00:00Z');
        await expect(db.$transaction(tx => lockLegacyServiceCapacity(tx, capRow.contractorId, 'DELIVERY', requestedFor))).rejects.toBeInstanceOf(ConflictException);
        await expect(db.$transaction(tx => lockLegacyServiceCapacity(tx, capRow.contractorId, 'DELIVERY', null))).rejects.toBeInstanceOf(ConflictException);
        const b = await bookings.create(outsider, h.id, vehicleBooking);
        await expect(db.$transaction(tx => lockLegacyServiceCapacity(tx, capRow.contractorId, 'DELIVERY', requestedFor))).rejects.toBeInstanceOf(ConflictException);
        await bookings.act(outsider, b.jobId, 'CANCEL');
        await expect(db.$transaction(tx => lockLegacyServiceCapacity(tx, capRow.contractorId, 'DELIVERY', requestedFor))).resolves.toBeUndefined();
    });



    it('keeps legacy acceptance out of reserved capacity when all creation flags are disabled', async () => {
        const f = await reservationFixture(1, 'INSTANT'), q = await f.quote(), bookings = bookingService(f);
        const h = await f.holds.reserve(outsider, q.id, f.request);
        await bookings.create(outsider, h.id, vehicleBooking);
        const provider = await db.contractorCapability.findUniqueOrThrow({ where: { id: cap } });
        const legacy = await db.serviceJob.create({ data: { customerId: outsider, serviceType: 'DELIVERY', status: 'OPEN',
            title: 'Synthetic outstanding legacy obligation', requestedFor: new Date(f.date + 'T12:00:00Z'), expiresAt: new Date(Date.now() + 3600000) } });
        const quote = await db.serviceQuote.create({ data: { jobId: legacy.id, contractorId: provider.contractorId, submittedById: owner, amountPence: 5000 } });
        const services = new ServicesService(db as any, {} as any, {} as any, {} as any, { get: () => 'false' } as any);
        // Eligibility/payment onboarding are tested separately; this test isolates the persisted capacity boundary.
        jest.spyOn(services as any, 'capabilityAllowsJob').mockResolvedValue(true);
        jest.spyOn(services as any, 'assertProviderPayoutReadyForNewWork').mockResolvedValue(undefined);
        await expect(services.acceptQuote(outsider, legacy.id, quote.id)).rejects.toThrow('no remaining capacity');
        expect((await db.serviceJob.findUniqueOrThrow({ where: { id: legacy.id } })).status).toBe('OPEN');
        expect(await db.servicePayment.count({ where: { jobId: legacy.id } })).toBe(0);
    });

    it('rejects a competing hold during legacy acceptance and rechecks the committed last capacity', async () => {
        const f = await reservationFixture(), q = await f.quote();
        const provider = await db.contractorCapability.findUniqueOrThrow({ where: { id: cap } });
        let release!: () => void, acquired!: () => void;
        const gate = new Promise<void>(resolve => { release = resolve; }), ready = new Promise<void>(resolve => { acquired = resolve; });
        const acceptance = db.$transaction(async tx => {
            await lockLegacyServiceCapacity(tx, provider.contractorId, 'DELIVERY', new Date(f.date + 'T12:00:00Z'));
            await tx.serviceJob.create({ data: { customerId: outsider, contractorId: provider.contractorId, serviceType: 'DELIVERY', status: 'ACCEPTED',
                title: 'Synthetic legacy acceptance', requestedFor: new Date(f.date + 'T12:00:00Z'), expiresAt: new Date(Date.now() + 3600000) } });
            acquired(); await gate;
        }, { timeout: 10000 });
        await ready;
        const quoteCount = await db.marketplaceQuotationSnapshot.count({ where: { customerId: outsider } });
        const reserve = () => f.holds.reserve(outsider, q.id, f.request);
        const reservation = reserve().then(value => ({ ok: true, value }), error => ({ ok: false, error }));
        let deadline: ReturnType<typeof setTimeout> | undefined;
        try {
            const result = await Promise.race([reservation, new Promise<never>((_, reject) => {
                deadline = setTimeout(() => reject(new Error('Admission waited while legacy acceptance held capacity')), 3000);
            })]);
            expect(result).toMatchObject({ ok: false, error: expect.any(ConflictException) });
            if ('error' in result) expect(result.error.message).toContain('details are changing');
            expect(await db.marketplaceCapacityHold.count({ where: { quotationId: q.id } })).toBe(0);
            expect(await db.marketplaceQuotationSnapshot.count({ where: { customerId: outsider } })).toBe(quoteCount);
        } finally {
            clearTimeout(deadline); release(); await acceptance; await reservation;
        }
        expect((await f.holds.availability(outsider, q.id, f.date)).windows.every(window => window.remaining === 0)).toBe(true);
        await expect(reserve()).rejects.toThrow('no longer available');
        expect(await db.marketplaceCapacityHold.count({ where: { quotationId: q.id } })).toBe(0);
        expect(await db.marketplaceQuotationSnapshot.count({ where: { customerId: outsider } })).toBe(quoteCount);
    });


    it('expires abandoned direct checkout in PostgreSQL while preserving money history and releasing capacity once', async () => {
        const f = await reservationFixture(1, 'INSTANT'), q = await f.quote(), bookings = bookingService(f);
        const h = await f.holds.reserve(outsider, q.id, f.request), b = await bookings.create(outsider, h.id, vehicleBooking);
        const job = await db.serviceJob.update({ where: { id: b.jobId }, data: { expiresAt: new Date(Date.now() - 1000) } });
        const sessionId = 'cs_synthetic_' + randomUUID();
        const p = await db.servicePayment.create({ data: { jobId: job.id, customerId: outsider, contractorId: job.contractorId!,
            grossPence: 5000, platformFeeRate: new Prisma.Decimal('0.09'), platformFeePence: 450, contractorPence: 4550, stripeCheckoutSessionId: sessionId, status: 'PENDING' } });
        const stripe = { checkout: { sessions: { retrieve: jest.fn().mockResolvedValue({ status: 'open' }), expire: jest.fn().mockResolvedValue({ status: 'expired' }) } } };
        const notifications = { create: jest.fn().mockResolvedValue({}) };
        // Scope the scan to this test's customer; all queries/transactions remain real PostgreSQL.
        const scopedDb = {
            servicePayment: { findMany: (args: any) => db.servicePayment.findMany({ ...args, where: { ...args.where, jobId: job.id } }) },
            $transaction: db.$transaction.bind(db), contractorProfile: db.contractorProfile,
        };
        const lifecycle = new ServicesLifecycleService({} as any, scopedDb as any, { getStripeClient: async () => stripe } as any, notifications as any);
        expect((await f.holds.availability(outsider, q.id, f.date)).windows[0].remaining).toBe(0);
        expect(await lifecycle.expireUnpaidAcceptedJobs()).toBe(1);
        expect(await lifecycle.expireUnpaidAcceptedJobs()).toBe(0);
        expect(await db.serviceJob.findUniqueOrThrow({ where: { id: job.id } })).toMatchObject({
            status: 'EXPIRED', contractorId: job.contractorId, agreedAmountPence: 5000, platformFeePence: 450, contractorAmountPence: 4550,
        });
        expect(await db.servicePayment.findUniqueOrThrow({ where: { id: p.id } })).toMatchObject({ status: 'FAILED', grossPence: 5000, stripeCheckoutSessionId: sessionId });
        expect(await db.marketplaceBookingEvent.count({ where: { jobId: job.id, action: 'EXPIRED' } })).toBe(1);
        expect(await db.serviceQuote.count({ where: { jobId: job.id } })).toBe(0);
        expect((await f.holds.availability(outsider, q.id, f.date)).windows[0].remaining).toBe(1);
    });

    it('retains pending checkout history and supports participant cancellation while new direct bookings are disabled', async () => {
        const f = await reservationFixture(), q = await f.quote(), h = await f.holds.reserve(outsider, q.id, f.request);
        const b = await bookingService(f).create(outsider, h.id, vehicleBooking);
        const job = await db.serviceJob.findUniqueOrThrow({ where: { id: b.jobId } });
        const sessionId = 'cs_cancel_' + randomUUID();
        const payment = await db.servicePayment.create({ data: { jobId: job.id, customerId: outsider, contractorId: job.contractorId!,
            grossPence: 5000, platformFeeRate: new Prisma.Decimal('0.09'), platformFeePence: 450, contractorPence: 4550,
            stripeCheckoutSessionId: sessionId, status: 'PENDING' } });
        const sessions = { retrieve: jest.fn().mockResolvedValue({ id: sessionId, status: 'open', payment_status: 'unpaid' }),
            expire: jest.fn().mockResolvedValue({ id: sessionId, status: 'expired' }) };
        const paused = new MarketplaceBookingsService(db, { get: () => 'false' } as any, f.market, f.holds,
            { isStripeInTestMode: () => false, getStripeClient: async () => ({ checkout: { sessions } }) } as any, {} as any);
        expect((await paused.get(owner, job.id)).canConfirm).toBe(false);
        await expect(paused.act(owner, job.id, 'CONFIRM')).rejects.toBeInstanceOf(NotFoundException);
        await expect(paused.create(outsider, h.id, vehicleBooking)).rejects.toBeInstanceOf(NotFoundException);
        await expect(paused.act('unknown', job.id, 'CANCEL')).rejects.toBeInstanceOf(NotFoundException);
        expect(sessions.retrieve).not.toHaveBeenCalled();
        expect((await paused.act(outsider, job.id, 'CANCEL')).status).toBe('CANCELLED');
        expect((await paused.act(outsider, job.id, 'CANCEL')).status).toBe('CANCELLED');
        expect(sessions.expire).toHaveBeenCalledTimes(1);
        expect(await db.servicePayment.findUniqueOrThrow({ where: { id: payment.id } })).toMatchObject({
            status: 'FAILED', grossPence: 5000, platformFeePence: 450, contractorPence: 4550, stripeCheckoutSessionId: sessionId,
        });
        expect(await db.serviceJob.findUniqueOrThrow({ where: { id: job.id } })).toMatchObject({
            status: 'CANCELLED', contractorId: job.contractorId, agreedAmountPence: 5000, platformFeePence: 450, contractorAmountPence: 4550,
        });
        expect(await db.marketplaceBookingEvent.count({ where: { jobId: job.id, action: 'CANCELLED' } })).toBe(1);
        expect((await f.holds.availability(outsider, q.id, f.date)).windows[0].remaining).toBe(1);
    });

    it('does not cancel or release capacity when a paid webhook wins the race with checkout expiry', async () => {
        const f = await reservationFixture(1, 'INSTANT'), q = await f.quote(), h = await f.holds.reserve(outsider, q.id, f.request);
        const b = await bookingService(f).create(outsider, h.id, vehicleBooking);
        const job = await db.serviceJob.findUniqueOrThrow({ where: { id: b.jobId } }), sessionId = 'cs_race_' + randomUUID();
        const payment = await db.servicePayment.create({ data: { jobId: job.id, customerId: outsider, contractorId: job.contractorId!,
            grossPence: 5000, platformFeeRate: new Prisma.Decimal('0.09'), platformFeePence: 450, contractorPence: 4550,
            stripeCheckoutSessionId: sessionId, status: 'PENDING' } });
        const sessions = {
            retrieve: async () => ({ id: sessionId, status: 'open', payment_status: 'unpaid' }),
            expire: async () => {
                await db.$transaction([
                    db.serviceJob.update({ where: { id: job.id }, data: { status: 'PAID' } }),
                    db.servicePayment.update({ where: { id: payment.id }, data: { status: 'PAID', stripePaymentIntentId: 'pi_race_' + randomUUID() } }),
                ]);
                return { id: sessionId, status: 'expired' };
            },
        };
        const service = new MarketplaceBookingsService(db, { get: () => 'true' } as any, f.market, f.holds,
            { isStripeInTestMode: () => false, getStripeClient: async () => ({ checkout: { sessions } }) } as any, {} as any);
        await expect(service.act(outsider, job.id, 'CANCEL')).rejects.toBeInstanceOf(ConflictException);
        expect((await db.servicePayment.findUniqueOrThrow({ where: { id: payment.id } })).status).toBe('PAID');
        expect((await db.serviceJob.findUniqueOrThrow({ where: { id: job.id } })).status).toBe('PAID');
        expect(await db.marketplaceBookingEvent.count({ where: { jobId: job.id, action: 'CANCELLED' } })).toBe(0);
        expect((await f.holds.availability(outsider, q.id, f.date)).windows[0].remaining).toBe(0);
    });

    async function checkoutFixture(mode: 'INSTANT' | 'PROVIDER_CONFIRMED' = 'INSTANT', prepared?: any, purchase: { listingId?: string; sourceAuctionId?: string; sourceOfferId?: string } = {}, existing?: { q: any; b: any }) {
        const f = prepared ?? await reservationFixture(1, mode), q = existing?.q ?? await f.quote();
        const b = existing?.b ?? await bookingService(f).create(outsider, (await f.holds.reserve(outsider, q.id, f.request)).id, { ...vehicleBooking, acceptedGrossPence: f.request.acceptedGrossPence, ...purchase });
        return { ...f, b, q, ...await checkoutServices(f) };
    }
    async function checkoutServices(f: Awaited<ReturnType<typeof reservationFixture>>) {
        await db.user.update({ where: { id: owner }, data: { stripeConnectAccountId: 'acct_synthetic_' + randomUUID() } });
        const created = new Map<string, any>(), sessionsById = new Map<string, any>();
        const sessions = {
            create: jest.fn(async (args: any, options: any) => {
                if (!created.has(options.idempotencyKey)) {
                    const session = { id: 'cs_test_' + randomUUID(), livemode: false, mode: 'payment', status: 'open', payment_status: 'unpaid',
                        currency: 'gbp', amount_total: args.line_items.reduce((sum:number,line:any)=>sum+line.price_data.unit_amount*line.quantity,0), metadata: args.metadata,
                        expires_at: args.expires_at, url: 'https://checkout.stripe.com/synthetic-test' };
                    created.set(options.idempotencyKey, session); sessionsById.set(session.id, session);
                }
                return created.get(options.idempotencyKey);
            }),
            list: jest.fn(async () => ({ data: [...sessionsById.values()], has_more: false })),
            retrieve: jest.fn(async (id: string) => sessionsById.get(id)),
            expire: jest.fn(async (id: string) => { const session = sessionsById.get(id); session.status = 'expired'; return session; }),
        };
        const stripe = { balance: { retrieve: jest.fn().mockResolvedValue({ livemode: false }) }, checkout: { sessions } };
        const payments = {
            isStripeInTestMode: jest.fn(() => true),
            getStripeClient: async () => stripe,
            refreshConnectAccountReadiness: jest.fn().mockResolvedValue({ ready: true }),
            validateServiceCheckoutReceipt: jest.fn(async (session: any, jobId: string, paymentId: string) => {
                const payment = await db.servicePayment.findUnique({ where: { id: paymentId }, include: { job: true } });
                assertServiceCheckoutReceipt(session, payment, true);
            }),
        };
        const flags = { get: (key: string) => key === 'FRONTEND_URL' ? 'https://stage.invalid' : 'true' } as any;
        const services = new ServicesService(db, { create: async () => ({}) } as any, { sendBrandedEmail: async () => ({}) } as any, payments as any, flags);
        const bookings = new MarketplaceBookingsService(db, flags, f.market, f.holds, payments as any, services);
        return { bookings, services, payments, stripe, created, sessionsById };
    }



    it.each(['auction', 'offer'] as const)('rechecks %s purchase at provider confirmation and keeps cancellation available', async kind => {
        const f = await reservationFixture(), purchase = await selectedPurchase(kind), bookings = bookingService(f);
        const q = await f.quote(), h = await f.holds.reserve(outsider, q.id, f.request);
        const b = await bookings.create(outsider, h.id, { ...vehicleBooking, ...purchase });
        if (purchase.sourceAuctionId) await db.auction.update({ where: { id: purchase.sourceAuctionId }, data: { buyerRefusedAt: new Date() } });
        else await db.offer.update({ where: { id: purchase.sourceOfferId! }, data: { status: 'CANCELLED' } });
        await expect(bookings.act(owner, b.jobId, 'CONFIRM')).rejects.toBeInstanceOf(ConflictException);
        expect(await db.marketplaceBookingEvent.count({ where: { jobId: b.jobId, action: 'CONFIRMED' } })).toBe(0);
        expect((await bookings.get(outsider, b.jobId)).jobId).toBe(b.jobId);
        expect((await bookings.act(outsider, b.jobId, 'CANCEL')).status).toBe('CANCELLED');
        expect(await db.servicePayment.count({ where: { jobId: b.jobId } })).toBe(0);
    });

    it.each(['auction', 'offer'] as const)('blocks new checkout for changed %s purchase before creating a payment', async kind => {
        const purchase = await selectedPurchase(kind), f = await checkoutFixture('INSTANT', undefined, purchase);
        if (purchase.sourceAuctionId) await db.auction.update({ where: { id: purchase.sourceAuctionId }, data: { buyerFeePaid: false } });
        else await db.offer.update({ where: { id: purchase.sourceOfferId! }, data: { status: 'CANCELLED' } });
        await expect(f.bookings.checkout(outsider, f.b.jobId)).rejects.toBeInstanceOf(ConflictException);
        expect(await db.servicePayment.count({ where: { jobId: f.b.jobId } })).toBe(0);
        expect(f.stripe.checkout.sessions.create).not.toHaveBeenCalled();
        expect((await f.bookings.act(outsider, f.b.jobId, 'CANCEL')).status).toBe('CANCELLED');
    });

    it.each(['auction', 'offer'] as const)('allows an unchanged %s purchase to create one idempotent checkout', async kind => {
        const purchase = await selectedPurchase(kind), f = await checkoutFixture('INSTANT', undefined, purchase);
        const first = await f.bookings.checkout(outsider, f.b.jobId);
        expect(await f.bookings.checkout(outsider, f.b.jobId)).toEqual(first);
        expect(f.stripe.checkout.sessions.create).toHaveBeenCalledTimes(1);
        expect(await db.servicePayment.count({ where: { jobId: f.b.jobId } })).toBe(1);
    });

    it.each(['open', 'expired'] as const)('does not return or replace a %s session after the purchase is cancelled', async status => {
        const purchase = await selectedPurchase('offer'), f = await checkoutFixture('INSTANT', undefined, purchase);
        await f.bookings.checkout(outsider, f.b.jobId);
        const payment = await db.servicePayment.findUniqueOrThrow({ where: { jobId: f.b.jobId } });
        f.sessionsById.get(payment.stripeCheckoutSessionId!).status = status;
        await db.offer.update({ where: { id: purchase.sourceOfferId! }, data: { status: 'CANCELLED' } });
        await expect(f.bookings.checkout(outsider, f.b.jobId)).rejects.toBeInstanceOf(ConflictException);
        expect(f.stripe.checkout.sessions.create).toHaveBeenCalledTimes(1);
        expect((await f.bookings.act(outsider, f.b.jobId, 'CANCEL')).status).toBe('CANCELLED');
        expect((await db.servicePayment.findUniqueOrThrow({ where: { jobId: f.b.jobId } })).status).toBe('FAILED');
    });

    it('recovers a lost response after purchase cancellation without returning a payable link', async () => {
        const purchase = await selectedPurchase('offer'), f = await checkoutFixture('INSTANT', undefined, purchase);
        await loseCheckoutResponse(f);
        await db.offer.update({ where: { id: purchase.sourceOfferId! }, data: { status: 'CANCELLED' } });
        await expect(f.bookings.checkout(outsider, f.b.jobId)).rejects.toBeInstanceOf(ConflictException);
        expect((await db.servicePayment.findUniqueOrThrow({ where: { jobId: f.b.jobId } })).stripeCheckoutSessionId).toBeTruthy();
        expect(f.stripe.checkout.sessions.create).toHaveBeenCalledTimes(1);
        expect((await f.bookings.act(outsider, f.b.jobId, 'CANCEL')).status).toBe('CANCELLED');
    });

    it('reconciles already received money after purchase cancellation instead of losing payment evidence', async () => {
        const purchase = await selectedPurchase('offer'), f = await checkoutFixture('INSTANT', undefined, purchase);
        await f.bookings.checkout(outsider, f.b.jobId);
        const payment = await db.servicePayment.findUniqueOrThrow({ where: { jobId: f.b.jobId } });
        Object.assign(f.sessionsById.get(payment.stripeCheckoutSessionId!), { status: 'complete', payment_status: 'paid', payment_intent: 'pi_purchase_paid_' + randomUUID() });
        await db.offer.update({ where: { id: purchase.sourceOfferId! }, data: { status: 'CANCELLED' } });
        expect((await f.bookings.checkout(outsider, f.b.jobId)).checkoutUrl).toContain('?paid=1');
        expect((await db.servicePayment.findUniqueOrThrow({ where: { jobId: f.b.jobId } })).status).toBe('PAID');
        expect(f.stripe.checkout.sessions.create).toHaveBeenCalledTimes(1);
        expect(f.stripe.checkout.sessions.expire).not.toHaveBeenCalled();
    });

    it('withholds a new checkout link if the purchase changes during Stripe creation and keeps recovery cancellable', async () => {
        const purchase = await selectedPurchase('offer'), f = await checkoutFixture('INSTANT', undefined, purchase);
        const create = f.stripe.checkout.sessions.create.getMockImplementation()!;
        f.stripe.checkout.sessions.create.mockImplementationOnce(async (args: any, options: any) => {
            const session = await create(args, options);
            await db.offer.update({ where: { id: purchase.sourceOfferId! }, data: { status: 'CANCELLED' } });
            return session;
        });
        await expect(f.bookings.checkout(outsider, f.b.jobId)).rejects.toBeInstanceOf(ConflictException);
        const payment = await db.servicePayment.findUniqueOrThrow({ where: { jobId: f.b.jobId } });
        expect(payment.stripeCheckoutSessionId).toBeTruthy();
        expect((await f.bookings.act(outsider, f.b.jobId, 'CANCEL')).status).toBe('CANCELLED');
        expect(f.stripe.checkout.sessions.create).toHaveBeenCalledTimes(1);
        expect(f.stripe.checkout.sessions.expire).toHaveBeenCalledTimes(1);
    });

    async function bindExistingSandboxProvider(provider: string) {
        // Repeated network fixtures share ONE existing Stripe sandbox account.
        // Only disposable synthetic rows may relinquish that unique local binding.
        const previous = await db.user.findUnique({ where: { stripeConnectAccountId: provider } });
        if (previous && previous.id !== owner) {
            if (!previous.email.startsWith('draft-owner-') || !previous.email.endsWith('@invalid.example'))
                throw new Error('Refusing to rebind a non-synthetic identity');
            await db.user.update({ where: { id: previous.id }, data: { stripeConnectAccountId: null } });
        }
        await db.user.update({ where: { id: owner }, data: { stripeConnectAccountId: provider } });
    }

    // Explicit opt-in: real Stripe sandbox traffic, never run by ordinary CI.
    (process.env.TRADE_STRIPE_NETWORK_TEST === '1' ? it : it.skip)('reconciles real sandbox Checkout expiry over signed HTTP exactly once', async () => {
        const key = process.env.TRADE_STRIPE_TEST_KEY || '';
        const account = process.env.TRADE_STRIPE_TEST_ACCOUNT;
        const provider = process.env.TRADE_STRIPE_TEST_PROVIDER;
        const cli = process.env.TRADE_STRIPE_CLI;
        if (!key.startsWith('sk_test_') || !account || !provider || !cli) throw new Error('Explicit sandbox configuration required');
        const stripe = new Stripe(key);
        if ((await stripe.balance.retrieve()).livemode !== false || (await stripe.accounts.retrieve()).id !== account)
            throw new Error('Sandbox identity mismatch');
        const f = await checkoutFixture();
        await bindExistingSandboxProvider(provider);
        const { createServer } = await import('node:http');
        const { spawn } = await import('node:child_process');
        const { writeFileSync } = await import('node:fs');
        let webhook: PaymentsService | undefined, bookings: MarketplaceBookingsService;
        let captured: { raw: Buffer; signature: string; eventId: string } | undefined;
        let sessionId: string | undefined;
        const deliveries: number[] = [];
        const server = createServer(async (req, res) => {
            if (req.method !== 'POST' || req.url !== '/webhook') { res.writeHead(404).end(); return; }
            const chunks: Buffer[] = [];
            for await (const chunk of req) chunks.push(Buffer.from(chunk));
            const raw = Buffer.concat(chunks), signature = String(req.headers['stripe-signature'] || '');
            let event: any;
            try { event = JSON.parse(raw.toString()); } catch { res.writeHead(400).end(); return; }
            // Forwarder also sees unrelated sandbox activity: never process it here.
            if (event.data?.object?.metadata?.jobId !== f.b.jobId) { res.writeHead(200).end(); return; }
            try {
                if (!webhook) throw new Error('Listener not ready');
                await webhook.handleWebhook(raw, signature);
                captured ??= { raw, signature, eventId: event.id };
                deliveries.push(200); res.writeHead(200).end();
            } catch { deliveries.push(400); res.writeHead(400).end(); }
        });
        await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
        const endpoint = 'http://127.0.0.1:' + (server.address() as any).port + '/webhook';
        const listener = spawn(cli, ['listen', '--events', 'checkout.session.expired', '--forward-to', endpoint], {
            env: { ...process.env, STRIPE_API_KEY: key, STRIPE_NO_AUTO_UPDATE: '1' },
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        try {
            // Keep CLI output and its signing secret in memory, never in test logs.
            const secret = await new Promise<string>((resolve, reject) => {
                let output = '';
                const timer = setTimeout(() => reject(new Error('Sandbox forwarder readiness timeout')), 30000);
                const read = (chunk: Buffer) => {
                    output += chunk.toString();
                    const secret = output.match(/whsec_[A-Za-z0-9]+/)?.[0];
                    if (secret) { clearTimeout(timer); resolve(secret); }
                    output = output.slice(-8000);
                };
                listener.stdout.on('data', read); listener.stderr.on('data', read);
                listener.once('error', () => { clearTimeout(timer); reject(new Error('Sandbox forwarder could not start')); });
                listener.once('exit', () => { clearTimeout(timer); reject(new Error('Sandbox forwarder stopped')); });
            });
            const flags = { get: (name: string) => name === 'STRIPE_SECRET_KEY' ? key
                : name === 'STRIPE_WEBHOOK_SECRET' ? secret : name === 'FRONTEND_URL' ? 'http://127.0.0.1:4331' : 'true' } as any;
            webhook = new PaymentsService(db, flags, {} as any, {} as any, {} as any, { get: () => bookings } as any);
            const services = new ServicesService(db, { create: async () => ({}) } as any,
                { sendBrandedEmail: async () => ({}) } as any, webhook, flags);
            bookings = new MarketplaceBookingsService(db, flags, f.market, f.holds, webhook, services);
            const first = await bookings.checkout(outsider, f.b.jobId);
            expect(await bookings.checkout(outsider, f.b.jobId)).toEqual(first);
            const payment = await db.servicePayment.findUniqueOrThrow({ where: { jobId: f.b.jobId } });
            sessionId = payment.stripeCheckoutSessionId!;
            const quoteBefore = await db.marketplaceQuotationSnapshot.findUniqueOrThrow({ where: { id: f.q.id } });
            expect((await f.holds.availability(outsider, f.q.id, f.date)).windows[0].remaining).toBe(0);
            const expired = await stripe.checkout.sessions.expire(sessionId);
            expect(expired).toMatchObject({ status: 'expired', payment_status: 'unpaid', livemode: false });
            const deadline = Date.now() + 30000;
            while (!captured && Date.now() < deadline) await new Promise(r => setTimeout(r, 200));
            if (!captured) throw new Error('Signed Stripe HTTP webhook not received');
            const after = await db.servicePayment.findUniqueOrThrow({ where: { id: payment.id } });
            expect(after).toMatchObject({ status: 'FAILED', grossPence: 5000, platformFeePence: 450,
                contractorPence: 4550, paidAt: null, stripeCheckoutSessionId: sessionId });
            expect((await db.serviceJob.findUniqueOrThrow({ where: { id: f.b.jobId } })).status).toBe('EXPIRED');
            const post = (raw: Buffer) => fetch(endpoint, { method: 'POST',
                headers: { 'stripe-signature': captured!.signature, 'Content-Type': 'application/json' }, body: Uint8Array.from(raw).buffer });
            expect((await post(captured.raw)).status).toBe(200);
            expect((await post(Buffer.concat([captured.raw, Buffer.from(' ')]))).status).toBe(400);
            expect(await db.servicePayment.findUniqueOrThrow({ where: { id: payment.id } })).toEqual(after);
            expect(await db.marketplaceBookingEvent.count({ where: { jobId: f.b.jobId, action: 'EXPIRED' } })).toBe(1);
            expect(await db.marketplaceQuotationSnapshot.findUniqueOrThrow({ where: { id: f.q.id } })).toEqual(quoteBefore);
            expect((await f.holds.availability(outsider, f.q.id, f.date)).windows[0].remaining).toBe(1);
            await expect(bookings.checkout(outsider, f.b.jobId)).rejects.toThrow();
            const canonical = await stripe.events.retrieve(captured.eventId);
            expect(canonical).toMatchObject({ type: 'checkout.session.expired', livemode: false });
            expect((canonical.data.object as any).id).toBe(sessionId);
            const evidence = { verifiedAt: new Date().toISOString(), sandboxAccount: account,
                fixtureScope: 'Synthetic eligibility, price, address, road distance and customer/provider identities in disposable local PostgreSQL',
                transport: 'Actual Stripe sandbox API and CLI-forwarded signed HTTP webhook into PaymentsService',
                sessionId, eventId: captured.eventId, jobId: f.b.jobId, paymentId: payment.id,
                paymentStatus: after.status, jobStatus: 'EXPIRED', grossPence: 5000, platformFeePence: 450, contractorPence: 4550,
                checkoutRetryReusedSession: true, signedHttpAccepted: true, duplicateHttpAcceptedUnchanged: true,
                tamperedHttpRejected: true, immutableQuotationPreserved: true, expiryEvents: 1, capacityBefore: 0, capacityAfter: 1,
                noChargeTaken: expired.payment_intent === null, productionWrites: 0, commerciallyOperational: false, deliveries };
            if (process.env.TRADE_STRIPE_EVIDENCE_PATH) writeFileSync(process.env.TRADE_STRIPE_EVIDENCE_PATH, JSON.stringify(evidence, null, 2) + '\n');
        } finally {
            listener.kill();
            await new Promise<void>(resolve => server.close(() => resolve()));
            if (sessionId) {
                const session = await stripe.checkout.sessions.retrieve(sessionId);
                if (session.status === 'open') await stripe.checkout.sessions.expire(sessionId);
            }
        }
    }, 120000);


    (process.env.TRADE_STRIPE_NETWORK_TEST === '1' ? it.each(['full-held', 'partial-held', 'partial-released']) : it.skip.each(['full-held', 'partial-held', 'partial-released']))
    ('settles real sandbox refund %s through the application service', async mode => {
        const key = process.env.TRADE_STRIPE_TEST_KEY || '', account = process.env.TRADE_STRIPE_TEST_ACCOUNT;
        const provider = process.env.TRADE_STRIPE_TEST_PROVIDER;
        if (!key.startsWith('sk_test_') || !account || !provider) throw new Error('Explicit sandbox configuration required');
        const stripe = new Stripe(key);
        if ((await stripe.balance.retrieve()).livemode !== false || (await stripe.accounts.retrieve()).id !== account)
            throw new Error('Sandbox identity mismatch');
        const destination = await stripe.accounts.retrieve(provider);
        if (!destination.payouts_enabled || destination.capabilities?.transfers !== 'active') throw new Error('Existing sandbox provider not ready');
        const f = await checkoutFixture();
        await bindExistingSandboxProvider(provider);
        // Deliberately scoped paid-state setup: a real test PaymentIntent, not a
        // hosted Checkout/browser/webhook acceptance claim.
        const job = await db.serviceJob.findUniqueOrThrow({ where: { id: f.b.jobId } });
        const payment = await db.servicePayment.create({ data: { jobId: job.id, customerId: outsider,
            contractorId: job.contractorId!, grossPence: 5000, platformFeeRate: new Prisma.Decimal('0.09'),
            platformFeePence: 450, contractorPence: 4550, status: 'PENDING' } });
        const intent = await stripe.paymentIntents.create({ amount: 5000, currency: 'gbp',
            payment_method: 'pm_card_visa', payment_method_types: ['card'], confirm: true,
            description: 'CarMazium isolated sandbox refund verification; no real service',
            metadata: { serviceJobId: job.id, servicePaymentId: payment.id } },
            { idempotencyKey: 'sandbox-refund-fixture-' + payment.id });
        expect(intent).toMatchObject({ status: 'succeeded', livemode: false, amount_received: 5000 });
        const payments = { getStripeClient: async () => stripe };
        const services = new ServicesService(db, { create: async () => ({}) } as any,
            { sendBrandedEmail: async () => ({}) } as any, payments as any, { get: () => 'false' } as any);
        await services.markPaid(job.id, payment.id, intent.id);
        const quoteBefore = await db.marketplaceQuotationSnapshot.findUniqueOrThrow({ where: { id: f.q.id } });
        await services.openDispute(outsider, job.id, 'Synthetic sandbox dispute');
        let originalTransfer: string | undefined;
        if (mode === 'partial-released') {
            const released = await services.adminResolveDispute('synthetic-admin-service-test', job.id, { outcome: 'RELEASE' });
            originalTransfer = released.transferId ?? undefined;
            await services.openDispute(outsider, job.id, 'Synthetic post-transfer dispute');
        }
        const full = mode === 'full-held', amount = full ? 5000 : 2000;
        const dto = { outcome: full ? 'REFUND' : 'PARTIAL_REFUND', refundAmountPence: amount, note: 'Sandbox refund verification' } as any;
        const result = await services.adminResolveDispute('synthetic-admin-service-test', job.id, dto);
        expect(result.success).toBe(true);
        const after = await db.servicePayment.findUniqueOrThrow({ where: { id: payment.id } });
        expect(after).toMatchObject({ status: full ? 'REFUNDED' : 'RELEASED', grossPence: 5000,
            refundAmountPence: amount, platformFeePence: full ? 0 : 270, contractorPence: full ? 0 : 2730,
            stripeRefundStatus: 'succeeded' });
        const refund = await stripe.refunds.retrieve(after.stripeRefundId!);
        expect(refund).toMatchObject({ amount, status: 'succeeded', payment_intent: intent.id });
        expect((await stripe.refunds.list({ payment_intent: intent.id, limit: 10 })).data).toHaveLength(1);
        const charge = await stripe.charges.retrieve(typeof intent.latest_charge === 'string' ? intent.latest_charge : intent.latest_charge!.id);
        expect(charge.amount_refunded).toBe(amount);
        let transferId: string | null = null, reversalId: string | null = null;
        if (!full) {
            transferId = after.stripeTransferId!;
            const transfer = await stripe.transfers.retrieve(transferId);
            expect(transfer.source_transaction).toBe(charge.id);
            expect(transfer.amount - transfer.amount_reversed).toBe(2730);
            expect(transfer.destination).toBe(provider);
            if (originalTransfer) {
                expect(transferId).toBe(originalTransfer);
                expect(transfer.amount_reversed).toBe(1820);
                expect(transfer.reversals.data).toHaveLength(1);
                reversalId = after.stripeReversalId;
                expect(transfer.reversals.data[0].id).toBe(reversalId);
            }
        }
        await expect(services.adminResolveDispute('synthetic-admin-service-test', job.id, dto)).rejects.toThrow();
        expect(await db.servicePayment.findUniqueOrThrow({ where: { id: payment.id } })).toEqual(after);
        expect((await stripe.refunds.list({ payment_intent: intent.id, limit: 10 })).data).toHaveLength(1);
        expect(await db.marketplaceQuotationSnapshot.findUniqueOrThrow({ where: { id: f.q.id } })).toEqual(quoteBefore);
        expect(await db.serviceJob.findUniqueOrThrow({ where: { id: job.id } })).toMatchObject({
            status: full ? 'CANCELLED' : 'RELEASED', agreedAmountPence: 5000, platformFeePence: 450, contractorAmountPence: 4550 });
        const evidence = { verifiedAt: new Date().toISOString(), mode, sandboxAccount: account,
            scope: 'Actual Stripe test charge and application dispute/refund settlement services with disposable PostgreSQL; paid-state setup is synthetic; no browser/admin HTTP or bank-payout acceptance',
            jobId: job.id, paymentId: payment.id, paymentIntentId: intent.id, chargeId: charge.id,
            refundId: refund.id, refundPence: amount, transferId, reversalId,
            originalGrossPence: 5000, remainingPlatformFeePence: full ? 0 : 270, remainingProviderPence: full ? 0 : 2730,
            refundCount: 1, duplicateResolutionRejectedUnchanged: true, originalQuoteAndAgreedPriceUnchanged: true,
            sourceLinkedTransfer: !full, productionWrites: 0, commerciallyOperational: false };
        if (process.env.TRADE_STRIPE_EVIDENCE_PATH) {
            const { writeFileSync } = await import('node:fs');
            writeFileSync(process.env.TRADE_STRIPE_EVIDENCE_PATH.replace(/[^/\\]+$/, 'sandbox-refund-' + mode + '.json'), JSON.stringify(evidence, null, 2) + '\n');
        }
    }, 120000);

    (process.env.TRADE_STRIPE_NETWORK_TEST === '1' ? it.each(['full', 'partial'] as const) : it.skip.each(['full', 'partial'] as const))
    ('recovers a real sandbox refund %s from its signed HTTP webhook after response loss', async mode => {
        const f = await checkoutFixture();
        await bindExistingSandboxProvider(process.env.TRADE_STRIPE_TEST_PROVIDER!);
        const { verifyRefundWebhookRecovery } = await import('./marketplace-refund-webhook.network-fixture');
        await verifyRefundWebhookRecovery(db, f, outsider, mode);
    }, 120000);

    (process.env.TRADE_POST_TRANSFER_FULL_REFUND_NETWORK_TEST === '1' && process.env.TRADE_STRIPE_NETWORK_TEST === '1' ? it : it.skip)
    ('recovers one real sandbox full post-transfer refund and keeps late events idempotent', async () => {
        const fixture = await checkoutFixture();
        await bindExistingSandboxProvider(process.env.TRADE_STRIPE_TEST_PROVIDER!);
        const { verifyPostTransferFullRefund } = await import('./marketplace-post-transfer-full-refund.network-fixture');
        await verifyPostTransferFullRefund(db, fixture, outsider);
    }, 180000);

    (process.env.TRADE_POST_TRANSFER_REFUND_NETWORK_TEST === '1' && process.env.TRADE_STRIPE_NETWORK_TEST === '1' ? it : it.skip)
    ('recovers a real sandbox post-transfer refund after reversal response loss and keeps late events idempotent', async () => {
        const fixture = await checkoutFixture();
        await bindExistingSandboxProvider(process.env.TRADE_STRIPE_TEST_PROVIDER!);
        const { verifyPostTransferRefundRecovery } = await import('./marketplace-post-transfer-refund.network-fixture');
        await verifyPostTransferRefundRecovery(db, fixture, outsider);
    }, 180000);

    (process.env.TRADE_STRIPE_NETWORK_TEST === '1' ? it : it.skip)('recovers a real sandbox Checkout after a deliberately lost creation response', async () => {
        const key = process.env.TRADE_STRIPE_TEST_KEY || '';
        const account = process.env.TRADE_STRIPE_TEST_ACCOUNT, provider = process.env.TRADE_STRIPE_TEST_PROVIDER;
        if (!key.startsWith('sk_test_') || !account || !provider) throw new Error('Explicit sandbox configuration required');
        const stripe = new Stripe(key);
        if ((await stripe.balance.retrieve()).livemode !== false || (await stripe.accounts.retrieve()).id !== account)
            throw new Error('Sandbox identity mismatch');
        const f = await checkoutFixture();
        await bindExistingSandboxProvider(provider);
        const flags = { get: (name: string) => name === 'STRIPE_SECRET_KEY' ? key
            : name === 'FRONTEND_URL' ? 'http://127.0.0.1:4331' : 'true' } as any;
        const payments = new PaymentsService(db, flags, {} as any, {} as any, {} as any, {} as any);
        jest.spyOn(payments, 'getStripeClient').mockResolvedValue(stripe);
        const services = new ServicesService(db, { create: async () => ({}) } as any,
            { sendBrandedEmail: async () => ({}) } as any, payments, flags);
        const bookings = new MarketplaceBookingsService(db, flags, f.market, f.holds, payments, services);
        const create = stripe.checkout.sessions.create.bind(stripe.checkout.sessions);
        let sessionId: string | undefined;
        const creation = jest.spyOn(stripe.checkout.sessions, 'create').mockImplementationOnce(async (args?: any, options?: any) => {
            const session = await create(args, options); sessionId = session.id;
            throw new Error('Deliberately lost sandbox creation response');
        });
        const lookup = jest.spyOn(stripe.checkout.sessions, 'list');
        try {
            const quoteBefore = await db.marketplaceQuotationSnapshot.findUniqueOrThrow({ where: { id: f.q.id } });
            const jobBefore = await db.serviceJob.findUniqueOrThrow({ where: { id: f.b.jobId } });
            await expect(bookings.checkout(outsider, f.b.jobId)).rejects.toThrow('Deliberately lost');
            const unbound = await db.servicePayment.findUniqueOrThrow({ where: { jobId: f.b.jobId } });
            expect(unbound).toMatchObject({ status: 'PENDING', stripeCheckoutSessionId: null });
            const recovered = await bookings.checkout(outsider, f.b.jobId);
            expect(await bookings.checkout(outsider, f.b.jobId)).toEqual(recovered);
            expect(creation).toHaveBeenCalledTimes(1);
            expect(lookup).toHaveBeenCalled();
            expect(await db.servicePayment.findUnique({ where: { jobId: f.b.jobId } })).toMatchObject({
                id: unbound.id, status: 'PENDING', stripeCheckoutSessionId: sessionId,
                grossPence: unbound.grossPence, platformFeePence: unbound.platformFeePence, contractorPence: unbound.contractorPence,
            });
            const canonical = await stripe.checkout.sessions.retrieve(sessionId!);
            expect(canonical).toMatchObject({ livemode: false, status: 'open', payment_status: 'unpaid' });
            expect((await f.holds.availability(outsider, f.q.id, f.date)).windows[0].remaining).toBe(0);
            expect((await bookings.act(outsider, f.b.jobId, 'CANCEL')).status).toBe('CANCELLED');
            expect((await bookings.act(outsider, f.b.jobId, 'CANCEL')).status).toBe('CANCELLED');
            expect(await stripe.checkout.sessions.retrieve(sessionId!)).toMatchObject({ livemode: false, status: 'expired', payment_status: 'unpaid' });
            expect(await db.servicePayment.findUnique({ where: { jobId: f.b.jobId } })).toMatchObject({ status: 'FAILED' });
            expect(await db.marketplaceBookingEvent.count({ where: { jobId: f.b.jobId, action: 'CANCELLED' } })).toBe(1);
            expect((await f.holds.availability(outsider, f.q.id, f.date)).windows[0].remaining).toBe(1);
            expect(await db.marketplaceQuotationSnapshot.findUnique({ where: { id: f.q.id } })).toEqual(quoteBefore);
            expect(await db.serviceJob.findUnique({ where: { id: f.b.jobId } })).toMatchObject({
                agreedAmountPence: jobBefore.agreedAmountPence, platformFeePence: jobBefore.platformFeePence,
                contractorAmountPence: jobBefore.contractorAmountPence,
            });
            if (process.env.TRADE_STRIPE_EVIDENCE_PATH) {
                const { writeFileSync } = await import('node:fs');
                writeFileSync(process.env.TRADE_STRIPE_EVIDENCE_PATH, JSON.stringify({
                    verifiedAt: new Date().toISOString(), sandboxAccount: account, sessionId,
                    jobId: f.b.jobId, paymentId: unbound.id,
                    scope: 'Actual Stripe sandbox creation, paginated lookup, canonical retrieval and expiry; deliberately discarded successful creation response; synthetic local booking, eligibility, addresses, road distance and price',
                    creationRequests: creation.mock.calls.length, recoveredMissingReference: true,
                    repeatCheckoutReusedSession: true, cancellationEvents: 1, capacityBefore: 0, capacityAfter: 1,
                    immutableQuotationPreserved: true, originalAgreementPreserved: true,
                    noChargeTaken: true, productionWrites: 0, commerciallyOperational: false,
                    notVerified: ['natural network outage', 'authenticated browser journey', 'webhook delivery in this case', 'bank payout'],
                }, null, 2) + '\n');
            }
        } finally {
            creation.mockRestore(); lookup.mockRestore();
            if (sessionId) {
                const current = await stripe.checkout.sessions.retrieve(sessionId);
                if (current.status === 'open') await stripe.checkout.sessions.expire(sessionId);
            }
        }
    }, 120000);

    async function loseCheckoutResponse(f: Awaited<ReturnType<typeof checkoutFixture>>) {
        const create = f.stripe.checkout.sessions.create.getMockImplementation()!;
        f.stripe.checkout.sessions.create.mockImplementationOnce(async (args: any, options: any) => {
            await create(args, options);
            throw new Error('Synthetic lost Stripe creation response');
        });
        await expect(f.bookings.checkout(outsider, f.b.jobId)).rejects.toThrow('lost Stripe');
        expect((await db.servicePayment.findUniqueOrThrow({ where: { jobId: f.b.jobId } })).stripeCheckoutSessionId).toBeNull();
    }

    it('recovers a lost creation response on concurrent retries without a second Stripe creation or price change', async () => {
        const f = await checkoutFixture();
        await loseCheckoutResponse(f);
        const original = await db.servicePayment.findUniqueOrThrow({ where: { jobId: f.b.jobId } });
        const results = await Promise.all([f.bookings.checkout(outsider, f.b.jobId), f.bookings.checkout(outsider, f.b.jobId)]);
        expect(results[0]).toEqual(results[1]);
        expect(f.stripe.checkout.sessions.create).toHaveBeenCalledTimes(1);
        expect(f.created.size).toBe(1);
        const saved = await db.servicePayment.findUniqueOrThrow({ where: { jobId: f.b.jobId } });
        expect(saved).toMatchObject({ id: original.id, status: 'PENDING', grossPence: original.grossPence,
            platformFeePence: original.platformFeePence, contractorPence: original.contractorPence,
            stripeCheckoutSessionId: [...f.sessionsById.keys()][0] });
        expect(await db.marketplaceQuotationSnapshot.findUnique({ where: { id: f.q.id } })).toMatchObject({ id: f.q.id });
    });

    it('recovers a completed paid session and confirms local payment before returning a paid redirect', async () => {
        const f = await checkoutFixture();
        await loseCheckoutResponse(f);
        Object.assign([...f.sessionsById.values()][0], { status: 'complete', payment_status: 'paid', payment_intent: 'pi_recovered_' + randomUUID() });
        expect((await f.bookings.checkout(outsider, f.b.jobId)).checkoutUrl).toContain('?paid=1');
        expect(await db.servicePayment.findUnique({ where: { jobId: f.b.jobId } })).toMatchObject({ status: 'PAID' });
        expect(await db.serviceJob.findUnique({ where: { id: f.b.jobId } })).toMatchObject({ status: 'PAID' });
        expect(f.stripe.checkout.sessions.create).toHaveBeenCalledTimes(1);
        expect(f.stripe.checkout.sessions.expire).not.toHaveBeenCalled();
    });

    it('recovers a successful Stripe creation after the local session binding write fails', async () => {
        const f = await checkoutFixture();
        const write = jest.spyOn(db.servicePayment, 'updateMany').mockRejectedValueOnce(new Error('Synthetic binding write failed'));
        try {
            await expect(f.bookings.checkout(outsider, f.b.jobId)).rejects.toThrow('binding write failed');
        } finally { write.mockRestore(); }
        await f.bookings.checkout(outsider, f.b.jobId);
        expect(f.stripe.checkout.sessions.create).toHaveBeenCalledTimes(1);
        expect((await db.servicePayment.findUniqueOrThrow({ where: { jobId: f.b.jobId } })).stripeCheckoutSessionId).toBe([...f.sessionsById.keys()][0]);
    });

    it('recovers a payable session after the new-session deadline threshold without creating another', async () => {
        const f = await checkoutFixture();
        await loseCheckoutResponse(f);
        const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 40 * 60000);
        try { expect((await f.bookings.checkout(outsider, f.b.jobId)).checkoutUrl).toContain('checkout.stripe.com'); }
        finally { clock.mockRestore(); }
        expect(f.stripe.checkout.sessions.create).toHaveBeenCalledTimes(1);
    });

    it('recovers before cancellation even when new creation is disabled, expires once and retains the agreement', async () => {
        const f = await checkoutFixture();
        await loseCheckoutResponse(f);
        const disabled = new MarketplaceBookingsService(db, { get: () => 'false' } as any, f.market, f.holds, f.payments as any, f.services);
        const original = await db.serviceJob.findUniqueOrThrow({ where: { id: f.b.jobId } });
        expect((await disabled.act(outsider, f.b.jobId, 'CANCEL')).status).toBe('CANCELLED');
        expect((await disabled.act(outsider, f.b.jobId, 'CANCEL')).status).toBe('CANCELLED');
        expect(f.stripe.checkout.sessions.expire).toHaveBeenCalledTimes(1);
        expect(f.stripe.checkout.sessions.create).toHaveBeenCalledTimes(1);
        expect(await db.serviceJob.findUnique({ where: { id: f.b.jobId } })).toMatchObject({
            agreedAmountPence: original.agreedAmountPence, platformFeePence: original.platformFeePence,
            contractorAmountPence: original.contractorAmountPence, status: 'CANCELLED',
        });
        expect(await db.marketplaceBookingEvent.count({ where: { jobId: f.b.jobId, action: 'CANCELLED' } })).toBe(1);
    });

    it.each(['empty', 'offline', 'duplicate', 'mismatch', 'processing'])('preserves capacity and money on unresolved recovery: %s', async reason => {
        const f = await checkoutFixture();
        await loseCheckoutResponse(f);
        const session = [...f.sessionsById.values()][0];
        if (reason === 'empty') f.stripe.checkout.sessions.list.mockResolvedValue({ data: [], has_more: false });
        if (reason === 'offline') f.stripe.checkout.sessions.list.mockRejectedValue(Error('offline'));
        if (reason === 'duplicate') f.sessionsById.set('cs_test_duplicate', { ...session, id: 'cs_test_duplicate' });
        if (reason === 'mismatch') session.amount_total++;
        if (reason === 'processing') Object.assign(session, { status: 'complete', payment_status: 'unpaid', payment_intent: 'pi_processing' });
        await expect(f.bookings.act(outsider, f.b.jobId, 'CANCEL')).rejects.toThrow();
        expect(await db.serviceJob.findUnique({ where: { id: f.b.jobId } })).toMatchObject({ status: 'ACCEPTED' });
        expect(await db.servicePayment.findUnique({ where: { jobId: f.b.jobId } })).toMatchObject({ status: 'PENDING' });
        expect(await db.marketplaceBookingEvent.count({ where: { jobId: f.b.jobId, action: { in: ['CANCELLED', 'EXPIRED'] } } })).toBe(0);
        expect(f.stripe.checkout.sessions.expire).not.toHaveBeenCalled();
        expect(f.stripe.checkout.sessions.create).toHaveBeenCalledTimes(1);
    });

    it('does not overwrite a competing payment-state change during recovery', async () => {
        const f = await checkoutFixture();
        await loseCheckoutResponse(f);
        f.stripe.checkout.sessions.list.mockImplementationOnce(async () => {
            await db.servicePayment.update({ where: { jobId: f.b.jobId }, data: { status: 'FAILED' } });
            return { data: [...f.sessionsById.values()], has_more: false };
        });
        await expect(f.bookings.checkout(outsider, f.b.jobId)).rejects.toThrow('state changed');
        expect(await db.servicePayment.findUnique({ where: { jobId: f.b.jobId } })).toMatchObject({ status: 'FAILED', stripeCheckoutSessionId: null });
        expect(f.stripe.checkout.sessions.create).toHaveBeenCalledTimes(1);
    });

    it('reuses one existing payment and one idempotent sandbox session across concurrent checkout clicks', async () => {
        const f = await checkoutFixture();
        const result = await Promise.all([f.bookings.checkout(outsider, f.b.jobId), f.bookings.checkout(outsider, f.b.jobId)]);
        expect(result[0]).toEqual(result[1]); expect(result[0].testMode).toBe(true);
        expect(await db.servicePayment.count({ where: { jobId: f.b.jobId } })).toBe(1);
        expect(f.created.size).toBe(1);
        const p = await db.servicePayment.findUniqueOrThrow({ where: { jobId: f.b.jobId } });
        expect(p).toMatchObject({ grossPence: 5000, platformFeePence: 450, contractorPence: 4550, status: 'PENDING' });
        const job = await db.serviceJob.findUniqueOrThrow({ where: { id: f.b.jobId } });
        expect(f.sessionsById.get(p.stripeCheckoutSessionId!).expires_at).toBe(Math.floor(job.expiresAt.getTime() / 1000));
        expect((await f.bookings.get(outsider, f.b.jobId)).paymentAvailable).toBe(true);
        expect((await f.bookings.get(owner, f.b.jobId)).paymentAvailable).toBe(false);
        expect((await f.holds.availability(outsider, f.q.id, f.date)).windows[0].remaining).toBe(0);
    });

    it('blocks foreign/provider checkout and waits for provider confirmation before allowing payment', async () => {
        const f = await checkoutFixture('PROVIDER_CONFIRMED');
        await expect(f.bookings.checkout(owner, f.b.jobId)).rejects.toBeInstanceOf(NotFoundException);
        await expect(f.bookings.checkout('unknown', f.b.jobId)).rejects.toBeInstanceOf(NotFoundException);
        await expect(f.bookings.checkout(outsider, f.b.jobId)).rejects.toThrow('must confirm');
        expect(f.stripe.balance.retrieve).not.toHaveBeenCalled();
        await f.bookings.act(owner, f.b.jobId, 'CONFIRM');
        expect((await f.bookings.checkout(outsider, f.b.jobId)).testMode).toBe(true);
    });

    it.each(['live-key', 'live-balance', 'not-ready', 'disabled', 'deadline', 'tampered-price', 'expired-insurance'])('refuses unsafe checkout: %s', async reason => {
        const f = await checkoutFixture();
        let bookings = f.bookings;
        if (reason === 'live-key') f.payments.isStripeInTestMode.mockReturnValue(false);
        if (reason === 'live-balance') f.stripe.balance.retrieve.mockResolvedValue({ livemode: true });
        if (reason === 'not-ready') f.payments.refreshConnectAccountReadiness.mockResolvedValue({ ready: false });
        if (reason === 'disabled') bookings = new MarketplaceBookingsService(db, { get: (key: string) => key === 'TRADEXCHANGE_SANDBOX_CHECKOUT_ENABLED' ? 'false' : 'true' } as any, f.market, f.holds, f.payments as any, f.services);
        if (reason === 'deadline') await db.serviceJob.update({ where: { id: f.b.jobId }, data: { expiresAt: new Date(Date.now() + 5 * 60000) } });
        if (reason === 'tampered-price') await db.serviceJob.update({ where: { id: f.b.jobId }, data: { agreedAmountPence: 1 } });
        if (reason === 'expired-insurance') await db.contractorCapability.update({ where: { id: cap }, data: { verificationExpiresAt: new Date(Date.now() - 1000) } });
        await expect(bookings.checkout(outsider, f.b.jobId)).rejects.toThrow();
        expect(await db.servicePayment.count({ where: { jobId: f.b.jobId } })).toBe(0);
        expect(f.stripe.checkout.sessions.create).not.toHaveBeenCalled();
    });

    it('reconciles a valid paid checkout with the existing payment transition and never creates a second charge', async () => {
        const f = await checkoutFixture();
        await f.bookings.checkout(outsider, f.b.jobId);
        const p = await db.servicePayment.findUniqueOrThrow({ where: { jobId: f.b.jobId } });
        const session = f.sessionsById.get(p.stripeCheckoutSessionId!);
        Object.assign(session, { status: 'complete', payment_status: 'paid', payment_intent: 'pi_test_' + randomUUID() });
        const result = await f.bookings.checkout(outsider, f.b.jobId);
        expect(result.checkoutUrl).toContain('?paid=1');
        expect(f.created.size).toBe(1);
        expect((await db.servicePayment.findUniqueOrThrow({ where: { id: p.id } })).status).toBe('PAID');
        expect((await db.serviceJob.findUniqueOrThrow({ where: { id: f.b.jobId } })).status).toBe('PAID');
        expect((await f.holds.availability(outsider, f.q.id, f.date)).windows[0].remaining).toBe(0);
        await expect(f.bookings.checkout(outsider, f.b.jobId)).rejects.toThrow();
        expect(f.created.size).toBe(1);
    });

    it('rejects an open session with incorrect money before returning its checkout URL', async () => {
        const f = await checkoutFixture();
        await f.bookings.checkout(outsider, f.b.jobId);
        const p = await db.servicePayment.findUniqueOrThrow({ where: { jobId: f.b.jobId } });
        f.sessionsById.get(p.stripeCheckoutSessionId!).amount_total = 1;
        await expect(f.bookings.checkout(outsider, f.b.jobId)).rejects.toThrow('requires reconciliation');
        expect((await db.servicePayment.findUniqueOrThrow({ where: { id: p.id } })).status).toBe('PENDING');
        expect(f.created.size).toBe(1);
    });


    it.each(['checkout.session.expired', 'checkout.session.async_payment_failed'])('reconciles signed %s once under concurrent delivery and releases only the unpaid reservation', async type => {
        const f = await checkoutFixture();
        await f.bookings.checkout(outsider, f.b.jobId);
        const payment = await db.servicePayment.findUniqueOrThrow({ where: { jobId: f.b.jobId } });
        const session = f.sessionsById.get(payment.stripeCheckoutSessionId!);
        Object.assign(session, { status: type.endsWith('.expired') ? 'expired' : 'complete', payment_status: 'unpaid',
            payment_intent: type.endsWith('.expired') ? null : 'pi_failure_' + randomUUID() });
        (f.stripe as any).paymentIntents = { retrieve: async () => ({
            id: session.payment_intent, amount: payment.grossPence, currency: 'gbp', livemode: false,
            status: 'requires_payment_method', amount_received: 0, last_payment_error: { code: 'payment_failed' },
        }) };
        const beforeEvents = await db.marketplaceBookingEvent.count({ where: { jobId: f.b.jobId } });
        const beforeQuote = await db.marketplaceQuotationSnapshot.findUniqueOrThrow({ where: { id: f.q.id } });
        expect((await f.holds.availability(outsider, f.q.id, f.date)).windows[0].remaining).toBe(0);
        const secret = randomUUID(), key = ['sk', 'test', 'synthetic_signature_only'].join('_');
        const signer = new Stripe(key);
        const webhook = new PaymentsService(db, { get: (name: string) => name === 'STRIPE_SECRET_KEY' ? key : name === 'STRIPE_WEBHOOK_SECRET' ? secret : undefined } as any,
            {} as any, {} as any, {} as any, { get: () => f.bookings } as any);
        const payload = JSON.stringify({ id: 'evt_failure_' + randomUUID(), object: 'event', type, livemode: false, data: { object: session } });
        const signature = signer.webhooks.generateTestHeaderString({ payload, secret });
        await expect(webhook.handleWebhook(Buffer.from(payload + ' '), signature)).rejects.toThrow('signature');
        expect((await db.servicePayment.findUniqueOrThrow({ where: { id: payment.id } })).status).toBe('PENDING');
        await Promise.all([webhook.handleWebhook(Buffer.from(payload), signature), webhook.handleWebhook(Buffer.from(payload), signature)]);
        const first = await db.servicePayment.findUniqueOrThrow({ where: { id: payment.id } });
        await webhook.handleWebhook(Buffer.from(payload), signature);
        expect(await db.servicePayment.findUniqueOrThrow({ where: { id: payment.id } })).toEqual(first);
        expect(first).toMatchObject({ status: 'FAILED', grossPence: 5000, platformFeePence: 450, contractorPence: 4550,
            stripeCheckoutSessionId: payment.stripeCheckoutSessionId, paidAt: null });
        expect((await db.serviceJob.findUniqueOrThrow({ where: { id: f.b.jobId } }))).toMatchObject({
            status: 'EXPIRED', agreedAmountPence: 5000, platformFeePence: 450, contractorAmountPence: 4550,
        });
        expect(await db.marketplaceBookingEvent.count({ where: { jobId: f.b.jobId } })).toBe(beforeEvents + 1);
        expect(await db.marketplaceQuotationSnapshot.findUniqueOrThrow({ where: { id: f.q.id } })).toEqual(beforeQuote);
        expect((await f.holds.availability(outsider, f.q.id, f.date)).windows[0].remaining).toBe(1);
        await expect(f.bookings.checkout(outsider, f.b.jobId)).rejects.toThrow();
    });

    it.each(['processing', 'succeeded'])('retains actual PostgreSQL capacity when a failure event disagrees with a %s intent', async status => {
        const f = await checkoutFixture();
        await f.bookings.checkout(outsider, f.b.jobId);
        const payment = await db.servicePayment.findUniqueOrThrow({ where: { jobId: f.b.jobId } });
        const session = f.sessionsById.get(payment.stripeCheckoutSessionId!);
        Object.assign(session, { status: 'complete', payment_status: 'unpaid', payment_intent: 'pi_uncertain_' + randomUUID() });
        (f.stripe as any).paymentIntents = { retrieve: async () => ({ id: session.payment_intent, amount: 5000,
            currency: 'gbp', livemode: false, amount_received: status === 'succeeded' ? 5000 : 0, status }) };
        await expect(f.bookings.reconcileFailedCheckout('checkout.session.async_payment_failed', session)).rejects.toThrow('unresolved');
        expect((await db.servicePayment.findUniqueOrThrow({ where: { id: payment.id } })).status).toBe('PENDING');
        expect((await db.serviceJob.findUniqueOrThrow({ where: { id: f.b.jobId } })).status).toBe('ACCEPTED');
        expect((await f.holds.availability(outsider, f.q.id, f.date)).windows[0].remaining).toBe(0);
    });

    it('does not overwrite payment that wins the job lock during failure reconciliation', async () => {
        const f = await checkoutFixture();
        await f.bookings.checkout(outsider, f.b.jobId);
        const payment = await db.servicePayment.findUniqueOrThrow({ where: { jobId: f.b.jobId } });
        const session = f.sessionsById.get(payment.stripeCheckoutSessionId!);
        Object.assign(session, { status: 'expired', payment_status: 'unpaid', payment_intent: null });
        f.stripe.checkout.sessions.retrieve.mockImplementationOnce(async () => {
            await f.services.markPaid(f.b.jobId, payment.id, 'pi_race_' + randomUUID());
            return session;
        });
        expect(await f.bookings.reconcileFailedCheckout('checkout.session.expired', session)).toEqual({ outcome: 'UNCHANGED' });
        expect((await db.servicePayment.findUniqueOrThrow({ where: { id: payment.id } })).status).toBe('PAID');
        expect((await db.serviceJob.findUniqueOrThrow({ where: { id: f.b.jobId } })).status).toBe('PAID');
        expect(await db.marketplaceBookingEvent.count({ where: { jobId: f.b.jobId, action: 'EXPIRED' } })).toBe(0);
        expect((await f.holds.availability(outsider, f.q.id, f.date)).windows[0].remaining).toBe(0);
    });

    it('verifies a locally signed checkout webhook, rejects tampering and applies duplicate delivery only once', async () => {
        const f = await checkoutFixture();
        await f.bookings.checkout(outsider, f.b.jobId);
        const p = await db.servicePayment.findUniqueOrThrow({ where: { jobId: f.b.jobId } });
        const session = { ...f.sessionsById.get(p.stripeCheckoutSessionId!), status: 'complete', payment_status: 'paid', payment_intent: 'pi_signed_' + randomUUID() };
        const secret = randomUUID(), key = ['sk', 'test', 'synthetic_local_signature_only'].join('_');
        const stripe = new Stripe(key);
        const paymentService = new PaymentsService(db, { get: (name: string) => name === 'STRIPE_SECRET_KEY' ? key : name === 'STRIPE_WEBHOOK_SECRET' ? secret : undefined } as any,
            {} as any, {} as any, {} as any, { get: () => f.services } as any);
        const payload = JSON.stringify({ id: 'evt_synthetic_' + randomUUID(), object: 'event', type: 'checkout.session.completed', livemode: false, data: { object: session } });
        const signature = stripe.webhooks.generateTestHeaderString({ payload, secret });
        await expect(paymentService.handleWebhook(Buffer.from(payload.replace('"amount_total":5000', '"amount_total":1')), signature)).rejects.toThrow('signature');
        expect((await db.servicePayment.findUniqueOrThrow({ where: { id: p.id } })).status).toBe('PENDING');
        await paymentService.handleWebhook(Buffer.from(payload), signature);
        const first = await db.servicePayment.findUniqueOrThrow({ where: { id: p.id } });
        await paymentService.handleWebhook(Buffer.from(payload), signature);
        const second = await db.servicePayment.findUniqueOrThrow({ where: { id: p.id } });
        expect(second).toMatchObject({ status: 'PAID', stripePaymentIntentId: session.payment_intent, paidAt: first.paidAt, updatedAt: first.updatedAt });
        expect((await db.serviceJob.findUniqueOrThrow({ where: { id: f.b.jobId } })).status).toBe('PAID');
        expect(await db.servicePayment.count({ where: { jobId: f.b.jobId } })).toBe(1);
    });

    (process.env.TRADE_STORAGE_NETWORK_TEST === '1' ? it : it.skip).each(['delivery', 'collection', 'recovery', 'inspection'] as const)(
        'uploads real private completion evidence through authenticated local HTTP for %s', async category => {
        const prepared = await reservationFixture(1, 'INSTANT');
        if (category === 'collection' || category === 'recovery') {
            const revision = await service.save(owner, cap, category, { expectedRevision: 0, configuration: prepared.config });
            await prepared.market.publish(owner, revision.id, 'PUBLISH');
            const quote = prepared.quote;
            prepared.quote = () => quote(outsider, revision.id);
        } else if (category === 'inspection') {
            const transport = await db.contractorCapability.findUniqueOrThrow({ where: { id: cap } });
            const inspection = await db.contractorCapability.create({ data: { contractorId: transport.contractorId,
                serviceType: 'INSPECTION', status: 'APPROVED', verificationStatus: 'VERIFIED', verificationExpiresAt: transport.verificationExpiresAt } });
            const config = structuredClone(prepared.config);
            const pricing = { ...config.pricing!, model: { kind: 'FIXED' as const, pricePence: 20000 }, billableLegs: [] };
            config.pricing = null; config.destinationCoverage = null;
            config.inspectionPackages = [{ id: 'basic', name: 'Synthetic inspection', description: 'QA only',
                includedChecks: ['Brakes'], durationMinutes: 60, vehicleTypes: ['CAR'], pricing }];
            const revision = await service.save(owner, inspection.id, 'inspection', { expectedRevision: 0, configuration: config });
            await prepared.market.publish(owner, revision.id, 'PUBLISH');
            jest.spyOn((prepared.market as any).routing, 'verifyAddress').mockResolvedValue({ attribution: 'Synthetic address verification' });
            prepared.quote = () => prepared.market.quote(outsider, revision.id, {
                collectionPostcode: 'B19 1ES', vehicleType: 'CAR', packageId: 'basic', collectionAddress: '10 Synthetic Road B19 1ES' });
            prepared.request.acceptedGrossPence = 20000;
        }
        const f = await checkoutFixture('INSTANT', prepared);
        await f.bookings.checkout(outsider, f.b.jobId);
        const payment = await db.servicePayment.findUniqueOrThrow({ where: { jobId: f.b.jobId } });
        await f.services.markPaid(f.b.jobId, payment.id, 'pi_synthetic_storage_' + randomUUID());
        const job = await db.serviceJob.findUniqueOrThrow({ where: { id: f.b.jobId } });
        await f.services.startJob(job.contractorId!, job.id);
        const { verifyPrivateCompletionStorage } = await import('./marketplace-private-storage.network-fixture');
        await verifyPrivateCompletionStorage(db, { ...f, category }, owner, outsider);
    }, 120000);

    it('saves a 3% customer total separately from supplier commission and blocks legacy settlement after rollback', async () => {
        const f=await reservationFixture(1,'INSTANT');
        const config=(f.market as any).config;
        const prior=config.get.bind(config);
        let enabled=true;
        config.get=(key:string)=>key==='TRADEXCHANGE_CUSTOMER_CHARGE_PREVIEW_ENABLED' && enabled ? 'true' : prior(key);
        const quote=await f.quote();
        expect(quote.price).toMatchObject({supplierPricePence:5000,customerServiceChargePence:150,grossPence:5150,
            platformFeePence:450,contractorPence:4550,customerChargePolicy:'CUSTOMER_SERVICE_3_V1'});
        expect(quote.reservationAvailable).toBe(false);
        const saved=await db.marketplaceQuotationSnapshot.findUniqueOrThrow({where:{id:quote.id}});
        expect((saved.snapshot as any).price).toEqual(quote.price);
        enabled=false;
        await expect(f.holds.reserve(outsider,quote.id,{...f.request,acceptedGrossPence:5150})).rejects.toThrow('estimates only');
        expect((await f.quote()).price.grossPence).toBe(5000);
    });

    it.each(['bank dispute','successive refunds','refund then bank dispute'])('requires separate owner consent for proportional customer charges and keeps receipts private (%s)', async scenario => {
        const {ProviderFeePolicyService}=await import('./provider-fee-policy.service');
        const f=await reservationFixture(1,'INSTANT');
        const config=(f.market as any).config, prior=config.get.bind(config);
        const flags:Record<string,string>={
            NODE_ENV:'test', DATABASE_URL:process.env.DATABASE_URL!, STRIPE_SECRET_KEY:'sk_test_synthetic',
            TRADEXCHANGE_PROVIDER_FEE_ACCEPTANCE_ENABLED:'true', TRADEXCHANGE_PROVIDER_FEE_POLICY_SNAPSHOTS_ENABLED:'true',
            TRADEXCHANGE_PROVIDER_FEE_SANDBOX_ENABLED:'true', TRADEXCHANGE_SANDBOX_CHECKOUT_ENABLED:'true',
            TRADEXCHANGE_DIRECT_BOOKINGS_ENABLED:'true', TRADEXCHANGE_MARKETPLACE_ENABLED:'true',
            TRADEXCHANGE_PROCESSING_FEE_SOURCE:'STANDARD_CARD_BALANCE_TRANSACTION',
        };
        config.get=(key:string)=>flags[key] ?? prior(key);
        const consent=new ProviderFeePolicyService(db,config);
        const accept=(p:{version:string;sha256:string})=>consent.accept(owner,{
            expectedActorId:owner,version:p.version,sha256:p.sha256,channel:'WEB',accepted:true,
        });
        const old=await consent.status(owner),oldReceipt=await accept(old);
        flags.TRADEXCHANGE_CUSTOMER_CHARGE_PREVIEW_ENABLED='true';
        const next=await consent.status(owner);
        expect(next.acceptance).toBeNull();
        expect(next.text).toContain('full refund returns the entire service charge');
        await expect(accept(old)).rejects.toThrow('changed');
        await expect(f.quote()).rejects.toThrow('must accept');
        const receipt=await accept(next);
        expect(receipt.id).not.toBe(oldReceipt.id);
        expect((await accept(next)).id).toBe(receipt.id);
        const quote=await f.quote();
        expect(quote.reservationAvailable).toBe(false);
        expect(JSON.stringify(quote)).not.toContain(receipt.id);
        const stored=await db.marketplaceQuotationSnapshot.findUniqueOrThrow({where:{id:quote.id}});
        expect(stored.details).toMatchObject({customerChargeConsent:{acceptanceId:receipt.id,
            documentSha256:next.sha256,allocationVersion:'CUSTOMER_SERVICE_3_V1'}});
        flags.TRADEXCHANGE_CUSTOMER_CHARGE_BOOKING_TEST='true';
        const ready=await f.quote();
        expect(ready.reservationAvailable).toBe(true);
        await expect(f.holds.reserve(outsider,ready.id,f.request)).rejects.toThrow();
        const hold=await f.holds.reserve(outsider,ready.id,{...f.request,acceptedGrossPence:5150});
        const bookings=new MarketplaceBookingsService(db,config,f.market,f.holds,{isStripeInTestMode:()=>true} as any,{} as any);
        const input={...vehicleBooking,acceptedGrossPence:5150};
        const booking=await bookings.create(outsider,hold.id,input);
        expect(booking).toMatchObject({grossPence:5150,supplierPricePence:5000,customerServiceChargePence:150,
            providerPence:4550,platformFeePence:450,paymentAvailable:false});
        expect((await bookings.create(outsider,hold.id,input)).jobId).toBe(booking.jobId);
        await expect(bookings.checkout(outsider,booking.jobId)).rejects.toThrow('checkout is disabled');
        flags.TRADEXCHANGE_CUSTOMER_CHARGE_PREVIEW_ENABLED='false';
        await expect(bookings.checkout(outsider,booking.jobId)).rejects.toThrow('checkout is disabled');
        expect(await db.servicePayment.count({where:{jobId:booking.jobId}})).toBe(0);
        expect((await consent.status(owner)).acceptance?.id).toBe(oldReceipt.id);
        flags.TRADEXCHANGE_CUSTOMER_CHARGE_PREVIEW_ENABLED='true';
        flags.TRADEXCHANGE_CUSTOMER_CHARGE_CHECKOUT_TEST='true';
        flags.FRONTEND_URL='https://stage.invalid';
        // Prove the database rejects forged payment bindings even if an application check is bypassed.
        for(const [testMode,supplierAmount] of [[false,4550],[true,4500]] as const) {
            await expect(db.$transaction(async tx=>{
                const p=await tx.servicePayment.create({data:{jobId:booking.jobId,customerId:outsider,
                    contractorId:(await tx.serviceJob.findUniqueOrThrow({where:{id:booking.jobId}})).contractorId!,grossPence:5150,platformFeeRate:new Prisma.Decimal('0.09'),
                    platformFeePence:450,contractorPence:supplierAmount,status:'PENDING'}});
                await tx.$executeRaw(Prisma.sql`INSERT INTO service_payment_fee_policies
                    ("paymentId","quotationId","acceptanceId","allocationVersion","testMode","approvedFeeSource")
                    VALUES (${p.id},${ready.id},${receipt.id},'CUSTOMER_SERVICE_3_V1',${testMode},'STANDARD_CARD_BALANCE_TRANSACTION')`);
            })).rejects.toThrow('Invalid sandbox customer charge binding');
        }
        const checkout=await checkoutServices(f);
        (checkout.bookings as any).config=config;
        (checkout.services as any).config=config;
        checkout.stripe.balance.retrieve.mockResolvedValueOnce({livemode:true});
        await expect(checkout.bookings.checkout(outsider,booking.jobId)).rejects.toThrow('Live marketplace');
        expect(await db.servicePayment.count({where:{jobId:booking.jobId}})).toBe(0);
        await checkout.bookings.checkout(outsider,booking.jobId);
        const payment=await db.servicePayment.findUniqueOrThrow({where:{jobId:booking.jobId},include:{feePolicy:true}});
        expect(payment).toMatchObject({grossPence:5150,platformFeePence:450,contractorPence:4550,
            feePolicy:{allocationVersion:'CUSTOMER_SERVICE_3_V1',testMode:true,acceptanceId:receipt.id,quotationId:ready.id}});
        expect(checkout.stripe.checkout.sessions.create.mock.calls[0][0].line_items.map((x:any)=>x.price_data.unit_amount)).toEqual([5000,150]);
        await checkout.bookings.checkout(outsider,booking.jobId);
        expect(checkout.created.size).toBe(1);
        await expect(db.servicePayment.update({where:{id:payment.id},data:{contractorPence:4400}})).rejects.toThrow();
        flags.TRADEXCHANGE_CUSTOMER_CHARGE_CHECKOUT_TEST='false';
        await expect(checkout.bookings.checkout(outsider,booking.jobId)).rejects.toThrow('checkout is disabled');
        flags.TRADEXCHANGE_CUSTOMER_CHARGE_CHECKOUT_TEST='true';
        const {services,sessionsById}=checkout, stripe:any=checkout.stripe, jobId=booking.jobId;
        const session = sessionsById.get(payment.stripeCheckoutSessionId!);
        const pi='pi_'+randomUUID(), chargeId='ch_'+randomUUID(), txn='txn_'+randomUUID();
        Object.assign(session,{status:'complete',payment_status:'paid',payment_intent:pi});
        const balance={id:txn,object:'balance_transaction',source:chargeId,type:'charge',currency:'gbp',amount:5150,
            exchange_rate:null,status:'available',fee:100,net:5050,fee_details:[{type:'stripe_fee',application:null,amount:100,currency:'gbp'}]};
        const charge={id:chargeId,object:'charge',payment_intent:pi,currency:'gbp',livemode:false,amount:5150,
            amount_captured:5150,paid:true,captured:true,status:'succeeded',payment_method_details:{type:'card'},
            balance_transaction:balance,amount_refunded:0,refunded:false,disputed:false};
        const empty={object:'list',has_more:false,data:[]};
        stripe.paymentIntents={retrieve:async()=>({id:pi,object:'payment_intent',currency:'gbp',livemode:false,
            status:'succeeded',amount:5150,amount_received:5150,amount_capturable:0,latest_charge:charge})};
        stripe.charges={retrieve:async()=>({...charge,balance_transaction:txn})};
        stripe.refunds={list:async()=>empty}; stripe.disputes={list:async()=>empty};
        const sent:any[]=[];
        stripe.transfers={list:async()=>({...empty,data:sent}),create:jest.fn(async (args:any)=>{
            sent.push({...args,id:'tr_'+randomUUID(),object:'transfer',livemode:false,reversals:empty,amount_reversed:0,reversed:false});
            throw Error('Synthetic lost transfer response');
        })};
        await services.markPaid(jobId,payment.id,pi);
        expect(await db.servicePaymentFeeEvidence.findUnique({where:{paymentId:payment.id}})).toMatchObject({processingFeePence:100});
        await services.startJob(payment.contractorId,jobId);
        const evidenceId=randomUUID();
        await db.$executeRaw(Prisma.sql`INSERT INTO service_case_entries (id, scope, "entityId", "submittedById", kind, note, "storagePath")
            VALUES (${evidenceId},'COMPLETION',${jobId},${owner},'PHOTO','Synthetic proof',${'completion/'+jobId+'/synthetic.jpg'})`);
        const code=await issueCompletionCode(db,outsider,jobId);
        await services.completeJob(payment.contractorId,jobId,{completionCode:code.code,
            completionSummary:'Synthetic handover completed for QA only.',completionEvidenceIds:[evidenceId]},owner);
        flags.TRADEXCHANGE_PROVIDER_FEE_SANDBOX_ENABLED='false';
        await expect(services.confirmCompletion(outsider,jobId)).rejects.toThrow('awaiting verification');
        flags.TRADEXCHANGE_PROVIDER_FEE_SANDBOX_ENABLED='true';
        await expect(services.confirmCompletion(outsider,jobId)).rejects.toThrow();
        flags.TRADEXCHANGE_CUSTOMER_CHARGE_RELEASE_TEST='true';
        expect(await services.supplierStatement(owner,payment.contractorId,jobId)).toMatchObject({
            status:'VERIFIED',rows:[5150,-150,-450,4550,0,4550].map(pence=>({pence}))});
        stripe.balance.retrieve.mockResolvedValueOnce({livemode:true});
        await expect(services.confirmCompletion(outsider,jobId)).rejects.toThrow();
        charge.disputed=true;
        await expect(services.confirmCompletion(outsider,jobId)).rejects.toThrow();
        expect(sent).toHaveLength(0);
        charge.disputed=false;
        await expect(services.confirmCompletion(outsider,jobId)).rejects.toThrow('Synthetic lost transfer response');
        expect(sent[0]).toMatchObject({amount:4550,source_transaction:chargeId});
        sent[0].amount=4450;
        await expect(services.confirmCompletion(outsider,jobId)).rejects.toThrow();
        sent[0].amount=4550;
        expect(await services.confirmCompletion(outsider,jobId)).toMatchObject({transferredPence:4550,testMode:true});
        expect(stripe.transfers.create).toHaveBeenCalledTimes(1);
        expect(await services.supplierStatement(outsider,payment.contractorId,jobId)).toBeUndefined();
        expect(await services.supplierStatement(owner,payment.contractorId,jobId)).toMatchObject({
            status:'VERIFIED',rows:[5150,-150,-450,4550,-4550,0].map(pence=>({pence}))});
        const detail=()=>services.getJob({userId:outsider,role:'DEALER' as any},jobId);
        expect(await services.adminPaymentDisplay(jobId,'2000')).toMatchObject({
            status:'CUSTOMER_CHARGE_REVIEW',refundableServicePence:5000,wholeFeeOnRefund:true,
            refundRows:[2000,60,2060,180,1820,2730,1820].map(pence=>({pence})),
            platformRows:[150,450,-100,500].map(pence=>({pence})),
        });
        expect(await services.adminPaymentDisplay(jobId,'5000')).toMatchObject({
            refundRows:[5000,150,5150,450,4550,0,4550].map(pence=>({pence})),
        });
        expect(await services.adminPaymentDisplay(jobId,'5001')).toMatchObject({status:'REVIEW_REQUIRED'});
        await expect(services.adminPaymentDisplay(jobId,'-1')).rejects.toThrow();
        const releasedDetail = await detail();
        expect(releasedDetail.requiresCustomerConfirmation).toBe(true);
        expect(releasedDetail.payment).not.toHaveProperty('feePolicy');
        for (const key of ['stripeTransferId','settlementTransferId','stripeCheckoutSessionId','stripePaymentIntentId'])
            expect(releasedDetail.payment).not.toHaveProperty(key);
        expect(releasedDetail.payment.customerPricing).toEqual({supplierPricePence:5000,customerServiceChargePence:150});
        expect(JSON.stringify(await detail())).not.toContain('customerChargeConsent');
        const statement=()=>services.supplierStatement(owner,payment.contractorId,jobId);
        if (scenario!=='bank dispute') {
            flags.TRADEXCHANGE_CUSTOMER_CHARGE_REFUND_TEST='true';
            const admin=await db.user.create({data:{email:randomUUID()+'@invalid.example',passwordHash:'synthetic',role:'ADMIN'}});
            await db.serviceJob.update({where:{id:jobId},data:{status:'DISPUTED'}});
            const transfer=sent[0], refunds:any[]=[], credits=new Map<string,any>();
            transfer.reversals={...empty,data:[]};
            stripe.balanceTransactions={retrieve:async(id:string)=>credits.get(id)};
            stripe.transfers.createReversal=jest.fn(async(id:string,{amount,metadata}:any)=>{
                const credit='txn_'+randomUUID();
                credits.set(credit,{object:'balance_transaction',id:credit,source:id,type:'transfer_refund',
                    reporting_category:'transfer_reversal',status:'available',currency:'gbp',amount,net:amount,fee:0,fee_details:[]});
                transfer.reversals.data.unshift({object:'transfer_reversal',id:'trr_'+randomUUID(),transfer:id,
                    currency:'gbp',amount,balance_transaction:credit,source_refund:null,metadata});
                transfer.amount_reversed+=amount;
                transfer.reversed=transfer.amount_reversed===transfer.amount;
                await services.reconcileSettlementEvent('transfer.reversed',{id,metadata:transfer.metadata});
            });
            stripe.refunds={list:async()=>({...empty,data:refunds}),create:jest.fn(async({amount,metadata}:any)=>{
                const id='re_'+randomUUID();
                refunds.unshift({object:'refund',id,amount,metadata,currency:'gbp',charge:chargeId,payment_intent:pi,status:'succeeded',
                    balance_transaction:{object:'balance_transaction',id:'txn_'+randomUUID(),source:id,type:'refund',
                        currency:'gbp',status:'available',amount:-amount,net:-amount,fee:0,fee_details:[]}});
                charge.amount_refunded+=amount;
                charge.refunded=charge.amount_refunded===charge.amount;
                if (refunds.length===2) throw Error('Synthetic lost second refund response');
            })};
            const calculate=async(amount?:string)=>await services.adminPaymentDisplay(jobId,amount) as any;
            const approve=(reference:string,confirm='SANDBOX_REFUND')=>services.refundCustomerChargeSandbox(jobId,admin.id,
                {reference,confirm,approveTransferPence:0});
            const first=await calculate('2000');
            expect(await approve(first.executionReference)).toMatchObject({customerRefundPence:2060});
            const position=await calculate();
            expect(position.recovery.remainingPence).toBe(-100);
            await services.recordSupplierReceipt(jobId,admin.id,{amountPence:100,reference:'BANK-'+randomUUID(),reviewId:position.recovery.reviewId});
            const second=await calculate('1000');
            expect(second.refundableServicePence).toBe(3000);
            expect(second.refundRows.map((r:any)=>r.pence)).toEqual([2060,1000,30,1030,3090,90,910,1820]);
            await expect(approve(first.executionReference)).rejects.toThrow();
            await expect(approve(second.executionReference)).rejects.toThrow('resume');
            expect((await detail() as any).refundReviewPending).toBe(true);
            expect((await services.pendingRefundCases()).items.some(r=>r.jobId===jobId)).toBe(true);
            flags.TRADEXCHANGE_CUSTOMER_CHARGE_REFUND_TEST='false';
            expect(await approve(second.executionReference,'RECONCILE_EXISTING')).toMatchObject({customerRefundPence:1030});
            flags.TRADEXCHANGE_CUSTOMER_CHARGE_REFUND_TEST='true';
            expect((await calculate('2001')).status).toBe('REVIEW_REQUIRED');
            if (scenario==='refund then bank dispute') {
                const priorApproval=(await calculate('2000')).executionReference;
                const disputeId='dp_'+randomUUID();
                const move=(amount:number,fee:number)=>({object:'balance_transaction',id:'txn_'+randomUUID(),
                    source:disputeId,currency:'gbp',status:'available',type:'adjustment',
                    reporting_category:amount<0?'dispute':'dispute_reversal',amount,fee,net:amount-fee,
                    fee_details:fee?[{type:'stripe_fee',currency:'gbp',amount:fee}]:[]});
                const bank={object:'dispute',id:disputeId,charge:chargeId,payment_intent:pi,livemode:false,
                    currency:'gbp',status:'under_review',amount:2060,balance_transactions:[move(-2060,1500)]};
                charge.disputed=true;
                stripe.disputes={list:async()=>({...empty,data:[bank]}),retrieve:async()=>bank};
                const notify=()=>services.reconcileSettlementEvent('charge.dispute.closed',{id:disputeId});
                await notify();
                expect((await calculate()).status).toBe('REVIEW_REQUIRED');
                bank.status='won';
                bank.balance_transactions.push(move(2060,0));
                await notify();
                expect(await calculate()).toMatchObject({bankOutcome:'won',refundableServicePence:0,
                    executionReference:null,recovery:{remainingPence:-1500}});
                expect((await calculate('1')).status).toBe('REVIEW_REQUIRED');
                await expect(approve(priorApproval)).rejects.toThrow();
                bank.balance_transactions[1].status='pending';
                expect(await statement()).toEqual({status:'REVIEW'});
                bank.status='lost';
                bank.balance_transactions=[move(-2060,1500),move(100,0)];
                await notify();
                expect((await calculate()).status).toBe('REVIEW_REQUIRED');
                bank.balance_transactions.pop();
                const loss=await calculate();
                expect(loss).toMatchObject({bankOutcome:'lost',refundableServicePence:0,recovery:{remainingPence:-3320}});
                expect(loss.supplierRows).toContainEqual({label:'Additional commission credit on bank loss',pence:180});
                expect(loss.platformRows).toContainEqual({label:'Commission retained',pence:0});
                expect((await detail() as any).customerRefundRows).toContainEqual({label:'Remaining payment',pence:0});
                await services.recordSupplierReceipt(jobId,admin.id,{amountPence:3320,reference:'BANK-'+randomUUID(),reviewId:loss.recovery.reviewId});
                expect((await calculate()).recovery.remainingPence).toBe(0);
                expect(stripe.refunds.create).toHaveBeenCalledTimes(2);
                expect(stripe.transfers.createReversal).toHaveBeenCalledTimes(2);
                expect(stripe.transfers.create).toHaveBeenCalledTimes(1);
                return;
            }
            const final=await calculate('2000');
            expect(await approve(final.executionReference)).toMatchObject({customerRefundPence:2060});
            expect(await calculate()).toMatchObject({refundableServicePence:0,recovery:{remainingPence:0}});
            expect((await detail() as any).customerRefundRows).toContainEqual({label:'Total refunded',pence:5150});
            expect(await statement()).toMatchObject({status:'VERIFIED'});
            expect(stripe.refunds.create).toHaveBeenCalledTimes(3);
            expect(stripe.transfers.createReversal).toHaveBeenCalledTimes(3);
            expect(stripe.transfers.create).toHaveBeenCalledTimes(1);
            expect(transfer.amount_reversed).toBe(4550);
            await services.reconcileSettlementEvent('transfer.reversed',{id:transfer.id,metadata:transfer.metadata});
            stripe.refunds.retrieve=async(id:string)=>({...refunds.find(r=>r.id===id),status:'failed'});
            await services.reconcileSettlementEvent('refund.updated',refunds[2]);
            expect(await db.servicePayment.findUniqueOrThrow({where:{id:payment.id}})).toMatchObject({
                stripeRefundStatus:'failed',refundAmountPence:5150,stripeRefundId:refunds[0].id,
            });
            expect(await statement()).toEqual({status:'REVIEW'});
            return;
        }
        charge.amount_refunded=103;
        expect(await statement()).toEqual({status:'REVIEW'});
        charge.amount_refunded=0;
        charge.disputed=true;
        const id='dp_'+randomUUID();
        const movement=(amount:number,fee:number)=>({object:'balance_transaction',id:'txn_'+randomUUID(),source:id,
            currency:'gbp',status:'available',type:'adjustment',reporting_category:amount<0?'dispute':'dispute_reversal',
            amount,fee,net:amount-fee,fee_details:fee?[{type:'stripe_fee',currency:'gbp',amount:fee}]:[]});
        const dispute={object:'dispute',id,charge:chargeId,payment_intent:pi,livemode:false,currency:'gbp',
            status:'lost',amount:5150,balance_transactions:[movement(-5150,1500)]};
        stripe.disputes.list=async()=>({...empty,data:[dispute]});
        expect(await statement()).toEqual({status:'REVIEW'});
        await db.serviceJob.update({where:{id:jobId},data:{status:'DISPUTED'}});
        const setStatus=(status:string)=>db.servicePayment.update({where:{id:payment.id},
            data:{externalDisputeId:id,externalDisputeStatus:status}});
        await setStatus('lost');
        expect(await services.adminPaymentDisplay(jobId,'2000')).toMatchObject({status:'REVIEW_REQUIRED'});
        expect((await detail()).payment.customerPricing).toBeNull();
        expect(await statement()).toMatchObject({status:'VERIFIED',
            rows:[5000,-5000,-450,450,-1500,-1500,-4550,-6050].map(pence=>({pence}))});
        expect(await services.adminPaymentDisplay(jobId)).toMatchObject({
            platformRows:[0,0,-100,-100,-6050,-6150].map(pence=>({pence})),
        });
        // A reversal reduces the shortfall only once, after local and Stripe evidence agree.
        const reversalId='trr_'+randomUUID(), creditId='txn_'+randomUUID();
        const reversal={object:'transfer_reversal',id:reversalId,transfer:sent[0].id,currency:'gbp',
            amount:2000,balance_transaction:creditId,source_refund:null};
        const credit={object:'balance_transaction',id:creditId,source:sent[0].id,type:'transfer_refund',reporting_category:'transfer_reversal',
            status:'available',currency:'gbp',amount:2000,net:2000,fee:0,fee_details:[]};
        stripe.balanceTransactions={retrieve:async (key:string)=>key===creditId?credit:null};
        Object.assign(sent[0],{amount_reversed:2000,reversals:{...empty,data:[reversal]}});
        expect(await statement()).toEqual({status:'REVIEW'});
        const record=(stripeReversalId:string|null)=>db.servicePayment.update({where:{id:payment.id},data:{stripeReversalId}});
        const otherReversal='trr_'+randomUUID();
        await record(otherReversal);
        expect(await statement()).toEqual({status:'REVIEW'});
        // Exercise the signed webhook entry point. Event amounts and reversal IDs are untrusted.
        const secret=randomUUID(), signer=new Stripe(flags.STRIPE_SECRET_KEY);
        const webhook=new PaymentsService(db,{get:(key:string)=>key==='STRIPE_WEBHOOK_SECRET'?secret:flags[key]} as any,
            {} as any,{} as any,{} as any,{get:(token:unknown)=>token===ServicesService?services:{handleStripeEvent:async()=>undefined}} as any);
        stripe.transfers.retrieve=async()=>sent[0];
        stripe.disputes.retrieve=async()=>dispute;
        const deliver=(type:string,object:any)=>{
            const payload=JSON.stringify({id:'evt_'+randomUUID(),object:'event',type,livemode:false,data:{object}});
            const signature=signer.webhooks.generateTestHeaderString({payload,secret});
            return (tamper=false)=>webhook.handleWebhook(Buffer.from(payload+(tamper?' ':'')),signature);
        };
        const reversed=deliver('transfer.reversed',{id:sent[0].id,metadata:sent[0].metadata,amount_reversed:1});
        const closed=deliver('charge.dispute.closed',{id:dispute.id});
        const recordedReversal=async()=>(await db.servicePayment.findUniqueOrThrow({where:{id:payment.id}})).stripeReversalId;
        await reversed();
        expect(await recordedReversal()).toBe(otherReversal); // Never overwrite an existing reference.
        await record(null);
        await expect(reversed(true)).rejects.toThrow('signature');
        expect(await recordedReversal()).toBeNull();
        credit.status='pending';
        await reversed();
        expect(await recordedReversal()).toBeNull();
        credit.status='available';
        await services.reconcileSandboxDisputeReversals();
        expect(await recordedReversal()).toBe(reversalId);
        await record(null);
        await Promise.all([reversed(),reversed()]);
        expect(await recordedReversal()).toBe(reversalId);
        await record(null);
        dispute.status='under_review';
        await setStatus(dispute.status);
        await reversed();
        expect(await recordedReversal()).toBeNull();
        dispute.status='lost';
        await closed();
        expect(await recordedReversal()).toBe(reversalId);
        await closed();
        expect(await recordedReversal()).toBe(reversalId);
        expect(await statement()).toMatchObject({status:'VERIFIED',rows:[
            ...[5000,-5000,-450,450,-1500,-1500,-4550].map(pence=>({pence})),
            {label:'Verified transfer reversal',pence:2000},{label:'Supplier shortfall for review',pence:-4050}]});
        for(const change of [{status:'pending'},{source:reversalId},{source:'tr_other'},{reporting_category:'transfer'},{currency:'usd'},{amount:2001},
            {net:1999},{fee:1},{type:'charge'},{id:txn}]) {
            const original={...credit};
            Object.assign(credit,change);
            expect(await statement()).toEqual({status:'REVIEW'});
            Object.assign(credit,original);
        }
        sent[0].reversals.has_more=true;
        expect(await statement()).toEqual({status:'REVIEW'});
        sent[0].reversals.has_more=false;
        sent[0].reversals.data.push({...reversal,id:'trr_'+randomUUID(),amount:100});
        sent[0].amount_reversed=2100;
        expect(await statement()).toEqual({status:'REVIEW'});
        sent[0].reversals.data.pop();
        Object.assign(sent[0],{amount_reversed:4550,reversed:true});
        reversal.amount=credit.amount=credit.net=4550;
        expect(await statement()).toMatchObject({status:'VERIFIED',
            rows:[5000,-5000,-450,450,-1500,-1500,-4550,4550,-1500].map(pence=>({pence}))});
        stripe.balanceTransactions.retrieve=async()=>{await record(null);return credit;};
        expect(await statement()).toEqual({status:'REVIEW'});
        Object.assign(sent[0],{amount_reversed:0,reversed:false,reversals:empty});
        dispute.balance_transactions.push(movement(1000,0));
        expect(await statement()).toEqual({status:'REVIEW'});
        dispute.balance_transactions.pop();
        dispute.status='won';
        await setStatus('won');
        dispute.balance_transactions.push(movement(5150,0));
        expect(await statement()).toMatchObject({status:'VERIFIED',
            rows:[5000,0,-450,0,-1500,3050,-4550,-1500].map(pence=>({pence}))});
        dispute.balance_transactions[1]=movement(5150,-600);
        expect(await statement()).toMatchObject({status:'VERIFIED',
            rows:[5000,0,-450,0,-900,3650,-4550,-900].map(pence=>({pence}))});
        expect(await services.adminPaymentDisplay(jobId)).toMatchObject({
            platformRows:[150,450,-100,500,-900,-400].map(pence=>({pence})),
        });
        // An existing transfer credit can cover a retained fee. Never collect it twice.
        stripe.balanceTransactions.retrieve=async (key:string)=>key===creditId?credit:null;
        Object.assign(sent[0],{amount_reversed:900,reversals:{...empty,data:[reversal]}});
        reversal.amount=credit.amount=credit.net=900;
        credit.status='pending';
        await reversed();
        expect(await recordedReversal()).toBeNull();
        credit.status='available';
        await services.reconcileSandboxDisputeReversals();
        await reversed();
        expect(await recordedReversal()).toBe(reversalId);
        expect(await statement()).toMatchObject({status:'VERIFIED',
            rows:[5000,0,-450,0,-900,3650,-4550,900,0].map(pence=>({pence}))});
        expect(await services.adminPaymentDisplay(jobId)).toMatchObject({
            platformRows:[150,450,-100,500,0,500].map(pence=>({pence})),
        });
        dispute.balance_transactions[1]=movement(5150,-1500);
        expect(await statement()).toEqual({status:'REVIEW'});
        await record(null);
        await reversed();
        expect(await recordedReversal()).toBeNull();
        Object.assign(sent[0],{amount_reversed:0,reversals:empty});
        expect(await statement()).toMatchObject({status:'VERIFIED',
            rows:[5000,0,-450,0,0,4550,-4550,0].map(pence=>({pence}))});
        // External receipts are private administrator records. Only their net
        // amount reaches the supplier. A later credit can create excess recovery.
        dispute.balance_transactions[1]=movement(5150,-600);
        const officer=await db.user.create({data:{email:randomUUID()+'@invalid.example',passwordHash:'synthetic',role:'ADMIN'}});
        const receiptPosition=async()=>(await services.adminPaymentDisplay(jobId) as any).recovery;
        const saveReceipt=(body:unknown)=>services.recordSupplierReceipt(jobId,officer.id,body);
        const initial=await receiptPosition();
        const entry={reference:'BANK-'+randomUUID().toUpperCase(),amountPence:600,reviewId:initial.reviewId};
        await expect(services.recordSupplierReceipt(jobId,outsider,entry)).rejects.toThrow();
        await expect(saveReceipt({...entry,amountPence:901})).rejects.toThrow();
        const savedReceipt=await saveReceipt(entry);
        expect(await saveReceipt(entry)).toEqual(savedReceipt);
        await expect(saveReceipt({...entry,reference:'SECOND-'+randomUUID(),amountPence:100})).rejects.toThrow();
        expect(await receiptPosition()).toMatchObject({remainingPence:-300,receipts:[{id:savedReceipt.id}]});
        expect(JSON.stringify(await statement())).not.toContain(entry.reference);
        expect(await statement()).toMatchObject({status:'VERIFIED',
            rows:[5000,0,-450,0,-900,3650,-4550,600,-300].map(pence=>({pence}))});
        dispute.balance_transactions[1]=movement(5150,-1500);
        expect(await receiptPosition()).toMatchObject({remainingPence:600});
        expect(JSON.stringify(await statement())).toContain('Excess recovery for review');
        dispute.status='under_review';
        await setStatus(dispute.status);
        expect(await statement()).toEqual({status:'REVIEW'});
        const correction=await saveReceipt({cancelsId:savedReceipt.id});
        expect(await saveReceipt({cancelsId:savedReceipt.id})).toEqual(correction);
        dispute.status='won';
        await setStatus(dispute.status);
        expect(await receiptPosition()).toMatchObject({remainingPence:0,receipts:[{amountPence:600},{amountPence:-600}]});
        expect(stripe.transfers.create).toHaveBeenCalledTimes(1);
    });

    async function currentFeeBooking() {
        const { ProviderFeePolicyService } = await import('./provider-fee-policy.service');
        const { providerFeePolicyDocument } = await import('./provider-fee-policy.document');
        const f = await reservationFixture(1,'INSTANT');
        const flags:Record<string,string> = {
            NODE_ENV:'test', DATABASE_URL:process.env.DATABASE_URL!, STRIPE_SECRET_KEY:'sk_test_synthetic',
            TRADEXCHANGE_PROVIDER_FEE_ACCEPTANCE_ENABLED:'true', TRADEXCHANGE_PROVIDER_FEE_POLICY_SNAPSHOTS_ENABLED:'true',
            TRADEXCHANGE_PROVIDER_FEE_SANDBOX_ENABLED:'true', TRADEXCHANGE_SANDBOX_CHECKOUT_ENABLED:'true',
            TRADEXCHANGE_DIRECT_BOOKINGS_ENABLED:'true', TRADEXCHANGE_MARKETPLACE_ENABLED:'true',
            TRADEXCHANGE_PROCESSING_FEE_SOURCE:'STANDARD_CARD_BALANCE_TRANSACTION',
        };
        const configure = (target:any) => {
            const previous = target.config.get.bind(target.config);
            target.config.get = (key:string) => flags[key] ?? previous(key);
        };
        configure(f.market);
        await expect(f.quote()).rejects.toThrow('must accept');
        const policy = providerFeePolicyDocument();
        await new ProviderFeePolicyService(db,(f.market as any).config).accept(owner,{
            expectedActorId:owner,version:policy.version,sha256:policy.sha256,channel:'WEB',accepted:true,
        });
        const q = await f.quote();
        expect(q.reservationAvailable).toBe(true);
        expect(JSON.stringify(q)).not.toContain('acceptanceId');
        flags.TRADEXCHANGE_PROVIDER_FEE_SANDBOX_ENABLED='false';
        await expect(f.holds.reserve(outsider,q.id,f.request)).rejects.toThrow('awaiting verification');
        flags.TRADEXCHANGE_PROVIDER_FEE_SANDBOX_ENABLED='true';
        const h = await f.holds.reserve(outsider,q.id,f.request);
        const booking = await bookingService(f).create(outsider,h.id,vehicleBooking);
        const checkout = await checkoutServices(f);
        configure(checkout.bookings);
        return { ...checkout, booking, flags };
    }

    (process.env.TRADE_CUSTOMER_CHARGE_NETWORK_TEST === '1' ? it : it.skip)('binds the customer charge through hosted Stripe sandbox Checkout', async () => {
        const key = process.env.TRADE_STRIPE_TEST_KEY, journal = process.env.TRADE_NET_RELEASE_JOURNAL;
        const destination = process.env.TRADE_STRIPE_TEST_PROVIDER;
        if (!key?.startsWith('sk_test_') || !journal || !destination || !process.env.TRADE_STRIPE_TEST_ACCOUNT)
            throw Error('Explicit sandbox configuration required');
        const fs = await import('node:fs');
        const stripe = new Stripe(key);
        expect((await stripe.accounts.retrieve()).id).toBe(process.env.TRADE_STRIPE_TEST_ACCOUNT);
        expect((await stripe.balance.retrieve()).livemode).toBe(false);
        const ready = async () => {
            const account = await stripe.accounts.retrieve(destination);
            return account.details_submitted && account.payouts_enabled && account.capabilities?.transfers === 'active';
        };
        expect(await ready()).toBe(true);
        fs.writeFileSync(journal,'',{flag:'wx',mode:0o600});
        const record = (value:object) => fs.appendFileSync(journal,JSON.stringify(value)+'\n');
        const f=await reservationFixture(1,'INSTANT');
        const config=(f.market as any).config,prior=config.get.bind(config);
        const flags:Record<string,string>={
            NODE_ENV:'test',DATABASE_URL:process.env.DATABASE_URL!,STRIPE_SECRET_KEY:key,FRONTEND_URL:'https://stage.invalid',
            TRADEXCHANGE_PROVIDER_FEE_ACCEPTANCE_ENABLED:'true',TRADEXCHANGE_PROVIDER_FEE_POLICY_SNAPSHOTS_ENABLED:'true',
            TRADEXCHANGE_PROVIDER_FEE_SANDBOX_ENABLED:'true',TRADEXCHANGE_SANDBOX_CHECKOUT_ENABLED:'true',
            TRADEXCHANGE_DIRECT_BOOKINGS_ENABLED:'true',TRADEXCHANGE_MARKETPLACE_ENABLED:'true',
            TRADEXCHANGE_PROCESSING_FEE_SOURCE:'STANDARD_CARD_BALANCE_TRANSACTION',
            TRADEXCHANGE_CUSTOMER_CHARGE_PREVIEW_ENABLED:'true',TRADEXCHANGE_CUSTOMER_CHARGE_BOOKING_TEST:'true',
            TRADEXCHANGE_CUSTOMER_CHARGE_CHECKOUT_TEST:'true',
        };
        config.get=(key:string)=>flags[key] ?? prior(key);
        const {ProviderFeePolicyService}=await import('./provider-fee-policy.service');
        const consent=new ProviderFeePolicyService(db,config),policy=await consent.status(owner);
        await consent.accept(owner,{expectedActorId:owner,version:policy.version,sha256:policy.sha256,channel:'WEB',accepted:true});
        const quote=await f.quote();
        const hold=await f.holds.reserve(outsider,quote.id,{...f.request,acceptedGrossPence:5150});
        const {bookings,services,payments}=await checkoutServices(f);
        (bookings as any).config=config;
        (services as any).config=config;
        await bindExistingSandboxProvider(destination);
        const booking=await bookings.create(outsider,hold.id,{...vehicleBooking,acceptedGrossPence:5150});
        const jobId=booking.jobId;
        record({jobId});
        Object.assign(payments,{getStripeClient:async()=>stripe,refreshConnectAccountReadiness:async (id:string)=>({ready:id===destination && await ready()})});
        await bookings.checkout(outsider,jobId);
        const payment=await db.servicePayment.findUniqueOrThrow({where:{jobId}});
        const sessionId=payment.stripeCheckoutSessionId!;
        if (!sessionId.startsWith('cs_test_')) throw Error('Expected a sandbox session');
        record({sessionId});
        let paid=false;
        for(let attempt=0;attempt<120;attempt++){
            const session=await stripe.checkout.sessions.retrieve(sessionId);
            if(session.payment_status==='paid'){paid=true;break;}
            await new Promise(resolve=>setTimeout(resolve,2000));
        }
        expect(paid).toBe(true);
        await bookings.checkout(outsider,jobId);
        for(let i=0;i<20 && !await db.servicePaymentFeeEvidence.findUnique({where:{paymentId:payment.id}});i++){
            await new Promise(resolve=>setTimeout(resolve,1500));
            await services.markPaid(jobId,payment.id,(await db.servicePayment.findUniqueOrThrow({where:{id:payment.id}})).stripePaymentIntentId!);
        }
        const fee=await db.servicePaymentFeeEvidence.findUniqueOrThrow({where:{paymentId:payment.id}});
        record({charge:fee.chargeId,fee:fee.processingFeePence});
        expect(fee.grossPence).toBe(5150);
        const items=await stripe.checkout.sessions.listLineItems(sessionId);
        expect(items.data.map(x=>x.amount_total)).toEqual([5000,150]);
        const charge=await stripe.charges.retrieve(fee.chargeId);
        expect(charge.livemode).toBe(false);
        expect(charge.amount_refunded).toBe(0);
        expect(charge.amount).toBe(5150);
        const {customerChargeRefund}=await import('./marketplace-customer-charge');
        flags.TRADEXCHANGE_CUSTOMER_CHARGE_RELEASE_TEST='true';
        await services.startJob(payment.contractorId,jobId);
        const evidenceId=randomUUID();
        await db.$executeRaw(Prisma.sql`INSERT INTO service_case_entries (id,scope,"entityId","submittedById",kind,note,"storagePath")
            VALUES (${evidenceId},'COMPLETION',${jobId},${owner},'PHOTO','Synthetic proof',${'completion/'+jobId+'/synthetic.jpg'})`);
        const code=await issueCompletionCode(db,outsider,jobId);
        await services.completeJob(payment.contractorId,jobId,{completionCode:code.code,
            completionSummary:'Synthetic handover completed for QA only.',completionEvidenceIds:[evidenceId]},owner);
        const create=stripe.transfers.create.bind(stripe.transfers);
        const calls=jest.spyOn(stripe.transfers,'create').mockImplementationOnce(async (params:any,options:any)=>{
            const transfer=await create(params,options);
            record({transfer:transfer.id,amount:transfer.amount});
            throw Error('Synthetic lost transfer response');
        });
        await expect(services.confirmCompletion(outsider,jobId)).rejects.toThrow('Synthetic lost transfer response');
        await services.confirmCompletion(outsider,jobId);
        expect(calls).toHaveBeenCalledTimes(1);
        const transfers=await stripe.transfers.list({transfer_group:'service-job-'+jobId,limit:2});
        expect(transfers.has_more).toBe(false);
        expect(transfers.data).toHaveLength(1);
        const transfer=transfers.data[0];
        expect(transfer).toMatchObject({amount:4550,livemode:false,destination,source_transaction:charge.id,amount_reversed:0});
        expect(await services.supplierStatement(owner,payment.contractorId,jobId)).toMatchObject({
            status:'VERIFIED',rows:[5150,-150,-450,4550,-4550,0].map(pence=>({pence}))});
        const reversal=await stripe.transfers.createReversal(transfer.id,{amount:4550},{idempotencyKey:'qa-customer-reverse-'+payment.id});
        record({reversal:reversal.id,amount:reversal.amount});
        expect((await stripe.transfers.retrieve(transfer.id)).reversed).toBe(true);
        expect(await services.supplierStatement(owner,payment.contractorId,jobId)).toEqual({status:'REVIEW'});
        const plan=customerChargeRefund(quote.price as any,0,5000);
        const refund=await stripe.refunds.create({charge:charge.id,amount:plan.customerRefundPence,
            metadata:{exercise:'synthetic-customer-charge',jobId}}, {idempotencyKey:'qa-customer-full-'+payment.id});
        record({refund:refund.id,status:refund.status,amount:refund.amount});
        expect(refund.status).toBe('succeeded');
        expect((await stripe.charges.retrieve(charge.id)).refunded).toBe(true);
        record({complete:true});
    },360000);

    (process.env.TRADE_NET_RELEASE_NETWORK_TEST === '1' ? it : it.skip)('exercises the net release through hosted Stripe sandbox Checkout', async () => {
        const key = process.env.TRADE_STRIPE_TEST_KEY, journal = process.env.TRADE_NET_RELEASE_JOURNAL;
        const destination = process.env.TRADE_STRIPE_TEST_PROVIDER;
        if (!key?.startsWith('sk_test_') || !journal || !destination || !process.env.TRADE_STRIPE_TEST_ACCOUNT)
            throw Error('Explicit sandbox configuration required');
        const fs = await import('node:fs');
        const stripe = new Stripe(key);
        expect((await stripe.accounts.retrieve()).id).toBe(process.env.TRADE_STRIPE_TEST_ACCOUNT);
        expect((await stripe.balance.retrieve()).livemode).toBe(false);
        const ready = async () => {
            const account = await stripe.accounts.retrieve(destination);
            return account.details_submitted && account.payouts_enabled && account.capabilities?.transfers === 'active';
        };
        expect(await ready()).toBe(true);
        fs.writeFileSync(journal,'',{flag:'wx',mode:0o600});
        const record = (value:object) => fs.appendFileSync(journal,JSON.stringify(value)+'\n');
        const {bookings,services,booking,payments,flags} = await currentFeeBooking();
        flags.STRIPE_SECRET_KEY = key;
        flags.FRONTEND_URL = 'https://stage.invalid';
        await bindExistingSandboxProvider(destination);
        const jobId=booking.jobId;
        record({jobId});
        Object.assign(payments,{getStripeClient:async()=>stripe,refreshConnectAccountReadiness:async (id:string)=>({ready:id===destination && await ready()})});
        await bookings.checkout(outsider,jobId);
        const payment=await db.servicePayment.findUniqueOrThrow({where:{jobId}});
        const sessionId=payment.stripeCheckoutSessionId!;
        if (!sessionId.startsWith('cs_test_')) throw Error('Expected a sandbox session');
        record({sessionId});
        let paid=false;
        for(let attempt=0;attempt<120;attempt++){
            const session=await stripe.checkout.sessions.retrieve(sessionId);
            if(session.payment_status==='paid'){paid=true;break;}
            await new Promise(resolve=>setTimeout(resolve,2000));
        }
        expect(paid).toBe(true);
        await bookings.checkout(outsider,jobId);
        for(let i=0;i<20 && !await db.servicePaymentFeeEvidence.findUnique({where:{paymentId:payment.id}});i++){
            await new Promise(resolve=>setTimeout(resolve,1500));
            await services.markPaid(jobId,payment.id,(await db.servicePayment.findUniqueOrThrow({where:{id:payment.id}})).stripePaymentIntentId!);
        }
        const fee=await db.servicePaymentFeeEvidence.findUniqueOrThrow({where:{paymentId:payment.id}});
        record({charge:fee.chargeId,processingFee:fee.processingFeePence});
        await services.startJob(payment.contractorId,jobId);
        const evidenceId=randomUUID();
        await db.$executeRaw(Prisma.sql`INSERT INTO service_case_entries (id,scope,"entityId","submittedById",kind,note,"storagePath")
            VALUES (${evidenceId},'COMPLETION',${jobId},${owner},'PHOTO','Synthetic proof',${'completion/'+jobId+'/synthetic.jpg'})`);
        const code=await issueCompletionCode(db,outsider,jobId);
        await services.completeJob(payment.contractorId,jobId,{completionCode:code.code,
            completionSummary:'Synthetic handover completed for QA only.',completionEvidenceIds:[evidenceId]},owner);
        const create=stripe.transfers.create.bind(stripe.transfers);
        const calls=jest.spyOn(stripe.transfers,'create').mockImplementationOnce(async (params:any,options:any)=>{
            const transfer=await create(params,options);
            record({transfer:transfer.id,amount:transfer.amount});
            throw Error('Synthetic lost transfer response');
        });
        await expect(services.confirmCompletion(outsider,jobId)).rejects.toThrow('Synthetic lost transfer response');
        await services.confirmCompletion(outsider,jobId);
        expect(calls).toHaveBeenCalledTimes(1);
        const review=await services.adminPaymentAllocation(jobId);
        if(review.status!=='ALLOCATION_ONLY') throw Error('Expected verified allocation');
        expect(review).toMatchObject({commissionPence:450,transferredPence:4550-fee.processingFeePence,remainingPence:0});
        const docs=await services.prepareCommissionPreviews(jobId,'synthetic-admin',{reviewId:review.reviewId});
        expect(docs).toMatchObject([{kind:'INVOICE',amountPence:450}]);
        record({complete:true,commission:review.commissionPence,remaining:review.remainingPence,transferCreates:calls.mock.calls.length});
    },360000);

    it('runs current consent through reservation, card checkout, proof, net transfer recovery and commission preview in isolated QA', async () => {
        const { bookings, services, stripe:mock, sessionsById, booking, flags } = await currentFeeBooking();
        const stripe:any = mock, jobId=booking.jobId;
        stripe.balance.retrieve.mockResolvedValueOnce({livemode:true});
        await expect(bookings.checkout(outsider,jobId)).rejects.toThrow('Live marketplace');
        expect(await db.servicePayment.count({where:{jobId}})).toBe(0);
        await bookings.checkout(outsider,jobId);
        expect(stripe.checkout.sessions.create.mock.calls[0][0].payment_method_types).toEqual(['card']);
        const payment = await db.servicePayment.findUniqueOrThrow({where:{jobId}});
        const session = sessionsById.get(payment.stripeCheckoutSessionId!);
        const pi='pi_'+randomUUID(), chargeId='ch_'+randomUUID(), txn='txn_'+randomUUID();
        Object.assign(session,{status:'complete',payment_status:'paid',payment_intent:pi});
        const balance={id:txn,object:'balance_transaction',source:chargeId,type:'charge',currency:'gbp',amount:5000,
            exchange_rate:null,status:'available',fee:100,net:4900,fee_details:[{type:'stripe_fee',application:null,amount:100,currency:'gbp'}]};
        const charge={id:chargeId,object:'charge',payment_intent:pi,currency:'gbp',livemode:false,amount:5000,
            amount_captured:5000,paid:true,captured:true,status:'succeeded',payment_method_details:{type:'card'},
            balance_transaction:balance,amount_refunded:0,refunded:false,disputed:false};
        const empty={object:'list',has_more:false,data:[]};
        stripe.paymentIntents={retrieve:async()=>({id:pi,object:'payment_intent',currency:'gbp',livemode:false,
            status:'succeeded',amount:5000,amount_received:5000,amount_capturable:0,latest_charge:charge})};
        stripe.charges={retrieve:async()=>({...charge,balance_transaction:txn})};
        stripe.refunds={list:async()=>empty}; stripe.disputes={list:async()=>empty};
        const sent:any[]=[];
        stripe.transfers={list:async()=>({...empty,data:sent}),create:jest.fn(async (args:any)=>{
            sent.push({...args,id:'tr_'+randomUUID(),object:'transfer',livemode:false,reversals:empty,amount_reversed:0,reversed:false});
            throw Error('Synthetic lost transfer response');
        })};
        await services.markPaid(jobId,payment.id,pi);
        expect(await db.servicePaymentFeeEvidence.findUnique({where:{paymentId:payment.id}})).toMatchObject({processingFeePence:100});
        await services.startJob(payment.contractorId,jobId);
        const evidenceId=randomUUID();
        await db.$executeRaw(Prisma.sql`INSERT INTO service_case_entries (id, scope, "entityId", "submittedById", kind, note, "storagePath")
            VALUES (${evidenceId},'COMPLETION',${jobId},${owner},'PHOTO','Synthetic proof',${'completion/'+jobId+'/synthetic.jpg'})`);
        const code=await issueCompletionCode(db,outsider,jobId);
        await services.completeJob(payment.contractorId,jobId,{completionCode:code.code,
            completionSummary:'Synthetic handover completed for QA only.',completionEvidenceIds:[evidenceId]},owner);
        flags.TRADEXCHANGE_PROVIDER_FEE_SANDBOX_ENABLED='false';
        await expect(services.confirmCompletion(outsider,jobId)).rejects.toThrow('awaiting verification');
        flags.TRADEXCHANGE_PROVIDER_FEE_SANDBOX_ENABLED='true';
        charge.disputed=true;
        await expect(services.confirmCompletion(outsider,jobId)).rejects.toThrow();
        expect(sent).toHaveLength(0);
        charge.disputed=false;
        await expect(services.confirmCompletion(outsider,jobId)).rejects.toThrow('Synthetic lost transfer response');
        expect(sent[0]).toMatchObject({amount:4450,source_transaction:chargeId});
        sent[0].amount=4550;
        await expect(services.confirmCompletion(outsider,jobId)).rejects.toThrow();
        sent[0].amount=4450;
        expect(await services.confirmCompletion(outsider,jobId)).toMatchObject({transferredPence:4450,testMode:true});
        expect(stripe.transfers.create).toHaveBeenCalledTimes(1);
        const review=await services.adminPaymentAllocation(jobId);
        if(review.status!=='ALLOCATION_ONLY') throw Error(JSON.stringify(review));
        expect(review).toMatchObject({commissionPence:450,retainedProcessingFeePence:100,transferredPence:4450,remainingPence:0});
        const statement = () => services.supplierStatement(owner,payment.contractorId,jobId);
        expect(await services.supplierStatement(outsider,payment.contractorId,jobId)).toBeUndefined();
        expect(await services.supplierStatement(owner,randomUUID(),jobId)).toBeUndefined();
        const report = await statement();
        expect(report?.status).toBe('VERIFIED');
        if (report?.status !== 'VERIFIED') throw Error('Expected supplier statement');
        expect(report.rows.map(row=>row.pence)).toEqual([5000,0,0,-450,-100,0,4450,-4450,0,0,0]);
        expect(Object.keys(report).sort()).toEqual(['checkedAt','rows','status']);
        expect(JSON.stringify(report)).not.toContain(chargeId);
        const viewer = {userId:owner,role:'DEALER' as any,contractorProfileId:payment.contractorId,includeSupplierStatement:true};
        expect((await services.getJob(viewer,jobId)).supplierStatement?.status).toBe('VERIFIED');
        expect((await services.getJob({...viewer,includeSupplierStatement:false},jobId)).supplierStatement).toBeUndefined();
        stripe.balance.retrieve.mockResolvedValueOnce({livemode:true});
        expect(await statement()).toEqual({status:'REVIEW'});
        sent[0].amount=4550;
        expect(await statement()).toEqual({status:'REVIEW'});
        sent[0].amount=4450;
        flags.TRADEXCHANGE_PROVIDER_FEE_SANDBOX_ENABLED='false';
        expect(await statement()).toBeUndefined();
        flags.TRADEXCHANGE_PROVIDER_FEE_SANDBOX_ENABLED='true';
        expect(await services.prepareCommissionPreviews(jobId,'synthetic-admin',{reviewId:review.reviewId}))
            .toMatchObject([{kind:'INVOICE',amountPence:450}]);
    });

    async function completionFixture() {
        const f = await checkoutFixture();
        await f.bookings.checkout(outsider, f.b.jobId);
        const payment = await db.servicePayment.findUniqueOrThrow({ where: { jobId: f.b.jobId } });
        await f.services.markPaid(f.b.jobId, payment.id, 'pi_completion_' + randomUUID());
        const job = await db.serviceJob.findUniqueOrThrow({ where: { id: f.b.jobId } });
        await f.services.startJob(job.contractorId!, job.id);
        const evidenceId = randomUUID();
        await db.$executeRaw(Prisma.sql`INSERT INTO service_case_entries (id, scope, "entityId", "submittedById", kind, note, "storagePath")
            VALUES (${evidenceId}, 'COMPLETION', ${job.id}, ${owner}, 'PHOTO', 'Synthetic handover fixture', ${'completion/' + job.id + '/synthetic.jpg'})`);
        const code = await issueCompletionCode(db, outsider, job.id);
        const input = { completionCode: code.code, completionSummary: 'Synthetic vehicle handover completed for QA only.', completionEvidenceIds: [evidenceId] };
        return { ...f, job, payment, input, evidenceId, code, complete: (value = input) => f.services.completeJob(job.contractorId!, job.id, value, owner) };
    }
    it('consumes one hashed customer code with immutable evidence atomically under simultaneous completion', async () => {
        const f = await completionFixture();
        const rows = await db.$queryRaw<any[]>(Prisma.sql`SELECT * FROM marketplace_completion_challenges WHERE "jobId" = ${f.job.id}`);
        expect(rows).toHaveLength(1); expect(rows[0].hash).not.toContain(f.code.code); expect(rows[0].hash).toHaveLength(64);
        expect(new Date(f.code.expiresAt).getTime() - Date.now()).toBeGreaterThan(14 * 60000);
        const results = await Promise.allSettled([f.complete(), f.complete()]);
        expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
        const job = await db.serviceJob.findUniqueOrThrow({ where: { id: f.job.id } });
        expect(job.status).toBe('COMPLETED'); expect(job.confirmedAt).toBeNull();
        expect((await db.servicePayment.findUniqueOrThrow({ where: { id: f.payment.id } })).status).toBe('PAID');
        const proofs = await db.$queryRaw<any[]>(Prisma.sql`SELECT * FROM marketplace_completion_proofs WHERE "jobId" = ${f.job.id}`);
        expect(proofs).toHaveLength(1); expect(proofs[0]).toMatchObject({ actorUserId: owner, evidenceIds: [f.evidenceId] });
        await expect(f.complete()).rejects.toThrow();
        await expect(db.$executeRaw(Prisma.sql`DELETE FROM marketplace_completion_proofs WHERE "jobId" = ${f.job.id}`)).rejects.toThrow('append-only');
        await expect(db.$executeRaw(Prisma.sql`UPDATE service_case_entries SET note = 'changed' WHERE id = ${f.evidenceId}`)).rejects.toThrow('immutable');
        await expect(db.$executeRaw(Prisma.sql`DELETE FROM service_case_entries WHERE id = ${f.evidenceId}`)).rejects.toThrow('immutable');
    });
    it('commits wrong-code attempts and locks the challenge after five concurrent guesses', async () => {
        const f = await completionFixture();
        const wrong = f.code.code === '11111111' ? '22222222' : '11111111';
        const results = await Promise.allSettled(Array.from({ length: 8 }, () => f.complete({ ...f.input, completionCode: wrong })));
        expect(results.every(r => r.status === 'rejected')).toBe(true);
        const [row] = await db.$queryRaw<any[]>(Prisma.sql`SELECT attempts, "consumedAt" FROM marketplace_completion_challenges WHERE "jobId" = ${f.job.id}`);
        expect(row).toMatchObject({ attempts: 5, consumedAt: null });
        await expect(f.complete()).rejects.toThrow('attempt limit');
        expect((await db.serviceJob.findUniqueOrThrow({ where: { id: f.job.id } })).status).toBe('IN_PROGRESS');
    });
    it('allows only the customer to generate a code, enforces cooldown and revokes a replaced code', async () => {
        const f = await completionFixture();
        await expect(issueCompletionCode(db, owner, f.job.id)).rejects.toThrow('not found');
        await expect(issueCompletionCode(db, randomUUID(), f.job.id)).rejects.toThrow('not found');
        await expect(issueCompletionCode(db, outsider, f.job.id)).rejects.toThrow('one minute');
        await db.$executeRaw(Prisma.sql`UPDATE marketplace_completion_challenges SET "createdAt" = "createdAt" - INTERVAL '61 seconds' WHERE "jobId" = ${f.job.id}`);
        const fresh = await issueCompletionCode(db, outsider, f.job.id);
        if (fresh.code !== f.code.code) await expect(f.complete()).rejects.toThrow('incorrect');
        await f.complete({ ...f.input, completionCode: fresh.code });
        const rows = await db.$queryRaw<any[]>(Prisma.sql`SELECT "revokedAt", "consumedAt" FROM marketplace_completion_challenges WHERE "jobId" = ${f.job.id}`);
        expect(rows.filter(r => r.revokedAt)).toHaveLength(1); expect(rows.filter(r => r.consumedAt)).toHaveLength(1);
    });
    it.each(['expired', 'foreign-evidence', 'missing-evidence', 'no-code', 'no-summary', 'duplicate-evidence', 'wrong-provider', 'disputed', 'refunded'])('preserves pending completion for %s', async reason => {
        const f = await completionFixture(); let input = { ...f.input };
        if (reason === 'expired') await db.$executeRaw(Prisma.sql`UPDATE marketplace_completion_challenges SET "createdAt" = "createdAt" - INTERVAL '30 minutes', "expiresAt" = "expiresAt" - INTERVAL '30 minutes' WHERE "jobId" = ${f.job.id}`);
        if (reason === 'foreign-evidence') input.completionEvidenceIds = [randomUUID()];
        if (reason === 'missing-evidence') input.completionEvidenceIds = [];
        if (reason === 'duplicate-evidence') input.completionEvidenceIds = [f.evidenceId, f.evidenceId];
        if (reason === 'no-code') input.completionCode = '';
        if (reason === 'no-summary') input.completionSummary = '';
        if (reason === 'disputed') await db.serviceJob.update({ where: { id: f.job.id }, data: { status: 'DISPUTED' } });
        if (reason === 'refunded') await db.servicePayment.update({ where: { id: f.payment.id }, data: { status: 'REFUNDED' } });
        await expect(reason === 'wrong-provider' ? f.services.completeJob(randomUUID(), f.job.id, input) : f.complete(input)).rejects.toThrow();
        expect((await db.serviceJob.findUniqueOrThrow({ where: { id: f.job.id } })).completedAt).toBeNull();
        expect(await db.$queryRaw(Prisma.sql`SELECT * FROM marketplace_completion_proofs WHERE "jobId" = ${f.job.id}`)).toEqual([]);
    });
    it('does not let a PDF replace a transport handover photo', async () => {
        const f = await completionFixture(), id = randomUUID();
        await db.$executeRaw(Prisma.sql`INSERT INTO service_case_entries (id, scope, "entityId", kind, note, "storagePath") VALUES
            (${id}, 'COMPLETION', ${f.job.id}, 'DOCUMENT', 'Synthetic report fixture', 'completion/synthetic.pdf')`);
        await expect(f.complete({ ...f.input, completionEvidenceIds: [id] })).rejects.toThrow('handover photo');
        await f.complete();
    });
    it('retains dispute protection when a dispute wins the job lock before completion', async () => {
        const f = await completionFixture();
        await f.services.openDispute(outsider, f.job.id, 'Synthetic disagreement before completion');
        await expect(f.complete()).rejects.toThrow();
        expect((await db.serviceJob.findUniqueOrThrow({ where: { id: f.job.id } })).status).toBe('DISPUTED');
        expect((await db.servicePayment.findUniqueOrThrow({ where: { id: f.payment.id } })).status).toBe('PAID');
    });

    it('enforces the file limit under concurrent uploads and rejects files after completion', async () => {
        const f = await completionFixture();
        const insert = () => db.$executeRaw(Prisma.sql`INSERT INTO service_case_entries (id, scope, "entityId", kind, note, "storagePath")
            VALUES (${randomUUID()}, 'COMPLETION', ${f.job.id}, 'PHOTO', 'Synthetic concurrency fixture', 'completion/synthetic.jpg')`);
        const results = await Promise.allSettled(Array.from({ length: 23 }, insert));
        expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(19);
        expect(results.filter(r => r.status === 'rejected')).toHaveLength(4);
        await f.complete();
        await expect(insert()).rejects.toThrow('paid work in progress');
    });
    it.each(['attempts', 'issuances'])('cannot bypass the job-wide %s limit by replacing codes', async limit => {
        const f = await completionFixture();
        await db.$executeRaw(Prisma.sql`UPDATE marketplace_completion_challenges SET "revokedAt" = NOW(), "createdAt" = "createdAt" - INTERVAL '61 seconds', attempts = ${limit === 'attempts' ? 5 : 0} WHERE "jobId" = ${f.job.id}`);
        for (let i = 0; i < (limit === 'attempts' ? 3 : 19); i++) {
            await db.$executeRaw(Prisma.sql`INSERT INTO marketplace_completion_challenges
              (id, "jobId", "customerId", salt, hash, attempts, "createdAt", "expiresAt", "revokedAt")
              VALUES (${randomUUID()}, ${f.job.id}, ${outsider}, ${'0'.repeat(32)}, ${'0'.repeat(64)}, ${limit === 'attempts' ? 5 : 0},
                NOW() - INTERVAL '2 minutes', NOW() + INTERVAL '13 minutes', NOW())`);
        }
        await expect(issueCompletionCode(db, outsider, f.job.id)).rejects.toThrow('limit reached');
        await expect(f.complete()).rejects.toThrow('attempt limit');
        expect((await db.serviceJob.findUniqueOrThrow({ where: { id: f.job.id } })).completedAt).toBeNull();
    });

    it('protects new completion tables with private RLS and no public grants', async () => {
        for (const table of ['marketplace_completion_challenges', 'marketplace_completion_proofs']) {
            const [row] = await db.$queryRaw<any[]>(Prisma.sql`SELECT relrowsecurity, (SELECT COUNT(*)::int FROM pg_policy WHERE polrelid = c.oid) AS policies,
                (SELECT COUNT(*)::int FROM aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) WHERE grantee = 0) AS publicgrants
                FROM pg_class c WHERE c.oid = ${table}::regclass`);
            expect(row).toMatchObject({ relrowsecurity: true, policies: 0, publicgrants: 0 });
        }
    });
    async function staffPurchaseFixture(canPay = false, purchasingOwner = outsider, grantInitially = true) {
        await db.user.update({ where: { id: purchasingOwner }, data: { role: 'DEALER' } });
        const business = await db.dealerProfile.findUnique({ where: { userId: purchasingOwner } }) ?? await db.dealerProfile.create({ data: { userId: purchasingOwner, companyName: 'Synthetic purchasing dealership', vatNumber: randomUUID() } });
        const staff = await db.user.create({ data: { email: randomUUID() + '@invalid.example', passwordHash: 'synthetic', role: 'DEALER' } });
        const member = await db.dealerStaff.create({ data: { userId: staff.id, dealerProfileId: business.id, role: 'ADMIN' } });
        const permissions = new ServiceCustomerPermissionsService(db, { get: () => 'true' } as any);
        const scoped = <T>(userId: string, workspace: string | undefined, fn: () => T) =>
            dealerWorkspaceRequests.run({ user: { id: userId }, headers: workspace ? { 'x-carmazium-workspace': workspace } : {} }, fn);
        const run = <T>(fn: () => T) => scoped(staff.id, 'dealer:' + business.id, fn);
        const grant = (canBook: boolean, payment: boolean, revision: number) =>
            scoped(purchasingOwner, 'dealer:' + business.id, () => permissions.update(purchasingOwner, member.id, { canBook, canPay: payment, expectedRevision: revision }));
        if (grantInitially) await grant(true, canPay, 0);
        return { business, staff, member, permissions, scoped, run, grant };
    }
    async function staffCheckoutFixture(canPay = false) {
        const staff = await staffPurchaseFixture(canPay);
        const f = await staff.scoped(outsider, 'dealer:' + staff.business.id, () => checkoutFixture());
        return { f, staff };
    }
    async function staffCompletionFixture(canPay = false) {
        const staff = await staffPurchaseFixture(canPay);
        const f = await staff.scoped(outsider, 'dealer:' + staff.business.id, () => completionFixture());
        return { f, staff };
    }
    it.each(['auction', 'offer'] as const)('keeps unassigned %s purchases owner-only while preserving business booking recovery', async kind => {
        const f = await reservationFixture(2, 'INSTANT', true), staff = await staffPurchaseFixture(true), purchase = await selectedPurchase(kind);
        const bookings = bookingService(f);
        const q = await staff.run(() => f.quote(staff.staff.id));
        const h = await staff.run(() => f.holds.reserve(staff.staff.id, q.id, f.request));
        // An owner's retail purchase has no authoritative business assignment.
        // The staff grant and selected workspace must not manufacture that provenance.
        await expect(staff.run(() => bookings.purchaseContext(staff.staff.id, { category: 'delivery', ...purchase })))
            .rejects.toBeInstanceOf(ForbiddenException);
        await expect(staff.run(() => bookings.create(staff.staff.id, h.id, { ...vehicleBooking, ...purchase })))
            .rejects.toBeInstanceOf(ForbiddenException);
        await expect(staff.run(() => bookings.create(staff.staff.id, h.id, { ...vehicleBooking, listingId: purchase.listingId })))
            .rejects.toBeInstanceOf(ForbiddenException);
        expect(await db.marketplaceBooking.count({ where: { holdId: h.id } })).toBe(0);
        expect(await db.serviceJob.count({ where: { customerId: outsider } })).toBe(0);
        const b = await staff.scoped(outsider, 'dealer:' + staff.business.id,
            () => bookings.create(outsider, h.id, { ...vehicleBooking, ...purchase }));
        expect(await db.serviceJob.findUniqueOrThrow({ where: { id: b.jobId } })).toMatchObject({
            customerId: outsider, sourceAuctionId: purchase.sourceAuctionId ?? null, sourceOfferId: purchase.sourceOfferId ?? null,
        });
        expect((await db.serviceJobVehicle.findFirstOrThrow({ where: { jobId: b.jobId } })).listingId).toBe(purchase.listingId);
        expect((await db.marketplaceBookingEvent.findFirstOrThrow({ where: { jobId: b.jobId } })).actorUserId).toBe(outsider);
        // Recovering this already-created, business-scoped booking remains permitted.
        expect((await staff.run(() => bookings.create(staff.staff.id, h.id, { ...vehicleBooking, ...purchase }))).jobId).toBe(b.jobId);
        const pay = await checkoutFixture('INSTANT', f, purchase, { q, b });
        expect((await staff.run(() => pay.bookings.get(staff.staff.id, b.jobId))).paymentAvailable).toBe(true);
        expect((await staff.run(() => pay.bookings.checkout(staff.staff.id, b.jobId))).testMode).toBe(true);
        const payment = await db.servicePayment.findUniqueOrThrow({ where: { jobId: b.jobId } });
        expect(payment.customerId).toBe(outsider);
        expect(pay.sessionsById.get(payment.stripeCheckoutSessionId!).metadata.userId).toBe(outsider);
        const actions = await db.$queryRaw<any[]>(Prisma.sql`SELECT * FROM service_customer_action_events WHERE "staffId" = ${staff.member.id} ORDER BY "createdAt", id`);
        expect(actions.map(a => a.action)).toEqual(expect.arrayContaining(['QUOTATION_CREATED', 'CAPACITY_HELD', 'CHECKOUT_REQUESTED']));
        expect(actions.some(a => a.action === 'BOOKING_CREATED')).toBe(false);
        await expect(db.$executeRaw(Prisma.sql`DELETE FROM service_customer_action_events WHERE "staffId" = ${staff.member.id}`)).rejects.toThrow('append-only');
        expect(actions.every(a => a.actorUserId === staff.staff.id && a.businessOwnerUserId === outsider && a.grantRevision === 1)).toBe(true);
        expect((await staff.run(() => pay.bookings.act(staff.staff.id, b.jobId, 'CANCEL'))).status).toBe('CANCELLED');
    });
    it('does not infer employer access from a staff role, personal scope or another owned business', async () => {
        const f = await reservationFixture(2, 'INSTANT', true), staff = await staffPurchaseFixture(), q = await f.quote();
        const own = await db.dealerProfile.create({ data: { userId: staff.staff.id, companyName: 'Independent business', vatNumber: randomUUID() } });
        for (const workspace of [undefined, 'personal', 'dealer:' + own.id]) {
            await expect(staff.scoped(staff.staff.id, workspace, () => f.holds.reserve(staff.staff.id, q.id, f.request))).rejects.toBeInstanceOf(NotFoundException);
        }
        await staff.grant(false, false, 1);
        await expect(staff.run(() => f.holds.reserve(staff.staff.id, q.id, f.request))).rejects.toBeInstanceOf(ForbiddenException);
        expect(await db.marketplaceCapacityHold.count({ where: { quotationId: q.id } })).toBe(0);
    });
    it('keeps the separate staff activation switch off even after an owner grant', async () => {
        const f = await reservationFixture(), staff = await staffPurchaseFixture(true);
        await expect(staff.run(() => f.quote(staff.staff.id))).rejects.toThrow('not active yet');
        const q = await f.quote();
        await expect(staff.run(() => f.holds.reserve(staff.staff.id, q.id, f.request))).rejects.toThrow('not active yet');
        expect(await db.marketplaceCapacityHold.count({ where: { quotationId: q.id } })).toBe(0);
    });
    it('blocks checkout for a booking-only staff member while preserving booking visibility', async () => {
        const { f, staff } = await staffCheckoutFixture(false);
        expect((await staff.run(() => f.bookings.get(staff.staff.id, f.b.jobId))).paymentAvailable).toBe(false);
        await expect(staff.run(() => f.bookings.checkout(staff.staff.id, f.b.jobId))).rejects.toBeInstanceOf(ForbiddenException);
        expect(f.stripe.checkout.sessions.create).not.toHaveBeenCalled();
        expect(await db.servicePayment.count({ where: { jobId: f.b.jobId } })).toBe(0);
        expect((await staff.run(() => f.bookings.act(staff.staff.id, f.b.jobId, 'CANCEL'))).status).toBe('CANCELLED');
    });
    it('rejects revocation during address routing before persisting a quotation', async () => {
        const f = await reservationFixture(1, 'INSTANT', true), staff = await staffPurchaseFixture();
        (f.market as any).routing.addressRoute.mockImplementationOnce(async (...args: any[]) => {
            await staff.grant(false, false, 1);
            return { collectionPostcode: args[0], destinationPostcode: args[1], precision: 'ADDRESS_ESTIMATE', distanceMillimetres: 2 * 1609344, attribution: 'Synthetic route' };
        });
        await expect(staff.run(() => f.quote(staff.staff.id))).rejects.toBeInstanceOf(ForbiddenException);
        expect(await db.marketplaceQuotationSnapshot.count({ where: { customerId: outsider } })).toBe(0);
    });
    it('rechecks grants before booking conversion and leaves the owner able to recover the hold', async () => {
        const f = await reservationFixture(1, 'INSTANT', true), staff = await staffPurchaseFixture(), q = await staff.run(() => f.quote(staff.staff.id));
        const h = await staff.run(() => f.holds.reserve(staff.staff.id, q.id, f.request));
        await staff.grant(false, false, 1);
        await expect(staff.run(() => bookingService(f).create(staff.staff.id, h.id, vehicleBooking))).rejects.toBeInstanceOf(ForbiddenException);
        expect(await db.marketplaceBooking.count({ where: { holdId: h.id } })).toBe(0);
        expect((await bookingService(f).create(outsider, h.id, vehicleBooking)).jobId).toBeTruthy();
    });
    it('rechecks payment grants after provider readiness before creating payment records', async () => {
        const { f, staff } = await staffCheckoutFixture(true);
        f.payments.refreshConnectAccountReadiness.mockImplementationOnce(async () => {
            await staff.grant(true, false, 1); return { ready: true };
        });
        await expect(staff.run(() => f.bookings.checkout(staff.staff.id, f.b.jobId))).rejects.toBeInstanceOf(ForbiddenException);
        expect(await db.servicePayment.count({ where: { jobId: f.b.jobId } })).toBe(0);
        expect(f.stripe.checkout.sessions.create).not.toHaveBeenCalled();
    });
    it('retains the Stripe binding but withholds its URL when a grant is revoked during session creation', async () => {
        const { f, staff } = await staffCheckoutFixture(true);
        const create = f.stripe.checkout.sessions.create.getMockImplementation()!;
        f.stripe.checkout.sessions.create.mockImplementationOnce(async (args: any, options: any) => {
            const session = await create(args, options);
            await staff.grant(false, false, 1); return session;
        });
        await expect(staff.run(() => f.bookings.checkout(staff.staff.id, f.b.jobId))).rejects.toBeInstanceOf(ForbiddenException);
        const payment = await db.servicePayment.findUniqueOrThrow({ where: { jobId: f.b.jobId } });
        expect(payment).toMatchObject({ customerId: outsider, status: 'PENDING' });
        expect(payment.stripeCheckoutSessionId).toBeTruthy();
        expect(f.sessionsById.has(payment.stripeCheckoutSessionId!)).toBe(true);
        await expect(staff.run(() => f.bookings.get(staff.staff.id, f.b.jobId))).rejects.toBeInstanceOf(ForbiddenException);
        expect((await f.bookings.act(outsider, f.b.jobId, 'CANCEL')).status).toBe('CANCELLED');
    });
    it('does not reopen a checkout URL when payment access is revoked during Stripe retrieval', async () => {
        const { f, staff } = await staffCheckoutFixture(true);
        await f.bookings.checkout(outsider, f.b.jobId);
        const retrieve = f.stripe.checkout.sessions.retrieve.getMockImplementation()!;
        f.stripe.checkout.sessions.retrieve.mockImplementationOnce(async (id: string) => {
            const session = await retrieve(id); await staff.grant(true, false, 1); return session;
        });
        await expect(staff.run(() => f.bookings.checkout(staff.staff.id, f.b.jobId))).rejects.toBeInstanceOf(ForbiddenException);
        expect(f.stripe.checkout.sessions.create).toHaveBeenCalledTimes(1);
        expect((await f.bookings.act(outsider, f.b.jobId, 'CANCEL')).status).toBe('CANCELLED');
    });
    it('serializes a granted mutation with concurrent owner revocation at the membership row', async () => {
        const staff = await staffPurchaseFixture();
        let locked!: () => void, release!: () => void;
        const acquired = new Promise<void>(r => { locked = r; }), proceed = new Promise<void>(r => { release = r; });
        const mutation = staff.run(() => db.$transaction(async tx => {
            const actor = await staff.permissions.runtime(staff.staff.id, 'BOOK', tx);
            locked(); await proceed;
            await staff.permissions.audit(tx, actor, 'CAPACITY_CANCELLED', 'synthetic-serialization-proof');
        }));
        await acquired;
        let revoked = false;
        const revocation = staff.grant(false, false, 1).then(() => { revoked = true; });
        try {
            let blocked = false;
            for (let i = 0; i < 100 && !blocked; i++) {
                const rows = await db.$queryRaw<any[]>(Prisma.sql`SELECT pid FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query LIKE '%dealer_staff%' AND pid <> pg_backend_pid()`);
                blocked = rows.length > 0; if (!blocked) await new Promise(r => setTimeout(r, 10));
            }
            expect(blocked).toBe(true); expect(revoked).toBe(false);
        } finally { release(); }
        await mutation; await revocation;
        await expect(staff.run(() => db.$transaction(tx => staff.permissions.runtime(staff.staff.id, 'BOOK', tx)))).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('never turns customer grants into provider job visibility or cancellation rights', async () => {
        const f = await checkoutFixture(), staff = await staffPurchaseFixture(true, owner);
        await expect(staff.run(() => f.bookings.get(staff.staff.id, f.b.jobId))).rejects.toBeInstanceOf(ForbiddenException);
        await expect(staff.run(() => f.bookings.act(staff.staff.id, f.b.jobId, 'CANCEL'))).rejects.toBeInstanceOf(ForbiddenException);
        await expect(staff.run(() => f.bookings.act(staff.staff.id, f.b.jobId, 'DECLINE'))).rejects.toBeInstanceOf(ForbiddenException);
        expect((await db.serviceJob.findUniqueOrThrow({ where: { id: f.b.jobId } })).status).toBe('ACCEPTED');
    });

    it('rechecks management authority before expiring an externally open checkout', async () => {
        const { f, staff } = await staffCheckoutFixture(true);
        await f.bookings.checkout(outsider, f.b.jobId);
        const retrieve = f.stripe.checkout.sessions.retrieve.getMockImplementation()!;
        f.stripe.checkout.sessions.retrieve.mockImplementationOnce(async (id: string) => {
            const session = await retrieve(id); await staff.grant(false, false, 1); return session;
        });
        await expect(staff.run(() => f.bookings.act(staff.staff.id, f.b.jobId, 'CANCEL'))).rejects.toBeInstanceOf(ForbiddenException);
        expect(f.stripe.checkout.sessions.expire).not.toHaveBeenCalled();
        expect((await db.serviceJob.findUniqueOrThrow({ where: { id: f.b.jobId } })).status).toBe('ACCEPTED');
        expect((await f.bookings.act(outsider, f.b.jobId, 'CANCEL')).status).toBe('CANCELLED');
    });

    // Customer lifecycle tests use real PostgreSQL and synthetic Stripe/storage.
    const staffViewer = (staff: any) => ({ userId: staff.staff.id, role: 'BUYER' as const });
    const lifecycleActions = (staff: any) => db.$queryRaw<any[]>(Prisma.sql`SELECT * FROM service_customer_action_events WHERE "staffId" = ${staff.member.id}`);
    const operationsFor = (f: any) => new ServiceOperationsService(db, f.services, {} as any, { get: () => 'true' } as any);
    function payoutStripe(f: any) {
        const stripe = f.stripe as any;
        stripe.paymentIntents = { retrieve: jest.fn().mockResolvedValue({ latest_charge: 'ch_synthetic_customer' }) };
        stripe.transfers = { create: jest.fn().mockResolvedValue({ id: 'tr_synthetic_' + randomUUID() }), retrieve: jest.fn() };
        return stripe;
    }
    it('shows a BUYER employee selected business history and detail, never personal or unrelated jobs', async () => {
        const { f, staff } = await staffCheckoutFixture();
        await db.user.update({ where: { id: staff.staff.id }, data: { role: 'BUYER' } });
        expect((await staff.run(() => f.services.myJobsPage(staff.staff.id))).items.map(j => j.id)).toEqual([f.b.jobId]);
        expect(await staff.run(() => f.services.getJob(staffViewer(staff), f.b.jobId))).toMatchObject({
            customerId: outsider, viewerRole: 'customer', customerPermissions: { canBook: true, canPay: false } });
        for (const workspace of [undefined, 'personal', 'dealer:unrelated'])
            await expect(staff.scoped(staff.staff.id, workspace, () => f.services.getJob(staffViewer(staff), f.b.jobId))).rejects.toBeInstanceOf(ForbiddenException);
        expect((await staff.scoped(staff.staff.id, 'personal', () => f.services.myJobsPage(staff.staff.id))).items).toEqual([]);
        await staff.grant(false, false, 1);
        await expect(staff.run(() => f.services.myJobsPage(staff.staff.id))).rejects.toBeInstanceOf(ForbiddenException);
        await expect(staff.run(() => f.services.getJob(staffViewer(staff), f.b.jobId))).rejects.toBeInstanceOf(ForbiddenException);
    });
    it('withholds already-read history after revocation before return', async () => {
        const { f, staff } = await staffCheckoutFixture();
        const original = db.serviceJob.findMany.bind(db.serviceJob);
        const spy = jest.spyOn(db.serviceJob as any, 'findMany').mockImplementationOnce(async (args: any) => {
            const jobs = await original(args); await staff.grant(false, false, 1); return jobs as any;
        });
        try { await expect(staff.run(() => f.services.myJobsPage(staff.staff.id))).rejects.toBeInstanceOf(ForbiddenException); }
        finally { spy.mockRestore(); }
    });
    it('keeps the business customer on completion codes and audits the actual staff issuer', async () => {
        const { f, staff } = await staffCompletionFixture();
        await db.$executeRaw(Prisma.sql`UPDATE marketplace_completion_challenges SET "createdAt" = "createdAt" - INTERVAL '61 seconds' WHERE "jobId" = ${f.job.id}`);
        const code = await staff.run(() => f.services.issueCompletionCode(staff.staff.id, f.job.id));
        const rows = await db.$queryRaw<any[]>(Prisma.sql`SELECT "customerId", hash FROM marketplace_completion_challenges WHERE "jobId" = ${f.job.id}`);
        expect(rows.every(row => row.customerId === outsider && !row.hash.includes(code.code))).toBe(true);
        expect(await lifecycleActions(staff)).toEqual(expect.arrayContaining([expect.objectContaining({
            action: 'CUSTOMER_COMPLETION_CODE_ISSUED', actorUserId: staff.staff.id, businessOwnerUserId: outsider, grantRevision: 1 })]));
        await staff.grant(false, false, 1);
        await expect(staff.run(() => f.services.issueCompletionCode(staff.staff.id, f.job.id))).rejects.toBeInstanceOf(ForbiddenException);
        await f.complete({ ...f.input, completionCode: code.code });
    });
    it('lets booking-only staff open a dispute and add an auditable customer note', async () => {
        const { f, staff } = await staffCompletionFixture(); const ops = operationsFor(f);
        await staff.run(() => f.services.openDispute(staff.staff.id, f.job.id, 'Synthetic customer disagreement'));
        const note = await staff.run(() => ops.customerAddDisputeEntry(staff.staff.id, f.job.id, { kind: 'NOTE', note: 'Synthetic evidence from authorised staff.' }));
        expect(note.submittedById).toBe(staff.staff.id);
        expect((await db.serviceJob.findUniqueOrThrow({ where: { id: f.job.id } })).status).toBe('DISPUTED');
        expect((await db.servicePayment.findUniqueOrThrow({ where: { id: f.payment.id } })).status).toBe('PAID');
        expect((await lifecycleActions(staff)).map(a => a.action)).toEqual(expect.arrayContaining(['CUSTOMER_DISPUTE_OPENED', 'CUSTOMER_CASE_NOTE_ADDED']));
        await staff.grant(false, false, 1);
        await expect(staff.run(() => ops.customerAddDisputeEntry(staff.staff.id, f.job.id, { kind: 'NOTE', note: 'Revoked note' }))).rejects.toBeInstanceOf(ForbiddenException);
    });
    it('returns private completion evidence only while the customer grant remains current', async () => {
        const { f, staff } = await staffCompletionFixture(); const ops = operationsFor(f);
        const sign = jest.fn().mockResolvedValue({ data: { signedUrl: 'https://private.invalid/synthetic' }, error: null });
        (ops as any).supabase = { storage: { from: () => ({ createSignedUrl: sign }) } };
        const evidence = await staff.run(() => ops.customerCompletionEvidence(staff.staff.id, f.job.id));
        expect(evidence.entries[0].id).toBe(f.evidenceId); expect(evidence.entries[0]).not.toHaveProperty('storagePath');
        sign.mockImplementationOnce(async () => { await staff.grant(false, false, 1); return { data: { signedUrl: 'https://private.invalid/synthetic' }, error: null }; });
        await expect(staff.run(() => ops.customerCompletionEvidence(staff.staff.id, f.job.id))).rejects.toBeInstanceOf(ForbiddenException);
    });
    it('removes uploaded private files when access is revoked before case attachment persistence', async () => {
        const { f, staff } = await staffCompletionFixture(); const ops = operationsFor(f);
        await staff.run(() => f.services.openDispute(staff.staff.id, f.job.id, 'Synthetic upload race'));
        const remove = jest.fn().mockResolvedValue({ error: null });
        const upload = jest.fn(async (_path: string) => { await staff.grant(false, false, 1); return { error: null }; });
        (ops as any).supabase = { storage: { from: () => ({ upload, remove }) } };
        const file = { originalname: 'evidence.jpg', mimetype: 'image/jpeg', buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0]), size: 4 };
        await expect(staff.run(() => ops.customerUploadDisputeDocument(staff.staff.id, f.job.id, file))).rejects.toBeInstanceOf(ForbiddenException);
        expect(remove).toHaveBeenCalledWith([upload.mock.calls[0][0]]);
        expect(await db.$queryRaw(Prisma.sql`SELECT id FROM service_case_entries WHERE scope = 'DISPUTE' AND "entityId" = ${f.job.id}`)).toEqual([]);
    });
    it('blocks booking-only staff payout before claiming payment or contacting Stripe', async () => {
        const { f, staff } = await staffCompletionFixture(); const stripe = payoutStripe(f);
        await f.complete();
        await expect(staff.run(() => f.services.confirmCompletion(staff.staff.id, f.job.id))).rejects.toBeInstanceOf(ForbiddenException);
        expect(stripe.paymentIntents.retrieve).not.toHaveBeenCalled(); expect(stripe.transfers.create).not.toHaveBeenCalled();
        expect((await db.servicePayment.findUniqueOrThrow({ where: { id: f.payment.id } })).stripeTransferId).toBeNull();
    });
    it('requires PAY for release and preserves one canonical review with actual reviewer audit', async () => {
        const { f, staff } = await staffCompletionFixture(true); const stripe = payoutStripe(f);
        await f.complete(); await staff.run(() => f.services.confirmCompletion(staff.staff.id, f.job.id));
        expect(stripe.transfers.create).toHaveBeenCalledWith(expect.objectContaining({ amount: f.payment.contractorPence, source_transaction: 'ch_synthetic_customer' }), { idempotencyKey: 'service-job-release-' + f.payment.id });
        const review = await staff.run(() => f.services.createServiceReview(staff.staff.id, f.job.id, { rating: 5, comment: 'Synthetic completed job review' }));
        expect(review.customerId).toBe(outsider);
        await expect(f.services.createServiceReview(outsider, f.job.id, { rating: 4 })).rejects.toBeInstanceOf(ConflictException);
        const events = await lifecycleActions(staff);
        expect(events.map(e => e.action)).toEqual(expect.arrayContaining(['CUSTOMER_PAYOUT_REQUESTED', 'CUSTOMER_REVIEW_CREATED']));
        expect(events.every(e => e.actorUserId === staff.staff.id && e.businessOwnerUserId === outsider)).toBe(true);
    });
    it('rechecks PAY after charge lookup and preserves the claim for owner recovery', async () => {
        const { f, staff } = await staffCompletionFixture(true); const stripe = payoutStripe(f);
        await f.complete();
        stripe.paymentIntents.retrieve.mockImplementationOnce(async () => { await staff.grant(true, false, 1); return { latest_charge: 'ch_synthetic_customer' }; });
        await expect(staff.run(() => f.services.confirmCompletion(staff.staff.id, f.job.id))).rejects.toBeInstanceOf(ForbiddenException);
        expect(stripe.transfers.create).not.toHaveBeenCalled();
        expect((await db.servicePayment.findUniqueOrThrow({ where: { id: f.payment.id } })).stripeTransferId).toBe('claim:release:' + f.payment.id);
        await f.services.confirmCompletion(outsider, f.job.id); expect(stripe.transfers.create).toHaveBeenCalledTimes(1);
    });
    it('finishes authorised external payout reconciliation after revocation during the Stripe response', async () => {
        const { f, staff } = await staffCompletionFixture(true); const stripe = payoutStripe(f);
        await f.complete();
        stripe.transfers.create.mockImplementationOnce(async () => { await staff.grant(false, false, 1); return { id: 'tr_synthetic_' + randomUUID() }; });
        await staff.run(() => f.services.confirmCompletion(staff.staff.id, f.job.id));
        expect((await db.servicePayment.findUniqueOrThrow({ where: { id: f.payment.id } })).status).toBe('RELEASED');
        expect((await db.serviceJob.findUniqueOrThrow({ where: { id: f.job.id } })).status).toBe('RELEASED');
        await expect(staff.run(() => f.services.getJob(staffViewer(staff), f.job.id))).rejects.toBeInstanceOf(ForbiddenException);
    });
    it('never turns customer grants into provider completion or evidence rights', async () => {
        const f = await completionFixture(), staff = await staffPurchaseFixture(true, owner);
        await expect(staff.run(() => f.services.getJob(staffViewer(staff), f.job.id))).rejects.toBeInstanceOf(ForbiddenException);
        await expect(staff.run(() => f.services.issueCompletionCode(staff.staff.id, f.job.id))).rejects.toThrow();
        await expect(staff.run(() => operationsFor(f).customerCompletionEvidence(staff.staff.id, f.job.id))).rejects.toBeInstanceOf(ForbiddenException);
    });
    it('retains default-off staff execution for history and lifecycle despite saved owner grants', async () => {
        const { f, staff } = await staffCompletionFixture(true);
        const disabled = new ServicesService(db, {} as any, {} as any, f.payments as any, { get: () => 'false' } as any);
        await expect(staff.run(() => disabled.myJobsPage(staff.staff.id))).rejects.toThrow('not active');
        await expect(staff.run(() => disabled.issueCompletionCode(staff.staff.id, f.job.id))).rejects.toThrow('not active');
        await expect(staff.run(() => disabled.confirmCompletion(staff.staff.id, f.job.id))).rejects.toThrow('not active');
    });
    it('keeps unclassified legacy reschedules owner-only and preserves direct availability checks', async () => {
        const { f, staff } = await staffCompletionFixture();
        const date = new Date(Date.now() + 7 * 86400000).toISOString();
        const job = await db.serviceJob.create({ data: { customerId: outsider, contractorId: f.job.contractorId, serviceType: 'DELIVERY', title: 'Synthetic legacy reschedule', status: 'DISPUTED', expiresAt: new Date(Date.now() + 86400000),
            changeRequest: { kind: 'RESCHEDULE', previousStatus: 'PAID', requestedByRole: 'provider', requestedById: owner, requestedFor: date, resolved: false } } });
        await db.servicePayment.create({ data: { jobId: job.id, customerId: outsider, contractorId: f.job.contractorId!, grossPence: 10000, platformFeeRate: 0.09, platformFeePence: 900, contractorPence: 9100, status: 'PAID' } });
        await expect(staff.run(() => f.services.acceptReschedule(staff.staff.id, null, job.id))).rejects.toBeInstanceOf(ForbiddenException);
        await f.services.acceptReschedule(outsider, null, job.id);
        const changed = await db.serviceJob.findUniqueOrThrow({ where: { id: job.id } });
        expect(changed).toMatchObject({ customerId: outsider, status: 'PAID', changeRequest: { acceptedById: outsider, resolved: true } });
        expect(changed.requestedFor?.toISOString()).toBe(date);
        await f.services.requestJobChange(outsider, null, job.id, { kind: 'RESCHEDULE', reason: 'Synthetic later date', requestedFor: new Date(Date.now() + 8 * 86400000).toISOString() });
        await expect(f.services.acceptReschedule(outsider, null, job.id)).rejects.toThrow('other party');
        await expect(staff.run(() => f.services.requestJobChange(staff.staff.id, null, f.job.id, { kind: 'RESCHEDULE', reason: 'Direct booking availability', requestedFor: date }))).rejects.toThrow('availability check');
    });

    it('records owner-selected business scope and denies staff access to personal quotations and holds', async () => {
        const f = await reservationFixture(3, 'INSTANT', true), staff = await staffPurchaseFixture(true);
        const personal = await staff.scoped(outsider, 'personal', () => f.quote());
        const business = await staff.scoped(outsider, 'dealer:' + staff.business.id, () => f.quote());
        expect((personal.details as any).purchaseWorkspace).toBe('personal');
        expect((business.details as any).purchaseWorkspace).toBe('dealer:' + staff.business.id);
        await expect(staff.run(() => f.holds.availability(staff.staff.id, personal.id, f.request.date))).rejects.toBeInstanceOf(ForbiddenException);
        await expect(staff.run(() => f.holds.reserve(staff.staff.id, personal.id, f.request))).rejects.toBeInstanceOf(ForbiddenException);
        const hold = await f.holds.reserve(outsider, personal.id, f.request);
        await expect(staff.run(() => f.holds.cancel(staff.staff.id, hold.id))).rejects.toBeInstanceOf(ForbiddenException);
        await expect(staff.run(() => bookingService(f).create(staff.staff.id, hold.id, vehicleBooking))).rejects.toBeInstanceOf(ForbiddenException);
        expect(await db.marketplaceBooking.findUnique({ where: { holdId: hold.id } })).toBeNull();
        expect(await db.marketplaceCapacityCancellation.findUnique({ where: { holdId: hold.id } })).toBeNull();
        await f.holds.cancel(outsider, hold.id);
        const authorised = await staff.run(() => f.holds.reserve(staff.staff.id, business.id, f.request));
        expect(authorised.id).toBeTruthy();
        await expect(db.$executeRaw(Prisma.sql`UPDATE marketplace_quotation_snapshots SET details = jsonb_set(details, '{purchaseWorkspace}', to_jsonb(${'dealer:' + staff.business.id}::text)) WHERE id = ${personal.id}`)).rejects.toThrow('append-only');
    });
    it('does not expose an owner personal booking through staff job, payment, evidence or review APIs', async () => {
        const f = await checkoutFixture(), staff = await staffPurchaseFixture(true), ops = operationsFor(f);
        const jobId = f.b.jobId;
        expect((await staff.run(() => f.services.myJobsPage(staff.staff.id))).items).toEqual([]);
        for (const action of [
            () => f.bookings.get(staff.staff.id, jobId),
            () => f.bookings.checkout(staff.staff.id, jobId),
            () => f.bookings.act(staff.staff.id, jobId, 'CANCEL'),
            () => f.services.getJob(staffViewer(staff), jobId),
            () => f.services.issueCompletionCode(staff.staff.id, jobId),
            () => f.services.confirmCompletion(staff.staff.id, jobId),
            () => f.services.openDispute(staff.staff.id, jobId, 'Denied'),
            () => f.services.createServiceReview(staff.staff.id, jobId, { rating: 5 }),
            () => ops.customerCompletionEvidence(staff.staff.id, jobId),
            () => ops.customerAddDisputeEntry(staff.staff.id, jobId, { kind: 'NOTE', note: 'Denied' }),
        ]) await expect(staff.run(action)).rejects.toBeInstanceOf(ForbiddenException);
        expect(f.stripe.checkout.sessions.create).not.toHaveBeenCalled();
        expect(await db.servicePayment.count({where:{jobId}})).toBe(0);
        expect((await f.bookings.get(outsider, jobId)).jobId).toBe(jobId);
        expect((await f.bookings.act(outsider, jobId, 'CANCEL')).status).toBe('CANCELLED');
    });

    // Synthetic local sessions exercise the actual Nest HTTP/controller/guard boundary.
    // Stripe, routing and business eligibility remain isolated fixtures, not live acceptance.
    async function staffHttpFixture(run: (f: any) => Promise<void>) {
        const staff = await staffPurchaseFixture(false, outsider, false);
        // Staff membership must work without changing the person's account role to DEALER.
        await db.user.update({ where: { id: staff.staff.id }, data: { role: 'BUYER' } });
        const f = await reservationFixture(3, 'INSTANT', true);
        const checkout = await checkoutServices(f);
        const client = new Proxy(db, {
            get(target, key) {
                if (key === 'onModuleDestroy') return async () => {};
                const value = Reflect.get(target, key);
                return typeof value === 'function' ? value.bind(target) : value;
            },
        });
        const mod = await Test.createTestingModule({
            imports: [ThrottlerModule.forRoot([{ ttl: 60000, limit: 1000 }])],
            controllers: [MarketplaceCatalogueController, ServiceCustomerPermissionsController, ServicesController],
            providers: [
                { provide: PrismaService, useValue: client },
                { provide: AuthService, useValue: new AuthService(client, {} as any) },
                { provide: PartnerAgreementService, useValue: new PartnerAgreementService(client) },
                { provide: MarketplaceCatalogueService, useValue: f.market },
                { provide: MarketplaceReservationsService, useValue: f.holds },
                { provide: MarketplaceBookingsService, useValue: checkout.bookings },
                { provide: ServiceCustomerPermissionsService, useValue: staff.permissions },
                { provide: ServicesService, useValue: checkout.services },
                { provide: TradeTeamService, useValue: new TradeTeamService(client, { create: jest.fn().mockResolvedValue({}) } as any) },
            ],
        }).compile();
        const app = mod.createNestApplication({ logger: false });
        const store = new session.MemoryStore(), secret = randomUUID();
        const previous = {
            enforce: process.env.PARTNER_AGREEMENT_ENFORCE,
            legal: process.env.PARTNER_AGREEMENT_LEGAL_REVIEW_COMPLETE,
        };
        process.env.PARTNER_AGREEMENT_ENFORCE = 'false';
        process.env.PARTNER_AGREEMENT_LEGAL_REVIEW_COMPLETE = 'false';
        app.use(session({ store, secret, name: 'sid', resave: false, saveUninitialized: false }));
        app.use(dealerWorkspaceMiddleware);
        app.useGlobalPipes(new ValidationPipe({
            whitelist: true, forbidNonWhitelisted: true, transform: true,
            transformOptions: { enableImplicitConversion: true },
        }));
        try {
            await app.init();
            const headers: Record<string, string>[] = [];
            for (const userId of [outsider, staff.staff.id]) {
                const id = randomUUID();
                await new Promise<void>((yes, no) => store.set(id, {
                    cookie: { maxAge: 600000 }, userId,
                }, (error: any) => error ? no(error) : yes()));
                headers.push({ Cookie: 'sid=' + encodeURIComponent('s:' + signature.sign(id, secret)) });
            }
            const http = (actor: number, method: string, path: string, workspace: string | undefined = 'dealer:' + staff.business.id) => {
                const req = (request(app.getHttpServer()) as any)[method](path).set(headers[actor]);
                return workspace ? req.set('x-carmazium-workspace', workspace) : req;
            };
            const quotationBody = {
                collectionPostcode: 'B19 1ES', destinationPostcode: 'SW1A 1AA',
                vehicleType: 'CAR', vehicleCondition: 'RUNNING',
                collectionAddress: '10 Synthetic Road B19 1ES',
                destinationAddress: '20 Synthetic Road SW1A 1AA',
            };
            await run({
                ...f, ...checkout, staff, app, http, quotationBody,
                quotePath: '/services/marketplace/revisions/' + f.revision.id + '/quotations',
                grantPath: '/services/customer-permissions/staff/' + staff.member.id,
            });
            expect(await db.user.findUniqueOrThrow({ where: { id: staff.staff.id } })).toMatchObject({ role: 'BUYER' });
            expect(await db.contractorProfile.count({ where: { userId: staff.staff.id } })).toBe(0);
        } finally {
            await app.close();
            await new Promise<void>((yes, no) => store.clear((error: any) => error ? no(error) : yes()));
            if (previous.enforce === undefined) delete process.env.PARTNER_AGREEMENT_ENFORCE;
            else process.env.PARTNER_AGREEMENT_ENFORCE = previous.enforce;
            if (previous.legal === undefined) delete process.env.PARTNER_AGREEMENT_LEGAL_REVIEW_COMPLETE;
            else process.env.PARTNER_AGREEMENT_LEGAL_REVIEW_COMPLETE = previous.legal;
        }
    }

    it('HTTP survives a routing outage, revocation during routing, a stale total and concurrent hold retries', async () => {
        await staffHttpFixture(async f => {
            const grant = (canBook:boolean,expectedRevision:number) => f.http(0,'put',f.grantPath)
                .send({canBook,canPay:false,expectedRevision}).expect(200);
            const quote = () => f.http(1,'post',f.quotePath).send(f.quotationBody);
            const count = () => db.marketplaceQuotationSnapshot.count({where:{customerId:outsider,revisionId:f.revision.id}});
            await grant(true,0);
            const route = f.market.routing.addressRoute;
            route.mockRejectedValueOnce(new ServiceUnavailableException('Synthetic road outage'));
            await quote().expect(503);
            expect(await count()).toBe(0);

            // The owner removes access after the initial permission check but
            // before the road response returns. No private quote may be saved.
            route.mockImplementationOnce(async (...args: any[])=>{
                await grant(false,1);
                return { collectionPostcode: args[0], destinationPostcode: args[1], precision: 'ADDRESS_ESTIMATE', distanceMillimetres:2*1609344,attribution:'Synthetic route'};
            });
            await quote().expect(403);
            await quote().expect(403);
            expect(route).toHaveBeenCalledTimes(2);
            expect(await count()).toBe(0);

            await grant(true,2);
            const q = (await quote().expect(201)).body.data;
            expect(await count()).toBe(1);
            const path = '/services/marketplace/quotations/'+q.id+'/holds';
            const reserve = (body=f.request) => f.http(1,'post',path).send(body);
            await reserve({...f.request,acceptedGrossPence:f.request.acceptedGrossPence-1}).expect(409);
            expect(await db.marketplaceCapacityHold.count({where:{quotationId:q.id}})).toBe(0);
            const [a,b] = await Promise.all([reserve().expect(201),reserve().expect(201)]);
            expect(a.body.data.id).toBeTruthy();
            expect(b.body.data.id).toBe(a.body.data.id);
            expect(await db.marketplaceCapacityHold.count({where:{quotationId:q.id}})).toBe(1);
            expect(await db.marketplaceBooking.count({where:{holdId:a.body.data.id}})).toBe(0);
            expect(f.stripe.checkout.sessions.create).not.toHaveBeenCalled();
        });
    });

    it('HTTP staff purchases require explicit owner BOOK and PAY grants through quote, hold, booking and sandbox checkout', async () => {
        await staffHttpFixture(async f => {
            const grant = { canBook: true, canPay: false, expectedRevision: 0 };
            await request(f.app.getHttpServer()).get('/services/customer-permissions/team').expect(401);
            await request(f.app.getHttpServer()).post(f.quotePath).send(f.quotationBody).expect(401);
            await f.http(1, 'put', f.grantPath).send(grant).expect(403);
            await f.http(0, 'put', f.grantPath, 'personal').send(grant).expect(403);
            await f.http(0, 'put', f.grantPath).send({ ...grant, canBook: 'true' }).expect(400);
            await f.http(1, 'post', f.quotePath).send(f.quotationBody).expect(403);
            expect(await db.marketplaceQuotationSnapshot.count({ where: { customerId: outsider } })).toBe(0);
            await f.http(0, 'put', f.grantPath).send(grant).expect(200);

            const q = (await f.http(1, 'post', f.quotePath).send(f.quotationBody).expect(201)).body.data;
            expect(q.details.purchaseWorkspace).toBe('dealer:' + f.staff.business.id);
            const h = (await f.http(1, 'post', '/services/marketplace/quotations/' + q.id + '/holds')
                .send(f.request).expect(201)).body.data;
            const purchase = await selectedPurchase('offer');
            await f.http(1, 'get', '/services/marketplace/purchases/context').query({ category: 'delivery', ...purchase }).expect(403);
            await f.http(1, 'post', '/services/marketplace/holds/' + h.id + '/booking')
                .send({ ...vehicleBooking, ...purchase }).expect(403);
            expect(await db.marketplaceBooking.count({ where: { holdId: h.id } })).toBe(0);
            const b = (await f.http(1, 'post', '/services/marketplace/holds/' + h.id + '/booking')
                .send(vehicleBooking).expect(201)).body.data;
            const bookingPath = '/services/marketplace/bookings/' + b.jobId;
            await f.http(1, 'get', bookingPath).expect(200)
                .expect((r: any) => expect(r.body.data.paymentAvailable).toBe(false));
            await f.http(1, 'post', bookingPath + '/checkout').expect(403);
            expect(f.stripe.checkout.sessions.create).not.toHaveBeenCalled();
            expect(await db.servicePayment.count({ where: { jobId: b.jobId } })).toBe(0);

            await f.http(0, 'put', f.grantPath).send({ canBook: true, canPay: true, expectedRevision: 1 }).expect(200);
            await f.http(1, 'get', bookingPath).expect(200)
                .expect((r: any) => expect(r.body.data.paymentAvailable).toBe(true));
            const paid = await f.http(1, 'post', bookingPath + '/checkout').expect(201);
            expect(paid.body.data).toMatchObject({ testMode: true, checkoutUrl: 'https://checkout.stripe.com/synthetic-test' });
            await f.http(1, 'post', bookingPath + '/checkout').expect(201)
                .expect((r: any) => expect(r.body.data).toEqual(paid.body.data));
            expect(f.stripe.checkout.sessions.create).toHaveBeenCalledTimes(1);
            expect(await db.marketplaceQuotationSnapshot.findUniqueOrThrow({ where: { id: q.id } })).toMatchObject({ customerId: outsider });
            expect(await db.marketplaceCapacityHold.findUniqueOrThrow({ where: { id: h.id }, include: { quotation: { select: { customerId: true } } } }))
                .toMatchObject({ quotationId: q.id, quotation: { customerId: outsider } });
            expect(await db.serviceJob.findUniqueOrThrow({ where: { id: b.jobId } })).toMatchObject({ customerId: outsider });
            const payment = await db.servicePayment.findUniqueOrThrow({ where: { jobId: b.jobId } });
            expect(payment.customerId).toBe(outsider);
            expect(f.sessionsById.get(payment.stripeCheckoutSessionId).metadata.userId).toBe(outsider);
            expect(await db.serviceJob.count({ where: { customerId: f.staff.staff.id } })).toBe(0);
            const actions = await lifecycleActions(f.staff);
            expect(actions.map(a => a.action)).toEqual(expect.arrayContaining([
                'QUOTATION_CREATED', 'CAPACITY_HELD', 'BOOKING_CREATED', 'CHECKOUT_REQUESTED',
            ]));
            expect(actions.every(a => a.actorUserId === f.staff.staff.id && a.businessOwnerUserId === outsider)).toBe(true);
            expect(actions.filter(a => a.action !== 'CHECKOUT_REQUESTED').every(a => a.grantRevision === 1)).toBe(true);
            expect(actions.filter(a => a.action === 'CHECKOUT_REQUESTED').every(a => a.grantRevision === 2)).toBe(true);
            expect(await db.marketplaceBookingEvent.findFirstOrThrow({ where: { jobId: b.jobId } }))
                .toMatchObject({ actorUserId: f.staff.staff.id });
        });
    }, 120000);

    it('HTTP staff purchases keep owner Personal quotations, holds and bookings private in every workspace', async () => {
        await staffHttpFixture(async f => {
            await f.http(0, 'put', f.grantPath).send({ canBook: true, canPay: true, expectedRevision: 0 }).expect(200);
            const q = (await f.http(0, 'post', f.quotePath, 'personal').send(f.quotationBody).expect(201)).body.data;
            expect(q.details.purchaseWorkspace).toBe('personal');
            const quotePath = '/services/marketplace/quotations/' + q.id;
            for (const [workspace, status] of [['dealer:' + f.staff.business.id, 403], ['personal', 404], ['', 404]] as const) {
                await f.http(1, 'get', quotePath + '/availability?date=' + f.date, workspace).expect(status);
                await f.http(1, 'post', quotePath + '/holds', workspace).send(f.request).expect(status);
            }
            expect(await db.marketplaceCapacityHold.count({ where: { quotationId: q.id } })).toBe(0);
            const h = (await f.http(0, 'post', quotePath + '/holds', 'personal').send(f.request).expect(201)).body.data;
            const holdPath = '/services/marketplace/holds/' + h.id;
            await f.http(1, 'post', holdPath + '/booking').send(vehicleBooking).expect(403);
            await f.http(1, 'post', holdPath + '/cancel').expect(403);
            const b = (await f.http(0, 'post', holdPath + '/booking', 'personal').send(vehicleBooking).expect(201)).body.data;
            const bookingPath = '/services/marketplace/bookings/' + b.jobId;
            for (const [workspace, status] of [['dealer:' + f.staff.business.id, 403], ['personal', 404], ['', 404]] as const) {
                await f.http(1, 'get', bookingPath, workspace).expect(status);
                await f.http(1, 'post', bookingPath + '/checkout', workspace).expect(status);
            }
            await f.http(0, 'get', bookingPath, 'personal').expect(200);
            expect(f.stripe.checkout.sessions.create).not.toHaveBeenCalled();
            expect(await db.servicePayment.count({ where: { jobId: b.jobId } })).toBe(0);
            expect(await lifecycleActions(f.staff)).toEqual([]);
        });
    }, 120000);

    it('HTTP staff checkout recovers a lost Stripe response only after the owner restores PAY', async () => {
        await staffHttpFixture(async f => {
            const grant = (canPay: boolean, expectedRevision: number) =>
                f.http(0, 'put', f.grantPath).send({ canBook: true, canPay, expectedRevision }).expect(200);
            await grant(true, 0);
            const q = (await f.http(1, 'post', f.quotePath).send(f.quotationBody).expect(201)).body.data;
            const h = (await f.http(1, 'post', '/services/marketplace/quotations/' + q.id + '/holds')
                .send(f.request).expect(201)).body.data;
            const { jobId } = (await f.http(1, 'post', '/services/marketplace/holds/' + h.id + '/booking')
                .send(vehicleBooking).expect(201)).body.data;
            const checkout = () => f.http(1, 'post', '/services/marketplace/bookings/' + jobId + '/checkout');
            const sessions = f.stripe.checkout.sessions;
            const create = sessions.create.getMockImplementation();
            sessions.create.mockImplementationOnce(async (args: any, options: any) => {
                await create(args, options);
                throw Object.assign(new Error('private processor detail'), { type: 'StripeConnectionError' });
            });
            const outage = await checkout().expect(503);
            expect(outage.text).toContain('Refresh this booking');
            expect(outage.text).not.toContain('private processor detail');
            const payment = () => db.servicePayment.findUniqueOrThrow({ where: { jobId } });
            const pending = await payment();
            expect(pending).toMatchObject({ customerId: outsider, status: 'PENDING', stripeCheckoutSessionId: null });
            expect(f.sessionsById.size).toBe(1);
            await grant(false, 1);
            const lookups = sessions.list.mock.calls.length;
            await checkout().expect(403);
            expect(sessions.list).toHaveBeenCalledTimes(lookups);
            expect((await payment()).stripeCheckoutSessionId).toBeNull();
            await grant(true, 2);
            const [a, b] = await Promise.all([checkout().expect(201), checkout().expect(201)]);
            expect(a.body.data.checkoutUrl).toBe('https://checkout.stripe.com/synthetic-test');
            expect(b.body.data).toEqual(a.body.data);
            expect(sessions.create).toHaveBeenCalledTimes(1);
            expect(await payment()).toMatchObject({ id: pending.id, customerId: outsider, status: 'PENDING',
                grossPence: pending.grossPence, stripeCheckoutSessionId: [...f.sessionsById.keys()][0] });
        });
    });

    it('HTTP staff purchases recheck revocation at conversion, payment and reopening an existing checkout', async () => {
        await staffHttpFixture(async f => {
            const grant = (canBook: boolean, canPay: boolean, expectedRevision: number) =>
                f.http(0, 'put', f.grantPath).send({ canBook, canPay, expectedRevision }).expect(200);
            await grant(true, true, 0);
            const q = (await f.http(1, 'post', f.quotePath).send(f.quotationBody).expect(201)).body.data;
            const h = (await f.http(1, 'post', '/services/marketplace/quotations/' + q.id + '/holds')
                .send(f.request).expect(201)).body.data;
            const conversion = '/services/marketplace/holds/' + h.id + '/booking';
            await grant(false, false, 1);
            await f.http(1, 'post', conversion).send(vehicleBooking).expect(403);
            expect(await db.marketplaceBooking.count({ where: { holdId: h.id } })).toBe(0);
            await grant(true, true, 2);
            const b = (await f.http(1, 'post', conversion).send(vehicleBooking).expect(201)).body.data;
            const bookingPath = '/services/marketplace/bookings/' + b.jobId;
            await grant(false, false, 3);
            await f.http(1, 'get', bookingPath).expect(403);
            await f.http(1, 'post', bookingPath + '/checkout').expect(403);
            expect(await db.servicePayment.count({ where: { jobId: b.jobId } })).toBe(0);
            expect(f.stripe.checkout.sessions.create).not.toHaveBeenCalled();

            await grant(true, true, 4);
            const checkout = (await f.http(1, 'post', bookingPath + '/checkout').expect(201)).body.data;
            const payment = await db.servicePayment.findUniqueOrThrow({ where: { jobId: b.jobId } });
            await grant(false, false, 5);
            await f.http(1, 'get', bookingPath).expect(403);
            await f.http(1, 'post', bookingPath + '/checkout').expect(403);
            await f.http(1, 'post', f.quotePath).send(f.quotationBody).expect(403);
            expect(await db.servicePayment.findUniqueOrThrow({ where: { jobId: b.jobId } })).toEqual(payment);
            await f.http(0, 'get', bookingPath).expect(200);
            await f.http(0, 'post', bookingPath + '/checkout').expect(201)
                .expect((r: any) => expect(r.body.data).toEqual(checkout));
            expect(f.stripe.checkout.sessions.create).toHaveBeenCalledTimes(1);
            const actions = await lifecycleActions(f.staff);
            expect(actions.map(a => [a.action, a.grantRevision])).toEqual(expect.arrayContaining([
                ['QUOTATION_CREATED', 1], ['CAPACITY_HELD', 1], ['BOOKING_CREATED', 3], ['CHECKOUT_REQUESTED', 5],
            ]));
            expect(actions.every(a => a.actorUserId === f.staff.staff.id && a.businessOwnerUserId === outsider)).toBe(true);
        });
    }, 120000);

    it('HTTP staff purchases cannot use legacy auction routes to bypass owner-only vehicle assignment', async () => {
        await staffHttpFixture(async f => {
            const auctionId = randomUUID();
            const auctionRead = jest.spyOn(db.auction as any, 'findUnique');
            const denied = async (workspace = 'dealer:' + f.staff.business.id) => {
                await f.http(1, 'post', '/services/jobs/from-purchase', workspace)
                    .send({ auctionId, deliveryPostcode: 'B1 1AA' }).expect(403);
                await f.http(1, 'post', '/services/jobs/inspection/from-auction', workspace)
                    .send({ auctionId }).expect(403);
            };
            try {
                await denied();
                await f.http(0, 'put', f.grantPath)
                    .send({ canBook: true, canPay: true, expectedRevision: 0 }).expect(200);
                await denied();
                // Legacy clients with a DEALER account role must not infer employer authority.
                await db.user.update({ where: { id: f.staff.staff.id }, data: { role: 'DEALER' } });
                await denied('');
                expect(auctionRead).not.toHaveBeenCalled();
                expect(await db.serviceJob.count({ where: { customerId: { in: [outsider, f.staff.staff.id] } } })).toBe(0);
                expect(await lifecycleActions(f.staff)).toEqual([]);
            } finally {
                auctionRead.mockRestore();
                await db.user.update({ where: { id: f.staff.staff.id }, data: { role: 'BUYER' } });
            }
        });
    }, 120000);

    it('condition SQL rejects malformed declarations and treats only absent transport policy as legacy running', async () => {
        const policies: unknown[] = [null, [], 'DAMAGED', {}, { version: 2, supported: ['DAMAGED'] },
            { version: 1, supported: [] }, { version: 1, supported: ['DAMAGED', 'DAMAGED'] },
            { version: 1, supported: ['DAMAGED', 'FUTURE'] }, { version: 1, supported: ['DAMAGED', null] },
            { version: 1, supported: 'DAMAGED' }, { version: 1, supported: ['DAMAGED'], equipmentApproved: true }];
        const configurations = [{}, ...policies.map(transportVehicleConditions => ({ transportVehicleConditions })),
            { transportVehicleConditions: { version: 1, supported: ['NON_RUNNING', 'DAMAGED'] } },
            { transportVehicleConditions: { version: 1, supported: ['RUNNING', 'NON_RUNNING', 'DAMAGED'] } }];
        for (const category of ['delivery', 'collection', 'recovery', 'inspection']) {
            for (const condition of ['RUNNING', 'NON_RUNNING', 'DAMAGED']) {
                const values = Prisma.join(configurations.map((config, i) => Prisma.sql`(${i}::int, ${category}::text, ${JSON.stringify(config)}::jsonb)`));
                const rows = await db.$queryRaw<{ id: number }[]>(Prisma.sql`SELECT r.id FROM (VALUES ${values}) AS r(id, category, configuration)
                    WHERE ${catalogueVehicleConditionPredicate(condition)} ORDER BY r.id`);
                expect(rows.map(r => r.id)).toEqual(category === 'inspection' ? [] :
                    condition === 'RUNNING' ? [0, configurations.length - 1] : [configurations.length - 2, configurations.length - 1]);
            }
        }
    });

    it('filters owner-declared conditions before the 500-provider cap and global price pagination', async () => {
        const prefix = 'Conditions-scale-' + randomUUID(), rollback = new Error('Rollback condition fixtures');
        await expect(db.$transaction(async tx => {
            const providers = Array.from({ length: 526 }, (_, i) => ({
                id: randomUUID(), businessId: randomUUID(), contractorId: randomUUID(), capId: randomUUID(),
                revisionId: randomUUID(), i, name: prefix + '-' + String(i).padStart(4, '0'),
            }));
            await tx.user.createMany({ data: providers.map(p => ({ id: p.id, email: p.id + '@invalid.example', passwordHash: 'synthetic', role: 'DEALER', isEmailVerified: true })) });
            await tx.dealerProfile.createMany({ data: providers.map(p => ({ id: p.businessId, userId: p.id, companyName: p.name,
                vatNumber: p.id, isVerified: true, businessAddress: 'Synthetic private street B19 1ES', deliveryServicesEnabled: true })) });
            await tx.dealerKyc.createMany({ data: providers.map(p => ({ dealerProfileId: p.businessId, status: 'APPROVED',
                companyHouseName: 'Synthetic', representativeName: 'Synthetic', representativePosition: 'Director', vatNumber: p.id,
                companyRegistrationNumber: p.id, personOfSignificantControl: 'Synthetic', directorName: 'Synthetic',
                businessWebsite: 'https://example.invalid', businessRegisteredAddress: 'Synthetic' })) });
            await tx.contractorProfile.createMany({ data: providers.map(p => ({ id: p.contractorId, userId: p.id, serviceTypes: [], certifications: [] })) });
            await tx.contractorCapability.createMany({ data: providers.map(p => ({ id: p.capId, contractorId: p.contractorId,
                serviceType: 'DELIVERY', status: 'APPROVED', verificationStatus: 'VERIFIED',
                verificationExpiresAt: new Date(Date.now() + 86400000) })) });
            await tx.serviceOfferingRevision.createMany({ data: providers.map(p => {
                const configuration = draftFixture(); configuration.collectionCoverage = { kind: 'UK_NATIONWIDE' };
                configuration.pricing!.model = { kind: 'FIXED', pricePence: 10000 - p.i * 10 };
                configuration.pricing!.minimumPence = 0; configuration.pricing!.billableLegs = [];
                if (p.i >= 501) configuration.transportVehicleConditions = { version: 1, supported: ['DAMAGED'] };
                return { id: p.revisionId, capabilityId: p.capId, category: 'delivery', revision: 1, configuration: configuration as any, createdById: p.id };
            }) });
            await tx.serviceOfferingPublication.createMany({ data: providers.map(p => ({ revisionId: p.revisionId, actorUserId: p.id, action: 'PUBLISH' })) });
            const market = new MarketplaceCatalogueService(tx as any, { get: (key: string) =>
                ['TRADEXCHANGE_MARKETPLACE_ENABLED', 'TRADEXCHANGE_ROUTE_SNAPSHOT_APPROVED'].includes(key) ? 'true' : undefined } as any);
            const beforeQuotes = await tx.marketplaceQuotationSnapshot.count();
            const route = jest.spyOn((market as any).routing, 'postcodeRoute').mockImplementation(async (...args: any[]) => ({ collectionPostcode: args[0], destinationPostcode: args[1], precision: 'POSTCODE_ESTIMATE', distanceMillimetres: 1609344, attribution: 'Synthetic route' }));
            const filters = { name: prefix, category: 'delivery', collectionPostcode: 'B19 1ES', destinationPostcode: 'SW1A 1AA', vehicleType: 'CAR', vehicleCondition: 'DAMAGED' };
            const first = await market.list(filters), second = await market.list({ ...filters, page: '2' });
            expect(first.total).toBe(25); expect(first.items).toHaveLength(20); expect(second.items).toHaveLength(5);
            expect([...first.items, ...second.items].map(p => p.id)).toEqual(providers.slice(501).map(p => p.revisionId));
            const compared = await market.compare(filters), page2 = await market.compare({ ...filters, page: '2' });
            expect(compared.total).toBe(25); expect(compared.items[0].price.grossPence).toBe(4750);
            expect([...compared.items, ...page2.items].map(p => p.provider.id)).toEqual(providers.slice(501).reverse().map(p => p.revisionId));
            expect((await market.compare({ ...filters, vehicleCondition: 'NON_RUNNING' })).total).toBe(0);
            expect(route).toHaveBeenCalledTimes(2);
            expect(await tx.marketplaceQuotationSnapshot.count()).toBe(beforeQuotes);
            throw rollback;
        }, { timeout: 120000 })).rejects.toBe(rollback);
        expect(await db.dealerProfile.count({ where: { companyName: { startsWith: prefix } } })).toBe(0);
    }, 150000);

    it('persists explicit condition defaults and narrower category overrides only through the owner', async () => {
        const input = sharedInput();
        input.settings.defaults.transportVehicleConditions = { version: 1, supported: ['NON_RUNNING', 'DAMAGED'] };
        const settings = { ...input.settings, overrides: { ...input.settings.overrides,
            collection: { transportVehicleConditions: { version: 1 as const, supported: ['RUNNING' as const] } } } };
        const member = await db.user.create({ data: { email: randomUUID() + '@invalid.example', passwordHash: 'synthetic', role: 'DEALER' } });
        const business = await db.dealerProfile.findUniqueOrThrow({ where: { userId: owner } });
        await db.dealerStaff.create({ data: { dealerProfileId: business.id, userId: member.id, role: 'ADMIN' } });
        for (const actor of [outsider, member.id]) {
            await expect(service.saveTransport(actor, cap, { ...input, settings })).rejects.toBeInstanceOf(NotFoundException);
        }
        const rows = await service.saveTransport(owner, cap, { ...input, settings });
        expect(rows.map(r => r.configuration.transportVehicleConditions!.supported)).toEqual([
            ['NON_RUNNING', 'DAMAGED'], ['RUNNING'], ['NON_RUNNING', 'DAMAGED']]);
        expect(rows.every(r => r.revision === 1)).toBe(true);
        expect((await db.serviceOfferingRevision.findUniqueOrThrow({ where: { id: rows[0].id } })).createdById).toBe(owner);
        await expect(db.$executeRaw(Prisma.sql`UPDATE service_offering_revisions SET configuration = '{}'::jsonb WHERE id = ${rows[0].id}`)).rejects.toThrow('append-only');
    });

    it.each(['NON_RUNNING', 'DAMAGED'] as const)('rechecks %s support at new admission but retains accepted obligations and immutable customer facts', async vehicleCondition => {
        const f = await reservationFixture(2, 'PROVIDER_CONFIRMED', false, vehicleCondition), bookings = bookingService(f);
        const quote = await f.quote(), held = await f.holds.reserve(outsider, quote.id, f.request);
        const booked = await bookings.create(outsider, held.id, vehicleBooking);
        const otherQuote = await f.quote();
        const nextWeek = new Date(f.date); nextWeek.setUTCDate(nextWeek.getUTCDate() + 7);
        const otherRequest = { ...f.request, date: nextWeek.toISOString().slice(0, 10) };
        const otherHold = await f.holds.reserve(outsider, otherQuote.id, otherRequest);
        const before = await db.marketplaceQuotationSnapshot.findUniqueOrThrow({ where: { id: quote.id } });
        expect(before.details).toMatchObject({ vehicleCondition });
        const changed = { ...f.config, transportVehicleConditions: { version: 1 as const, supported: ['RUNNING' as const] } };
        const replacement = await save(1, changed); await f.market.publish(owner, replacement.id, 'PUBLISH');
        await expect(f.holds.availability(outsider, otherQuote.id, otherRequest.date)).rejects.toBeInstanceOf(NotFoundException);
        await expect(f.holds.reserve(outsider, otherQuote.id, otherRequest)).rejects.toBeInstanceOf(NotFoundException);
        await expect(bookings.create(outsider, otherHold.id, vehicleBooking)).rejects.toBeInstanceOf(NotFoundException);
        expect(await db.marketplaceBooking.count({ where: { holdId: otherHold.id } })).toBe(0);
        expect((await bookings.create(outsider, held.id, vehicleBooking)).jobId).toBe(booked.jobId);
        expect((await bookings.act(owner, booked.jobId, 'CONFIRM')).status).toBe('AWAITING_PAYMENT');
        expect(await db.marketplaceQuotationSnapshot.findUniqueOrThrow({ where: { id: quote.id } })).toEqual(before);
        expect((await db.serviceJob.findUniqueOrThrow({ where: { id: booked.jobId }, include: { vehicles: true } })).vehicles[0].notes).toContain(vehicleCondition);
        expect(await db.servicePayment.count({ where: { jobId: booked.jobId } })).toBe(0);
        expect(await db.serviceQuote.count({ where: { jobId: booked.jobId } })).toBe(0);
    });

});
