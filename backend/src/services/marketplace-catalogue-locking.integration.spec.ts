import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PrismaService } from '../prisma/prisma.service';
import { MarketplaceCatalogueService } from './marketplace-catalogue.service';
import { draftFixture } from './marketplace-offering.test-fixture';

const integration = process.env.TRADE_POSTGRES_TEST === '1' ? describe : describe.skip;
const deferred = () => { let resolve!: () => void; const promise = new Promise<void>(r => { resolve = r; }); return { promise, resolve }; };
const sqlState = (error: any) => error?.code === 'P2010' ? error.meta?.code : error?.code;

integration('Catalogue authority: PostgreSQL locking and canonical bindings', () => {
    let db: PrismaService, service: MarketplaceCatalogueService, f: any;
    const user = () => db.user.create({ data: { email: 'catalogue-lock-' + randomUUID() + '@invalid.example',
        passwordHash: 'SYNTHETIC', role: 'DEALER', isEmailVerified: true } });
    const createKyc = (businessId: string) => db.dealerKyc.create({ data: { dealerProfileId: businessId,
        status: 'APPROVED', companyHouseName: 'Synthetic lock business', representativeName: 'Synthetic owner',
        representativePosition: 'Owner', vatNumber: randomUUID(), companyRegistrationNumber: 'SYNTHETIC',
        personOfSignificantControl: 'Synthetic owner', directorName: 'Synthetic owner',
        businessWebsite: 'https://example.invalid', businessRegisteredAddress: '10 Synthetic Road, Birmingham B19 1ES',
        tradingAddress: '20 Synthetic Road, Birmingham B19 1ES',
        proofOfAddressPath: businessId + '/proofOfAddress/' + randomUUID() + '.pdf' } });
    const fixture = async (withOffering = true) => {
        const owner = await user();
        const business = await db.dealerProfile.create({ data: { userId: owner.id, companyName: 'Synthetic lock business',
            vatNumber: randomUUID(), businessAddress: '10 Synthetic Road, Birmingham B19 1ES',
            isVerified: true, deliveryServicesEnabled: true } });
        const kyc = await createKyc(business.id);
        const provider = await db.contractorProfile.create({ data: { userId: owner.id, businessName: 'Synthetic lock business',
            serviceTypes: ['DELIVERY'], certifications: [] } });
        if (!withOffering) return { owner, business, kyc, provider };
        const capability = await db.contractorCapability.create({ data: { contractorId: provider.id, serviceType: 'DELIVERY',
            status: 'APPROVED', verificationStatus: 'VERIFIED', verificationExpiresAt: new Date(Date.now() + 86400000) } });
        const configuration = draftFixture(); configuration.collectionCoverage = { kind: 'UK_NATIONWIDE' };
        const revision = await db.serviceOfferingRevision.create({ data: { capabilityId: capability.id, category: 'delivery',
            revision: 1, configuration: configuration as any, createdById: owner.id } });
        await db.$executeRaw(Prisma.sql`INSERT INTO service_offering_publications ("revisionId", "actorUserId", action)
            VALUES (${revision.id}, ${owner.id}, 'PUBLISH')`);
        return { owner, business, kyc, provider, capability, revision };
    };
    beforeAll(async () => {
        const url = new URL(process.env.DATABASE_URL || '');
        if (url.hostname !== '127.0.0.1' || url.port !== '5432' || ![
            '/carmazium_damage_qa', '/carmazium_damage_qa_catalogue_locks_20261205', '/carmazium_damage_qa_radius_regression_20261205',
        ].includes(url.pathname)) throw Error('Disposable local CI database only');
        db = new PrismaService();
        // Exercise the actual KYC -> business trigger, including db-push CI schemas.
        const sql = readFileSync(resolve(__dirname, '../../prisma/migrations/20261205040000_business_operating_base_phase_one/migration.sql'), 'utf8');
        for (const statement of sql.split('-- statement-break')) if (statement.trim()) await db.$executeRawUnsafe(statement);
        service = new MarketplaceCatalogueService(db, { get: (key: string) => key === 'TRADEXCHANGE_MARKETPLACE_ENABLED' ? 'true' : undefined } as any);
    });
    beforeEach(async () => { f = await fixture(); });
    afterAll(async () => { await db?.$disconnect(); });

    it('rolls back a booking that already owns capability while a KYC writer owns KYC, without a wait cycle', async () => {
        const kycLocked = deferred(), kycAttempt = deferred();
        const writer = db.$transaction(async tx => {
            await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '2500ms'");
            await tx.$queryRaw(Prisma.sql`SELECT id FROM dealer_kycs WHERE id = ${f.kyc.id} FOR UPDATE`);
            kycLocked.resolve();
            await kycAttempt.promise;
            await tx.dealerKyc.update({ where: { id: f.kyc.id }, data: { tradingAddress: '30 Synthetic Road, Birmingham B19 1ES' } });
            // A real writer can need capability after its KYC/business work.
            await tx.$queryRaw(Prisma.sql`SELECT id FROM contractor_capabilities WHERE id = ${f.capability.id} FOR UPDATE`);
            return (await tx.contractorCapability.findUniqueOrThrow({ where: { id: f.capability.id } })).status;
        }, { timeout: 6000 });
        await kycLocked.promise;
        const booking = db.$transaction(async tx => {
            await tx.contractorCapability.update({ where: { id: f.capability.id }, data: { status: 'SUSPENDED' } });
            const observed = new Proxy(tx, { get(target, key) {
                if (key !== '$queryRaw') return (target as any)[key];
                return async (sql: Prisma.Sql) => {
                    if (sql.sql.includes('SELECT id FROM dealer_kycs')) kycAttempt.resolve();
                    return target.$queryRaw(sql);
                };
            } });
            await service.lockReservationRevision(observed, f.revision.id, true);
        }, { timeout: 6000 });
        const [written, booked] = await Promise.allSettled([writer, booking]);
        expect(booked.status).toBe('rejected');
        if (booked.status === 'rejected') expect(booked.reason).toBeInstanceOf(ConflictException);
        expect(written).toEqual({ status: 'fulfilled', value: 'APPROVED' });
        expect((await db.dealerProfile.findUniqueOrThrow({ where: { id: f.business.id } })).operatingBaseRevision)
            .toBe(f.business.operatingBaseRevision + 2); // initial KYC insert + the concurrent source edit
        await expect(db.$transaction(tx => service.lockReservationRevision(tx, f.revision.id, false, { vehicleCondition: 'RUNNING' }))).resolves.toMatchObject({ id: f.revision.id });
    });

    it.each(['capability', 'provider', 'user', 'business', 'kyc'] as const)(
        'retains the %s eligibility lock through the outer commit', async authority => {
            const locked = deferred(), release = deferred();
            const admission = db.$transaction(async tx => {
                const row = await service.lockReservationRevision(tx, f.revision.id, false, { vehicleCondition: 'RUNNING' });
                locked.resolve(); await release.promise; return row.id;
            }, { timeout: 6000 });
            await locked.promise;
            const mutations = {
                capability: Prisma.sql`UPDATE contractor_capabilities SET status = 'SUSPENDED' WHERE id = ${f.capability.id}`,
                provider: Prisma.sql`UPDATE contractor_profiles SET "deletedAt" = CURRENT_TIMESTAMP WHERE id = ${f.provider.id}`,
                user: Prisma.sql`UPDATE users SET "isEmailVerified" = false WHERE id = ${f.owner.id}`,
                business: Prisma.sql`UPDATE dealer_profiles SET "isVerified" = false WHERE id = ${f.business.id}`,
                // A whole-KYC status edit need not alter operatingBaseRevision.
                kyc: Prisma.sql`UPDATE dealer_kycs SET status = 'PENDING' WHERE id = ${f.kyc.id}`,
            };
            try {
                const result = await db.$transaction(async tx => {
                    await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '200ms'");
                    await tx.$executeRaw(mutations[authority]);
                }).then(() => null, error => error);
                expect(sqlState(result)).toBe('55P03');
            } finally { release.resolve(); }
            await expect(admission).resolves.toBe(f.revision.id);
            await db.$executeRaw(mutations[authority]);
            await expect(db.$transaction(tx => service.lockReservationRevision(tx, f.revision.id, false, { vehicleCondition: 'RUNNING' }))).rejects.toThrow();
        });

    // Pause immediately after the untrusted identity capture. Another session
    // changes the canonical graph before any authority locks are acquired.
    const raceCandidate = (change: () => Promise<unknown>) => db.$transaction(async tx => {
        let first = true;
        const observed = new Proxy(tx, { get(target, key) {
            if (key !== '$queryRaw') return (target as any)[key];
            return async (sql: Prisma.Sql) => {
                const rows = await target.$queryRaw(sql);
                if (first) { first = false; await change(); }
                return rows;
            };
        } });
        return service.lockReservationRevision(observed, f.revision.id);
    }, { timeout: 6000 });

    it('rejects capability reparenting between candidate capture and locks', async () => {
        const other = await fixture(false);
        await expect(raceCandidate(() => db.contractorCapability.update({ where: { id: f.capability.id },
            data: { contractorId: other.provider.id } }))).rejects.toBeInstanceOf(ConflictException);
    });
    it('rejects provider/user/business rebinding between candidate capture and locks', async () => {
        const other = await fixture(false);
        // Free the target owner from its synthetic provider, then rebind this one.
        const third = await user();
        await db.contractorProfile.update({ where: { id: other.provider.id }, data: { userId: third.id } });
        await expect(raceCandidate(() => db.contractorProfile.update({ where: { id: f.provider.id },
            data: { userId: other.owner.id } }))).rejects.toBeInstanceOf(ConflictException);
    });
    it('rejects an approved KYC replacement instead of admitting its unlocked row', async () => {
        await expect(raceCandidate(async () => {
            await db.dealerKyc.delete({ where: { id: f.kyc.id } });
            await createKyc(f.business.id);
        })).rejects.toBeInstanceOf(ConflictException);
    });
    it('rejects a newly inserted KYC when the captured binding had no KYC', async () => {
        await db.dealerKyc.delete({ where: { id: f.kyc.id } });
        await expect(raceCandidate(() => createKyc(f.business.id))).rejects.toBeInstanceOf(ConflictException);
    });
    it('does not admit a business with no KYC', async () => {
        await db.dealerKyc.delete({ where: { id: f.kyc.id } });
        await expect(db.$transaction(tx => service.lockReservationRevision(tx, f.revision.id, false, { vehicleCondition: 'RUNNING' }))).rejects.toBeInstanceOf(ConflictException);
    });
});

