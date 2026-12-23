import { ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PrismaService } from '../prisma/prisma.service';
import { MarketplaceOfferingsService } from './marketplace-offerings.service';
import { MarketplaceCatalogueService } from './marketplace-catalogue.service';
import { MarketplaceReservationsService } from './marketplace-reservations.service';
import { MarketplaceBookingsService } from './marketplace-bookings.service';
import { draftFixture } from './marketplace-offering.test-fixture';
import { OfferingCategory } from './marketplace-offering-config';

// Independent engine-only suite. Never use the existing shared CI/payment database.
// No reset, drop or external routing. Apply only existing publication/quote
// protection statements to the fresh, explicitly guarded synthetic database.
const enabled = process.env.TRADE_ENGINE_POSTGRES_TEST === '1';
const suite = enabled ? describe : describe.skip;
suite('Engine-only PostgreSQL cross-category comparison and booking', () => {
    let db: PrismaService;
    const date = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
    const flags = { get: (key: string) => ['TRADEXCHANGE_PROVIDER_DRAFTS_ENABLED', 'TRADEXCHANGE_MARKETPLACE_ENABLED',
        'TRADEXCHANGE_CAPACITY_HOLDS_ENABLED', 'TRADEXCHANGE_DIRECT_BOOKINGS_ENABLED',
        'TRADEXCHANGE_ROUTE_SNAPSHOT_APPROVED'].includes(key) ? 'true' : undefined } as any;
    beforeAll(async () => {
        const url = new URL(process.env.DATABASE_URL || '');
        if (url.protocol !== 'postgresql:' || url.hostname !== '127.0.0.1' || url.port !== '55432' ||
            url.username !== 'engine_qa' || url.pathname !== '/carmazium_engine_qa_20261223' ||
            url.search || url.hash || process.env.DIRECT_URL !== process.env.DATABASE_URL) {
            throw new Error('Exact independent engine PostgreSQL target required.');
        }
        db = new PrismaService();
        const [identity] = await db.$queryRaw<Array<{ name: string; actor: string; port: number }>>`SELECT current_database() AS name, current_user AS actor, inet_server_port() AS port`;
        expect(identity).toEqual({ name: 'carmazium_engine_qa_20261223', actor: 'engine_qa', port: 55432 });
        // Prisma db push creates tables but omits migration-only security protections.
        // Replay the exact existing protection SQL, never the table-creation statements.
        const migration = readFileSync(resolve(__dirname,
            '../../prisma/migrations/20261202180000_marketplace_publication_quotes/migration.sql'), 'utf8');
        const protection = migration.split('-- statement-break').map(sql => sql.trim())
            .filter(sql => /^(ALTER TABLE (service_offering_publications|marketplace_quotation_snapshots) ENABLE ROW LEVEL SECURITY|REVOKE ALL ON service_offering_publications|DO \$\$ BEGIN|CREATE FUNCTION reject_marketplace_history_change|CREATE TRIGGER (service_offering_publication_immutable|marketplace_quotation_snapshot_immutable))/.test(sql));
        expect(protection).toHaveLength(7);
        for (const sql of protection) await db.$executeRawUnsafe(sql);
        const protectedTables = await db.$queryRaw<Array<{ name: string; protected: boolean }>>`
            SELECT relname AS name, relrowsecurity AS protected FROM pg_class
            WHERE oid IN ('marketplace_quotation_snapshots'::regclass, 'service_offering_publications'::regclass)
            ORDER BY relname`;
        expect(protectedTables).toEqual([
            { name: 'marketplace_quotation_snapshots', protected: true },
            { name: 'service_offering_publications', protected: true },
        ]);
    });
    afterAll(async () => { await db?.$disconnect(); });

    async function provider(category: OfferingCategory, prefix: string, expensive: boolean) {
        const id = randomUUID();
        const owner = await db.user.create({ data: { email: id + '@invalid.example', passwordHash: 'synthetic', role: 'DEALER', isEmailVerified: true, showPublicProfile: true } });
        const business = await db.dealerProfile.create({ data: { userId: owner.id, companyName: prefix + (expensive ? ' A expensive' : ' Z affordable'), vatNumber: id,
            isVerified: true, businessAddress: 'Synthetic private street B19 1ES', deliveryServicesEnabled: true, inspectionServicesEnabled: true } });
        await db.dealerKyc.create({ data: { dealerProfileId: business.id, status: 'APPROVED', companyHouseName: 'Synthetic', representativeName: 'Synthetic',
            representativePosition: 'Director', vatNumber: id, companyRegistrationNumber: 'Synthetic', personOfSignificantControl: 'Synthetic',
            directorName: 'Synthetic', businessWebsite: 'https://example.invalid', businessRegisteredAddress: 'Synthetic' } });
        const profile = await db.contractorProfile.create({ data: { userId: owner.id, serviceTypes: [], certifications: [] } });
        const cap = await db.contractorCapability.create({ data: { contractorId: profile.id, serviceType: category === 'inspection' ? 'INSPECTION' : 'DELIVERY',
            status: 'APPROVED', verificationStatus: 'VERIFIED', verificationExpiresAt: new Date(Date.now() + 365 * 86400000) } });
        const config = draftFixture();
        config.title = 'Synthetic ' + category;
        config.collectionCoverage = { kind: 'POSTCODE_AREAS', areas: ['B'] };
        config.availability!.weekly = Array.from({ length: 7 }, (_, day) => ({ day, startMinute: 540, endMinute: 1020, capacity: 1 }));
        config.pricing!.minimumPence = expensive ? 9000 : 5000;
        if (category === 'inspection') {
            const price = { ...config.pricing!, model: { kind: 'FIXED' as const, pricePence: expensive ? 9000 : 5000 }, billableLegs: [] };
            config.pricing = null; config.destinationCoverage = null;
            config.inspectionPackages = [{ id: 'basic', name: 'Basic', description: 'Synthetic inspection', includedChecks: ['Brakes'], durationMinutes: 60,
                vehicleTypes: ['CAR'], pricing: price }];
        }
        const offering = new MarketplaceOfferingsService(db, flags);
        const revision = await offering.save(owner.id, cap.id, category, { expectedRevision: 0, configuration: config });
        return { owner, cap, revision };
    }

    it.each(['delivery', 'collection', 'recovery', 'inspection'] as OfferingCategory[])(
        '%s: sorts by actual price, rechecks eligibility, and books only an exact property quotation', async category => {
            const prefix = 'Engine ' + randomUUID();
            const market = new MarketplaceCatalogueService(db, flags);
            const [high, low] = await Promise.all([provider(category, prefix, true), provider(category, prefix, false)]);
            await market.publish(high.owner.id, high.revision.id, 'PUBLISH');
            await market.publish(low.owner.id, low.revision.id, 'PUBLISH');
            const customer = await db.user.create({ data: { email: randomUUID() + '@invalid.example', passwordHash: 'synthetic', role: 'BUYER', isEmailVerified: true } });
            const transport = category !== 'inspection';
            const postcodeRoute = jest.spyOn((market as any).routing, 'postcodeRoute').mockImplementation(async (...args: any[]) => ({
                collectionPostcode: args[0], destinationPostcode: args[1], precision: 'POSTCODE_ESTIMATE', distanceMillimetres: 2 * 1609344, attribution: 'Synthetic'
            }));
            const propertyRoute = jest.spyOn((market as any).routing, 'addressRoute').mockImplementation(async (...args: any[]) => ({
                collectionPostcode: args[0], destinationPostcode: args[1], precision: 'ADDRESS_ESTIMATE', distanceMillimetres: 50 * 1609344, attribution: 'Synthetic'
            }));
            const verify = jest.spyOn((market as any).routing, 'verifyAddress').mockResolvedValue({ attribution: 'Synthetic' });
            const journey = { collectionPostcode: 'B19 1ES', vehicleType: 'CAR', ...(transport ? { destinationPostcode: 'SW1A 1AA', vehicleCondition: 'RUNNING' } : {}) };
            const query = { ...journey, category, name: prefix, preferredDate: date };
            const initial = await market.compare(query);
            expect(initial.items.map(i => [i.provider.id, i.price.grossPence])).toEqual([[low.revision.id, 5000], [high.revision.id, 9000]]);
            expect(await db.marketplaceQuotationSnapshot.count({ where: { revisionId: { in: [low.revision.id, high.revision.id] } } })).toBe(0);
            await db.contractorCapability.update({ where: { id: high.cap.id }, data: { verificationStatus: 'REVERIFICATION_REQUIRED' } });
            await expect(market.compare({ ...query, comparisonVersion: initial.comparisonVersion })).rejects.toBeInstanceOf(ConflictException);
            expect((await market.compare(query)).items.map(i => i.provider.id)).toEqual([low.revision.id]);
            const quoteInput = { ...journey, collectionAddress: '10 Synthetic Road B19 1ES',
                ...(transport ? { destinationAddress: '20 Synthetic Road SW1A 1AA' } : { packageId: 'basic' }) };
            // Complete the previously unexecuted comparison-to-repricing refusal cases
            // in the independent engine database; retain the old CI test and its guard.
            const estimate = transport ? await market.quote(customer.id, low.revision.id, journey) : undefined;
            if (estimate) {
                expect(estimate.price.grossPence).toBe(5000);
                propertyRoute.mockResolvedValueOnce({
                    collectionPostcode: 'B20 3AA', destinationPostcode: 'SW1A 1AA',
                    precision: 'ADDRESS_ESTIMATE', distanceMillimetres: 50 * 1609344, attribution: 'Synthetic'
                });
                await expect(market.quote(customer.id, low.revision.id, quoteInput)).rejects.toBeInstanceOf(ServiceUnavailableException);
                propertyRoute.mockRejectedValueOnce(new ServiceUnavailableException('Synthetic route unavailable'));
                await expect(market.quote(customer.id, low.revision.id, quoteInput)).rejects.toBeInstanceOf(ServiceUnavailableException);
                expect(await db.marketplaceQuotationSnapshot.count({ where: { revisionId: low.revision.id } })).toBe(1);
            }
            const quote = await market.quote(customer.id, low.revision.id, quoteInput);
            const total = transport ? 6250 : 5000;
            expect(quote.price.grossPence).toBe(total);
            const reservations = new MarketplaceReservationsService(db, flags, market);
            const request = { date, startMinute: 540, endMinute: 1020, acceptedGrossPence: total };
            await expect(reservations.reserve(customer.id, quote.id, { ...request, acceptedGrossPence: total - 1 })).rejects.toBeInstanceOf(ConflictException);
            if (estimate) {
                await expect(reservations.reserve(customer.id, estimate.id, { ...request, acceptedGrossPence: estimate.price.grossPence }))
                    .rejects.toBeInstanceOf(ConflictException);
                await expect(reservations.reserve(customer.id, quote.id, { ...request, acceptedGrossPence: estimate.price.grossPence }))
                    .rejects.toBeInstanceOf(ConflictException);
            }
            await db.contractorCapability.update({ where: { id: low.cap.id }, data: { verificationStatus: 'REVERIFICATION_REQUIRED' } });
            await expect(reservations.reserve(customer.id, quote.id, request)).rejects.toBeInstanceOf(ConflictException);
            expect(await db.marketplaceCapacityHold.count({ where: { quotationId: { in: estimate ? [estimate.id, quote.id] : [quote.id] } } })).toBe(0);
            await db.contractorCapability.update({ where: { id: low.cap.id }, data: { verificationStatus: 'VERIFIED' } });
            const hold = await reservations.reserve(customer.id, quote.id, request);
            expect((await reservations.reserve(customer.id, quote.id, request)).id).toBe(hold.id);
            const bookings = new MarketplaceBookingsService(db, flags, market, reservations, { isStripeInTestMode: () => false } as any, {} as any);
            const input = { acceptedGrossPence: total, vehicleRegistration: 'TEST 123', vehicleDetails: 'Synthetic vehicle' };
            await expect(bookings.create(customer.id, hold.id, { ...input, acceptedGrossPence: total - 1 })).rejects.toBeInstanceOf(ConflictException);
            expect(await db.marketplaceBooking.count({ where: { holdId: hold.id } })).toBe(0);
            const booking = await bookings.create(customer.id, hold.id, input);
            expect(booking).toMatchObject({ grossPence: total, paymentAvailable: false });
            expect((await bookings.create(customer.id, hold.id, input)).jobId).toBe(booking.jobId);
            expect(await db.servicePayment.count({ where: { jobId: booking.jobId } })).toBe(0);
            expect(await db.serviceQuote.count({ where: { jobId: booking.jobId } })).toBe(0);
            const snapshot = await db.marketplaceQuotationSnapshot.findUniqueOrThrow({ where: { id: quote.id } });
            expect((snapshot.snapshot as any).price).toEqual(quote.price);
            expect(snapshot.details).toMatchObject({ precision: 'ADDRESS_ESTIMATE' });
            if (estimate) {
                const original = await db.marketplaceQuotationSnapshot.findUniqueOrThrow({ where: { id: estimate.id } });
                expect((original.snapshot as any).price).toEqual(estimate.price);
                expect(original.details).toMatchObject({ precision: 'POSTCODE_ESTIMATE' });
            }
            // A direct database write must fail even if a future caller bypasses the service layer.
            // Roll back a successful mutation as well, so a failing test never alters the fixture.
            await expect(db.$transaction(async tx => {
                await tx.$executeRaw`UPDATE marketplace_quotation_snapshots SET snapshot = '{}'::jsonb WHERE id = ${quote.id}`;
                throw new Error('Unexpected mutable quotation snapshot');
            })).rejects.toMatchObject({ code: 'P2010', meta: { code: '23514' } });
            await expect(db.$transaction(async tx => {
                await tx.$executeRaw`UPDATE service_offering_publications SET action = 'PAUSE' WHERE "revisionId" = ${low.revision.id}`;
                throw new Error('Unexpected mutable publication history');
            })).rejects.toMatchObject({ code: 'P2010', meta: { code: '23514' } });
            expect(await db.marketplaceQuotationSnapshot.findUniqueOrThrow({ where: { id: quote.id } })).toEqual(snapshot);
            if (transport) { expect(postcodeRoute).toHaveBeenCalled(); expect(propertyRoute).toHaveBeenCalled(); }
            else { expect(postcodeRoute).not.toHaveBeenCalled(); expect(propertyRoute).not.toHaveBeenCalled(); expect(verify).toHaveBeenCalled(); }
        }, 30000);
});
