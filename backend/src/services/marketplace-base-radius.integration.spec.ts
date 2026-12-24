import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PrismaService } from '../prisma/prisma.service';
import { dealerWorkspaceRequests } from '../dealers/dealer-workspace-context';
import { BusinessOperatingBaseService } from './business-operating-base.service';
import { MarketplaceCatalogueService } from './marketplace-catalogue.service';
import { MarketplaceReservationsService } from './marketplace-reservations.service';
import { MarketplaceBookingsService } from './marketplace-bookings.service';
import { draftFixture } from './marketplace-offering.test-fixture';

const integration = process.env.TRADE_POSTGRES_TEST === '1' ? describe : describe.skip;
integration('BASE_RADIUS: real PostgreSQL quote, hold and booking authority', () => {
    let db: PrismaService, bases: BusinessOperatingBaseService, catalogue: MarketplaceCatalogueService;
    let reservations: MarketplaceReservationsService, bookings: MarketplaceBookingsService;
    let f: any, scope: any, flags: Record<string, string>;
    const inside = { latitude: 52.495, longitude: -1.9 }, outside = { latitude: 53.49, longitude: -2 };
    const route = { collectionPostcode: 'B19 1ES', destinationPostcode: 'B20 3AA', distanceMillimetres: 1609344,
        source: 'GOOGLE_ROUTES', attribution: 'Synthetic route; no external call', precision: 'ADDRESS_ESTIMATE' };
    const input = { collectionPostcode: 'B19 1ES', destinationPostcode: 'B20 3AA', vehicleType: 'CAR', vehicleCondition: 'RUNNING',
        collectionAddress: '10 Synthetic Road B19 1ES', destinationAddress: '20 Synthetic Road B20 3AA' };
    const user = (role: any) => db.user.create({ data: { email: 'radius-' + randomUUID() + '@invalid.example',
        passwordHash: 'SYNTHETIC', role, isEmailVerified: true } });
    const own = <T>(fn: () => T): T => dealerWorkspaceRequests.run({ user: { id: f.owner.id },
        headers: { 'x-carmazium-workspace': 'dealer:' + f.business.id } }, fn);
    const withdraw = () => bases.withdraw(f.admin.id, f.capability.id, f.approval.id, {
        expectedRevision: f.approval.revision, expectedReviewVersion: f.approval.reviewVersion,
        reason: 'Synthetic operating-base authority withdrawal for regression.' });
    const quote = () => catalogue.quote(f.customer.id, f.revision.id, input);
    const date = () => new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
    const reserve = async (q: any) => {
        const available = await reservations.availability(f.customer.id, q.id, date());
        const window = available.windows.find(w => w.remaining > 0);
        if (!window) throw Error('Synthetic fixture has no available window');
        return reservations.reserve(f.customer.id, q.id, { date: date(), startMinute: window.startMinute,
            endMinute: window.endMinute, acceptedGrossPence: q.price.grossPence });
    };
    const vehicle = (q: any) => ({ acceptedGrossPence: q.price.grossPence, vehicleRegistration: 'TEST123',
        vehicleDetails: 'Synthetic radius service vehicle' });

    beforeAll(async () => {
        const url = new URL(process.env.DATABASE_URL || '');
        if (url.hostname !== '127.0.0.1' || url.port !== '5432' || ![
            '/carmazium_damage_qa', '/carmazium_damage_qa_base_radius_20261205', '/carmazium_damage_qa_radius_regression_20261205',
        ].includes(url.pathname)) throw Error('Disposable local CI database only');
        db = new PrismaService();
        for (const migration of ['20261205040000_business_operating_base_phase_one', '20261205050000_business_operating_base_withdrawal']) {
            for (const statement of readFileSync(resolve(__dirname, '../../prisma/migrations/' + migration + '/migration.sql'), 'utf8').split('-- statement-break'))
                if (statement.trim()) await db.$executeRawUnsafe(statement);
        }
        // The local template predates these customer-permission tables; CI db push
        // creates them. Only bootstrap absent tables, preserving all existing data.
        for (const [table, migration] of [
            ['service_customer_permissions', '20261204210000_service_customer_permissions'],
            ['service_customer_action_events', '20261204215000_service_customer_action_events'],
        ]) {
            const [found] = await db.$queryRaw<any[]>(Prisma.sql`SELECT to_regclass(${table})::text AS name`);
            if (!found.name) for (const statement of readFileSync(resolve(__dirname, '../../prisma/migrations/' + migration + '/migration.sql'), 'utf8').split('-- statement-break'))
                if (statement.trim()) await db.$executeRawUnsafe(statement);
        }
    });
    beforeEach(async () => {
        flags = { TRADEXCHANGE_MARKETPLACE_ENABLED: 'true', TRADEXCHANGE_BASE_RADIUS_COVERAGE_ENABLED: 'true',
            TRADEXCHANGE_ROUTE_SNAPSHOT_APPROVED: 'true', TRADEXCHANGE_CAPACITY_HOLDS_ENABLED: 'true',
            TRADEXCHANGE_DIRECT_BOOKINGS_ENABLED: 'true' };
        const config = { get: (key: string) => flags[key] } as any;
        const [owner, admin, customer] = await Promise.all([user('DEALER'), user('ADMIN'), user('BUYER')]);
        const business = await db.dealerProfile.create({ data: { userId: owner.id,
            companyName: 'Synthetic radius ' + randomUUID(), vatNumber: randomUUID(), isVerified: true,
            businessAddress: '10 Synthetic Base Road B19 1ES', deliveryServicesEnabled: true } });
        const kyc = await db.dealerKyc.create({ data: { dealerProfileId: business.id, status: 'APPROVED',
            companyHouseName: 'Synthetic radius business', representativeName: 'Synthetic owner', representativePosition: 'Owner',
            vatNumber: randomUUID(), companyRegistrationNumber: 'SYNTHETIC', personOfSignificantControl: 'Synthetic owner',
            directorName: 'Synthetic owner', businessWebsite: 'https://example.invalid',
            businessRegisteredAddress: business.businessAddress!, tradingAddress: business.businessAddress!,
            proofOfAddressPath: business.id + '/proofOfAddress/' + randomUUID() + '.pdf' } });
        const provider = await db.contractorProfile.create({ data: { userId: owner.id, businessName: business.companyName,
            serviceTypes: ['DELIVERY'], certifications: [] } });
        const capability = await db.contractorCapability.create({ data: { contractorId: provider.id, serviceType: 'DELIVERY',
            status: 'APPROVED', verificationStatus: 'VERIFIED', verificationExpiresAt: new Date(Date.now() + 30 * 86400000) } });
        const configuration = draftFixture();
        configuration.collectionCoverage = { kind: 'BASE_RADIUS', miles: 10 };
        configuration.destinationCoverage = { kind: 'BASE_RADIUS', miles: 10 };
        configuration.availability!.weekly = Array.from({ length: 7 }, (_, day) => ({ day, startMinute: 540, endMinute: 1020, capacity: 5 }));
        const revision = await db.serviceOfferingRevision.create({ data: { capabilityId: capability.id, category: 'delivery',
            revision: 1, configuration: configuration as any, createdById: owner.id } });
        f = { owner, admin, customer, business, kyc, provider, capability, revision };
        bases = new BusinessOperatingBaseService(db, { signPath: jest.fn() } as any);
        const current = await own(() => bases.get(owner.id, capability.id));
        const submission = await own(() => bases.submit(owner.id, capability.id, { expectedRevision: current.currentRevision,
            addressSource: 'BUSINESS_ADDRESS', latitude: 52.49, longitude: -1.91, accuracyMetres: 10,
            capturedAt: new Date().toISOString(), firstPartyAtPremises: true, useExistingPrivateAddressProof: true }));
        f.approval = await bases.review(admin.id, capability.id, submission.id, { expectedRevision: submission.revision,
            expectedReviewVersion: submission.reviewVersion, decision: 'APPROVED', evidenceReviewed: true,
            pointCorroborated: true, reviewNote: 'Synthetic verified private address proof and premises capture.' });
        catalogue = new MarketplaceCatalogueService(db, config, { consume: jest.fn() } as any, bases);
        scope = { verifyProperty: jest.fn(async () => ({ placeId: 'private-synthetic-place', point: inside })),
            addressRoute: jest.fn(async () => route), postcodeRoute: jest.fn(async (collectionPostcode: string, destinationPostcode: string) => ({ ...route, collectionPostcode, destinationPostcode, precision: 'POSTCODE_ESTIMATE' })), dispose: jest.fn() };
        jest.spyOn((catalogue as any).routing, 'createRequestContext').mockReturnValue(scope);
        jest.spyOn((catalogue as any).routing, 'postcodeRoute').mockImplementation(async (...args: any[]) => ({ ...route, collectionPostcode: args[0], destinationPostcode: args[1], precision: 'POSTCODE_ESTIMATE' }));
        reservations = new MarketplaceReservationsService(db, config, catalogue);
        bookings = new MarketplaceBookingsService(db, config, catalogue, reservations, {} as any, {} as any);
        await catalogue.publish(owner.id, revision.id, 'PUBLISH');
    });
    afterAll(async () => { await db?.$disconnect(); });

    it('includes a published radius candidate provisionally and keeps all private authority off the public wire', async () => {
        const listed = await catalogue.list({ businessUserId: f.owner.id, collectionPostcode: 'SW1A 1AA' });
        expect(listed.total).toBe(1); expect(listed.items[0].coverageRequiresAddress).toBe(true);
        const q = await quote();
        const stored = await db.marketplaceQuotationSnapshot.findUniqueOrThrow({ where: { id: q.id } });
        expect((stored.details as any).operatingBaseAuthority).toEqual({ businessId: f.business.id,
            submissionId: f.approval.id, revision: f.approval.revision });
        const wire = JSON.stringify({ listed, q });
        for (const value of [f.approval.id, f.kyc.proofOfAddressPath, 'operatingBaseAuthority', 'accuracyMetres', 'latitude', 'longitude', 'private-synthetic-place'])
            expect(wire).not.toContain(value);
        expect(JSON.stringify(stored)).not.toMatch(/private-synthetic-place|accuracyMetres|latitude|longitude/);
        await expect(db.marketplaceQuotationSnapshot.update({ where: { id: q.id }, data: { details: {} } })).rejects.toThrow('append-only');
    });
    it.each(['collection', 'destination'])('rejects an outside %s before saving a quotation', async endpoint => {
        scope.verifyProperty.mockImplementation(async (postcode: string) => ({ placeId: 'private-synthetic-place',
            point: (postcode === input.collectionPostcode) === (endpoint === 'collection') ? outside : inside }));
        await expect(quote()).rejects.toBeInstanceOf(BadRequestException);
        expect(await db.marketplaceQuotationSnapshot.count({ where: { revisionId: f.revision.id } })).toBe(0);
        expect(scope.dispose).toHaveBeenCalledTimes(1);
    });
    it.each(['withdrawal', 'source-change'])('rejects %s committed during routing atomically', async change => {
        scope.addressRoute.mockImplementation(async () => {
            if (change === 'withdrawal') await withdraw();
            else await db.dealerProfile.update({ where: { id: f.business.id }, data: { businessAddress: '30 Synthetic Base Road B19 1ES' } });
            return route;
        });
        await expect(quote()).rejects.toBeInstanceOf(ConflictException);
        expect(await db.marketplaceQuotationSnapshot.count({ where: { revisionId: f.revision.id } })).toBe(0);
    });
    it.each(['withdrawal', 'source-change'])('rejects a new hold after %s without altering its immutable quotation', async change => {
        const q = await quote();
        const before = await db.marketplaceQuotationSnapshot.findUniqueOrThrow({ where: { id: q.id } });
        if (change === 'withdrawal') await withdraw();
        else await db.dealerProfile.update({ where: { id: f.business.id }, data: { businessAddress: '30 Synthetic Base Road B19 1ES' } });
        await expect(reservations.reserve(f.customer.id, q.id, { date: date(), startMinute: 540, endMinute: 1020,
            acceptedGrossPence: q.price.grossPence })).rejects.toBeInstanceOf(ConflictException);
        expect(await db.marketplaceCapacityHold.count({ where: { quotationId: q.id } })).toBe(0);
        expect(await db.marketplaceQuotationSnapshot.findUniqueOrThrow({ where: { id: q.id } })).toEqual(before);
    });
    it('rejects hold conversion after withdrawal and creates no accepted job', async () => {
        const q = await quote(), hold = await reserve(q);
        await withdraw();
        await expect(bookings.create(f.customer.id, hold.id, vehicle(q))).rejects.toBeInstanceOf(ConflictException);
        expect(await db.marketplaceBooking.count({ where: { holdId: hold.id } })).toBe(0);
        expect(await db.serviceJob.count({ where: { customerId: f.customer.id } })).toBe(0);
    });
    it('keeps whole-KYC eligibility independent of an otherwise current approved base', async () => {
        const q = await quote();
        await db.dealerKyc.update({ where: { id: f.kyc.id }, data: { status: 'PENDING' } });
        expect((await bases.resolveApprovedBases([f.business.id])).has(f.business.id)).toBe(true);
        await expect(reserve(q)).rejects.toBeInstanceOf(ConflictException);
        expect(await db.marketplaceCapacityHold.count({ where: { quotationId: q.id } })).toBe(0);
    });
    it('fails closed for a historical base-dependent quotation with no private authority stamp', async () => {
        const q = await quote(), stored = await db.marketplaceQuotationSnapshot.findUniqueOrThrow({ where: { id: q.id } });
        const details = { ...(stored.details as Record<string, any>) }; delete details.operatingBaseAuthority;
        const id = randomUUID();
        await db.marketplaceQuotationSnapshot.create({ data: { id, customerId: f.customer.id, revisionId: f.revision.id,
            expiresAt: stored.expiresAt, details, snapshot: { ...(stored.snapshot as Record<string, any>), id } } });
        await expect(reservations.availability(f.customer.id, id, date())).rejects.toBeInstanceOf(ConflictException);
        expect(await db.marketplaceCapacityHold.count({ where: { quotationId: id } })).toBe(0);
    });
    it('preserves accepted-booking recovery, access and confirmation after withdrawal with the radius flag off', async () => {
        const q = await quote(), hold = await reserve(q);
        const booking = await bookings.create(f.customer.id, hold.id, vehicle(q));
        await withdraw(); flags.TRADEXCHANGE_BASE_RADIUS_COVERAGE_ENABLED = 'false';
        const resolver = jest.spyOn(bases, 'resolveApprovedBases').mockRejectedValue(new Error('Must not resolve for accepted obligations'));
        expect((await bookings.create(f.customer.id, hold.id, vehicle(q))).jobId).toBe(booking.jobId);
        expect((await bookings.get(f.customer.id, booking.jobId)).jobId).toBe(booking.jobId);
        expect((await bookings.act(f.owner.id, booking.jobId, 'CONFIRM')).status).toBe('AWAITING_PAYMENT');
        expect(resolver).not.toHaveBeenCalled();
        expect(await db.marketplaceBooking.count({ where: { holdId: hold.id } })).toBe(1);
        expect((await db.serviceJob.findUniqueOrThrow({ where: { id: booking.jobId } })).acceptedAt).not.toBeNull();
    });
});