describe('Catalogue lock error classification', () => {
    const binding = { capabilityId: 'cap', contractorId: 'provider', businessUserId: 'user', businessId: 'business', kycId: 'kyc' };
    it('rejects a vanished KYC lock target before another query can match it again', async () => {
        const tx = { $queryRaw: jest.fn().mockResolvedValueOnce([binding]).mockResolvedValueOnce([]) };
        const service = new MarketplaceCatalogueService({} as any, { get: () => 'true' } as any);
        await expect(service.lockReservationRevision(tx as any, 'revision')).rejects.toBeInstanceOf(ConflictException);
        expect(tx.$queryRaw).toHaveBeenCalledTimes(2);
    });
    it('recaptures the canonical graph after the locking join', async () => {
        const tx = { $queryRaw: jest.fn().mockResolvedValueOnce([binding])
            .mockResolvedValueOnce([{ id: binding.kycId }]).mockResolvedValueOnce([binding])
            .mockResolvedValueOnce([{ ...binding, contractorId: 'replacement-provider' }]) };
        const service = new MarketplaceCatalogueService({} as any, { get: () => 'true' } as any);
        await expect(service.lockReservationRevision(tx as any, 'revision')).rejects.toBeInstanceOf(ConflictException);
        expect(tx.$queryRaw).toHaveBeenCalledTimes(4);
    });
    it.each([{ code: '55P03' }, { code: 'P2010', meta: { code: '55P03' } }])('maps only an actual lock SQLSTATE to a conflict (%j)', async error => {
        const tx = { $queryRaw: jest.fn().mockResolvedValueOnce([binding]).mockRejectedValueOnce(error) };
        const service = new MarketplaceCatalogueService({} as any, { get: () => 'true' } as any);
        await expect(service.lockReservationRevision(tx as any, 'revision')).rejects.toBeInstanceOf(ConflictException);
        expect(tx.$queryRaw).toHaveBeenCalledTimes(2);
    });
    it.each([{ code: 'P2010', meta: { code: '23505' } }, { code: '40P01' }, new Error('55P03 in unrelated text')])(
        'preserves unrelated database errors (%j)', async error => {
            const tx = { $queryRaw: jest.fn().mockResolvedValueOnce([binding]).mockRejectedValueOnce(error) };
            const service = new MarketplaceCatalogueService({} as any, { get: () => 'true' } as any);
            await expect(service.lockReservationRevision(tx as any, 'revision')).rejects.toBe(error);
        });
});
