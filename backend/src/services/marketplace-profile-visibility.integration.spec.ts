import { ConflictException, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ProfilesService } from '../profiles/profiles.service';
import { MarketplaceCatalogueService } from './marketplace-catalogue.service';
import { MarketplaceReservationsService } from './marketplace-reservations.service';
import { MarketplaceBookingsService } from './marketplace-bookings.service';
import { MarketplaceOfferingsService } from './marketplace-offerings.service';
import { draftFixture } from './marketplace-offering.test-fixture';

const integration = process.env.TRADE_POSTGRES_TEST === '1' ? describe : describe.skip;
const deferred = () => { let resolve!: () => void; const promise = new Promise<void>(r => { resolve = r; }); return { promise, resolve }; };
const sqlState = (error: any) => error?.code === 'P2010' ? error.meta?.code : error?.code;
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));
integration('Public profile visibility: actual PostgreSQL discovery and admission', () => {
    let db: PrismaService;
    const flags = { get: (key: string) => ['TRADEXCHANGE_MARKETPLACE_ENABLED', 'TRADEXCHANGE_ROUTE_SNAPSHOT_APPROVED', 'TRADEXCHANGE_PROVIDER_DRAFTS_ENABLED',
        'TRADEXCHANGE_CAPACITY_HOLDS_ENABLED', 'TRADEXCHANGE_DIRECT_BOOKINGS_ENABLED', 'TRADEXCHANGE_SANDBOX_CHECKOUT_ENABLED'].includes(key) ? 'true' : undefined } as any;
    const details = { collectionPostcode: 'B19 1ES', destinationPostcode: 'SW1A 1AA', vehicleType: 'CAR', vehicleCondition: 'RUNNING',
        collectionAddress: '10 Synthetic Road B19 1ES', destinationAddress: '20 Synthetic Road SW1A 1AA' };
    const bookingInput = { acceptedGrossPence: 5000, vehicleRegistration: 'TEST 123', vehicleDetails: 'Synthetic visibility car' };
    beforeAll(async () => {
        const url = new URL(process.env.DATABASE_URL || '');
        const ownedLocalTarget = url.pathname === '/carmazium_damage_qa_profile_visibility_20261205';
        const ciTarget = process.env.CI === 'true' && url.pathname === '/carmazium_damage_qa';
        if (url.hostname !== '127.0.0.1' || url.port !== '5432' || (!ownedLocalTarget && !ciTarget))
            throw Error('Exact disposable local visibility/CI database only');
        db = new PrismaService();
        // The isolated source fixture can predate this additive production column.
        // Replay the committed migration exactly, as the catalogue locking suite does.
        const migration = readFileSync(resolve(__dirname, '../../prisma/migrations/20261205040000_business_operating_base_phase_one/migration.sql'), 'utf8');
        for (const statement of migration.split('-- statement-break')) if (statement.trim()) await db.$executeRawUnsafe(statement);
    });
    afterAll(async () => { await db?.$disconnect(); });
    async function fixture() {
        const id = randomUUID();
        const owner = await db.user.create({ data: { email: 'visibility-owner-' + id + '@invalid.example', passwordHash: 'SYNTHETIC',
            role: 'DEALER', isEmailVerified: true, showPublicProfile: true, stripeConnectAccountId: 'acct_synthetic_visibility_' + id } });
        const customer = await db.user.create({ data: { email: 'visibility-customer-' + id + '@invalid.example', passwordHash: 'SYNTHETIC', role: 'BUYER' } });
        const business = await db.dealerProfile.create({ data: { userId: owner.id, companyName: 'Synthetic visibility ' + id,
            vatNumber: id, businessAddress: 'Private synthetic address B19 1ES', isVerified: true, deliveryServicesEnabled: true } });
        const kyc = await db.dealerKyc.create({ data: { dealerProfileId: business.id, status: 'APPROVED',
            companyHouseName: 'Synthetic', representativeName: 'Synthetic', representativePosition: 'Owner', vatNumber: id,
            companyRegistrationNumber: id, personOfSignificantControl: 'Synthetic', directorName: 'Synthetic',
            businessWebsite: 'https://example.invalid', businessRegisteredAddress: 'Synthetic only' } });
        const provider = await db.contractorProfile.create({ data: { userId: owner.id, serviceTypes: ['DELIVERY'], certifications: [] } });
        const capability = await db.contractorCapability.create({ data: { contractorId: provider.id, serviceType: 'DELIVERY',
            status: 'APPROVED', verificationStatus: 'VERIFIED', verificationExpiresAt: new Date(Date.now() + 365 * 86400000) } });
        const configuration = draftFixture(); configuration.collectionCoverage = { kind: 'UK_NATIONWIDE' };
        const revision = await db.serviceOfferingRevision.create({ data: { capabilityId: capability.id, category: 'delivery',
            revision: 1, configuration: configuration as any, createdById: owner.id } });
        await db.serviceOfferingPublication.create({ data: { revisionId: revision.id, actorUserId: owner.id, action: 'PUBLISH' } });
        const market = new MarketplaceCatalogueService(db, flags);
        const route = jest.spyOn((market as any).routing, 'addressRoute').mockImplementation(async (...args: any[]) => ({ collectionPostcode: args[0], destinationPostcode: args[1], precision: 'ADDRESS_ESTIMATE', distanceMillimetres: 2 * 1609344, attribution: 'Synthetic route only' }));
        const postcodeRoute = jest.spyOn((market as any).routing, 'postcodeRoute').mockImplementation(async (...args: any[]) => ({ collectionPostcode: args[0], destinationPostcode: args[1], precision: 'POSTCODE_ESTIMATE', distanceMillimetres: 2 * 1609344, attribution: 'Synthetic route only' }));
        const holds = new MarketplaceReservationsService(db, flags, market);
        const startCheckout = jest.fn().mockResolvedValue('https://checkout.invalid/synthetic-visibility');
        const payments = { isStripeInTestMode: () => true, getStripeClient: async () => ({ balance: { retrieve: async () => ({ livemode: false }) } }),
            refreshConnectAccountReadiness: async () => ({ ready: true }) };
        const bookings = new MarketplaceBookingsService(db, flags, market, holds, payments as any,
            { startDirectBookingCheckout: startCheckout, recoverDirectBookingCheckoutSession: async () => undefined } as any);
        const next = new Date(); next.setUTCDate(next.getUTCDate() + ((8 - next.getUTCDay()) % 7 || 7));
        const date = next.toISOString().slice(0, 10), window = { date, startMinute: 540, endMinute: 1020, acceptedGrossPence: 5000 };
        const hide = () => db.user.update({ where: { id: owner.id }, data: { showPublicProfile: false } });
        return { owner, customer, business, kyc, provider, capability, revision, market, route, postcodeRoute, holds, bookings,
            startCheckout, date, window, hide, quote: () => market.quote(customer.id, revision.id, details) };
    }
    it.each(['hidden', 'user-deleted', 'business-deleted', 'provider-deleted', 'email-unverified'] as const)(
        'excludes %s from public discovery, comparison and new admission', async change => {
            const f = await fixture();
            expect((await f.market.list({ businessUserId: f.owner.id })).items).toHaveLength(1);
            if (change === 'hidden') await f.hide();
            else if (change === 'email-unverified') await db.user.update({ where: { id: f.owner.id }, data: { isEmailVerified: false } });
            else if (change === 'user-deleted') await db.user.update({ where: { id: f.owner.id }, data: { deletedAt: new Date() } });
            else if (change === 'business-deleted') await db.dealerProfile.update({ where: { id: f.business.id }, data: { deletedAt: new Date() } });
            else await db.contractorProfile.update({ where: { id: f.provider.id }, data: { deletedAt: new Date() } });
            expect(await f.market.list({ businessUserId: f.owner.id })).toMatchObject({ total: 0, items: [] });
            expect(await f.market.compare({ category: 'delivery', name: f.business.companyName, collectionPostcode: 'B19 1ES',
                destinationPostcode: 'SW1A 1AA', vehicleType: 'CAR', vehicleCondition: 'RUNNING' })).toMatchObject({ total: 0, items: [] });
            await expect(f.quote()).rejects.toThrow();
            await expect(db.$transaction(tx => f.market.lockReservationRevision(tx, f.revision.id, true, details))).rejects.toThrow();
            expect(f.route).not.toHaveBeenCalled(); expect(f.postcodeRoute).not.toHaveBeenCalled();
            expect(await db.marketplaceQuotationSnapshot.count({ where: { revisionId: f.revision.id } })).toBe(0);
            if (change === 'hidden' || change === 'user-deleted' || change === 'email-unverified')
                await expect(new ProfilesService(db).getPublicProfile(f.owner.id)).rejects.toBeInstanceOf(NotFoundException);
        });
    it('retains private owner drafts/readiness and PAUSE when the public profile is hidden', async () => {
        const f = await fixture(); await f.hide();
        expect((await new MarketplaceOfferingsService(db, flags).listMine(f.owner.id)).map(row => row.id)).toContain(f.revision.id);
        expect(await f.market.readiness(f.owner.id, f.revision.id)).toMatchObject({ eligible: false, reasons: ['publicProfileVisibility'] });
        await expect(f.market.publish(f.owner.id, f.revision.id, 'PUBLISH')).rejects.toThrow('publicProfileVisibility');
        await expect(f.market.publish(f.owner.id, f.revision.id, 'PAUSE')).resolves.toMatchObject({ published: false });
    });
    it('filters 501 hidden profiles before the candidate cap and paginates only visible providers', async () => {
        const prefix = 'Visibility-scale-' + randomUUID();
        const records = Array.from({ length: 523 }, (_, i) => ({ id: randomUUID(), businessId: randomUUID(), providerId: randomUUID(),
            capId: randomUUID(), revisionId: randomUUID(), i, name: prefix + '-' + String(i).padStart(4, '0') }));
        await db.$transaction(async tx => {
            await tx.user.createMany({ data: records.map(p => ({ id: p.id, email: p.id + '@invalid.example', passwordHash: 'SYNTHETIC',
                role: 'DEALER', isEmailVerified: true, showPublicProfile: p.i >= 501 })) });
            await tx.dealerProfile.createMany({ data: records.map(p => ({ id: p.businessId, userId: p.id, companyName: p.name,
                vatNumber: p.id, isVerified: true, businessAddress: 'Synthetic private address B19 1ES', deliveryServicesEnabled: true })) });
            await tx.dealerKyc.createMany({ data: records.map(p => ({ dealerProfileId: p.businessId, status: 'APPROVED', companyHouseName: 'Synthetic',
                representativeName: 'Synthetic', representativePosition: 'Owner', vatNumber: p.id, companyRegistrationNumber: p.id,
                personOfSignificantControl: 'Synthetic', directorName: 'Synthetic', businessWebsite: 'https://example.invalid', businessRegisteredAddress: 'Synthetic' })) });
            await tx.contractorProfile.createMany({ data: records.map(p => ({ id: p.providerId, userId: p.id, serviceTypes: ['DELIVERY'], certifications: [] })) });
            await tx.contractorCapability.createMany({ data: records.map(p => ({ id: p.capId, contractorId: p.providerId, serviceType: 'DELIVERY',
                status: 'APPROVED', verificationStatus: 'VERIFIED', verificationExpiresAt: new Date(Date.now() + 86400000) })) });
            const configuration = draftFixture(); configuration.collectionCoverage = { kind: 'UK_NATIONWIDE' };
            await tx.serviceOfferingRevision.createMany({ data: records.map(p => ({ id: p.revisionId, capabilityId: p.capId, category: 'delivery',
                revision: 1, configuration: configuration as any, createdById: p.id })) });
            await tx.serviceOfferingPublication.createMany({ data: records.map(p => ({ revisionId: p.revisionId, actorUserId: p.id, action: 'PUBLISH' })) });
        }, { timeout: 30000 });
        const market = new MarketplaceCatalogueService(db, flags);
        const first = await market.list({ name: prefix }), second = await market.list({ name: prefix, page: '2' });
        expect(first.total).toBe(22); expect(first.items).toHaveLength(20); expect(second.items).toHaveLength(2);
        expect([...first.items, ...second.items].map(p => p.businessUserId)).toEqual(records.slice(501).map(p => p.id));
    }, 45000);
    it('rechecks visibility after the route and does not persist a quotation from the earlier public read', async () => {
        const f = await fixture();
        f.route.mockImplementation(async (...args: any[]) => { await f.hide(); return { collectionPostcode: args[0], destinationPostcode: args[1], precision: 'ADDRESS_ESTIMATE', distanceMillimetres: 1609344, attribution: 'Synthetic' }; });
        await expect(f.quote()).rejects.toThrow('eligibility changed');
        expect(await db.marketplaceQuotationSnapshot.count({ where: { revisionId: f.revision.id } })).toBe(0);
    });
    it('blocks new availability, holds and hold conversion after visibility is withdrawn', async () => {
        const f = await fixture(), quote = await f.quote(); await f.hide();
        await expect(f.holds.availability(f.customer.id, quote.id, f.date)).rejects.toBeInstanceOf(ConflictException);
        await expect(f.holds.reserve(f.customer.id, quote.id, f.window)).rejects.toBeInstanceOf(ConflictException);
        expect(await db.marketplaceCapacityHold.count({ where: { quotationId: quote.id } })).toBe(0);
        await db.user.update({ where: { id: f.owner.id }, data: { showPublicProfile: true } });
        const hold = await f.holds.reserve(f.customer.id, quote.id, f.window); await f.hide();
        await expect(f.bookings.create(f.customer.id, hold.id, bookingInput)).rejects.toBeInstanceOf(ConflictException);
        expect(await db.marketplaceBooking.count({ where: { holdId: hold.id } })).toBe(0);
        expect(await db.serviceJob.count({ where: { customerId: f.customer.id } })).toBe(0);
        await expect(f.holds.cancel(f.customer.id, hold.id)).resolves.toBeDefined();
    });
    it('rejects a hide committed between candidate capture and locked admission', async () => {
        const f = await fixture();
        await expect(db.$transaction(async tx => {
            let first = true;
            const observed = new Proxy(tx, { get(target, key) {
                if (key !== '$queryRaw') return (target as any)[key];
                return async (sql: Prisma.Sql) => { const rows = await target.$queryRaw(sql);
                    if (first) { first = false; await f.hide(); } return rows; };
            } });
            return f.market.lockReservationRevision(observed, f.revision.id, false, details);
        })).rejects.toBeInstanceOf(ConflictException);
    });
    it('holds the user visibility lock through admission commit and rejects the next request after hiding', async () => {
        const f = await fixture(), locked = deferred(), release = deferred();
        const admission = db.$transaction(async tx => { const row = await f.market.lockReservationRevision(tx, f.revision.id, false, details);
            locked.resolve(); await release.promise; return row.id; }, { timeout: 6000 });
        await locked.promise;
        try {
            const failure = await db.$transaction(async tx => {
                await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '200ms'");
                await tx.$executeRaw(Prisma.sql`UPDATE users SET "showPublicProfile" = false WHERE id = ${f.owner.id}`);
            }).then(() => null, error => error);
            expect(sqlState(failure)).toBe('55P03');
        } finally { release.resolve(); }
        await expect(admission).resolves.toBe(f.revision.id);
        await f.hide();
        await expect(db.$transaction(tx => f.market.lockReservationRevision(tx, f.revision.id, false, details))).rejects.toBeInstanceOf(ConflictException);
    });
    it('keeps an existing booking readable, idempotent, confirmable and payable after profile hiding', async () => {
        const f = await fixture(), quote = await f.quote(), hold = await f.holds.reserve(f.customer.id, quote.id, f.window);
        const booking = await f.bookings.create(f.customer.id, hold.id, bookingInput);
        const snapshot = plain(await db.marketplaceQuotationSnapshot.findUniqueOrThrow({ where: { id: quote.id } }));
        const agreement = await db.serviceJob.findUniqueOrThrow({ where: { id: booking.jobId },
            select: { agreedAmountPence: true, platformFeePence: true, contractorAmountPence: true, description: true, customerId: true, contractorId: true } });
        await f.hide();
        expect((await f.market.list({ businessUserId: f.owner.id })).items).toEqual([]);
        expect((await f.bookings.get(f.customer.id, booking.jobId)).jobId).toBe(booking.jobId);
        expect((await f.bookings.create(f.customer.id, hold.id, bookingInput)).jobId).toBe(booking.jobId);
        expect(await f.bookings.act(f.owner.id, booking.jobId, 'CONFIRM')).toMatchObject({ status: 'AWAITING_PAYMENT', grossPence: 5000 });
        expect(await f.bookings.checkout(f.customer.id, booking.jobId)).toEqual({ checkoutUrl: 'https://checkout.invalid/synthetic-visibility', testMode: true });
        expect(f.startCheckout).toHaveBeenCalledWith(f.customer.id, booking.jobId);
        expect(await db.servicePayment.count({ where: { jobId: booking.jobId } })).toBe(1);
        expect(plain(await db.marketplaceQuotationSnapshot.findUniqueOrThrow({ where: { id: quote.id } }))).toEqual(snapshot);
        expect(await db.serviceJob.findUniqueOrThrow({ where: { id: booking.jobId },
            select: { agreedAmountPence: true, platformFeePence: true, contractorAmountPence: true, description: true, customerId: true, contractorId: true } })).toEqual(agreement);
        await db.contractorCapability.update({ where: { id: f.capability.id }, data: { verificationStatus: 'REVERIFICATION_REQUIRED' } });
        await expect(db.$transaction(tx => f.market.lockExistingBookingRevision(tx, f.revision.id, f.owner.id))).rejects.toBeInstanceOf(ConflictException);
    });
});
