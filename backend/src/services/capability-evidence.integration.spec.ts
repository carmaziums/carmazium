import { BadRequestException, ConflictException } from '@nestjs/common';
import { ServiceType } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PrismaService } from '../prisma/prisma.service';
import { ServiceOperationsService } from './service-operations.service';
import { ServicesService } from './services.service';
import { capabilityRequirements, getCapabilityVerificationSummary } from './capability-verification';

const integration = process.env.TRADE_POSTGRES_TEST === '1' ? describe : describe.skip;
integration('Capability evidence: actual PostgreSQL dates and liability document types', () => {
    let db: PrismaService;
    beforeAll(() => {
        const url = new URL(process.env.DATABASE_URL || '');
        if (url.hostname !== '127.0.0.1' || url.port !== '5432' || url.pathname !== '/carmazium_damage_qa') throw Error('Disposable local QA only');
        db = new PrismaService();
    });
    afterAll(async () => { await db?.$disconnect(); });

    async function isolated(serviceType: ServiceType, action: (f: any) => Promise<void>) {
        const marker = randomUUID(), rollback = new Error('Owned evidence fixture rollback');
        const emails = ['owner', 'admin'].map(role => 'cap-window-' + role + '-' + marker + '@invalid.example');
        try {
            await db.$transaction(async tx => {
                // Bootstrap the existing raw table only when absent; no retained rows are deleted.
                const baseline = readFileSync(resolve(__dirname, '../../prisma/manual-migrations/20260913_trade_exchange_admin_operations.sql'), 'utf8');
                for (let statement of baseline.split(';')) {
                    statement = statement.replace(/--[^\n]*/g, '').trim();
                    if (statement && !/^(BEGIN|COMMIT|REVOKE)\b/i.test(statement)) await tx.$executeRawUnsafe(statement);
                }
                await tx.$executeRawUnsafe('ALTER TABLE service_case_entries ADD COLUMN IF NOT EXISTS "storagePath" text, ADD COLUMN IF NOT EXISTS "evidenceType" text, ADD COLUMN IF NOT EXISTS "evidenceStatus" text, ADD COLUMN IF NOT EXISTS "evidenceIssuer" text, ADD COLUMN IF NOT EXISTS "evidenceReference" text, ADD COLUMN IF NOT EXISTS "evidenceValidFrom" timestamp(3), ADD COLUMN IF NOT EXISTS "evidenceExpiresAt" timestamp(3), ADD COLUMN IF NOT EXISTS "evidenceReviewedAt" timestamp(3), ADD COLUMN IF NOT EXISTS "evidenceReviewedById" text, ADD COLUMN IF NOT EXISTS "evidenceReviewNote" text');
                const migration = readFileSync(resolve(__dirname, '../../prisma/migrations/20261204113000_service_liability_evidence_types/migration.sql'), 'utf8');
                const evidenceDigest = () => tx.$queryRawUnsafe('SELECT count(*)::int AS count, md5(coalesce(string_agg(row_to_json(e)::text, chr(10) ORDER BY id), chr(10))) AS checksum FROM service_case_entries e');
                const preserved = await evidenceDigest();
                for (let replay = 0; replay < 2; replay++) {
                    for (const statement of migration.split('-- statement-break')) await tx.$executeRawUnsafe(statement);
                    expect(await evidenceDigest()).toEqual(preserved);
                }
                const owner = await tx.user.create({ data: { email: emails[0], passwordHash: 'synthetic', role: 'DEALER' } });
                const admin = await tx.user.create({ data: { email: emails[1], passwordHash: 'synthetic', role: 'ADMIN' } });
                const dealer = await tx.dealerProfile.create({ data: { userId: owner.id, companyName: 'Synthetic evidence QA', vatNumber: marker, isVerified: true, deliveryServicesEnabled: true, inspectionServicesEnabled: true } });
                const kyc = await tx.dealerKyc.create({ data: { dealerProfileId: dealer.id, status: 'APPROVED', stripeChargedAt: new Date(), companyHouseName: 'Synthetic', representativeName: 'Synthetic', representativePosition: 'Owner', vatNumber: marker, companyRegistrationNumber: 'SYNTHETIC', personOfSignificantControl: 'Synthetic', directorName: 'Synthetic', businessWebsite: 'https://example.invalid', businessRegisteredAddress: 'Synthetic' } });
                const provider = await tx.contractorProfile.create({ data: { userId: owner.id, serviceTypes: [], certifications: [] } });
                const now = new Date(), day = 86400000;
                const capability = await tx.contractorCapability.create({ data: { contractorId: provider.id, serviceType, status: 'APPROVED', verificationStatus: 'VERIFIED', verificationCompletedAt: now, verificationExpiresAt: new Date(now.getTime() + 7 * day), providerDeclaration: { version: 1, registeredBusiness: true, acceptedAt: now.toISOString() } } });
                const insert = async (type: string, status: string, from: Date | null, expiry: Date) => {
                    const id = randomUUID();
                    await tx.$executeRawUnsafe('INSERT INTO service_case_entries (id, scope, "entityId", "submittedById", kind, note, "evidenceType", "evidenceStatus", "evidenceValidFrom", "evidenceExpiresAt") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
                        id, 'CAPABILITY', capability.id, owner.id, 'DOCUMENT', 'SYNTHETIC metadata-only evidence', type, status, from, expiry);
                    return id;
                };
                const required = capabilityRequirements(serviceType), oldIds: string[] = [];
                for (const requirement of required) oldIds.push(await insert(requirement.type, 'APPROVED', new Date(now.getTime() - day), new Date(now.getTime() + 7 * day)));
                // Keep the service's nested transaction inside this outer rollback-only fixture.
                let beforeReview: (() => Promise<void>) | undefined;
                const beforeNextReview = (fn: () => Promise<void>) => { beforeReview = fn; };
                const nestedReview = async (fn: any) => {
                    await beforeReview?.(); beforeReview = undefined;
                    await tx.$executeRawUnsafe('SAVEPOINT evidence_review');
                    try { const value = await fn(tx); await tx.$executeRawUnsafe('RELEASE SAVEPOINT evidence_review'); return value; }
                    catch (error) { await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT evidence_review'); throw error; }
                };
                const client = new Proxy(tx, { get(target, key) { return key === '$transaction' ? nestedReview : Reflect.get(target, key); } });
                const operations = new ServiceOperationsService(client as any, {} as any, { create: jest.fn() } as any);
                const version = async (id: string) => (await (operations as any).listCapabilityEvidence(capability.id)).find((r: any) => r.id === id).evidenceVersion;
                await action({ tx, client, operations, version, beforeNextReview, owner, admin, dealer, kyc, capability, now, day, insert, required, oldIds });
                expect(await tx.dealerKyc.findUnique({ where: { id: kyc.id } })).toEqual(kyc);
                expect(await tx.contractorProfile.count({ where: { userId: owner.id } })).toBe(1);
                throw rollback;
            }, { timeout: 30000 });
        } catch (error) { if (error !== rollback) throw error; }
        expect(await db.user.count({ where: { email: { in: emails } } })).toBe(0);
    }

    for (const serviceType of [ServiceType.DELIVERY, ServiceType.INSPECTION]) {
        it(serviceType + ': rejects early approval without superseding current cover or changing approval history', async () => isolated(serviceType, async f => {
            const id = await f.insert(f.required[0].type, 'PENDING', new Date(f.now.getTime() + f.day), new Date(f.now.getTime() + 30 * f.day));
            await expect(f.operations.adminReviewCapabilityEvidence(f.admin.id, f.capability.id, id, { status: 'APPROVED', expectedVersion: await f.version(id) })).rejects.toBeInstanceOf(BadRequestException);
            const rows = await f.tx.$queryRawUnsafe('SELECT id, "evidenceStatus" FROM service_case_entries WHERE "entityId"=$1', f.capability.id);
            expect(rows.find((r: any) => r.id === id).evidenceStatus).toBe('PENDING');
            for (const old of f.oldIds) expect(rows.find((r: any) => r.id === old).evidenceStatus).toBe('APPROVED');
            expect(await f.tx.contractorCapability.findUnique({ where: { id: f.capability.id } })).toEqual(f.capability);
            expect((await getCapabilityVerificationSummary(f.tx as any, f.capability.id)).ready).toBe(true);
        }));

        it(serviceType + ': future approved rows cannot satisfy readiness before their start', async () => isolated(serviceType, async f => {
            const start = new Date(f.now.getTime() + f.day);
            await f.tx.$executeRawUnsafe('UPDATE service_case_entries SET "evidenceValidFrom"=$1 WHERE "entityId"=$2', start, f.capability.id);
            const summary = await getCapabilityVerificationSummary(f.tx as any, f.capability.id, f.now);
            expect(summary.ready).toBe(false); expect(summary.recommendedExpiresAt).toBeNull();
            expect((await getCapabilityVerificationSummary(f.tx as any, f.capability.id, start)).ready).toBe(true);
        }));

        it(serviceType + ': current reviewed renewal supersedes only its own evidence type', async () => isolated(serviceType, async f => {
            const id = await f.insert(f.required[0].type, 'PENDING', new Date(f.now.getTime() - f.day), new Date(f.now.getTime() + 30 * f.day));
            const result = await f.operations.adminReviewCapabilityEvidence(f.admin.id, f.capability.id, id, { status: 'APPROVED', expectedVersion: await f.version(id) });
            expect(result.verification.ready).toBe(true);
            expect(result.evidence.evidenceStatus).toBe('APPROVED');
            const rows = await f.tx.$queryRawUnsafe('SELECT id, "evidenceStatus" FROM service_case_entries WHERE "entityId"=$1', f.capability.id);
            expect(rows.find((r: any) => r.id === f.oldIds[0]).evidenceStatus).toBe('SUPERSEDED');
            for (const old of f.oldIds.slice(1)) expect(rows.find((r: any) => r.id === old).evidenceStatus).toBe('APPROVED');
            expect(await f.tx.contractorCapability.findUnique({ where: { id: f.capability.id } })).toMatchObject({ status: 'APPROVED', verificationStatus: 'VERIFIED' });
        }));

        it(serviceType + ': rejects a review from an older displayed document without restoring its old expiry', async () => isolated(serviceType, async f => {
            const id = await f.insert(f.required[0].type, 'PENDING', new Date(f.now.getTime() - f.day), new Date(f.now.getTime() + 30 * f.day));
            const displayed = (await (f.operations as any).listCapabilityEvidence(f.capability.id)).find((r: any) => r.id === id);
            const correctedExpiry = new Date(f.now.getTime() + 3 * f.day);
            await f.tx.$executeRawUnsafe('UPDATE service_case_entries SET "evidenceExpiresAt"=$1 WHERE id=$2', correctedExpiry, id);
            await expect(f.operations.adminReviewCapabilityEvidence(f.admin.id, f.capability.id, id, { status: 'APPROVED', expiresAt: displayed.evidenceExpiresAt.toISOString(), expectedVersion: displayed.evidenceVersion } as any)).rejects.toBeInstanceOf(ConflictException);
            const rows = await f.tx.$queryRawUnsafe('SELECT id, "evidenceStatus", "evidenceExpiresAt" FROM service_case_entries WHERE "entityId"=$1', f.capability.id);
            expect(rows.find((r: any) => r.id === id)).toMatchObject({ evidenceStatus: 'PENDING', evidenceExpiresAt: correctedExpiry });
            for (const old of f.oldIds) expect(rows.find((r: any) => r.id === old).evidenceStatus).toBe('APPROVED');
        }));

        it(serviceType + ': rejects changed evidence between read and approval and rolls back supersession', async () => isolated(serviceType, async f => {
            const id = await f.insert(f.required[0].type, 'PENDING', new Date(f.now.getTime() - f.day), new Date(f.now.getTime() + 30 * f.day));
            const changedStart = new Date(f.now.getTime() + f.day);
            f.beforeNextReview(async () => { await f.tx.$executeRawUnsafe('UPDATE service_case_entries SET "evidenceValidFrom"=$1 WHERE id=$2', changedStart, id); });
            await expect(f.operations.adminReviewCapabilityEvidence(f.admin.id, f.capability.id, id, { status: 'APPROVED', expectedVersion: await f.version(id) })).rejects.toBeInstanceOf(ConflictException);
            const rows = await f.tx.$queryRawUnsafe('SELECT id, "evidenceStatus", "evidenceValidFrom", "evidenceReviewedAt" FROM service_case_entries WHERE "entityId"=$1', f.capability.id);
            expect(rows.find((r: any) => r.id === id)).toMatchObject({ evidenceStatus: 'PENDING', evidenceValidFrom: changedStart, evidenceReviewedAt: null });
            for (const old of f.oldIds) expect(rows.find((r: any) => r.id === old).evidenceStatus).toBe('APPROVED');
            expect(await f.tx.contractorCapability.findUnique({ where: { id: f.capability.id } })).toEqual(f.capability);
        }));
    }

    for (const type of [ServiceType.DELIVERY, ServiceType.INSPECTION]) {
        it(type + ': unchanged ready application activates once with the reviewed expiry and shared identity', async () => isolated(type, async f => {
            await f.tx.user.update({ where: { id: f.owner.id }, data: { stripeConnectAccountId: 'acct_synthetic_review' } });
            await f.tx.contractorCapability.update({ where: { id: f.capability.id }, data: { status: 'PENDING', verificationStatus: 'READY', jobNationwide: true } });
            const notify = jest.fn().mockResolvedValue(null), sendEmail = jest.fn().mockResolvedValue({});
            const payments = { refreshConnectAccountReadiness: jest.fn().mockResolvedValue({ ready: true }) };
            const service = new ServicesService(f.client, { create: notify } as any, { sendBrandedEmail: sendEmail } as any, payments as any, { get: () => undefined } as any);
            const approved = await service.adminReviewCapability(f.admin.id, f.capability.id, { status: 'APPROVED' } as any);
            expect(approved).toMatchObject({ status: 'APPROVED', verificationStatus: 'VERIFIED', reviewedById: f.admin.id, verificationExpiresAt: new Date(f.now.getTime() + 7 * f.day) });
            expect(notify).toHaveBeenCalledTimes(1); expect(sendEmail).toHaveBeenCalledTimes(1);
            expect(payments.refreshConnectAccountReadiness).toHaveBeenCalledWith('acct_synthetic_review');
            expect(await f.tx.contractorCapability.count({ where: { contractorId: f.capability.contractorId, serviceType: type } })).toBe(1);
        }));
        for (const decision of ['SUSPENDED', 'REJECTED', 'PENDING'] as const) {
            it(type + ': stale approval preserves a newer ' + decision + ' review during payout verification', async () => isolated(type, async f => {
                await f.tx.user.update({ where: { id: f.owner.id }, data: { stripeConnectAccountId: 'acct_synthetic_review' } });
                const kycBefore = await f.tx.dealerKyc.findUnique({ where: { id: f.kyc.id } });
                await f.tx.contractorCapability.update({ where: { id: f.capability.id }, data: { status: 'PENDING', verificationStatus: 'READY', jobNationwide: true } });
                const notify = jest.fn().mockResolvedValue(null), sendEmail = jest.fn().mockResolvedValue({});
                let newer: any;
                const payments = { refreshConnectAccountReadiness: jest.fn(async () => {
                    newer = await f.tx.contractorCapability.update({ where: { id: f.capability.id }, data: { status: decision, reviewNote: 'Newer administrator decision', updatedAt: new Date(f.now.getTime() + 1000) } });
                    return { ready: true };
                }) };
                const service = new ServicesService(f.client, { create: notify } as any, { sendBrandedEmail: sendEmail } as any, payments as any, { get: () => undefined } as any);
                await expect(service.adminReviewCapability(f.admin.id, f.capability.id, { status: 'APPROVED' } as any)).rejects.toBeInstanceOf(ConflictException);
                expect(await f.tx.contractorCapability.findUnique({ where: { id: f.capability.id } })).toEqual(newer);
                expect(notify).not.toHaveBeenCalled(); expect(sendEmail).not.toHaveBeenCalled();
                expect(await f.tx.dealerKyc.findUnique({ where: { id: f.kyc.id } })).toEqual(kycBefore);
            }));
        }
    }

    it('expanded constraint retains every legacy type and rejects unknown evidence', async () => isolated(ServiceType.INSPECTION, async f => {
        for (const type of ['BUSINESS_IDENTITY', 'DELIVERY_BUSINESS_INSURANCE', 'DELIVERY_GOODS_IN_TRANSIT', 'INSPECTION_BUSINESS_INSURANCE', 'INSPECTION_QUALIFICATION', 'FINANCE_REGULATORY_AUTHORITY', 'WARRANTY_REGULATORY_AUTHORITY', 'WARRANTY_PRODUCT_AUTHORITY']) {
            await f.insert(type, 'PENDING', null, new Date(f.now.getTime() + f.day));
        }
        await f.tx.$executeRawUnsafe('SAVEPOINT invalid_evidence_type');
        await expect(f.insert('UNKNOWN_INSURANCE', 'PENDING', null, new Date(f.now.getTime() + f.day))).rejects.toThrow();
        await f.tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT invalid_evidence_type');
        expect(await f.tx.$queryRawUnsafe("SELECT convalidated FROM pg_constraint WHERE conname='service_case_entries_evidence_type_check' AND conrelid='public.service_case_entries'::regclass")).toEqual([{ convalidated: true }]);
    }));

});
