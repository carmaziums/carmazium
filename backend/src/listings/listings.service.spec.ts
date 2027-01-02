const mockListingCheckoutSessionRetrieve = jest.fn();
const mockListingPaymentIntentRetrieve = jest.fn();

jest.mock('stripe', () => {
    const MockStripe = jest.fn().mockImplementation(() => ({
        checkout: { sessions: { retrieve: mockListingCheckoutSessionRetrieve } },
        paymentIntents: { retrieve: mockListingPaymentIntentRetrieve },
    }));
    return { __esModule: true, default: MockStripe };
});

import { BadRequestException, ConflictException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { ListingsService } from './listings.service';
import * as trustpilot from '../email/trustpilot-invitations';
import { PrismaService } from '../prisma/prisma.service';
import { SellersService } from '../sellers/sellers.service';
import { ScraperService } from '../scraper/scraper.service';
import { NotificationsService } from '../notifications/notifications.service';
import { NotificationsGateway } from '../notifications/notifications.gateway';
import { DealersService } from '../dealers/dealers.service';

/**
 * Listings service guarantees:
 *  - Any SOLD transition (whether via /sold or /status) creates exactly one Sale row
 *    so earnings can never silently drop a finalized vehicle.
 *  - `findMyListings` honors `includeSold` so seller offer dashboards keep accepted
 *    offers visible after the listing is closed.
 *  - Seller stats and seller performance source `totalRevenue` from `Sale.soldPrice`,
 *    not `Listing.price`, so the metric is consistent with the unified dashboard.
 */
describe('ListingsService', () => {
    let service: ListingsService;
    let prisma: any;
    let sellers: any;
    let scraper: any;

    beforeEach(async () => {
        mockListingCheckoutSessionRetrieve.mockReset();
        mockListingPaymentIntentRetrieve.mockReset();
        prisma = {
            termsAcceptance: { findUnique: jest.fn().mockResolvedValue(null) },
            listing: {
                findUnique: jest.fn(),
                findMany: jest.fn().mockResolvedValue([]),
                count: jest.fn(),
                aggregate: jest.fn(),
                update: jest.fn(),
                updateMany: jest.fn().mockResolvedValue({ count: 1 }),
                findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'listing-1', status: 'WITHDRAWN' }),
                create: jest.fn(),
            },
            sale: {
                findFirst: jest.fn(),
                findMany: jest.fn().mockResolvedValue([]),
                count: jest.fn().mockResolvedValue(0),
                aggregate: jest.fn(),
                create: jest.fn(),
                upsert: jest.fn(),
            },
            offer: {
                findFirst: jest.fn(),
                count: jest.fn().mockResolvedValue(1),
                updateMany: jest.fn().mockResolvedValue({ count: 0 }),
            },
            dealerProfile: { findUnique: jest.fn().mockResolvedValue(null) },
            dealerStaff: { findFirst: jest.fn().mockResolvedValue(null) },
            user: { findUnique: jest.fn() },
            analyticsEvent: {
                findUnique: jest.fn().mockResolvedValue(null),
                findFirst: jest.fn().mockResolvedValue(null),
                create: jest.fn().mockResolvedValue({}),
                updateMany: jest.fn().mockResolvedValue({ count: 0 }),
            },
            transaction: { findMany: jest.fn(), update: jest.fn() },
            hpiReport: { findUnique: jest.fn().mockResolvedValue({ id: 'hpi-1' }) },
            notification: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
            auction: {
                create: jest.fn(),
                findFirst: jest.fn().mockResolvedValue(null),
                findUnique: jest.fn(),
                findMany: jest.fn().mockResolvedValue([]),
                update: jest.fn(),
                updateMany: jest.fn().mockResolvedValue({ count: 1 }),
            },
            bid: {
                findFirst: jest.fn(),
                findMany: jest.fn().mockResolvedValue([]),
                updateMany: jest.fn().mockResolvedValue({ count: 0 }),
            },
            // The production query casts pg_advisory_xact_lock(void) to text
            // because Prisma cannot deserialize PostgreSQL void columns.
            $queryRaw: jest.fn().mockResolvedValue([{ lock_result: '' }]),
            $transaction: jest.fn(async (arg: any) => Array.isArray(arg) ? Promise.all(arg) : arg(prisma)),
        };
        sellers = {
            incrementListings: jest.fn().mockResolvedValue(undefined),
            incrementSales: jest.fn().mockResolvedValue(undefined),
        };
        const config = {
            get: jest.fn((key: string) =>
                key === 'SUPABASE_URL' ? 'https://test.supabase.co' : undefined,
            ),
        };
        scraper = { scrape: jest.fn() };
        const notifications = { create: jest.fn().mockResolvedValue(null) };
        const notificationsGateway = { sendNotification: jest.fn() };

        const module: TestingModule = await Test.createTestingModule({
            providers: [
                ListingsService,
                { provide: PrismaService, useValue: prisma },
                { provide: SellersService, useValue: sellers },
                { provide: ConfigService, useValue: config },
                { provide: ScraperService, useValue: scraper },
                { provide: NotificationsService, useValue: notifications },
                { provide: NotificationsGateway, useValue: notificationsGateway },
                { provide: DealersService, useValue: { markRetailLeadWon: jest.fn().mockResolvedValue(null) } },
            ],
        }).compile();

        service = module.get<ListingsService>(ListingsService);
    });

    describe('damage model creation, preservation and read capability', () => {
        const oldEnabled = process.env.DAMAGE_MODEL_V2_ENABLED;
        const oldActivation = process.env.DAMAGE_MODEL_V2_ACTIVATED_AT;
        const payload = {
            title: 'Synthetic fresh motorhome', price: 25000, mileage: 30000, year: 2020,
            vrm: 'ZZ01SYN', images: [], status: 'DRAFT', bodyType: 'MOTORHOME', vehicleType: 'CAR',
        };
        beforeEach(() => {
            process.env.DAMAGE_MODEL_V2_ENABLED = 'true';
            process.env.DAMAGE_MODEL_V2_ACTIVATED_AT = '2000-01-01T00:00:00Z';
            prisma.listing.create.mockImplementation(async ({ data }: any) => ({ id: 'new-draft', ...data }));
        });
        afterEach(() => {
            if (oldEnabled === undefined) delete process.env.DAMAGE_MODEL_V2_ENABLED;
            else process.env.DAMAGE_MODEL_V2_ENABLED = oldEnabled;
            if (oldActivation === undefined) delete process.env.DAMAGE_MODEL_V2_ACTIVATED_AT;
            else process.env.DAMAGE_MODEL_V2_ACTIVATED_AT = oldActivation;
        });

        it.each(['CLASSIFIED', 'AUCTION'])('assigns an exact model only for fresh compatible %s creation', async listingType => {
            const result = await service.create({ ...payload, listingType, damageModelIntent: 'V2_FRESH' } as any, 'seller-1', '2');
            expect(result).toMatchObject({ damageSchemaVersion: 2, damageModelId: 'motorhome-v1', bodyType: 'MOTORHOME', vrm: 'ZZ01SYN', mileage: 30000, reusedExistingDraft: false });
            expect(prisma.listing.create.mock.calls[0][0].data).not.toHaveProperty('damageModelIntent');
            expect(prisma.listing.create.mock.calls[0][0].data).not.toHaveProperty('reusedExistingDraft');
        });

        it.each([undefined, 'LEGACY'])('keeps restored or old-client origin %j legacy after activation', async damageModelIntent => {
            const result = await service.create({ ...payload, damageModelIntent } as any, 'seller-1');
            expect(result).toMatchObject({ damageSchemaVersion: null, damageModelId: null });
        });

        it('does not enable v2 when the activation switch is off', async () => {
            process.env.DAMAGE_MODEL_V2_ENABLED = 'false';
            const result = await service.create({ ...payload, damageModelIntent: 'V2_FRESH' } as any, 'seller-1');
            expect(result).toMatchObject({ damageSchemaVersion: null, damageModelId: null });
        });

        it('reuses a pre-activation draft without upgrading it even when a retry requests fresh v2', async () => {
            const existing = { ...payload, id: 'old-draft', sellerId: 'seller-1', type: 'CLASSIFIED', linkedListingId: null,
                damageSchemaVersion: null, damageModelId: null, deletedAt: null };
            prisma.listing.findMany.mockResolvedValue([existing]);
            prisma.listing.findUnique.mockResolvedValue(existing);
            const result = await service.create({ ...payload, damageModelIntent: 'V2_FRESH' } as any, 'seller-1');
            expect(result).toEqual({ ...existing, reusedExistingDraft: true });
            expect(existing).not.toHaveProperty('reusedExistingDraft');
            expect(prisma.listing.create).not.toHaveBeenCalled();
            expect(prisma.listing.update).not.toHaveBeenCalled();
        });

        it.each([undefined, 'LEGACY', 'V2_FRESH'] as const)('applies explicit fresh-origin policy to imported creation %j', async damageModelIntent => {
            scraper.scrape.mockResolvedValue({ title: payload.title, bodyType: 'MOTORHOME', images: [], platform: 'AUTOTRADER', originalUrl: 'https://example.test/advert' });
            const result = await service.importFromUrl('https://example.test/advert', 'seller-1', {
                price: 25000, vrm: 'ZZ01SYN', damageModelIntent, vehicleType: 'CAR', bodyType: 'MOTORHOME',
            }, '2');
            expect(result).toMatchObject(damageModelIntent === 'V2_FRESH'
                ? { damageSchemaVersion: 2, damageModelId: 'motorhome-v1' }
                : { damageSchemaVersion: null, damageModelId: null });
            expect(result.bodyType).toBe('MOTORHOME');
            expect(result.reusedExistingDraft).toBe(false);
            expect(prisma.listing.create.mock.calls[0][0].data).not.toHaveProperty('reusedExistingDraft');
        });

        it('keeps an existing imported legacy draft unchanged on a compatible retry', async () => {
            scraper.scrape.mockResolvedValue({ title: payload.title, bodyType: 'MOTORHOME', images: [], platform: 'AUTOTRADER', originalUrl: 'https://example.test/advert', year: 2020, mileage: 30000 });
            const existing = { ...payload, id: 'old-import', sellerId: 'seller-1', type: 'CLASSIFIED', linkedListingId: null,
                importedFromUrl: 'https://example.test/advert', damageSchemaVersion: null, damageModelId: null };
            prisma.listing.findMany.mockResolvedValue([existing]);
            prisma.listing.findUnique.mockResolvedValue(existing);
            expect(await service.importFromUrl('https://example.test/advert', 'seller-1', { price: 25000, vrm: 'ZZ01SYN', damageModelIntent: 'V2_FRESH' }))
                .toEqual({ ...existing, reusedExistingDraft: true });
            expect(existing).not.toHaveProperty('reusedExistingDraft');
            expect(prisma.listing.create).not.toHaveBeenCalled();
        });

        describe('confirmed URL import classification', () => {
            const url = 'https://example.test/advert';
            const importFields = { price: 25000, vrm: 'ZZ01SYN', damageModelIntent: 'V2_FRESH' as const };
            const scrape = { title: payload.title, bodyType: 'VAN', vehicleType: 'CAR', images: [],
                platform: 'AUTOTRADER', originalUrl: url, year: 2020, mileage: 30000 };
            beforeEach(() => scraper.scrape.mockResolvedValue(scrape));

            it.each([
                { vehicleType: 'MOTORCYCLE', bodyType: undefined, savedBody: null, model: 'motorcycle-v1' },
                { vehicleType: 'CAR', bodyType: 'MOTORHOME', savedBody: 'MOTORHOME', model: 'motorhome-v1' },
                { vehicleType: 'HGV', bodyType: 'HGV_REFRIGERATED', savedBody: 'HGV_REFRIGERATED', model: 'hgv-box-v1' },
            ] as const)('persists the confirmed $vehicleType/$bodyType and binding despite the scraper CAR/VAN result', async fields => {
                const result = await service.importFromUrl(url, 'seller-1', {
                    ...importFields, vehicleType: fields.vehicleType, bodyType: fields.bodyType,
                }, '2');
                const expected = { vehicleType: fields.vehicleType, bodyType: fields.savedBody,
                    damageSchemaVersion: 2, damageModelId: fields.model };
                expect(prisma.listing.create).toHaveBeenCalledWith({ data: expect.objectContaining(expected) });
                expect(result).toMatchObject({ ...expected, reusedExistingDraft: false });
                expect(prisma.listing.create.mock.calls[0][0].data).not.toHaveProperty('damageModelIntent');
            });

            it('retains the legacy scraper classification when no new confirmation fields are supplied', async () => {
                const result = await service.importFromUrl(url, 'seller-1', { price: 25000, vrm: 'ZZ01SYN' });
                expect(result).toMatchObject({ vehicleType: 'CAR', bodyType: 'VAN',
                    damageSchemaVersion: null, damageModelId: null, reusedExistingDraft: false });
            });

            it.each(['gate-off', 'legacy-intent'] as const)('uses confirmed classification without upgrading provenance for %s', async scenario => {
                if (scenario === 'gate-off') process.env.DAMAGE_MODEL_V2_ENABLED = 'false';
                const result = await service.importFromUrl(url, 'seller-1', {
                    ...importFields, vehicleType: 'MOTORCYCLE',
                    damageModelIntent: scenario === 'legacy-intent' ? 'LEGACY' : 'V2_FRESH',
                });
                expect(result).toMatchObject({ vehicleType: 'MOTORCYCLE', bodyType: null,
                    damageSchemaVersion: null, damageModelId: null, reusedExistingDraft: false });
            });

            it.each([
                {}, { vehicleType: 'CAR' }, { bodyType: 'MOTORHOME' },
                { vehicleType: null, bodyType: 'MOTORHOME' },
                { vehicleType: 'CAR', bodyType: null },
                { vehicleType: 'CAR', bodyType: 'HGV_BOX' },
                { vehicleType: 'HGV', bodyType: 'VAN' },
                { vehicleType: 'MOTORCYCLE', bodyType: 'SEDAN' },
                { vehicleType: 'MOTORCYCLE', bodyType: null },
                { vehicleType: 'BOAT', bodyType: 'VAN' },
                { vehicleType: ['CAR'], bodyType: 'VAN' },
                { vehicleType: 'CAR', bodyType: ['VAN'] },
                { vehicleType: 'CAR', bodyType: 'FUTURE_BODY' },
            ])('rejects an unconfirmed or malformed fresh pair %j before creating or updating rows', async fields => {
                await expect(service.importFromUrl(url, 'seller-1', { ...importFields, ...fields } as any, '2'))
                    .rejects.toThrow('Confirm a matching vehicle type and body type');
                expect(prisma.listing.create).not.toHaveBeenCalled();
                expect(prisma.listing.update).not.toHaveBeenCalled();
                expect(prisma.listing.updateMany).not.toHaveBeenCalled();
                expect(prisma.auction.create).not.toHaveBeenCalled();
            });

            it.each([undefined, null, 1, 2])('returns reused origin %j and its existing evidence without applying a different confirmed shape', async version => {
                const existing = { ...payload, id: 'existing-import', sellerId: 'seller-1', type: 'CLASSIFIED',
                    vehicleType: 'CAR', bodyType: 'VAN', linkedListingId: null, importedFromUrl: url,
                    damageSchemaVersion: version, damageModelId: version === 2 ? 'van-v1' : null,
                    damageRecords: [{ id: 'original-id', type: 'DENT - original note', size: 'SMALL',
                        imageUrl: 'https://example.test/original.jpg', coords: { view: 'SIDE', x: 12, y: 35,
                            originalExtension: { retained: true }, ...(version === 2 ? {
                                referenceSchemaVersion: 2, referenceModelId: 'van-v1',
                                surfacePoint: { fx: 0.5, fy: 0.5, fz: 0.5 },
                            } : {}) } }] };
                const before = structuredClone(existing);
                prisma.listing.findMany.mockResolvedValue([existing]);
                prisma.listing.findUnique.mockResolvedValue(existing);
                const result = await service.importFromUrl(url, 'seller-1', {
                    ...importFields, vehicleType: 'MOTORCYCLE',
                }, '2');
                expect(result).toEqual({ ...before, reusedExistingDraft: true });
                expect(existing).toEqual(before);
                expect(prisma.listing.create).not.toHaveBeenCalled();
                expect(prisma.listing.update).not.toHaveBeenCalled();
                expect(prisma.listing.updateMany).not.toHaveBeenCalled();
            });

            it.each(['confirmed', 'legacy-scrape'] as const)('directs %s touring caravans to VIN/CRiS before creating a row', async source => {
                if (source === 'legacy-scrape') scraper.scrape.mockResolvedValue({ ...scrape, bodyType: 'CARAVAN' });
                const fields = source === 'confirmed'
                    ? { ...importFields, vehicleType: 'CAR' as const, bodyType: 'CARAVAN' as const }
                    : { price: 25000, vrm: 'ZZ01SYN' };
                await expect(service.importFromUrl(url, 'seller-1', fields, '2'))
                    .rejects.toThrow('single listing flow with the caravan VIN or CRiS identifier');
                expect(prisma.listing.create).not.toHaveBeenCalled();
                expect(prisma.listing.update).not.toHaveBeenCalled();
            });

            it('does not use a fresh confirmed pair to bypass a different existing draft', async () => {
                prisma.listing.findMany.mockResolvedValue([{ ...payload, title: 'A different saved draft',
                    sellerId: 'seller-1', id: 'existing-normal-draft', type: 'CLASSIFIED', linkedListingId: null,
                    importedFromUrl: null, damageSchemaVersion: null, damageModelId: null }]);
                await expect(service.importFromUrl(url, 'seller-1', { ...importFields, vehicleType: 'MOTORCYCLE' }, '2'))
                    .rejects.toThrow('already has an existing classified listing');
                expect(prisma.listing.create).not.toHaveBeenCalled();
                expect(prisma.listing.update).not.toHaveBeenCalled();
            });
        });

        it.each(['CLASSIFIED', 'AUCTION'])('identifies same-model %s reuse without changing its saved evidence', async listingType => {
            const evidence = [{ id: 'saved-damage', imageUrl: 'https://example.test/saved.jpg',
                coords: { view: 'SIDE', x: 0, y: 0, referenceSchemaVersion: 2,
                    referenceModelId: 'motorhome-v1', surfacePoint: { fx: 0.1, fy: 0.2, fz: 0.3 } } }];
            const existing = { ...payload, id: 'v2-draft', sellerId: 'seller-1', type: listingType,
                linkedListingId: null, damageSchemaVersion: 2, damageModelId: 'motorhome-v1', damageRecords: evidence };
            const before = JSON.parse(JSON.stringify(existing));
            prisma.listing.findMany.mockResolvedValue([existing]);
            prisma.listing.findUnique.mockResolvedValue(existing);
            const result = await service.create({ ...payload, listingType, damageModelIntent: 'V2_FRESH' } as any, 'seller-1', '2');
            expect(result).toEqual({ ...before, reusedExistingDraft: true });
            expect(existing).toEqual(before);
            expect(prisma.listing.create).not.toHaveBeenCalled();
            expect(prisma.listing.update).not.toHaveBeenCalled();
            expect(prisma.auction.create).not.toHaveBeenCalled();
        });

        it('rejects a v2 shape-changing seller edit before any update while permitting ordinary edits', async () => {
            const existing = { id: 'listing-1', sellerId: 'seller-1', status: 'DRAFT', type: 'CLASSIFIED', bodyType: 'SUV', vehicleType: 'CAR',
                damageSchemaVersion: 2, damageModelId: 'suv-v1', linkedListingId: null };
            prisma.listing.findUnique.mockResolvedValue(existing);
            prisma.listing.update.mockImplementation(async ({ data }: any) => ({ ...existing, ...data }));
            await expect(service.update('listing-1', 'seller-1', { bodyType: 'MPV' } as any, '2')).rejects.toBeInstanceOf(ConflictException);
            expect(prisma.listing.update).not.toHaveBeenCalled();
            const saved = await service.update('listing-1', 'seller-1', { title: 'Revised title', damageSchemaVersion: null, damageModelId: null, damageModelIntent: 'LEGACY' } as any, '2');
            expect(saved).toMatchObject({ title: 'Revised title', damageSchemaVersion: 2, damageModelId: 'suv-v1' });
            expect(prisma.listing.update.mock.calls[0][0].data).toEqual({ title: 'Revised title' });
        });

        it('keeps historical body edits possible without upgrading legacy provenance', async () => {
            const existing = { id: 'listing-1', sellerId: 'seller-1', status: 'DRAFT', type: 'CLASSIFIED', bodyType: 'SUV', vehicleType: 'CAR',
                damageSchemaVersion: null, damageModelId: null, linkedListingId: null };
            prisma.listing.findUnique.mockResolvedValue(existing);
            prisma.listing.update.mockImplementation(async ({ data }: any) => ({ ...existing, ...data }));
            await expect(service.update('listing-1', 'seller-1', { bodyType: 'HATCHBACK' } as any)).rejects.toBeInstanceOf(ConflictException);
            expect(prisma.listing.update).not.toHaveBeenCalled();
            const saved = await service.update('listing-1', 'seller-1', { bodyType: 'MPV' } as any);
            expect(saved).toMatchObject({ bodyType: 'MPV', damageSchemaVersion: null, damageModelId: null });
        });

        it('blocks the entire incompatible advert before backfill/view writes, including chat preloads', async () => {
            const row = { id: 'listing-1', type: 'CLASSIFIED', status: 'ACTIVE', seller: null,
                damageSchemaVersion: 2, damageModelId: 'motorhome-v1', bodyType: 'MOTORHOME', damageRecords: [{ id: 'damage-1' }] };
            prisma.listing.findFirst = jest.fn().mockResolvedValue(row);
            prisma.listing.update.mockResolvedValue(row);
            await expect(service.findBySlug('synthetic-motorhome')).rejects.toBeInstanceOf(ConflictException);
            expect(prisma.listing.update).not.toHaveBeenCalled();
            expect(await service.findBySlug('synthetic-motorhome', undefined, '2')).toHaveProperty('damageRecords', [{ id: 'damage-1' }]);
        });

        it.each([undefined, '1', '3', '2, 2'])('blocks fresh v2 creation before any writes for capability %j', async capability => {
            await expect(service.create({ ...payload, damageModelIntent: 'V2_FRESH' } as any, 'seller-1', capability))
                .rejects.toBeInstanceOf(ConflictException);
            expect(prisma.listing.create).not.toHaveBeenCalled();
            expect(prisma.listing.update).not.toHaveBeenCalled();
            expect(prisma.auction.create).not.toHaveBeenCalled();
        });

        it('a read capability alone never upgrades a fresh listing', async () => {
            expect(await service.create(payload as any, 'seller-1', '2'))
                .toMatchObject({ damageSchemaVersion: null, damageModelId: null });
        });

        it('permits explicit schema2 manual-only creation for capable clients', async () => {
            expect(await service.create({ ...payload, bodyType: undefined, damageModelIntent: 'V2_FRESH' } as any, 'seller-1', '2'))
                .toMatchObject({ damageSchemaVersion: 2, damageModelId: null });
        });

        it.each(['CLASSIFIED', 'AUCTION'])('blocks old-client reuse of an existing %s v2 draft without writes', async listingType => {
            const existing = { ...payload, id: 'v2-draft', sellerId: 'seller-1', type: listingType,
                linkedListingId: null, damageSchemaVersion: 2, damageModelId: 'motorhome-v1' };
            prisma.listing.findMany.mockResolvedValue([existing]);
            prisma.listing.findUnique.mockResolvedValue(existing);
            await expect(service.create({ ...payload, listingType } as any, 'seller-1')).rejects.toBeInstanceOf(ConflictException);
            expect(prisma.listing.create).not.toHaveBeenCalled();
            expect(prisma.listing.update).not.toHaveBeenCalled();
            expect(prisma.auction.create).not.toHaveBeenCalled();
        });

        it.each([false, true])('blocks incompatible imported creation/reuse (existing=%j) before writes', async reuse => {
            const url = 'https://example.test/advert';
            scraper.scrape.mockResolvedValue({ ...payload, images: [], platform: 'AUTOTRADER', originalUrl: url });
            if (reuse) {
                const existing = { ...payload, id: 'v2-import', sellerId: 'seller-1', type: 'CLASSIFIED', linkedListingId: null,
                    importedFromUrl: url, damageSchemaVersion: 2, damageModelId: 'motorhome-v1' };
                prisma.listing.findMany.mockResolvedValue([existing]);
                prisma.listing.findUnique.mockResolvedValue(existing);
            }
            await expect(service.importFromUrl(url, 'seller-1', {
                price: 25000, vrm: 'ZZ01SYN', damageModelIntent: 'V2_FRESH', vehicleType: 'CAR', bodyType: 'MOTORHOME',
            }))
                .rejects.toBeInstanceOf(ConflictException);
            expect(prisma.listing.create).not.toHaveBeenCalled();
            expect(prisma.listing.update).not.toHaveBeenCalled();
        });

        it('blocks even ordinary old-client edits to a v2 listing before update', async () => {
            prisma.listing.findUnique.mockResolvedValue({ id: 'listing-1', sellerId: 'seller-1',
                damageSchemaVersion: 2, damageModelId: 'motorhome-v1' });
            await expect(service.update('listing-1', 'seller-1', { title: 'Old client title' }))
                .rejects.toBeInstanceOf(ConflictException);
            expect(prisma.listing.update).not.toHaveBeenCalled();
        });

        it('checks a reciprocal v2 sibling before a legacy edit can mirror any write into it', async () => {
            const legacy = { id: 'legacy', sellerId: 'seller-1', type: 'CLASSIFIED', status: 'ACTIVE',
                linkedListingId: 'v2', vrm: 'ZZ01SYN', damageSchemaVersion: null, damageModelId: null };
            const modern = { ...legacy, id: 'v2', linkedListingId: 'legacy', type: 'AUCTION',
                damageSchemaVersion: 2, damageModelId: 'motorhome-v1' };
            prisma.listing.findUnique.mockImplementation(async ({ where }: any) => where.id === 'legacy' ? legacy : modern);
            await expect(service.update('legacy', 'seller-1', { description: 'Changed shared text' }))
                .rejects.toBeInstanceOf(ConflictException);
            expect(prisma.listing.update).not.toHaveBeenCalled();
            expect(prisma.listing.updateMany).not.toHaveBeenCalled();
        });

        it.each(['AUCTION', 'CLASSIFIED'])('blocks incompatible cloning from %s before creating either linked row', async type => {
            prisma.listing.findUnique.mockResolvedValue({ id: 'source', sellerId: 'seller-1', type, status: 'ACTIVE',
                damageSchemaVersion: 2, damageModelId: 'motorhome-v1' });
            const action = type === 'AUCTION'
                ? service.alsoListRetail('source', 'seller-1', { price: 25000, badgeTier: 'BASIC' })
                : service.alsoAuction('source', 'seller-1', { startTime: new Date(Date.now() + 60000).toISOString(), reservePrice: 20000, minIncrement: 100 });
            await expect(action).rejects.toBeInstanceOf(ConflictException);
            expect(prisma.listing.create).not.toHaveBeenCalled();
            expect(prisma.listing.update).not.toHaveBeenCalled();
            expect(prisma.listing.updateMany).not.toHaveBeenCalled();
            expect(prisma.auction.create).not.toHaveBeenCalled();
        });
    });

    describe('auction to retail conversion', () => {
        const sellerId = '11111111-1111-4111-8111-111111111111';

        const conversionPayload = {
            title: 'Synthetic Retail', price: 12000, mileage: 30000, year: 2020,
            vrm: 'AB12CDE', images: [], listingType: 'CLASSIFIED', badgeTier: 'BASIC',
            confirmAuctionCancellation: true,
        };
        const conversionSource = {
            id: 'listing-1', slug: 'synthetic-vehicle', sellerId, vrm: 'AB12CDE',
            type: 'AUCTION', status: 'ACTIVE', vehicleType: 'CAR', bodyType: 'SEDAN',
            isImported: false, writeOffCategory: 'NONE', linkedListingId: null, deletedAt: null,
            damageSchemaVersion: 2, damageModelId: 'sedan-v1',
            auction: { id: 'auction-1', status: 'ACTIVE', reservePrice: 9000,
                winnerId: null, winningBidAmount: null, buyerFeePaid: false },
        };

        it('rejects an old client before cancelling even a same-model conversion', async () => {
            prisma.listing.findUnique.mockResolvedValue(conversionSource);
            await expect(service.convertAuctionToRetail('listing-1', sellerId,
                { ...conversionPayload, bodyType: 'SEDAN' } as any)).rejects.toBeInstanceOf(ConflictException);
            expect(prisma.listing.update).not.toHaveBeenCalled();
            expect(prisma.auction.update).not.toHaveBeenCalled();
            expect(prisma.bid.updateMany).not.toHaveBeenCalled();
            expect(prisma.notification.updateMany).not.toHaveBeenCalled();
        });

        it.each([
            ['legacy inferred saloon to SUV', { damageSchemaVersion: null, damageModelId: null }, { bodyType: 'SUV' }],
            ['legacy explicit saloon to SUV', { damageSchemaVersion: 1, damageModelId: null }, { bodyType: 'SUV' }],
            ['legacy explicit clear', { damageSchemaVersion: null, damageModelId: null, bodyType: 'SUV' }, { bodyType: null }],
            ['different body model', {}, { bodyType: 'SUV' }],
            ['different vehicle family', { vehicleType: 'MOTORCYCLE', bodyType: null, damageModelId: 'motorcycle-v1' },
                { vehicleType: 'CAR', bodyType: 'SEDAN' }],
            ['omitted body type becoming null', {}, {}],
            ['manual-only binding acquiring geometry', { bodyType: null, damageModelId: null }, { bodyType: 'SEDAN' }],
            ['unsupported schema', { damageSchemaVersion: 3 }, { bodyType: 'SEDAN' }],
            ['unsupported saved model', { damageModelId: 'future-car-v9' }, { bodyType: 'SEDAN' }],
        ])('rejects %s before conversion lifecycle writes', async (_label, sourcePatch, payloadPatch) => {
            const source = { ...conversionSource, ...sourcePatch };
            prisma.listing.findUnique.mockResolvedValue(source);
            await expect(service.convertAuctionToRetail('listing-1', sellerId,
                { ...conversionPayload, ...payloadPatch } as any, '2')).rejects.toBeInstanceOf(ConflictException);
            expect(prisma.listing.update).not.toHaveBeenCalled();
            expect(prisma.auction.update).not.toHaveBeenCalled();
            expect(prisma.bid.updateMany).not.toHaveBeenCalled();
            expect(prisma.notification.updateMany).not.toHaveBeenCalled();
        });

        it.each([
            ['same saved model', {}, { bodyType: 'SEDAN' }],
            ['same-model body alias', { bodyType: 'SUV', damageModelId: 'suv-v1' }, { bodyType: 'CROSSOVER' }],
            ['manual-only binding', { bodyType: null, damageModelId: null }, {}],
            ['legacy null version', { damageSchemaVersion: null, damageModelId: null, bodyType: 'MPV' }, { bodyType: 'SUV' }],
            ['legacy explicit version', { damageSchemaVersion: 1, damageModelId: null, bodyType: 'CROSSOVER' }, { bodyType: 'SUV' }],
            ['legacy omitted type', { damageSchemaVersion: null, damageModelId: null, bodyType: 'ESTATE' }, {}],
        ])('preserves %s and evidence while allowing safe conversion', async (_label, sourcePatch, payloadPatch) => {
            const evidence = [{ id: 'saved-damage', coords: { x: 0, y: 0, view: 'SIDE' } }];
            const source = { ...conversionSource, ...sourcePatch, damageRecords: evidence };
            prisma.listing.findUnique.mockResolvedValue(source);
            prisma.bid.findFirst.mockResolvedValue(null);
            prisma.listing.update.mockImplementation(async ({ data }: any) => ({ ...source, ...data }));
            await service.convertAuctionToRetail('listing-1', sellerId,
                { ...conversionPayload, ...payloadPatch } as any, '2');
            const written = prisma.listing.update.mock.calls[0][0].data;
            expect(written).toMatchObject({ type: 'CLASSIFIED', status: 'DRAFT' });
            expect(written.bodyType).toBe(('bodyType' in payloadPatch) ? payloadPatch.bodyType : source.bodyType);
            expect(written).not.toHaveProperty('damageSchemaVersion');
            expect(written).not.toHaveProperty('damageModelId');
            expect(written).not.toHaveProperty('damageRecords');
            expect(source.damageRecords).toBe(evidence);
            expect(prisma.auction.update).toHaveBeenCalledTimes(1);
        });

        it('offers a safe conversion instead of treating an ended auction vehicle as a duplicate', async () => {
            prisma.listing.findMany.mockResolvedValue([{
                id: 'listing-1',
                vrm: 'AB12CDE',
                type: 'CLASSIFIED',
                status: 'DRAFT',
                title: 'BMW M3',
                price: 10000,
                year: 2020,
                mileage: 30000,
                linkedListingId: null,
                importedFromUrl: null,
                writeOffCategory: 'NONE',
            }]);
            prisma.auction.findUnique.mockResolvedValue({
                id: 'auction-1',
                status: 'ENDED',
                reservePrice: 9000,
                winnerId: null,
                winningBidAmount: null,
                buyerFeePaid: false,
                deletedAt: null,
            });
            prisma.bid.findFirst.mockResolvedValue(null);

            const result = await service.getRetailConversionCandidate(sellerId, 'AB12 CDE');

            expect(result.candidate).toEqual(expect.objectContaining({
                listingId: 'listing-1',
                auctionStatus: 'ENDED',
                canConvert: true,
                reserveMet: false,
            }));
        });

        it('recovers a legacy AUCTION draft even when its Auction row is missing', async () => {
            prisma.listing.findMany.mockResolvedValue([{
                id: 'orphan-auction',
                slug: 'bmw-m3-orphan',
                vrm: 'AB12CDE',
                type: 'AUCTION',
                status: 'DRAFT',
                title: 'BMW M3',
                price: 10000,
                year: 2020,
                mileage: 30000,
                linkedListingId: null,
                importedFromUrl: null,
                writeOffCategory: 'NONE',
            }]);
            prisma.auction.findUnique.mockResolvedValue(null);
            prisma.bid.findFirst.mockResolvedValue(null);

            const result = await service.getRetailConversionCandidate(sellerId, 'AB12CDE');

            expect(result.candidate).toEqual(expect.objectContaining({
                listingId: 'orphan-auction',
                auctionId: null,
                auctionStatus: 'DRAFT',
                canConvert: true,
            }));
        });

        it('blocks an active auction conversion once the reserve has been met', async () => {
            prisma.listing.findMany.mockResolvedValue([{
                id: 'listing-1',
                vrm: 'AB12CDE',
                type: 'AUCTION',
                status: 'ACTIVE',
                title: 'BMW M3',
                price: 10000,
                year: 2020,
                mileage: 30000,
                linkedListingId: null,
                importedFromUrl: null,
                writeOffCategory: 'NONE',
            }]);
            prisma.auction.findUnique.mockResolvedValue({
                id: 'auction-1',
                status: 'ACTIVE',
                reservePrice: 9000,
                winnerId: null,
                winningBidAmount: null,
                buyerFeePaid: false,
                deletedAt: null,
            });
            prisma.bid.findFirst.mockResolvedValue({ amount: 9500 });

            const result = await service.getRetailConversionCandidate(sellerId, 'AB12CDE');

            expect(result.candidate).toEqual(expect.objectContaining({
                canConvert: false,
                reserveMet: true,
            }));
            expect(result.candidate?.blockedReason).toContain('reserve has been met');
        });

        it('reuses the same listing row, cancels the auction and leaves Retail as DRAFT for payment', async () => {
            const source = {
                id: 'listing-1',
                slug: 'bmw-m3-abcd',
                sellerId,
                vrm: 'AB12CDE',
                type: 'AUCTION',
                status: 'ACTIVE',
                title: 'BMW M3',
                vehicleType: 'CAR',
                isImported: false,
                writeOffCategory: 'NONE',
                linkedListingId: null,
                deletedAt: null,
                auction: {
                    id: 'auction-1',
                    status: 'ACTIVE',
                    reservePrice: 9000,
                    winnerId: null,
                    winningBidAmount: null,
                    buyerFeePaid: false,
                },
            };
            prisma.listing.findUnique.mockResolvedValue(source);
            prisma.bid.findFirst.mockResolvedValue({ amount: 8000 });
            prisma.bid.findMany.mockResolvedValue([]);
            prisma.auction.update.mockResolvedValue({ ...source.auction, status: 'CANCELLED' });
            prisma.listing.update.mockResolvedValue({
                ...source,
                type: 'CLASSIFIED',
                status: 'DRAFT',
                badgeTier: 'BASIC',
                price: 12000,
            });

            const result = await service.convertAuctionToRetail('listing-1', sellerId, {
                title: 'BMW M3 Retail',
                price: 12000,
                priceMin: 11000,
                priceMax: 12000,
                mileage: 30000,
                year: 2020,
                vrm: 'AB12 CDE',
                images: [],
                listingType: 'CLASSIFIED',
                badgeTier: 'BASIC',
                status: 'DRAFT',
                confirmAuctionCancellation: true,
            } as any);

            expect(prisma.auction.update).toHaveBeenCalledWith(expect.objectContaining({
                where: { id: 'auction-1' },
                data: expect.objectContaining({ status: 'CANCELLED' }),
            }));
            expect(prisma.notification.updateMany).toHaveBeenCalledWith({
                where: {
                    userId: sellerId, entityId: 'auction-1', isRead: false,
                    OR: [{ actionType: 'ACCEPT_OR_RELIST' }, { type: 'AUCTION_PROVISIONAL_REMINDER' }],
                },
                data: { isRead: true },
            });
            expect(prisma.bid.updateMany).toHaveBeenCalledWith(expect.objectContaining({
                where: expect.objectContaining({ listingId: 'listing-1' }),
                data: expect.objectContaining({ archivedAt: expect.any(Date) }),
            }));
            expect(prisma.listing.update).toHaveBeenCalledWith(expect.objectContaining({
                where: { id: 'listing-1' },
                data: expect.objectContaining({
                    type: 'CLASSIFIED',
                    status: 'DRAFT',
                    badgeTier: 'BASIC',
                    price: 12000,
                }),
            }));
            expect(result).toEqual(expect.objectContaining({
                listingId: 'listing-1',
                auctionCancelled: true,
            }));
        });

        it('re-checks reserve safety on confirmation and refuses an unsafe conversion', async () => {
            prisma.listing.findUnique.mockResolvedValue({
                id: 'listing-1',
                sellerId,
                vrm: 'AB12CDE',
                type: 'AUCTION',
                status: 'ACTIVE',
                vehicleType: 'CAR',
                isImported: false,
                writeOffCategory: 'NONE',
                linkedListingId: null,
                deletedAt: null,
                auction: {
                    id: 'auction-1',
                    status: 'ACTIVE',
                    reservePrice: 9000,
                    winnerId: null,
                    winningBidAmount: null,
                    buyerFeePaid: false,
                },
            });
            prisma.bid.findFirst.mockResolvedValue({ amount: 9500 });

            await expect(service.convertAuctionToRetail('listing-1', sellerId, {
                title: 'BMW M3 Retail',
                price: 12000,
                mileage: 30000,
                year: 2020,
                vrm: 'AB12CDE',
                images: [],
                listingType: 'CLASSIFIED',
                badgeTier: 'BASIC',
                confirmAuctionCancellation: true,
            } as any)).rejects.toThrow(BadRequestException);

            expect(prisma.listing.update).not.toHaveBeenCalled();
            expect(prisma.auction.update).not.toHaveBeenCalled();
        });
    });

    describe('atomic initial auction creation', () => {
        const sellerId = '11111111-1111-4111-8111-111111111111';
        const tenImages = Array.from(
            { length: 10 },
            (_, index) => `https://test.supabase.co/storage/v1/object/public/listings/${sellerId}/vehicle/${index}.jpg`,
        );

        const makeAuctionListing = (overrides: Record<string, any> = {}) => ({
            title: 'BMW M3 Auction',
            price: 10000,
            mileage: 30000,
            year: 2020,
            vrm: 'AB12CDE',
            images: tenImages,
            listingType: 'AUCTION',
            badgeTier: 'FREE',
            ...overrides,
        });

        it.each(['AUCTION', 'CLASSIFIED'])('creates a one-photo manual caravan %s with no fabricated vehicle identity', async (listingType) => {
            prisma.listing.create.mockResolvedValue({ id: 'caravan-new', sellerId, type: listingType, status: 'DRAFT' });
            prisma.auction.create.mockResolvedValue({ id: 'caravan-auction' });
            await service.create({
                title: 'Synthetic caravan QA', price: 6900, bodyType: 'CARAVAN', listingType,
                images: [tenImages[0]], badgeTier: 'BASIC',
                ...(listingType === 'AUCTION' ? {
                    auctionStartTime: new Date(Date.now() + 60_000).toISOString(),
                    auctionReservePrice: 6000, auctionMinIncrement: 100,
                } : {}),
            } as any, sellerId);
            expect(prisma.listing.create.mock.calls[0][0].data).toEqual(expect.objectContaining({
                bodyType: 'CARAVAN', status: 'DRAFT', vrm: null, vin: null, year: null,
                mileage: null, fuelType: null, transmission: null, price: 6900,
                badgeTier: listingType === 'AUCTION' ? 'FREE' : 'BASIC',
            }));
            if (listingType === 'AUCTION') expect(prisma.auction.create.mock.calls[0][0].data).toEqual(expect.objectContaining({
                reservePrice: 6000, startingBid: 4830, status: 'SCHEDULED',
            }));
            else expect(prisma.auction.create).not.toHaveBeenCalled();
        });

        it('creates Listing + Auction explicitly inside one transaction and keeps the listing DRAFT', async () => {
            prisma.listing.findMany.mockResolvedValue([]);
            prisma.listing.create.mockResolvedValue({
                id: 'listing-new',
                title: 'BMW M3 Auction',
                sellerId,
                type: 'AUCTION',
                status: 'DRAFT',
            });
            prisma.auction.create.mockResolvedValue({ id: 'auction-new' });

            const start = new Date(Date.now() + 60_000);
            await service.create(
                makeAuctionListing({
                    status: 'ACTIVE',
                    auctionStartTime: start.toISOString(),
                    auctionReservePrice: 9000,
                    auctionMinIncrement: 100,
                    auctionStartingBid: 9999,
                    auctionBuyItNowPrice: 12000,
                }) as any,
                sellerId,
            );

            const listingCreateCall = prisma.listing.create.mock.calls[0][0];
            expect(listingCreateCall.data.status).toBe('DRAFT');
            expect(listingCreateCall.data.type).toBe('AUCTION');
            expect(listingCreateCall.data.auction).toBeUndefined();

            expect(prisma.auction.create).toHaveBeenCalledTimes(1);
            const auctionCreateCall = prisma.auction.create.mock.calls[0][0];
            expect(auctionCreateCall.data).toEqual(expect.objectContaining({
                listingId: 'listing-new',
                reservePrice: 9000,
                startingBid: 7000,
                minIncrement: 100,
                buyItNowPrice: 12000,
                status: 'SCHEDULED',
            }));
            expect(auctionCreateCall.data.startTime.getTime()).toBe(start.getTime());
            expect(auctionCreateCall.data.endTime.getTime() - auctionCreateCall.data.startTime.getTime())
                .toBe(24 * 60 * 60 * 1000);

            // Both creates execute through the same interactive transaction.
            expect(prisma.$transaction).toHaveBeenCalled();
        });

        it('rejects initial auction creation when Buy It Now is below reserve', async () => {
            prisma.listing.findMany.mockResolvedValue([]);

            await expect(
                service.create(
                    makeAuctionListing({
                        auctionStartTime: new Date(Date.now() + 60_000).toISOString(),
                        auctionReservePrice: 9000,
                        auctionMinIncrement: 100,
                        auctionBuyItNowPrice: 8500,
                    }) as any,
                    sellerId,
                ),
            ).rejects.toMatchObject({
                message: 'Buy It Now price must be equal to or higher than the reserve price.',
            });

            expect(prisma.listing.create).not.toHaveBeenCalled();
            expect(prisma.auction.create).not.toHaveBeenCalled();
        });

        it('allows initial auction Buy It Now to equal reserve', async () => {
            prisma.listing.findMany.mockResolvedValue([]);
            prisma.listing.create.mockResolvedValue({
                id: 'listing-new',
                title: 'BMW M3 Auction',
                sellerId,
                type: 'AUCTION',
                status: 'DRAFT',
            });
            prisma.auction.create.mockResolvedValue({ id: 'auction-new' });

            await service.create(
                makeAuctionListing({
                    auctionStartTime: new Date(Date.now() + 60_000).toISOString(),
                    auctionReservePrice: 9000,
                    auctionMinIncrement: 100,
                    auctionBuyItNowPrice: 9000,
                }) as any,
                sellerId,
            );

            expect(prisma.auction.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    data: expect.objectContaining({
                        reservePrice: 9000,
                        buyItNowPrice: 9000,
                    }),
                }),
            );
        });

        it('keeps an intentional AUCTION draft as DRAFT when no schedule is supplied', async () => {
            prisma.listing.findMany.mockResolvedValue([]);
            prisma.listing.create.mockResolvedValue({
                id: 'listing-draft',
                title: 'BMW M3 Auction',
                sellerId,
                type: 'AUCTION',
                status: 'DRAFT',
            });

            await service.create(
                makeAuctionListing({ status: 'ACTIVE' }) as any,
                sellerId,
            );

            const createCall = prisma.listing.create.mock.calls[0][0];
            expect(createCall.data.status).toBe('DRAFT');
            expect(createCall.data.auction).toBeUndefined();
        });

        it('rejects a partial auction schedule instead of creating a half-configured listing', async () => {
            prisma.listing.findMany.mockResolvedValue([]);

            await expect(
                service.create(
                    makeAuctionListing({
                        auctionStartTime: new Date(Date.now() + 60_000).toISOString(),
                        auctionReservePrice: 9000,
                    }) as any,
                    sellerId,
                ),
            ).rejects.toThrow(/requires start time, reserve price and minimum increment/i);

            expect(prisma.listing.create).not.toHaveBeenCalled();
            expect(prisma.auction.create).not.toHaveBeenCalled();
        });
    });

    describe('listing creation idempotency', () => {
        const sellerId = '11111111-1111-4111-8111-111111111111';
        const images = Array.from(
            { length: 10 },
            (_, index) => `https://test.supabase.co/storage/v1/object/public/listings/${sellerId}/vehicle/${index}.jpg`,
        );
        const payload = {
            title: 'BMW M3 2020',
            price: 10000,
            mileage: 30000,
            year: 2020,
            vrm: 'AB 12 CDE',
            images,
            listingType: 'CLASSIFIED',
            badgeTier: 'BASIC',
            status: 'DRAFT',
        };

        it('reuses an existing same-channel DRAFT under the transaction lock', async () => {
            const existing = {
                id: 'existing-draft',
                sellerId,
                vrm: 'AB12CDE',
                type: 'CLASSIFIED',
                status: 'DRAFT',
                title: 'Existing BMW M3',
                deletedAt: null,
            };
            prisma.listing.findMany.mockResolvedValue([{
                id: existing.id,
                vrm: existing.vrm,
                type: existing.type,
                status: existing.status,
                title: 'BMW M3 2020',
                price: 10000,
                year: 2020,
                mileage: 30000,
                linkedListingId: null,
                importedFromUrl: null,
            }]);
            prisma.listing.findUnique.mockResolvedValue(existing);

            const result = await service.create(payload as any, sellerId);

            expect(prisma.$queryRaw).toHaveBeenCalled();
            const advisorySql = prisma.$queryRaw.mock.calls[0][0].join('');
            expect(advisorySql).toContain('pg_advisory_xact_lock');
            expect(advisorySql).toContain('::text AS lock_result');
            expect(prisma.listing.create).not.toHaveBeenCalled();
            expect(result).toEqual({ ...existing, reusedExistingDraft: true });
            expect(existing).not.toHaveProperty('reusedExistingDraft');
        });

        it('rejects a different same-VRM draft instead of silently returning stale data', async () => {
            prisma.listing.findMany.mockResolvedValue([{
                id: 'older-draft',
                vrm: 'AB12CDE',
                type: 'CLASSIFIED',
                status: 'DRAFT',
                title: 'Older BMW draft',
                price: 9500,
                year: 2020,
                mileage: 30000,
                linkedListingId: null,
                importedFromUrl: null,
            }]);

            await expect(service.create(payload as any, sellerId))
                .rejects.toThrow(/already has an existing classified listing \(draft\)/i);

            expect(prisma.listing.create).not.toHaveBeenCalled();
        });

        it('rejects a conflicting live listing instead of creating another row', async () => {
            prisma.listing.findMany.mockResolvedValue([{
                id: 'live-listing',
                vrm: 'AB12CDE',
                type: 'CLASSIFIED',
                status: 'ACTIVE',
            }]);

            await expect(service.create(payload as any, sellerId))
                .rejects.toThrow(/already has an existing classified listing \(active\)/i);

            expect(prisma.$queryRaw).toHaveBeenCalled();
            expect(prisma.listing.create).not.toHaveBeenCalled();
        });

        it('tells a seller with a pending Retail review exactly how to add an Auction later', async () => {
            prisma.listing.findMany.mockResolvedValue([{
                id: 'retail-pending',
                vrm: 'AB12CDE',
                type: 'CLASSIFIED',
                status: 'PENDING_REVIEW',
            }]);

            await expect(service.create({
                ...payload,
                listingType: 'AUCTION',
                badgeTier: 'FREE',
            } as any, sellerId)).rejects.toThrow(/once approved and Live.*More options > Put to Auction/i);

            expect(prisma.listing.create).not.toHaveBeenCalled();
            expect(prisma.auction.create).not.toHaveBeenCalled();
        });

        it('explains how an existing Auction can also be advertised in Retail', async () => {
            prisma.listing.findMany.mockResolvedValue([{
                id: 'active-auction',
                vrm: 'AB12CDE',
                type: 'AUCTION',
                status: 'ACTIVE',
            }]);

            await expect(service.create(payload as any, sellerId))
                .rejects.toThrow(/My Auctions.*Also Retail.*Basic £1/i);

            expect(prisma.listing.create).not.toHaveBeenCalled();
        });

        it('rejects a normal create when the same VRM already exists in the other channel', async () => {
            prisma.listing.findMany.mockResolvedValue([{
                id: 'auction-draft',
                vrm: 'AB12CDE',
                type: 'AUCTION',
                status: 'DRAFT',
            }]);

            await expect(service.create(payload as any, sellerId))
                .rejects.toThrow(/existing auction listing/i);

            expect(prisma.listing.create).not.toHaveBeenCalled();
        });
    });

    describe('generic listing update protection', () => {
        it('does not write lifecycle/commercial fields even if the service is called with a forged DTO object', async () => {
            const existing = {
                id: 'listing-1',
                sellerId: 'seller-1',
                status: 'DRAFT',
                type: 'CLASSIFIED',
                badgeTier: 'BASIC',
                location: null,
                deletedAt: null,
            };
            prisma.listing.findUnique.mockResolvedValue(existing);
            prisma.listing.update.mockImplementation(async ({ data }: any) => ({
                ...existing,
                ...data,
            }));

            await service.update(
                'listing-1',
                'seller-1',
                {
                    title: 'Updated vehicle title',
                    status: 'ACTIVE',
                    listingType: 'AUCTION',
                    badgeTier: 'PREMIUM',
                } as any,
            );

            expect(prisma.listing.update).toHaveBeenCalledWith({
                where: { id: 'listing-1' },
                data: { title: 'Updated vehicle title' },
            });
        });
    });

    describe('complete seller edit persistence and dual-channel consistency', () => {
        it('saves all seller-entered specifications including zero/false on a normal edit', async () => {
            const existing = {
                id: 'listing-tech', sellerId: 'seller-1', type: 'CLASSIFIED',
                status: 'DRAFT', location: 'Birmingham', linkedListingId: null, deletedAt: null,
            };
            prisma.listing.findUnique.mockResolvedValue(existing);
            prisma.listing.update.mockImplementation(async ({ data }: any) => ({ ...existing, ...data }));
            await service.update('listing-tech', 'seller-1', {
                color: 'BLUE', bodyType: 'HATCHBACK', doors: 5, seats: 5, engineSize: 1498,
                bhp: 113, features: ['Air Conditioning'], location: 'Birmingham',
                co2Emissions: 0, ulezCompliant: false, isImported: false,
                condition: 'GOOD', vin: 'WVWZZZ1KZAW000001',
            } as any);
            const fields = prisma.listing.update.mock.calls[0][0].data;
            expect(fields).toMatchObject({
                color: 'BLUE', bodyType: 'HATCHBACK', doors: 5, seats: 5, engineSize: 1498,
                bhp: 113, features: ['Air Conditioning'], location: 'Birmingham',
                co2Emissions: 0, ulezCompliant: false, isImported: false,
                condition: 'GOOD', vin: 'WVWZZZ1KZAW000001',
            });
        });

        it('mirrors physical-vehicle disclosures but never pricing or badge data into the linked auction', async () => {
            const updatedAt = new Date('2026-10-16T12:00:00.000Z');
            const source = {
                id: 'retail-1', sellerId: 'seller-1', type: 'CLASSIFIED',
                status: 'ACTIVE', vrm: 'AB12CDE', linkedListingId: 'auction-2',
                updatedAt, location: 'Birmingham', deletedAt: null,
            };
            const other = {
                ...source, id: 'auction-2', type: 'AUCTION', linkedListingId: 'retail-1',
            };
            prisma.listing.findUnique.mockImplementation(async ({ where }: any) =>
                where.id === 'auction-2' ? other : source);
            prisma.listing.update.mockImplementation(async ({ data }: any) => ({ ...source, ...data }));
            const result = await service.update('retail-1', 'seller-1', {
                price: 9950, priceMin: 9000, badgeTier: 'PREMIUM',
                color: 'SILVER', mechanicalIssues: 'Seller confirms clutch noise',
                electricalIssues: 'Warning light observed', numberOfKeys: 2,
                hasOutstandingFinance: true,
            } as any);
            expect(result.color).toBe('SILVER');
            const mirrored = prisma.listing.updateMany.mock.calls[0][0];
            expect(mirrored.where).toMatchObject({ id: 'auction-2', linkedListingId: 'retail-1', sellerId: 'seller-1' });
            expect(mirrored.data).toMatchObject({
                color: 'SILVER', mechanicalIssues: 'Seller confirms clutch noise',
                electricalIssues: 'Warning light observed', numberOfKeys: 2,
                hasOutstandingFinance: true,
            });
            expect(mirrored.data).not.toHaveProperty('price');
            expect(mirrored.data).not.toHaveProperty('priceMin');
            expect(mirrored.data).not.toHaveProperty('badgeTier');
        });

        it('does not allow changing registration identity inside a linked auction/retail pair', async () => {
            prisma.listing.findUnique.mockResolvedValue({
                id: 'retail-1', sellerId: 'seller-1', type: 'CLASSIFIED',
                status: 'ACTIVE', vrm: 'AB12CDE', linkedListingId: 'auction-2', deletedAt: null,
            });
            await expect(service.update('retail-1', 'seller-1', {
                vrm: 'ZZ99ZZZ',
            } as any)).rejects.toThrow(/vehicle registration through controlled admin correction/i);
            expect(prisma.listing.update).not.toHaveBeenCalled();
        });
    });

    describe('controlled sale completion', () => {
        it('blocks manual Retail sale on the same listing as an outstanding provisional auction', async () => {
            prisma.listing.findUnique.mockResolvedValue({
                id: 'listing-1', sellerId: 'seller-1', type: 'CLASSIFIED',
                status: 'ACTIVE', price: 12000, linkedListingId: null, deletedAt: null,
            });
            prisma.auction.findFirst.mockResolvedValue({
                id: 'auction-1', provisionalOfferBidId: 'bid-1', status: 'ENDED',
            });
            await expect(service.recordSale('listing-1', 'seller-1', { soldPrice: 11000 }))
                .rejects.toThrow(/auction or provisional dealer offer is still outstanding/i);
            expect(prisma.auction.findFirst).toHaveBeenCalledWith(expect.objectContaining({
                where: expect.objectContaining({ listingId: { in: ['listing-1'] } }),
            }));
            expect(prisma.listing.updateMany).not.toHaveBeenCalled();
            expect(prisma.sale.upsert).not.toHaveBeenCalled();
        });

        it('blocks manual Retail sale while a separately linked auction has an outstanding bid', async () => {
            prisma.listing.findUnique.mockResolvedValue({
                id: 'retail-1', sellerId: 'seller-1', type: 'CLASSIFIED',
                status: 'ACTIVE', price: 12000, linkedListingId: 'auction-listing-1', deletedAt: null,
            });
            prisma.auction.findFirst.mockResolvedValue({
                id: 'auction-1', provisionalOfferBidId: 'bid-1', status: 'ENDED',
            });
            await expect(service.recordSale('retail-1', 'seller-1', { soldPrice: 11000 }))
                .rejects.toThrow(/outstanding/i);
            expect(prisma.auction.findFirst).toHaveBeenCalledWith(expect.objectContaining({
                where: expect.objectContaining({ listingId: { in: ['auction-listing-1', 'retail-1'] } }),
            }));
            expect(prisma.sale.upsert).not.toHaveBeenCalled();
        });

        it('routes generic SOLD through recordSale and uses the accepted buyer/price', async () => {
            const active = {
                id: 'listing-1',
                sellerId: 'seller-1',
                status: 'OFFER_ACCEPTED',
                type: 'CLASSIFIED',
                price: 12000,
                deletedAt: null,
            };
            const sold = { ...active, status: 'SOLD' };
            prisma.listing.findUnique
                .mockResolvedValueOnce(active)
                .mockResolvedValueOnce(active)
                .mockResolvedValueOnce(active)
                .mockResolvedValueOnce(sold);
            prisma.listing.updateMany.mockResolvedValue({ count: 1 });
            prisma.offer.findFirst.mockResolvedValue({
                id: 'offer-1',
                listingId: 'listing-1',
                buyerId: 'buyer-1',
                amount: 10000,
                finalAmount: 10500,
                counterAmount: 10500,
                status: 'ACCEPTED',
                buyer: {
                    firstName: 'Test',
                    lastName: 'Buyer',
                    email: 'buyer@example.test',
                },
            });

            await service.updateStatus('listing-1', 'seller-1', 'SOLD' as any);

            expect(prisma.sale.upsert).toHaveBeenCalledWith(
                expect.objectContaining({
                    where: { listingId: 'listing-1' },
                    create: expect.objectContaining({
                        listingId: 'listing-1',
                        sellerId: 'seller-1',
                        buyerId: 'buyer-1',
                        soldPrice: 10500,
                    }),
                    update: expect.objectContaining({
                        buyerId: 'buyer-1',
                        soldPrice: 10500,
                    }),
                }),
            );
            expect(sellers.incrementSales).toHaveBeenCalledWith('seller-1');
        });

        it('does not allow a sold listing to be reactivated outside cancellation', async () => {
            prisma.listing.findUnique.mockResolvedValue({
                id: 'listing-1',
                sellerId: 'seller-1',
                status: 'SOLD',
                type: 'CLASSIFIED',
                price: 12000,
                deletedAt: null,
            });

            await expect(
                service.updateStatus('listing-1', 'seller-1', 'ACTIVE' as any),
            ).rejects.toThrow(/sale cancellation workflow/i);

            expect(prisma.listing.update).not.toHaveBeenCalled();
        });

        it('does not allow an accepted deal to be reactivated outside cancellation', async () => {
            prisma.listing.findUnique.mockResolvedValue({
                id: 'listing-1',
                sellerId: 'seller-1',
                status: 'OFFER_ACCEPTED',
                type: 'CLASSIFIED',
                price: 12000,
                deletedAt: null,
            });

            await expect(
                service.updateStatus('listing-1', 'seller-1', 'ACTIVE' as any),
            ).rejects.toThrow(/sale cancellation workflow/i);

            expect(prisma.listing.update).not.toHaveBeenCalled();
        });

        it('blocks manual SOLD transitions for auction listings', async () => {
            prisma.listing.findUnique.mockResolvedValue({
                id: 'listing-1',
                sellerId: 'seller-1',
                status: 'ACTIVE',
                type: 'AUCTION',
                price: 12000,
                deletedAt: null,
            });

            await expect(
                service.updateStatus('listing-1', 'seller-1', 'SOLD' as any),
            ).rejects.toThrow(/auction lifecycle/i);

            expect(prisma.sale.upsert).not.toHaveBeenCalled();
        });

        it('uses compare-and-set so a racing sale completion cannot double-count', async () => {
            const active = {
                id: 'listing-1',
                sellerId: 'seller-1',
                status: 'ACTIVE',
                type: 'CLASSIFIED',
                price: 12000,
                deletedAt: null,
            };
            prisma.listing.findUnique.mockResolvedValue(active);
            prisma.listing.updateMany.mockResolvedValue({ count: 0 });

            await expect(
                service.recordSale('listing-1', 'seller-1', { soldPrice: 11500 }),
            ).rejects.toThrow(/changed while the sale was being recorded/i);

            expect(prisma.sale.upsert).not.toHaveBeenCalled();
            expect(sellers.incrementSales).not.toHaveBeenCalled();
        });
    });

    describe('findMyListings', () => {
        it('excludes SOLD listings by default', async () => {
            prisma.listing.findMany.mockResolvedValue([]);
            prisma.listing.count.mockResolvedValue(0);

            await service.findMyListings('seller-1');

            const args = prisma.listing.findMany.mock.calls[0][0];
            expect(args.where.status).toEqual({ not: 'SOLD' });
        });

        it('includes SOLD listings when includeSold is true (offer dashboard scenario)', async () => {
            prisma.listing.findMany.mockResolvedValue([]);
            prisma.listing.count.mockResolvedValue(0);

            await service.findMyListings('seller-1', { includeSold: true } as any);

            const args = prisma.listing.findMany.mock.calls[0][0];
            expect(args.where.status).toBeUndefined();
        });
    });

    describe('getSellerStats / getSellerPerformance', () => {
        it('sources totalRevenue from Sale.soldPrice, not Listing.price', async () => {
            prisma.dealerStaff.findFirst.mockResolvedValue(null);
            prisma.listing.count.mockResolvedValue(0);
            prisma.listing.aggregate.mockResolvedValue({ _sum: { viewCount: 0 } });
            prisma.sale.aggregate.mockResolvedValue({ _sum: { soldPrice: 42000 } });

            const stats = await service.getSellerStats('seller-1');

            expect(stats.totalRevenue).toBe(42000);
            // The sale aggregate should be filtered by the resolved owner ID, not by
            // listing.status — that's the bug we're guarding against.
            expect(prisma.sale.aggregate).toHaveBeenCalledWith({
                where: { sellerId: 'seller-1' },
                _sum: { soldPrice: true },
            });
        });

        it('aggregates revenue against the dealership owner when called by staff', async () => {
            prisma.dealerStaff.findFirst.mockResolvedValue({
                role: 'SALES_AGENT', dealerProfile: { id: 'dealer-1', userId: 'owner-1', isVerified: true },
            });
            prisma.listing.count.mockResolvedValue(0);
            prisma.listing.aggregate.mockResolvedValue({ _sum: { viewCount: 0 } });
            prisma.sale.aggregate.mockResolvedValue({ _sum: { soldPrice: 100000 } });

            const stats = await service.getSellerStats('staff-1');

            expect(stats.totalRevenue).toBe(100000);
            expect(prisma.sale.aggregate).toHaveBeenCalledWith({
                where: { sellerId: 'owner-1' },
                _sum: { soldPrice: true },
            });
        });
    });

    describe('dashboard earnings integrity', () => {
        it('uses Sale count as the seller completed-sales source of truth', async () => {
            prisma.dealerStaff.findFirst.mockResolvedValue(null);
            prisma.listing.count.mockResolvedValue(7);
            prisma.listing.aggregate.mockResolvedValue({ _sum: { viewCount: 20 } });
            prisma.sale.count.mockResolvedValue(5);
            prisma.sale.aggregate.mockResolvedValue({ _sum: { soldPrice: 189300 } });

            const stats = await service.getSellerStats('seller-1');

            expect(stats.soldListings).toBe(5);
            expect(prisma.sale.count).toHaveBeenCalledWith({ where: { sellerId: 'seller-1' } });
        });

        it('does not double-count auction Sale rows in earnings totals', async () => {
            prisma.dealerStaff.findFirst.mockResolvedValue(null);
            prisma.sale.findMany.mockResolvedValue([]);
            prisma.sale.count.mockResolvedValue(2);
            prisma.sale.aggregate.mockResolvedValue({ _sum: { soldPrice: 138100 } });
            prisma.auction.findMany.mockResolvedValue([
                {
                    id: 'auction-1',
                    listingId: 'listing-1',
                    winningBidAmount: 120100,
                    sellerBonusReleasedAt: new Date('2026-09-20T12:00:00Z'),
                    updatedAt: new Date('2026-09-20T12:00:00Z'),
                    listing: { id: 'listing-1', title: 'Auction Vehicle', images: [], vrm: 'AA11AAA' },
                    winner: { id: 'buyer-1', firstName: 'Buyer', lastName: 'One', email: 'buyer@example.test' },
                },
            ]);

            const result = await service.getEarnings('seller-1');

            expect(result.totalRevenue).toBe(138100);
            expect(result.totalSales).toBe(2);
            expect(result.totalAuctionRevenue).toBe(120100);
            expect(result.totalAuctionSales).toBe(1);
            expect(result.totalAuctionBonus).toBe(100);
        });
    });

    describe('personal and dealership report scopes', () => {
        it.each([true, false])('scopes sales and auction earnings consistently (personal=%s)', async (personal) => {
            prisma.dealerStaff.findFirst.mockResolvedValue({ role: 'SALES_AGENT', dealerProfile: { id: 'dealer-1', userId: 'employer-1', isVerified: true } });
            prisma.sale.findMany.mockResolvedValue([]);
            prisma.sale.count.mockResolvedValue(0);
            prisma.sale.aggregate.mockResolvedValue({ _sum: { soldPrice: 0 } });
            prisma.auction.findMany.mockResolvedValue([]);
            await service.getEarnings('staff-1', 1, 20, personal);
            const sellerId = personal ? 'staff-1' : 'employer-1';
            expect(prisma.sale.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { sellerId } }));
            expect(prisma.sale.aggregate).toHaveBeenCalledWith({ where: { sellerId }, _sum: { soldPrice: true } });
            expect(prisma.auction.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ listing: { sellerId } }) }));
            if (personal) expect(prisma.dealerStaff.findFirst).not.toHaveBeenCalled();
        });

        it.each([true, false])('scopes performance, rating and responses consistently (personal=%s)', async (personal) => {
            prisma.dealerStaff.findFirst.mockResolvedValue({ role: 'SALES_AGENT', dealerProfile: { id: 'dealer-1', userId: 'employer-1', isVerified: true } });
            prisma.listing.count.mockResolvedValue(2);
            prisma.listing.aggregate.mockResolvedValue({ _sum: { viewCount: 10 } });
            prisma.listing.findMany.mockResolvedValue([]);
            prisma.sale.count.mockResolvedValue(0);
            prisma.sale.aggregate.mockResolvedValue({ _sum: { soldPrice: 0 } });
            prisma.sellerProfile = { findUnique: jest.fn().mockResolvedValue(null) };
            prisma.sellerReview = { aggregate: jest.fn().mockResolvedValue({ _avg: { rating: null }, _count: { id: 0 } }) };
            prisma.offer.findMany = jest.fn().mockResolvedValue([]);
            await service.getSellerPerformance('staff-1', personal);
            const sellerId = personal ? 'staff-1' : 'employer-1';
            expect(prisma.listing.count).toHaveBeenCalledWith({ where: { sellerId, deletedAt: null } });
            expect(prisma.sellerProfile.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: sellerId } }));
            expect(prisma.offer.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ listing: { sellerId, deletedAt: null } }) }));
            if (personal) expect(prisma.dealerStaff.findFirst).not.toHaveBeenCalled();
        });
    });

    describe('publishListing retail payment gate', () => {
        const tenImages = Array.from({ length: 10 }, (_, i) => `image-${i}`);
        const submissionReady = {
            images: tenImages,
            vrm: 'AB12CDE',
            make: 'BMW',
            model: 'M3',
            year: 2020,
            mileage: 25000,
            fuelType: 'PETROL',
            transmission: 'AUTOMATIC',
            bodyType: 'COUPE',
            title: 'BMW M3 2020',
            location: 'Birmingham',
            owners: '1',
            doors: 2,
            seats: 4,
            numberOfKeys: 2,
            serviceHistory: 'Partial',
            mechanicalIssues: 'No known faults',
            electricalIssues: 'No known faults',
            description: 'Well presented vehicle with full details.',
            condition: 'GOOD',
            stolenRecovered: false,
            hasOutstandingFinance: false,
            isLegalRegisteredKeeper: true,
            isDepartedSale: false,
        };

        it('captures an admin-assisted customer publication in the activation transaction', async () => {
            prisma.listing.findUnique.mockResolvedValue({ id: 'assisted-listing', sellerId: 'seller-1', type: 'CLASSIFIED',
                status: 'DRAFT', badgeTier: 'BASIC', price: 9000, createdAt: new Date('2026-09-19'), ...submissionReady });
            prisma.user.findUnique.mockResolvedValue({ role: 'ADMIN' });
            prisma.dealerStaff.findFirst.mockResolvedValue({ role: 'ADMIN', dealerProfile: {
                id: 'dealer-1', userId: 'seller-1', isVerified: true, deletedAt: null,
            } });
            const capture = jest.spyOn(trustpilot, 'queueTrustpilotListingPublication').mockImplementation(async (tx, item) => {
                expect(tx).toBe(prisma); expect(item.sellerId).toBe('seller-1');
                expect(prisma.listing.update).toHaveBeenCalled();
            });
            try {
                expect(await service.publishListing('assisted-listing', 'admin-1')).toEqual({ activated: true });
                expect(capture).toHaveBeenCalledTimes(1);
            } finally { capture.mockRestore(); }
        });
        it.each(['AUCTION', 'CLASSIFIED'])('keeps manual caravan %s behind the correct payment/review gate', async (type) => {
            prisma.listing.findUnique.mockResolvedValue({
                id: 'caravan-review', sellerId: 'seller-1', type, badgeTier: type === 'AUCTION' ? 'FREE' : 'BASIC',
                status: 'DRAFT', bodyType: 'CARAVAN', title: 'Synthetic caravan QA', price: 6900,
                location: 'Birmingham', images: ['photo-one'], stolenRecovered: false,
                hasOutstandingFinance: false, isLegalRegisteredKeeper: true,
                partnerDistributionAcceptedAt: new Date(),
            });
            prisma.user.findUnique.mockResolvedValue({ role: 'USER' });
            prisma.transaction.findMany.mockResolvedValue([]);
            prisma.auction.findUnique.mockResolvedValue({ id: 'caravan-auction', status: 'SCHEDULED', deletedAt: null });
            expect(await service.publishListing('caravan-review', 'seller-1')).toEqual(type === 'AUCTION'
                ? { activated: false, pendingReview: true } : { activated: false, requiresPayment: true });
            if (type === 'CLASSIFIED') expect(prisma.listing.update).not.toHaveBeenCalled();
            else expect(prisma.listing.update).toHaveBeenCalledWith({ where: { id: 'caravan-review' }, data: { status: 'PENDING_REVIEW', rejectionReason: null } });
        });

        it('rejects incomplete listings before any payment/review decision', async () => {
            prisma.listing.findUnique.mockResolvedValue({
                id: 'listing-incomplete',
                sellerId: 'seller-1',
                type: 'CLASSIFIED',
                badgeTier: 'BASIC',
                status: 'DRAFT',
                ...submissionReady,
                images: [],
                createdAt: new Date('2026-09-19T01:00:00.000Z'),
                deletedAt: null,
            });

            await expect(
                service.publishListing('listing-incomplete', 'seller-1'),
            ).rejects.toThrow(/at least 10 photos/i);

            expect(prisma.transaction.findMany).not.toHaveBeenCalled();
        });

        it('allows a complete retail listing to continue without an HPI request', async () => {
            prisma.hpiReport.findUnique.mockResolvedValue(null);
            prisma.listing.findUnique.mockResolvedValue({
                id: 'listing-no-hpi',
                sellerId: 'seller-1',
                type: 'CLASSIFIED',
                badgeTier: 'BASIC',
                status: 'DRAFT',
                ...submissionReady,
                createdAt: new Date('2026-09-19T01:00:00.000Z'),
                deletedAt: null,
            });
            prisma.user.findUnique.mockResolvedValue({ role: 'USER' });
            prisma.transaction.findMany.mockResolvedValue([]);

            const result = await service.publishListing('listing-no-hpi', 'seller-1');

            expect(result).toEqual({ activated: false, requiresPayment: true });
            expect(prisma.hpiReport.findUnique).not.toHaveBeenCalled();
        });

        it.each(['FREE', 'BASIC', 'PREMIUM'])(
            'submits a complete AUCTION with old %s badge without charging a listing fee',
            async (badgeTier) => {
                const originalUpdate = new Date('2026-11-30T09:00:00Z');
                const repairedUpdate = new Date('2026-11-30T09:01:00Z');
                prisma.listing.update.mockResolvedValue({ updatedAt: repairedUpdate });
                prisma.listing.findUnique.mockResolvedValue({
                    updatedAt: originalUpdate,
                    id: 'free-auction-1',
                    sellerId: 'seller-1',
                    type: 'AUCTION',
                    badgeTier,
                    status: 'DRAFT',
                    ...submissionReady,
                    deletedAt: null,
                });
                prisma.auction.findUnique.mockResolvedValue({
                    id: 'auction-1',
                    listingId: 'free-auction-1',
                    status: 'SCHEDULED',
                    deletedAt: null,
                    startTime: new Date(Date.now() + 60_000),
                    endTime: new Date(Date.now() + 86_400_000),
                });
                prisma.user.findUnique.mockResolvedValue({ role: 'USER' });

                const result = await service.publishListing('free-auction-1', 'seller-1');

                expect(result).toEqual({ activated: false, pendingReview: true });
                expect(prisma.transaction.findMany).not.toHaveBeenCalled();
                expect(prisma.listing.update).toHaveBeenCalledWith({
                    where: { id: 'free-auction-1', updatedAt: badgeTier === 'FREE' ? originalUpdate : repairedUpdate },
                    data: { status: 'PENDING_REVIEW', rejectionReason: null },
                });
                if (badgeTier !== 'FREE') {
                    expect(prisma.listing.update).toHaveBeenCalledWith({
                        where: { id: 'free-auction-1', updatedAt: originalUpdate },
                        data: { badgeTier: 'FREE' },
                    });
                }
            },
        );

        it('heals a legacy FREE retail draft to BASIC and still requires payment', async () => {
            prisma.listing.update.mockResolvedValue({ updatedAt: new Date() });
            prisma.listing.findUnique.mockResolvedValue({
                id: 'listing-1',
                sellerId: 'seller-1',
                type: 'CLASSIFIED',
                badgeTier: 'FREE',
                status: 'DRAFT',
                ...submissionReady,
                deletedAt: null,
            });
            prisma.user.findUnique.mockResolvedValue({ role: 'USER' });
            prisma.transaction.findMany.mockResolvedValue([]);

            const result = await service.publishListing('listing-1', 'seller-1');

            expect(prisma.listing.update).toHaveBeenCalledWith({
                where: { id: 'listing-1' },
                data: { badgeTier: 'BASIC' },
            });
            expect(result).toEqual({ activated: false, requiresPayment: true });
            expect(prisma.listing.update).not.toHaveBeenCalledWith(
                expect.objectContaining({
                    data: expect.objectContaining({ status: 'PENDING_REVIEW' }),
                }),
            );
        });

        it('reconciles a successful native PaymentIntent when the webhook is delayed', async () => {
            prisma.listing.findUnique.mockResolvedValue({
                id: 'listing-native-paid',
                sellerId: 'seller-1',
                type: 'CLASSIFIED',
                badgeTier: 'BASIC',
                status: 'DRAFT',
                ...submissionReady,
                deletedAt: null,
            });
            prisma.user.findUnique.mockResolvedValue({ role: 'USER' });
            prisma.transaction.findMany.mockResolvedValue([{
                id: 'txn-native',
                status: 'PENDING',
                stripePaymentId: 'pi_native_paid',
            }]);
            mockListingPaymentIntentRetrieve.mockResolvedValue({
                id: 'pi_native_paid',
                status: 'succeeded',
            });
            prisma.listing.update.mockResolvedValue({});

            const result = await service.publishListing('listing-native-paid', 'seller-1');

            expect(mockListingPaymentIntentRetrieve).toHaveBeenCalledWith('pi_native_paid');
            expect(mockListingCheckoutSessionRetrieve).not.toHaveBeenCalled();
            expect(prisma.transaction.update).toHaveBeenCalledWith({
                where: { id: 'txn-native' },
                data: {
                    status: 'COMPLETED',
                    stripePaymentId: 'pi_native_paid',
                },
            });
            expect(prisma.listing.update).toHaveBeenCalledWith({
                where: { id: 'listing-native-paid' },
                data: { status: 'PENDING_REVIEW', rejectionReason: null },
            });
            expect(result).toEqual({ activated: false, pendingReview: true });
        });

        it('does not request a second £1 fee when an earlier Stripe lookup fails', async () => {
            prisma.listing.findUnique.mockResolvedValue({
                id: 'listing-pending-fee',
                sellerId: 'seller-1',
                type: 'CLASSIFIED',
                badgeTier: 'BASIC',
                status: 'DRAFT',
                ...submissionReady,
                deletedAt: null,
            });
            prisma.user.findUnique.mockResolvedValue({ role: 'USER' });
            prisma.transaction.findMany.mockResolvedValue([{
                id: 'txn-pending',
                status: 'PENDING',
                stripePaymentId: 'cs_live_pending',
            }]);
            mockListingCheckoutSessionRetrieve.mockRejectedValue(new Error('Stripe temporarily unavailable'));

            const result = await service.publishListing('listing-pending-fee', 'seller-1');

            expect(result).toEqual({ activated: false, paymentConfirmationPending: true });
            expect(prisma.transaction.update).not.toHaveBeenCalled();
            expect(prisma.listing.update).not.toHaveBeenCalledWith(
                expect.objectContaining({
                    data: expect.objectContaining({ status: 'PENDING_REVIEW' }),
                }),
            );
        });

        it('does not request a second fee while Stripe confirms delayed settlement', async () => {
            prisma.listing.findUnique.mockResolvedValue({
                id: 'listing-processing',
                sellerId: 'seller-1',
                type: 'CLASSIFIED',
                badgeTier: 'BASIC',
                status: 'DRAFT',
                ...submissionReady,
                deletedAt: null,
            });
            prisma.user.findUnique.mockResolvedValue({ role: 'USER' });
            prisma.transaction.findMany.mockResolvedValue([{
                id: 'txn-processing',
                status: 'PENDING',
                stripePaymentId: 'cs_live_processing',
            }]);
            mockListingCheckoutSessionRetrieve.mockResolvedValue({
                status: 'complete',
                payment_status: 'unpaid',
            });

            const result = await service.publishListing('listing-processing', 'seller-1');

            expect(result).toEqual({ activated: false, paymentConfirmationPending: true });
            expect(prisma.transaction.update).not.toHaveBeenCalled();
        });

        it('keeps FREE auction listings free and submits them for review', async () => {
            prisma.listing.findUnique.mockResolvedValue({
                id: 'listing-2',
                sellerId: 'seller-1',
                type: 'AUCTION',
                badgeTier: 'FREE',
                status: 'DRAFT',
                ...submissionReady,
                title: 'Auction car',
                deletedAt: null,
            });
            prisma.user.findUnique.mockResolvedValue({ role: 'USER' });
            prisma.listing.update.mockResolvedValue({});
            prisma.auction.findUnique.mockResolvedValue({
                id: 'auction-1',
                deletedAt: null,
                status: 'SCHEDULED',
                startTime: new Date(Date.now() + 60_000),
                endTime: new Date(Date.now() + 24 * 60 * 60 * 1000),
            });

            const result = await service.publishListing('listing-2', 'seller-1');

            expect(result).toEqual({ activated: false, pendingReview: true });
            expect(prisma.listing.update).toHaveBeenCalledWith({
                where: { id: 'listing-2' },
                data: { status: 'PENDING_REVIEW', rejectionReason: null },
            });
            expect(prisma.transaction.findMany).not.toHaveBeenCalled();
        });
    });

    describe('external listing import image isolation', () => {
        it('never persists third-party image URLs on the imported Listing row', async () => {
            scraper.scrape.mockResolvedValue({
                platform: 'AUTOTRADER',
                originalUrl: 'https://www.autotrader.co.uk/car-details/123',
                title: 'Imported BMW 3 Series',
                images: [
                    'https://m.atcdn.co.uk/a/media/w1024/example.jpg',
                ],
            });
            prisma.listing.create.mockImplementation(async ({ data }: any) => ({
                id: 'imported-listing-1',
                ...data,
            }));

            const result = await service.importFromUrl(
                'https://www.autotrader.co.uk/car-details/123',
                'seller-1',
                {
                    price: 12000,
                    vrm: 'AB12CDE',
                    badgeTier: 'BASIC',
                },
            );

            expect(prisma.listing.create).toHaveBeenCalledWith({
                data: expect.objectContaining({
                    sellerId: 'seller-1',
                    images: [],
                    importedSource: 'AUTOTRADER',
                }),
            });
            expect(result.images).toEqual([]);

            // Secure Storage credentials are intentionally absent in this unit
            // test, so the background importer must fail closed rather than
            // writing the original third-party URL back into the listing.
            await new Promise((resolve) => setImmediate(resolve));
            expect(prisma.listing.update).not.toHaveBeenCalledWith(
                expect.objectContaining({
                    data: {
                        images: ['https://m.atcdn.co.uk/a/media/w1024/example.jpg'],
                    },
                }),
            );
        });

        it('reuses an existing imported/normal DRAFT for the same seller and normalized VRM', async () => {
            scraper.scrape.mockResolvedValue({
                platform: 'AUTOTRADER',
                originalUrl: 'https://www.autotrader.co.uk/car-details/123',
                title: 'Imported BMW 3 Series',
                images: [],
            });
            const existing = {
                id: 'existing-import-draft',
                sellerId: 'seller-1',
                vrm: 'AB12CDE',
                type: 'CLASSIFIED',
                status: 'DRAFT',
                title: 'Existing BMW',
                images: [],
            };
            prisma.listing.findMany.mockResolvedValue([{
                id: existing.id,
                vrm: 'AB 12 CDE',
                type: 'CLASSIFIED',
                status: 'DRAFT',
                title: 'Imported BMW 3 Series',
                price: 12000,
                year: null,
                mileage: null,
                linkedListingId: null,
                importedFromUrl: 'https://www.autotrader.co.uk/car-details/123',
            }]);
            prisma.listing.findUnique.mockResolvedValue(existing);

            const result = await service.importFromUrl(
                'https://www.autotrader.co.uk/car-details/123',
                'seller-1',
                { price: 12000, vrm: ' ab 12 cde ', badgeTier: 'BASIC' },
            );

            expect(prisma.$queryRaw).toHaveBeenCalled();
            expect(prisma.listing.create).not.toHaveBeenCalled();
            expect(result).toEqual({ ...existing, reusedExistingDraft: true });
            expect(existing).not.toHaveProperty('reusedExistingDraft');
        });
    });

    describe('alsoListRetail', () => {
        it('checks an existing linked draft before returning its ID to an old client', async () => {
            const source = { id: 'auction-1', sellerId: 'seller-1', type: 'AUCTION', linkedListingId: 'retail-1',
                damageSchemaVersion: null, damageModelId: null };
            const linked = { id: 'retail-1', damageSchemaVersion: 2, damageModelId: 'motorcycle-v1', deletedAt: null };
            prisma.listing.findUnique.mockImplementation(async ({ where }: any) => where.id === source.id ? source : linked);
            await expect(service.alsoListRetail(source.id, 'seller-1', { price: 9000, badgeTier: 'BASIC' }))
                .rejects.toBeInstanceOf(ConflictException);
            expect(prisma.listing.create).not.toHaveBeenCalled();
            expect(prisma.listing.updateMany).not.toHaveBeenCalled();
        });

        it.each([null, 1, 2])('inherits source schema %j and exact damage on a new Retail row', async version => {
            const coords = { x: 1, y: 2, view: 'SIDE', surfacePoint: { fx: 0.2, fy: 0.4, fz: 0.3 },
                ...(version === 2 ? { referenceSchemaVersion: 2, referenceModelId: 'suv-v1' } : {}) };
            const source = { id: 'auction-1', sellerId: 'seller-1', type: 'AUCTION', status: 'ACTIVE', linkedListingId: null,
                title: 'Synthetic SUV', images: [], videoUrls: [], bodyType: 'SUV', damageSchemaVersion: version,
                damageModelId: version === 2 ? 'suv-v1' : null,
                damageRecords: [{ id: 'original-id', part: 'door', type: 'DENT - note', size: 'SMALL', coords, imageUrl: 'https://example.test/proof.jpg' }] };
            prisma.listing.findUnique.mockResolvedValue(source);
            prisma.listing.create.mockImplementation(async ({ data }: any) => data);
            await service.alsoListRetail('auction-1', 'seller-1', { price: 9000, badgeTier: 'BASIC' }, '2');
            const saved = prisma.listing.create.mock.calls[0][0].data;
            expect(saved).toMatchObject({ damageSchemaVersion: version, damageModelId: source.damageModelId });
            expect(saved.damageRecords.create[0]).toMatchObject({ coords, imageUrl: source.damageRecords[0].imageUrl });
            expect(saved.damageRecords.create[0]).not.toHaveProperty('id');
        });

        it('preserves a bound v2 source even when its copied evidence set is empty', async () => {
            prisma.listing.findUnique.mockResolvedValue({ id: 'auction-1', sellerId: 'seller-1', type: 'AUCTION', status: 'ACTIVE',
                title: 'Synthetic estate', linkedListingId: null, images: [], damageRecords: [], damageSchemaVersion: 2, damageModelId: 'estate-v1' });
            prisma.listing.create.mockImplementation(async ({ data }: any) => data);
            await service.alsoListRetail('auction-1', 'seller-1', { price: 9000, badgeTier: 'BASIC' }, '2');
            expect(prisma.listing.create.mock.calls[0][0].data).toMatchObject({ damageSchemaVersion: 2, damageModelId: 'estate-v1', damageRecords: { create: [] } });
        });
        it('creates the Retail row before referencing it from the Auction FK', async () => {
            const source = {
                id: 'auction-1',
                sellerId: 'seller-1',
                type: 'AUCTION',
                status: 'ACTIVE',
                deletedAt: null,
                linkedListingId: null,
                title: 'Nissan MICRA 2016',
                images: [],
                videoUrls: [],
            };
            prisma.listing.findUnique.mockResolvedValue(source);
            // Simulate an immediate PostgreSQL self-referencing FK check: linking
            // to a nonexistent retail ID must throw, exactly as production did.
            const createdIds = new Set<string>();
            prisma.listing.create.mockImplementation(async ({ data }: any) => {
                expect(data.linkedListingId).toBe(source.id);
                createdIds.add(data.id);
                return data;
            });
            prisma.listing.updateMany.mockImplementation(async ({ data }: any) => {
                if (!createdIds.has(data.linkedListingId)) throw new Error('P2003: listings_linkedListingId_fkey');
                return { count: 1 };
            });

            const result = await service.alsoListRetail('auction-1', 'seller-1', {
                price: 6995,
                badgeTier: 'BASIC',
            });
            expect(prisma.listing.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    data: expect.objectContaining({
                        title: 'Nissan MICRA 2016',
                        type: 'CLASSIFIED',
                        status: 'DRAFT',
                        price: 6995,
                        badgeTier: 'BASIC',
                        sellerId: 'seller-1',
                        linkedListingId: source.id,
                    }),
                }),
            );
            expect(prisma.listing.create.mock.invocationCallOrder[0]).toBeLessThan(
                prisma.listing.updateMany.mock.invocationCallOrder[0],
            );
            expect(result.linkedListingId).toBe(prisma.listing.create.mock.calls[0][0].data.id);
            expect(prisma.listing.updateMany).toHaveBeenCalledWith({
                where: {
                    id: source.id,
                    sellerId: source.sellerId,
                    type: 'AUCTION',
                    linkedListingId: null,
                    deletedAt: null,
                },
                data: { linkedListingId: result.linkedListingId },
            });
        });

        it('does not return an unclaimed retail draft when another request wins the link', async () => {
            prisma.listing.findUnique.mockResolvedValue({
                id: 'auction-1',
                sellerId: 'seller-1',
                type: 'AUCTION',
                status: 'ACTIVE',
                deletedAt: null,
                linkedListingId: null,
                title: 'Nissan MICRA 2016',
                images: [],
                videoUrls: [],
            });
            prisma.listing.updateMany.mockResolvedValue({ count: 0 });

            await expect(service.alsoListRetail('auction-1', 'seller-1', {
                price: 6995,
                badgeTier: 'BASIC',
            })).rejects.toThrow(/linked Retail listing or changed during creation/i);
            expect(prisma.listing.create).toHaveBeenCalledTimes(1);
            expect(prisma.listing.create.mock.invocationCallOrder[0]).toBeLessThan(
                prisma.listing.updateMany.mock.invocationCallOrder[0],
            );
        });

        it('returns the existing linked retail DRAFT instead of deleting and recreating it', async () => {
            prisma.listing.findUnique
                .mockResolvedValueOnce({
                    id: 'auction-1',
                    sellerId: 'seller-1',
                    type: 'AUCTION',
                    status: 'ACTIVE',
                    deletedAt: null,
                    linkedListingId: 'retail-1',
                })
                .mockResolvedValueOnce({
                    id: 'retail-1',
                    deletedAt: null,
                });

            const result = await service.alsoListRetail(
                'auction-1',
                'seller-1',
                { price: 12000, badgeTier: 'BASIC' },
            );

            expect(result).toEqual({ linkedListingId: 'retail-1' });
            expect(prisma.listing.create).not.toHaveBeenCalled();
            expect(prisma.listing.updateMany).not.toHaveBeenCalled();
        });

        it('does not point the auction at a draft if inserting that Retail draft fails', async () => {
            prisma.listing.findUnique.mockResolvedValue({
                id: 'auction-1',
                sellerId: 'seller-1',
                type: 'AUCTION',
                status: 'ACTIVE',
                deletedAt: null,
                linkedListingId: null,
                title: 'BMW M3',
                images: [],
                videoUrls: [],
            });
            prisma.listing.create.mockRejectedValue(new Error('Retail draft insertion failed'));

            await expect(service.alsoListRetail(
                'auction-1',
                'seller-1',
                { price: 12000, badgeTier: 'BASIC' },
            )).rejects.toThrow('Retail draft insertion failed');

            expect(prisma.listing.updateMany).not.toHaveBeenCalled();
        });
    });

    describe('stable valuation journey base', () => {
        const valuationId = '11111111-1111-4111-8111-111111111111';

        it('persists the first market base against the valuation journey ID', async () => {
            prisma.listing.findMany.mockResolvedValue([]);
            jest.spyOn(service as any, 'getLiveUkMarketComparables').mockResolvedValue({
                checkedAt: '2026-09-27T10:00:00.000Z',
                rawComparableCount: 1,
                comparables: [
                    { price: 4200, year: 2010, mileage: 138734, kind: 'ACTIVE_ASK' },
                ],
            });

            const result = await service.estimateVehicleValue({
                make: 'VOLKSWAGEN',
                model: 'Golf',
                year: 2010,
                mileage: 138734,
                registration: 'BF10 XYP',
                valuationId,
            } as any);

            expect(result.auction.marketValue).toBeGreaterThan(0);
            expect(prisma.analyticsEvent.create).toHaveBeenCalledWith({
                data: expect.objectContaining({
                    id: valuationId,
                    type: 'valuation_base_snapshot',
                    sessionId: expect.stringMatching(/^valuation-base:[a-f0-9]{64}$/),
                    payload: expect.objectContaining({
                        valuation_id: valuationId,
                        identity: {
                            registration: 'BF10XYP',
                            make: 'VOLKSWAGEN',
                            model: 'GOLF',
                            year: 2010,
                            mileage: 138734,
                        },
                        baseValuation: expect.objectContaining({
                            auction: expect.objectContaining({
                                marketValue: expect.any(Number),
                            }),
                        }),
                    }),
                }),
            });
        });

        it('reuses the frozen base and does not search the live market again', async () => {
            const frozenBase = {
                low: 4200,
                mid: 4750,
                high: 5300,
                confidence: 'LOW',
                confidenceScore: 0.28,
                comparables: 1,
                evidence: {
                    completedSales: 0,
                    acceptedOffers: 0,
                    auctionResults: 0,
                    activeAsks: 1,
                },
                source: 'CARMAZIUM_MARKET',
                explanation: 'Frozen base',
                retail: {
                    suggestedAsking: 5300,
                    suggestedMinimum: 4750,
                },
                auction: {
                    marketValue: 4200,
                    openingBid: 2940,
                    reserveLow: 3780,
                    reserveHigh: 4200,
                    suggestedReserve: 4000,
                },
                marketEvidence: {
                    carmaziumComparables: 1,
                    liveUkComparables: 0,
                    liveUkSearchStatus: 'INSUFFICIENT',
                    rawLiveUkComparables: 0,
                },
            };

            prisma.analyticsEvent.findUnique.mockResolvedValue({
                id: valuationId,
                type: 'valuation_base_snapshot',
                payload: {
                    identity: {
                        registration: 'BF10XYP',
                        make: 'VOLKSWAGEN',
                        model: 'GOLF',
                        year: 2010,
                        mileage: 138734,
                    },
                    baseValuation: frozenBase,
                },
            });

            const liveSearch = jest.spyOn(service as any, 'getLiveUkMarketComparables');

            const result = await service.estimateVehicleValue({
                make: 'Volkswagen',
                model: 'Golf',
                year: 2010,
                mileage: 138734,
                registration: 'BF10 XYP',
                valuationId,
                condition: 'POOR',
            } as any);

            expect(liveSearch).not.toHaveBeenCalled();
            expect(prisma.listing.findMany).not.toHaveBeenCalled();
            expect(result.source).toBe('CARMAZIUM_MARKET');
            expect(result.marketEvidence).toEqual(frozenBase.marketEvidence);
            expect(result.auction.marketValue).toBeLessThan(4200);
        });

        it('rejects reusing a valuation journey for a different registration', async () => {
            prisma.analyticsEvent.findUnique.mockResolvedValue({
                id: valuationId,
                type: 'valuation_base_snapshot',
                payload: {
                    identity: {
                        registration: 'BF10XYP',
                        make: 'VOLKSWAGEN',
                        model: 'GOLF',
                        year: 2010,
                        mileage: 138734,
                    },
                    baseValuation: {
                        low: 4200,
                        mid: 4750,
                        high: 5300,
                        confidence: 'LOW',
                        confidenceScore: 0.28,
                        comparables: 1,
                        evidence: {
                            completedSales: 0,
                            acceptedOffers: 0,
                            auctionResults: 0,
                            activeAsks: 1,
                        },
                        source: 'CARMAZIUM_MARKET',
                        explanation: 'Frozen base',
                        retail: {
                            suggestedAsking: 5300,
                            suggestedMinimum: 4750,
                        },
                        auction: {
                            marketValue: 4200,
                            openingBid: 2940,
                            reserveLow: 3780,
                            reserveHigh: 4200,
                            suggestedReserve: 4000,
                        },
                    },
                },
            });

            await expect(service.estimateVehicleValue({
                make: 'VOLKSWAGEN',
                model: 'Golf',
                year: 2010,
                mileage: 140000,
                registration: 'AB12CDE',
                valuationId,
            } as any)).rejects.toThrow(/registration or mileage changed/i);
        });

        it('does not reuse a legacy alias snapshot after the new quote lock expires', async () => {
            // Previously recent journey aliases could indefinitely extend a
            // market base. Only the canonical 24-hour lock can serve repeats.
            prisma.listing.findMany.mockResolvedValue([]);
            prisma.analyticsEvent.findFirst.mockResolvedValue({
                id: '22222222-2222-4222-8222-222222222222',
                type: 'valuation_base_snapshot',
                payload: {
                    identity: {
                        registration: 'BF10XYP',
                        make: 'VOLKSWAGEN',
                        model: 'GOLF',
                        year: 2010,
                        mileage: 138734,
                    },
                    baseValuation: { auction: { marketValue: 12345 } },
                },
            });
            jest.spyOn(service as any, 'getLiveUkMarketComparables').mockResolvedValue(null);

            const result = await service.estimateVehicleValue({
                make: 'VOLKSWAGEN',
                model: 'Golf',
                year: 2010,
                mileage: 138734,
                registration: 'BF10XYP',
                valuationId: '33333333-3333-4333-8333-333333333333',
            } as any);

            expect(prisma.analyticsEvent.findFirst).not.toHaveBeenCalled();
            expect(result.retail.suggestedAsking).toBeGreaterThan(0);
            expect(result.retail.suggestedAsking).not.toBe(12345);
            expect(prisma.analyticsEvent.create).toHaveBeenCalledWith({
                data: expect.objectContaining({
                    type: 'valuation_price_lock',
                }),
            });
        });

        it('reuses the winning frozen base from a previously saved journey', async () => {
            const winnerBase = {
                low: 2650,
                mid: 3100,
                high: 3300,
                confidence: 'LOW',
                confidenceScore: 0.42,
                comparables: 6,
                evidence: {
                    completedSales: 0,
                    acceptedOffers: 0,
                    auctionResults: 0,
                    activeAsks: 6,
                },
                source: 'BLENDED_MARKET',
                explanation: 'Winning base',
                retail: {
                    suggestedAsking: 3300,
                    suggestedMinimum: 3100,
                },
                auction: {
                    marketValue: 2650,
                    openingBid: 1855,
                    reserveLow: 2385,
                    reserveHigh: 2650,
                    suggestedReserve: 2500,
                },
            };

            prisma.listing.findMany.mockResolvedValue([]);
            jest.spyOn(service as any, 'getLiveUkMarketComparables').mockResolvedValue(null);
            prisma.analyticsEvent.findFirst.mockResolvedValue(null);
            prisma.analyticsEvent.findUnique
                .mockResolvedValueOnce(null)
                .mockResolvedValueOnce({
                    id: valuationId,
                    type: 'valuation_base_snapshot',
                    payload: {
                        identity: {
                            registration: 'BF10XYP',
                            make: 'VOLKSWAGEN',
                            model: 'GOLF',
                            year: 2010,
                            mileage: 138734,
                        },
                        baseValuation: winnerBase,
                    },
                });

            const result = await service.estimateVehicleValue({
                make: 'VOLKSWAGEN',
                model: 'Golf',
                year: 2010,
                mileage: 138734,
                registration: 'BF10XYP',
                valuationId,
            } as any);

            // The original £2,650 lower guide remains the Auction value;
            // the Retail guide is exactly 20% higher, regardless of old snapshots.
            expect(result.retail.suggestedAsking).toBe(3180);
            expect(result.auction.marketValue).toBe(2650);
            expect(result.source).toBe('BLENDED_MARKET');
        });
    });



    describe('24-hour customer-facing price lock', () => {
        function mockPersistentQuotes() {
            const events = new Map<string, any>();
            prisma.analyticsEvent.findUnique.mockImplementation(async ({ where }: any) => events.get(where.id) ?? null);
            prisma.analyticsEvent.findFirst.mockResolvedValue(null);
            prisma.analyticsEvent.create.mockImplementation(async ({ data }: any) => {
                if (events.has(data.id)) throw { code: 'P2002' };
                const event = { ...data, createdAt: data.createdAt ?? new Date() };
                events.set(event.id, event);
                return event;
            });
            prisma.analyticsEvent.updateMany.mockImplementation(async ({ where, data }: any) => {
                const event = events.get(where.id);
                if (!event || event.type !== where.type || event.createdAt > where.createdAt.lte) {
                    return { count: 0 };
                }
                events.set(where.id, { ...event, ...data });
                return { count: 1 };
            });
            return events;
        }

        const car = {
            make: 'VOLKSWAGEN',
            model: 'Golf',
            year: 2013,
            mileage: 90000,
            registration: 'AB12 CDE',
        };

        it('reuses a fallback quote for the same VRM across browsers and corrected vehicle details', async () => {
            const events = mockPersistentQuotes();
            const first = await service.estimateVehicleValue({ ...car } as any);
            expect(first.source).toBe('CARMAZIUM_MODEL');

            const liveSearch = jest.spyOn(service as any, 'getLiveUkMarketComparables');
            liveSearch.mockClear();
            const repeat = await service.estimateVehicleValue({
                ...car,
                make: 'Volkswagen',
                model: 'Golf Estate',
                year: 2014,
                mileage: 91000,
                registration: 'AB12CDE',
                condition: 'POOR',
                valuationId: '22222222-2222-4222-8222-222222222222',
            } as any);

            expect(repeat).toEqual(first);
            expect(liveSearch).not.toHaveBeenCalled();
            const lockRows = [...events.values()].filter((e: any) => e.type === 'valuation_price_lock');
            expect(lockRows).toHaveLength(1);
            expect(lockRows[0].payload.expiresAt).toBeTruthy();
            expect(first.auction.marketValue).toBe(first.low);
            expect(first.retail.suggestedAsking).toBe(Math.round(first.auction.marketValue * 1.20));
        });

        it('reinterprets a historical locked quote using its existing lower market band without refreshing 24h TTL', async () => {
            const events = mockPersistentQuotes();
            const quote = await service.estimateVehicleValue({ ...car } as any);
            const lock: any = [...events.values()].find((e: any) => e.type === 'valuation_price_lock');
            const originalTimestamp = lock.createdAt;
            const lockedAt = lock.payload.lockedAt;
            // A quote previously written under the old policy has the same low,
            // but sold the low as Retail and offered Auction at 80% of it.
            lock.payload.valuation.retail.suggestedAsking = quote.low;
            lock.payload.valuation.auction.marketValue = Math.round(quote.low * 0.8);
            const liveSearch = jest.spyOn(service as any, 'getLiveUkMarketComparables');
            liveSearch.mockClear();
            const updated = await service.estimateVehicleValue({
                ...car, registration: 'AB12CDE', mileage: 120000,
            } as any);
            expect(updated.auction.marketValue).toBe(quote.low);
            expect(updated.retail.suggestedAsking).toBe(Math.round(quote.low * 1.20));
            expect(updated.auction.openingBid).toBe(Math.round(quote.low * 0.70 * 100) / 100);
            expect(liveSearch).not.toHaveBeenCalled();
            expect(lock.createdAt).toBe(originalTimestamp);
            expect(lock.payload.lockedAt).toBe(lockedAt);
            expect([...events.values()].filter((e: any) => e.type === 'valuation_price_lock')).toHaveLength(1);
        });

        it('refreshes the locked quote only after the original 24-hour window ends', async () => {
            const events = mockPersistentQuotes();
            const first = await service.estimateVehicleValue({ ...car } as any);
            const lock: any = [...events.values()].find((e: any) => e.type === 'valuation_price_lock');
            expect(lock).toBeDefined();

            const old = new Date(Date.now() - 25 * 60 * 60 * 1000);
            lock.createdAt = old;
            lock.payload.lockedAt = old.toISOString();

            const second = await service.estimateVehicleValue({
                ...car,
                year: 2017,
                mileage: 20000,
            } as any);

            expect(second.retail.suggestedAsking).not.toBe(first.retail.suggestedAsking);
            expect(prisma.analyticsEvent.updateMany).toHaveBeenCalledWith(
                expect.objectContaining({
                    where: expect.objectContaining({
                        id: lock.id,
                        type: 'valuation_price_lock',
                    }),
                }),
            );
            expect(events.get(lock.id).payload.lockedAt).not.toBe(old.toISOString());
        });

        it('refreshes an expired quote even when an open browser keeps the old journey ID', async () => {
            const events = mockPersistentQuotes();
            const sameJourneyId = '11111111-1111-4111-8111-111111111111';
            const first = await service.estimateVehicleValue({
                ...car, valuationId: sameJourneyId,
            } as any);
            const expiry = new Date(Date.now() - 25 * 60 * 60 * 1000);
            for (const row of events.values()) {
                row.createdAt = expiry;
                if (row.type === 'valuation_price_lock') row.payload.lockedAt = expiry.toISOString();
            }

            const second = await service.estimateVehicleValue({
                ...car, year: 2017, mileage: 20000, valuationId: sameJourneyId,
            } as any);
            expect(second.retail.suggestedAsking).not.toBe(first.retail.suggestedAsking);
            expect([...events.values()].filter((e: any) => e.type === 'valuation_price_lock')).toHaveLength(1);
            expect([...events.values()].filter((e: any) => e.type === 'valuation_base_snapshot')).toHaveLength(2);
        });

        it('makes simultaneous valuations return one price for the same VRM', async () => {
            const events = mockPersistentQuotes();
            const [first, second] = await Promise.all([
                service.estimateVehicleValue({ ...car, model: 'Golf' } as any),
                service.estimateVehicleValue({ ...car, model: 'Passat', year: 2015 } as any),
            ]);
            expect(first).toEqual(second);
            expect([...events.values()].filter((e: any) => e.type === 'valuation_price_lock')).toHaveLength(1);
        });
    });

    describe('live-first valuation retries with blended fallback', () => {
        it('prefers a standalone live valuation before blending even when CarMazium has internal comparables', async () => {
            const internalRows = [0, 1, 2, 3].map((index) => ({
                id: `internal-${index}`,
                type: 'CLASSIFIED',
                status: 'ACTIVE',
                price: 40000 + index * 1000,
                make: 'BMW',
                model: 'M3',
                variant: 'Competition',
                year: 2020,
                mileage: 30000 + index * 1000,
                fuelType: 'PETROL',
                transmission: 'AUTOMATIC',
                writeOffCategory: null,
                condition: 'GOOD',
                serviceHistory: 'FULL',
                owners: 2,
                isImported: false,
                sale: null,
                auction: null,
                offers: [],
            }));
            prisma.listing.findMany.mockResolvedValue(internalRows);

            const liveSearch = jest
                .spyOn(service as any, 'getLiveUkMarketComparables')
                .mockResolvedValue({
                    checkedAt: new Date().toISOString(),
                    rawComparableCount: 3,
                    comparables: [
                        { price: 42500, year: 2020, mileage: 31000, kind: 'ACTIVE_ASK' },
                        { price: 43500, year: 2021, mileage: 28000, kind: 'ACTIVE_ASK' },
                        { price: 41500, year: 2019, mileage: 34000, kind: 'ACTIVE_ASK' },
                    ],
                });

            const result = await service.estimateVehicleValue({
                make: 'BMW',
                model: 'M3',
                year: 2020,
                mileage: 30000,
                variant: 'Competition',
                fuelType: 'PETROL',
                transmission: 'AUTOMATIC',
            } as any);

            expect(liveSearch).toHaveBeenCalledTimes(1);
            expect(result.source).toBe('LIVE_UK_MARKET');
            expect(result.marketEvidence).toEqual(expect.objectContaining({
                carmaziumComparables: 4,
                liveUkComparables: 3,
                liveUkSearchStatus: 'USED',
                liveUkAttempts: 1,
                blendedMarketAttempts: 0,
                valuationStrategy: 'LIVE',
            }));
        });

        it('uses all five live attempts before accepting a sparse live valuation', async () => {
            prisma.listing.findMany.mockResolvedValue([]);

            const sparse = {
                checkedAt: new Date().toISOString(),
                rawComparableCount: 2,
                comparables: [
                    { price: 3495, year: 2012, mileage: 95000, transmission: 'MANUAL', kind: 'ACTIVE_ASK' },
                    { price: 3995, year: 2012, mileage: 95877, transmission: 'AUTOMATIC', kind: 'ACTIVE_ASK' },
                ],
            };

            const liveSearch = jest
                .spyOn(service as any, 'getLiveUkMarketComparables')
                .mockResolvedValue(sparse);

            const result = await service.estimateVehicleValue({
                make: 'SKODA',
                model: 'OCTAVIA',
                year: 2012,
                mileage: 95000,
                transmission: 'MANUAL',
            } as any);

            expect(liveSearch).toHaveBeenCalledTimes(5);
            expect(result.source).toBe('LIVE_UK_MARKET');
            expect(result.confidence).toBe('LOW');
            expect(result.retail.suggestedAsking).toBeGreaterThan(0);
            expect(result.auction.marketValue).toBeGreaterThan(0);
            expect(result.marketEvidence).toEqual(expect.objectContaining({
                carmaziumComparables: 0,
                liveUkComparables: 2,
                liveUkSearchStatus: 'USED',
                rawLiveUkComparables: 2,
                liveUkAttempts: 5,
                blendedMarketAttempts: 0,
                valuationStrategy: 'LIVE',
            }));
        });

        it('can build a standalone live valuation from unique comparables accumulated across five attempts', async () => {
            prisma.listing.findMany.mockResolvedValue([]);

            const liveSearch = jest
                .spyOn(service as any, 'getLiveUkMarketComparables')
                .mockResolvedValueOnce({
                    checkedAt: new Date().toISOString(),
                    rawComparableCount: 1,
                    comparables: [
                        { price: 10000, year: 2020, mileage: 30000, kind: 'ACTIVE_ASK' },
                    ],
                })
                .mockResolvedValueOnce({
                    checkedAt: new Date().toISOString(),
                    rawComparableCount: 2,
                    comparables: [
                        { price: 10500, year: 2020, mileage: 32000, kind: 'ACTIVE_ASK' },
                        { price: 11000, year: 2021, mileage: 28000, kind: 'ACTIVE_ASK' },
                    ],
                })
                .mockResolvedValue(null);

            const result = await service.estimateVehicleValue({
                make: 'FORD',
                model: 'FOCUS',
                year: 2020,
                mileage: 30000,
            } as any);

            expect(liveSearch).toHaveBeenCalledTimes(5);
            expect(result.source).toBe('LIVE_UK_MARKET');
            expect(result.marketEvidence).toEqual(expect.objectContaining({
                liveUkComparables: 3,
                liveUkAttempts: 5,
                blendedMarketAttempts: 0,
                valuationStrategy: 'LIVE',
            }));
        });

        it('enters blended mode only after five empty live attempts and combines recovered live evidence with CarMazium signals', async () => {
            const internalRows = [0, 1].map((index) => ({
                id: `internal-blend-${index}`,
                type: 'CLASSIFIED',
                status: 'ACTIVE',
                price: 9000 + index * 500,
                make: 'FORD',
                model: 'FOCUS',
                variant: 'Titanium',
                year: 2019,
                mileage: 40000 + index * 2000,
                fuelType: 'PETROL',
                transmission: 'MANUAL',
                writeOffCategory: null,
                condition: 'GOOD',
                serviceHistory: 'FULL',
                owners: 2,
                isImported: false,
                sale: null,
                auction: null,
                offers: [],
            }));
            prisma.listing.findMany.mockResolvedValue(internalRows);

            const recovered = {
                checkedAt: new Date().toISOString(),
                rawComparableCount: 1,
                comparables: [
                    { price: 9750, year: 2019, mileage: 41000, kind: 'ACTIVE_ASK' },
                ],
            };

            const liveSearch = jest
                .spyOn(service as any, 'getLiveUkMarketComparables')
                .mockResolvedValueOnce(null)
                .mockResolvedValueOnce(null)
                .mockResolvedValueOnce(null)
                .mockResolvedValueOnce(null)
                .mockResolvedValueOnce(null)
                .mockResolvedValueOnce(recovered)
                .mockResolvedValue(null);

            const result = await service.estimateVehicleValue({
                make: 'FORD',
                model: 'FOCUS',
                year: 2019,
                mileage: 40000,
            } as any);

            expect(liveSearch).toHaveBeenCalledTimes(6);
            expect(result.source).toBe('BLENDED_MARKET');
            expect(result.marketEvidence).toEqual(expect.objectContaining({
                carmaziumComparables: 2,
                liveUkComparables: 1,
                liveUkAttempts: 5,
                blendedMarketAttempts: 1,
                valuationStrategy: 'BLENDED',
            }));
        });

        it('tries five blended searches after five empty live searches before using another fallback', async () => {
            prisma.listing.findMany.mockResolvedValue([]);

            const liveSearch = jest
                .spyOn(service as any, 'getLiveUkMarketComparables')
                .mockResolvedValue(null);

            const result = await service.estimateVehicleValue({
                make: 'SKODA',
                model: 'OCTAVIA',
                year: 2012,
                mileage: 95000,
                transmission: 'MANUAL',
            } as any);

            expect(liveSearch).toHaveBeenCalledTimes(10);
            expect(result.source).toBe('CARMAZIUM_MODEL');
            expect(result.confidence).toBe('LOW');
            expect(result.retail.suggestedAsking).toBeGreaterThan(0);
            expect(result.retail.suggestedMinimum).toBeGreaterThan(0);
            expect(result.auction.marketValue).toBeGreaterThan(0);
            expect(result.auction.suggestedReserve).toBeGreaterThan(0);
            expect(result.marketEvidence).toEqual(expect.objectContaining({
                carmaziumComparables: 0,
                liveUkComparables: 0,
                liveUkSearchStatus: 'UNAVAILABLE',
                rawLiveUkComparables: 0,
                liveUkAttempts: 5,
                blendedMarketAttempts: 5,
                valuationStrategy: 'FALLBACK',
            }));
        });
    });

    describe('alsoAuction', () => {
        const baseSource = {
            id: 'listing-1',
            sellerId: 'seller-1',
            type: 'CLASSIFIED',
            linkedListingId: null,
            price: 10000,
            title: 'BMW M3',
            slug: 'bmw-m3',
            status: 'ACTIVE',
            deletedAt: null,
            createdAt: new Date('2026-09-18T12:00:00.000Z'),
            images: Array.from({ length: 10 }, (_, i) => `image-${i}`),
            videoUrls: [],
            vrm: 'AB12CDE',
            make: 'BMW',
            model: 'M3',
            year: 2020,
            mileage: 25000,
            fuelType: 'PETROL',
            transmission: 'AUTOMATIC',
            bodyType: 'COUPE',
            location: 'Birmingham',
            owners: '1',
            doors: 2,
            seats: 4,
            numberOfKeys: 2,
            serviceHistory: 'Partial',
            mechanicalIssues: 'No known faults',
            electricalIssues: 'No known faults',
            description: 'Well presented vehicle with full details.',
            condition: 'GOOD',
            stolenRecovered: false,
            hasOutstandingFinance: false,
            isLegalRegisteredKeeper: true,
            isDepartedSale: false,
            hpiReport: { id: 'hpi-1' },
        };

        beforeEach(() => {
            prisma.listing.findUnique.mockResolvedValue(baseSource);
            prisma.listing.updateMany.mockResolvedValue({ count: 1 });
            prisma.listing.create.mockImplementation(async ({ data }: any) => ({
                id: data.id,
                title: data.title,
                sellerId: data.sellerId,
                status: data.status,
                linkedListingId: data.linkedListingId,
                auction: {
                    id: 'auction-1',
                    ...data.auction.create,
                },
            }));
        });

        it.each([null, 1, 2])('inherits source schema %j and model identity when creating the Auction channel', async version => {
            const coords = { x: 5, y: 20, view: 'SIDE', surfacePoint: { fx: 0.2, fy: 0.4, fz: 0.3 },
                ...(version === 2 ? { referenceSchemaVersion: 2, referenceModelId: 'coupe-v1' } : {}) };
            prisma.listing.findUnique.mockResolvedValue({ ...baseSource, damageSchemaVersion: version, damageModelId: version === 2 ? 'coupe-v1' : null,
                damageRecords: [{ id: 'original-id', part: 'door', type: 'DENT - note', size: 'SMALL', coords, imageUrl: 'https://example.test/proof.jpg' }] });
            await service.alsoAuction('listing-1', 'seller-1', { startTime: new Date(Date.now() + 60000).toISOString(), reservePrice: 9000, minIncrement: 100 }, '2');
            const saved = prisma.listing.create.mock.calls[0][0].data;
            expect(saved).toMatchObject({ damageSchemaVersion: version, damageModelId: version === 2 ? 'coupe-v1' : null });
            expect(saved.damageRecords.create[0].coords).toEqual(coords);
            expect(saved.damageRecords.create[0]).not.toHaveProperty('id');
        });

        it('preserves the source binding when the new Auction has no reported damage', async () => {
            prisma.listing.findUnique.mockResolvedValue({ ...baseSource, damageSchemaVersion: 2, damageModelId: 'coupe-v1', damageRecords: [] });
            await service.alsoAuction('listing-1', 'seller-1', { startTime: new Date(Date.now() + 60000).toISOString(), reservePrice: 9000, minIncrement: 100 }, '2');
            expect(prisma.listing.create.mock.calls[0][0].data).toMatchObject({ damageSchemaVersion: 2, damageModelId: 'coupe-v1', damageRecords: { create: [] } });
        });

        it('allows a linked auction to be created when the retail source has no HPI report', async () => {
            prisma.listing.findUnique.mockResolvedValue({
                ...baseSource,
                hpiReport: null,
            });

            const result = await service.alsoAuction('listing-1', 'seller-1', {
                startTime: new Date(Date.now() + 60_000).toISOString(),
                reservePrice: 9000,
                startingBid: 9500,
                minIncrement: 100,
                buyItNowPrice: 12000,
            });

            expect(result).toBeDefined();
            expect(prisma.listing.create).toHaveBeenCalled();
        });

        it('rejects linked auction creation when Buy It Now is below reserve before claiming the retail source', async () => {
            await expect(
                service.alsoAuction('listing-1', 'seller-1', {
                    startTime: new Date(Date.now() + 60_000).toISOString(),
                    reservePrice: 9000,
                    minIncrement: 100,
                    buyItNowPrice: 8500,
                }),
            ).rejects.toMatchObject({
                message: 'Buy It Now price must be equal to or higher than the reserve price.',
            });

            expect(prisma.listing.updateMany).not.toHaveBeenCalled();
            expect(prisma.listing.create).not.toHaveBeenCalled();
        });

        it('creates the linked auction before linking the active retail source', async () => {
            const result = await service.alsoAuction('listing-1', 'seller-1', {
                startTime: new Date(Date.now() + 60_000).toISOString(),
                reservePrice: 9000,
                startingBid: 9500,
                minIncrement: 100,
                buyItNowPrice: 12000,
            });

            expect(prisma.listing.create.mock.invocationCallOrder[0]).toBeLessThan(prisma.listing.updateMany.mock.invocationCallOrder[0]);

            expect(prisma.listing.updateMany).toHaveBeenCalledWith({
                where: {
                    id: 'listing-1',
                    sellerId: 'seller-1',
                    type: 'CLASSIFIED',
                    status: 'ACTIVE',
                    linkedListingId: null,
                    deletedAt: null,
                },
                data: { linkedListingId: expect.any(String) },
            });

            expect(prisma.listing.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    data: expect.objectContaining({
                        type: 'AUCTION',
                        status: 'PENDING_REVIEW',
                        linkedListingId: 'listing-1',
                        auction: {
                            create: expect.objectContaining({
                                status: 'SCHEDULED',
                                startingBid: 7000,
                                reservePrice: 9000,
                                minIncrement: 100,
                                buyItNowPrice: 12000,
                            }),
                        },
                    }),
                    include: { auction: true },
                }),
            );

            expect(prisma.auction.create).not.toHaveBeenCalled();
            expect(result).toEqual({
                linkedListingId: expect.any(String),
                auctionId: 'auction-1',
            });
        });

        it('rejects the second concurrent request when the retail source has already been claimed', async () => {
            prisma.listing.updateMany.mockResolvedValue({ count: 0 });

            await expect(
                service.alsoAuction('listing-1', 'seller-1', {
                    startTime: new Date(Date.now() + 60_000).toISOString(),
                    reservePrice: 9000,
                }),
            ).rejects.toThrow(/changed while the auction was being created/i);

            expect(prisma.listing.create).toHaveBeenCalled();
            expect(prisma.listing.create.mock.invocationCallOrder[0]).toBeLessThan(prisma.listing.updateMany.mock.invocationCallOrder[0]);
        });

        it.each([
            ['SOLD', null],
            ['WITHDRAWN', null],
            ['ACTIVE', 'existing-linked-listing'],
        ])('rejects an ineligible source state %s / linked=%s inside the transaction', async (status, linkedListingId) => {
            prisma.listing.findUnique.mockResolvedValue({
                ...baseSource,
                status,
                linkedListingId,
            });

            await expect(
                service.alsoAuction('listing-1', 'seller-1', {
                    startTime: new Date(Date.now() + 60_000).toISOString(),
                    reservePrice: 9000,
                }),
            ).rejects.toBeInstanceOf(BadRequestException);

            expect(prisma.listing.updateMany).not.toHaveBeenCalled();
            expect(prisma.listing.create).not.toHaveBeenCalled();
        });

        it('keeps the linked auction under review while its Auction row remains scheduled', async () => {
            await service.alsoAuction('listing-1', 'seller-1', {
                startTime: new Date(Date.now() + 60_000).toISOString(),
                reservePrice: 9000,
            });

            const data = prisma.listing.create.mock.calls[0][0].data;
            expect(data.status).toBe('PENDING_REVIEW');
            expect(data.auction.create.status).toBe('SCHEDULED');
            expect(data.auction.create.startingBid).toBe(7000);
            expect(data.auction.create.endTime.getTime() - data.auction.create.startTime.getTime())
                .toBe(24 * 60 * 60 * 1000);
        });
    });

    describe('auction/listing lifecycle synchronization', () => {
        it('blocks withdrawal of converted Retail listing while provisional auction bid is pending', async () => {
            prisma.listing.findUnique.mockResolvedValue({
                id: 'listing-1', sellerId: 'seller-1', type: 'CLASSIFIED',
                status: 'ACTIVE', deletedAt: null, price: 12000, linkedListingId: null,
            });
            prisma.auction.findFirst.mockResolvedValue({ id: 'auction-1' });
            await expect(service.updateStatus('listing-1', 'seller-1', 'WITHDRAWN' as any))
                .rejects.toThrow(/Resolve the outstanding auction/i);
            expect(prisma.listing.updateMany).not.toHaveBeenCalled();
        });

        it('allows Retail withdrawal after the seller has explicitly resolved the auction', async () => {
            prisma.listing.findUnique.mockResolvedValue({
                id: 'listing-1', sellerId: 'seller-1', type: 'CLASSIFIED',
                status: 'ACTIVE', deletedAt: null, price: 12000, linkedListingId: null,
            });
            prisma.auction.findFirst.mockResolvedValue(null);
            const result = await service.updateStatus('listing-1', 'seller-1', 'WITHDRAWN' as any);
            expect(result.status).toBe('WITHDRAWN');
            expect(prisma.listing.updateMany).toHaveBeenCalledWith(expect.objectContaining({
                where: expect.objectContaining({ id: 'listing-1', status: 'ACTIVE' }),
                data: { status: 'WITHDRAWN', linkedListingId: null },
            }));
        });

        it('blocks generic withdrawal while an auction is already live', async () => {
            prisma.listing.findUnique.mockResolvedValue({
                id: 'listing-1',
                sellerId: 'seller-1',
                type: 'AUCTION',
                status: 'ACTIVE',
                price: 10000,
                deletedAt: null,
                linkedListingId: null,
            });
            prisma.auction.findUnique.mockResolvedValue({
                id: 'auction-1',
                status: 'ACTIVE',
                deletedAt: null,
            });

            await expect(
                service.updateStatus('listing-1', 'seller-1', 'WITHDRAWN' as any),
            ).rejects.toThrow(/live auction cannot be withdrawn/i);

            expect(prisma.listing.update).not.toHaveBeenCalled();
            expect(prisma.auction.updateMany).not.toHaveBeenCalled();
        });

        it('cancels and archives a scheduled auction atomically when the seller withdraws it', async () => {
            prisma.listing.findUnique.mockResolvedValue({
                id: 'listing-1',
                sellerId: 'seller-1',
                type: 'AUCTION',
                status: 'PENDING_REVIEW',
                price: 10000,
                deletedAt: null,
                linkedListingId: 'retail-1',
            });
            prisma.auction.findUnique.mockResolvedValue({
                id: 'auction-1',
                status: 'SCHEDULED',
                deletedAt: null,
            });
            prisma.listing.update.mockResolvedValue({
                id: 'listing-1',
                sellerId: 'seller-1',
                status: 'WITHDRAWN',
            });

            await service.updateStatus('listing-1', 'seller-1', 'WITHDRAWN' as any);

            expect(prisma.auction.updateMany).toHaveBeenCalledWith({
                where: {
                    id: 'auction-1',
                    status: 'SCHEDULED',
                    deletedAt: null,
                },
                data: {
                    status: 'CANCELLED',
                    buyItNowPendingBuyerId: null,
                    buyItNowPendingAt: null,
                },
            });
            expect(prisma.bid.updateMany).toHaveBeenCalledWith(
                expect.objectContaining({
                    where: expect.objectContaining({
                        listingId: 'listing-1',
                        archivedAt: null,
                    }),
                    data: { archivedAt: expect.any(Date) },
                }),
            );
            expect(prisma.listing.updateMany).toHaveBeenCalledWith({
                where: {
                    id: 'retail-1',
                    linkedListingId: 'listing-1',
                },
                data: { linkedListingId: null },
            });
            expect(prisma.listing.update).toHaveBeenCalledWith({
                where: { id: 'listing-1' },
                data: {
                    status: 'WITHDRAWN',
                    linkedListingId: null,
                },
            });
        });

        it('blocks deletion of a live auction through the generic listing endpoint', async () => {
            prisma.listing.findUnique.mockResolvedValue({
                id: 'listing-1',
                sellerId: 'seller-1',
                type: 'AUCTION',
                status: 'ACTIVE',
                deletedAt: null,
                linkedListingId: null,
            });
            prisma.auction.findUnique.mockResolvedValue({
                id: 'auction-1',
                status: 'ACTIVE',
                deletedAt: null,
            });

            await expect(
                service.softDelete('listing-1', 'seller-1'),
            ).rejects.toThrow(/live auction cannot be deleted/i);

            expect(prisma.listing.update).not.toHaveBeenCalled();
        });

        it('soft-deletes and cancels a scheduled auction in the same transaction', async () => {
            prisma.listing.findUnique.mockResolvedValue({
                id: 'listing-1',
                sellerId: 'seller-1',
                type: 'AUCTION',
                status: 'PENDING_REVIEW',
                deletedAt: null,
                linkedListingId: null,
            });
            prisma.auction.findUnique.mockResolvedValue({
                id: 'auction-1',
                status: 'SCHEDULED',
                deletedAt: null,
            });
            prisma.listing.update.mockResolvedValue({
                id: 'listing-1',
                deletedAt: new Date(),
            });

            await service.softDelete('listing-1', 'seller-1');

            expect(prisma.auction.updateMany).toHaveBeenCalledWith(
                expect.objectContaining({
                    where: {
                        id: 'auction-1',
                        status: 'SCHEDULED',
                        deletedAt: null,
                    },
                    data: expect.objectContaining({
                        status: 'CANCELLED',
                        deletedAt: expect.any(Date),
                    }),
                }),
            );
            expect(prisma.listing.update).toHaveBeenCalledWith({
                where: { id: 'listing-1' },
                data: {
                    deletedAt: expect.any(Date),
                    linkedListingId: null,
                },
            });
        });
    });

    describe('marketplace filter correctness', () => {
        it('keeps Car search separate from caravan and campervan while retaining legacy unclassified cars', async () => {
            prisma.listing.findMany.mockResolvedValue([]);
            prisma.listing.count.mockResolvedValue(0);
            await service.findAll({ vehicleType: 'CAR' } as any);
            expect(prisma.listing.findMany.mock.calls[0][0].where.AND).toContainEqual({
                OR: [{ bodyType: null }, { bodyType: { notIn: ['CARAVAN', 'CAMPERVAN'] } }],
            });
        });
        it.each(['CARAVAN', 'CAMPERVAN'])('finds explicit %s listings without applying the car-only exclusion', async (bodyType) => {
            prisma.listing.findMany.mockResolvedValue([]);
            prisma.listing.count.mockResolvedValue(0);
            await service.findAll({ vehicleType: 'CAR', bodyType } as any);
            const where = prisma.listing.findMany.mock.calls[0][0].where;
            expect(where.bodyType).toBe(bodyType);
            expect(JSON.stringify(where.AND || [])).not.toContain('notIn');
        });

        it('applies radius to the complete filtered inventory before skip/take and counting', async () => {
            prisma.listing.findMany
                .mockResolvedValueOnce([
                    { id: 'near', latitude: 52.49, longitude: -1.89 },
                    { id: 'far', latitude: 51.5074, longitude: -0.1278 },
                    { id: 'unknown', latitude: null, longitude: null },
                ])
                .mockResolvedValueOnce([]);
            prisma.listing.count.mockResolvedValue(1);
            await service.findAll({
                maxDistanceMi: 25, originLatitude: 52.4862, originLongitude: -1.8904,
                page: 3, limit: 10, makes: ['Toyota', 'Honda'], search: 'hybrid',
            } as any);
            expect(prisma.listing.findMany).toHaveBeenCalledTimes(2);
            const candidateQuery = prisma.listing.findMany.mock.calls[0][0];
            const pageQuery = prisma.listing.findMany.mock.calls[1][0];
            expect(candidateQuery.select).toEqual({ id: true, latitude: true, longitude: true });
            expect(candidateQuery.where.latitude).toEqual(expect.objectContaining({ gte: expect.any(Number), lte: expect.any(Number) }));
            expect(candidateQuery.where.AND).toEqual(expect.arrayContaining([
                expect.objectContaining({ OR: expect.arrayContaining([
                    { OR: [{ make: { equals: 'Toyota', mode: 'insensitive' } }] },
                    { OR: [{ make: { equals: 'Honda', mode: 'insensitive' } }] },
                ]) }),
            ]));
            expect(candidateQuery.where.OR).toEqual(expect.arrayContaining([
                { title: { contains: 'hybrid', mode: 'insensitive' } },
            ]));
            expect(pageQuery.where.id).toEqual({ in: ['near'] });
            expect(pageQuery.skip).toBe(20);
            expect(pageQuery.take).toBe(10);
            expect(prisma.listing.count.mock.calls[0][0].where.id).toEqual({ in: ['near'] });
        });
        it('rejects radius-only searches instead of silently ignoring missing location', async () => {
            await expect(service.findAll({ maxDistanceMi: 25 } as any))
                .rejects.toThrow(/postcode or location coordinates/i);
            expect(prisma.listing.findMany).not.toHaveBeenCalled();
        });
    });

    describe('retail listing display integrity', () => {
        it('includes dealership verification and display name without leaking seller contact', async () => {
            prisma.listing.findMany.mockResolvedValue([]);
            prisma.listing.count.mockResolvedValue(0);
            await service.findAll({ listingType: 'CLASSIFIED' } as any);
            const query = prisma.listing.findMany.mock.calls[0][0];
            expect(query.where.type).toBe('CLASSIFIED');
            expect(query.include.seller.select.dealerProfile.select).toEqual(expect.objectContaining({
                companyName: true, isVerified: true, logo: true,
            }));
            expect(query.include.seller.select.dealerProfile.select.phone).toBeUndefined();
            expect(query.include.seller.select.sellerProfile.select.totalSales).toBe(true);
        });
        it('honours price sorting before featured promotion but preserves featured priority for default ordering', async () => {
            prisma.listing.findMany.mockResolvedValue([]);
            prisma.listing.count.mockResolvedValue(0);
            await service.findAll({ sortBy: 'price_asc' } as any);
            const byPrice = prisma.listing.findMany.mock.calls[0][0].orderBy;
            expect(byPrice[0]).toEqual({ price: 'asc' });
            expect(byPrice[1]).toEqual({ isFeatured: 'desc' });
            prisma.listing.findMany.mockClear();
            await service.findAll({ sortBy: 'newest' } as any);
            expect(prisma.listing.findMany.mock.calls[0][0].orderBy[0]).toEqual({ createdAt: 'desc' });
            prisma.listing.findMany.mockClear();
            await service.findAll({} as any);
            const defaultOrder = prisma.listing.findMany.mock.calls[0][0].orderBy;
            expect(defaultOrder[0]).toEqual({ isFeatured: 'desc' });
        });
        it('exposes only distinct public active retail make/model/trim options', async () => {
            prisma.listing.findMany.mockResolvedValue([{ make: 'Kia', model: 'Ceed', variant: 'GT', vehicleType: 'CAR' }]);
            await service.getSearchOptions('CAR');
            expect(prisma.listing.findMany).toHaveBeenCalledWith({
                where: { deletedAt: null, status: 'ACTIVE', type: 'CLASSIFIED', vehicleType: 'CAR',
                    AND: [{ OR: [{ damageSchemaVersion: null }, { damageSchemaVersion: 1 }] }],
                },
                distinct: ['make', 'model', 'variant', 'vehicleType'],
                select: { make: true, model: true, variant: true, vehicleType: true },
                orderBy: [{ make: 'asc' }, { model: 'asc' }],
            });
        });

        it('intersects model families with keyword search, makes, false filters and pagination', async () => {
            prisma.listing.findMany.mockResolvedValue([]);
            prisma.listing.count.mockResolvedValue(0);
            await service.findAll({ make: 'Kia', model: 'Ceed', search: 'GT',
                isImported: false, ulezCompliant: false, maxEngine: 1600, maxCo2: 120,
                page: 2, limit: 10 } as any);
            const query = prisma.listing.findMany.mock.calls[0][0];
            expect(query.where.AND).toContainEqual({ OR: [{ make: { equals: 'Kia', mode: 'insensitive' } }] });
            expect(query.where.AND).toEqual(expect.arrayContaining([expect.objectContaining({
                OR: expect.arrayContaining([{ model: { equals: 'Ceed', mode: 'insensitive' } }]),
            })]));
            expect(query.where.OR).toContainEqual({ title: { contains: 'GT', mode: 'insensitive' } });
            expect(query.where.isImported).toBe(false);
            expect(query.where.ulezCompliant).toBe(false);
            expect(query.where.engineSize).toEqual({ lte: 1600 });
            expect(query.where.co2Emissions).toEqual({ lte: 120 });
            expect(query.skip).toBe(10);
            expect(query.take).toBe(10);
            expect(prisma.listing.count.mock.calls[0][0].where).toEqual(query.where);
        });
        it('never returns moderation notes or internal timestamps from public search, but keeps the keeper disclosure for buyers (#723)', async () => {
            prisma.listing.findMany.mockResolvedValue([{
                id: 'retail-1', type: 'CLASSIFIED', status: 'ACTIVE', price: 7000,
                priceMin: 6000, priceMax: 8000,
                isLegalRegisteredKeeper: false,
                notOwnerRelationship: 'Selling for my aunt', rejectionReason: 'Old note',
                partnerDistributionAcceptedAt: new Date(), partnerDisclosureVersion: 'current', partnerDisclosureSha256: 'private-receipt-hash', partnerDisclosureChannel: 'WEB', deletedAt: null,
                motHistory: [{ testDate: '2026-01-01' }], description: 'Clean car',
                seller: { id: 'seller-1', role: 'USER', firstName: 'Sam', lastName: 'Seller' },
            }]);
            prisma.listing.count.mockResolvedValue(1);
            const { data } = await service.findAll({} as any);
            const row = data[0] as any;
            for (const field of ['priceMin', 'priceMax', 'rejectionReason', 'partnerDistributionAcceptedAt', 'partnerDisclosureVersion', 'partnerDisclosureSha256', 'partnerDisclosureChannel', 'deletedAt']) {
                expect(row).not.toHaveProperty(field);
            }
            // Owner decision: the seller's keeper-relationship note is for buyers.
            expect(row.notOwnerRelationship).toBe('Selling for my aunt');
            prisma.listing.findMany.mockResolvedValue([{
                id: 'retail-2', type: 'CLASSIFIED', status: 'ACTIVE', price: 7000,
                isLegalRegisteredKeeper: true, notOwnerRelationship: 'Stale confidential text',
                seller: { id: 'seller-1', role: 'USER', firstName: 'Sam', lastName: 'Seller' },
            }]);
            const keeperPublic = await service.findAll({} as any);
            expect(keeperPublic.data[0]).not.toHaveProperty('notOwnerRelationship');
            // Fields public cards and the app's detail screen rely on stay.
            expect(row.motHistory).toEqual([{ testDate: '2026-01-01' }]);
            expect(row.description).toBe('Clean car');
            expect(row.price).toBe(7000);
        });
    });

    describe('public detail keeps buyer vehicle facts and hides seller-private data (#724)', () => {
        const officialRow = () => ({
            id: 'retail-9', slug: 'ford-focus-2017-ab12', type: 'CLASSIFIED', status: 'ACTIVE',
            sellerId: 'seller-1', price: 7000, priceMin: 6000, priceMax: 8000, badgeTier: 'BASIC',
            vin: 'WF0XXXGCDXHA12345', dateOfLastV5CIssued: new Date('2024-05-01'),
            motHistory: [{ testDate: '2026-01-01', result: 'PASSED', odometer: 61000 }],
            officialVehicleData: { source: 'DVLA', retrievedAt: '2026-10-01' },
            motExpiryDate: new Date('2027-01-01'), taxStatus: 'Taxed',
            isLegalRegisteredKeeper: false,
            notOwnerRelationship: 'Selling for my aunt', rejectionReason: 'Old moderation note',
            partnerDistributionAcceptedAt: new Date('2026-09-01'), partnerDisclosureVersion: 'current', partnerDisclosureSha256: 'private-receipt-hash', partnerDisclosureChannel: 'WEB', deletedAt: null,
            seller: { id: 'seller-1', role: 'USER', firstName: 'Sam', lastName: 'Seller', phone: null, _count: { listings: 1 } },
            auction: null, linkedListing: null,
        });
        const load = async (viewerId?: string, keeperStatus: boolean | null = false) => {
            prisma.listing.findFirst = jest.fn().mockResolvedValue({ ...officialRow(), isLegalRegisteredKeeper: keeperStatus });
            prisma.listing.update.mockResolvedValue({});
            jest.spyOn(service as any, 'backfillRetailMotOnView').mockImplementation(() => undefined);
            return await service.findBySlug('ford-focus-2017-ab12', viewerId) as any;
        };
        const PRIVATE = ['rejectionReason', 'partnerDistributionAcceptedAt', 'partnerDisclosureVersion', 'partnerDisclosureSha256', 'partnerDisclosureChannel', 'deletedAt'];
        // Official facts plus the seller's keeper-relationship disclosure are buyer information.
        const OFFICIAL = ['vin', 'dateOfLastV5CIssued', 'motHistory', 'officialVehicleData', 'motExpiryDate', 'taxStatus', 'notOwnerRelationship'];

        it.each([['anonymous visitor', undefined], ['signed-in buyer', 'buyer-1']])('%s sees official DVLA/MOT facts but no private seller data', async (_label, viewer) => {
            const listing = await load(viewer as string | undefined);
            for (const field of OFFICIAL) expect(listing[field]).toEqual(officialRow()[field as keyof ReturnType<typeof officialRow>]);
            for (const field of [...PRIVATE, 'priceMin', 'priceMax']) expect(listing).not.toHaveProperty(field);
        });

        it('hides stale keeper-relationship text from public detail when seller says they are the keeper', async () => {
            const buyer = await load('buyer-1', true);
            expect(buyer).not.toHaveProperty('notOwnerRelationship');
            const seller = await load('seller-1', true);
            expect(seller.notOwnerRelationship).toBe('Selling for my aunt');
        });

        it('the seller keeps moderation notes and price boundaries for editing', async () => {
            const listing = await load('seller-1');
            expect(listing.rejectionReason).toBe('Old moderation note');
            expect(listing.priceMin).toBe(6000);
            expect(listing.vin).toBe('WF0XXXGCDXHA12345');
        });

        it('staff of the seller dealership keep moderation notes; staff of another dealership do not', async () => {
            prisma.dealerStaff.findFirst.mockImplementation(async ({ where }: any) => (
                where.userId === 'staff-own' ? { role: 'SALES_AGENT', dealerProfile: { id: 'dp-1', userId: 'seller-1', isVerified: true } }
                    : where.userId === 'staff-other' ? { role: 'ADMIN', dealerProfile: { id: 'dp-2', userId: 'other-dealer', isVerified: true } }
                        : null
            ));
            const own = await load('staff-own');
            expect(own.rejectionReason).toBe('Old moderation note');
            expect(own.priceMin).toBe(6000);
            const other = await load('staff-other');
            expect(other).not.toHaveProperty('rejectionReason');
            expect(other).not.toHaveProperty('priceMin');
        });
    });

    describe('featured retail listing privacy', () => {
        it('brands admin-created featured cars as CarMazium and strips private seller price boundaries', async () => {
            prisma.listing.findMany.mockResolvedValue([{
                id: 'featured-admin', type: 'CLASSIFIED', price: 9500,
                priceMin: 5000, priceMax: 11000,
                seller: { id: 'staff-1', role: 'ADMIN', firstName: 'Private', lastName: 'Staff' },
            }]);
            const results = await service.getFeaturedListings();
            const listed = results[0] as any;
            expect(listed.seller.firstName).toBe('CarMazium');
            expect(listed.seller.lastName).toBe('');
            expect(listed.priceMin).toBeUndefined();
            expect(listed.priceMax).toBeUndefined();
            const query = prisma.listing.findMany.mock.calls[0][0];
            expect(query.where.type).toBe('CLASSIFIED');
            expect(query.include.seller.select.dealerProfile.select.companyName).toBe(true);
            expect(query.include.seller.select.dealerProfile.select.phone).toBeUndefined();
        });
    });

    describe('retail buyer search only shows available stock', () => {
        it.each([
            ['default', {}],
            ['explicit classified', { listingType: 'CLASSIFIED' }],
            ['spoofed includeSold', { includeSold: true }],
            ['status query attempt', { status: 'SOLD' }],
            ['search with sort', { search: 'Ford', sortBy: 'price_asc' }],
            ['price filter', { minPrice: 1000, maxPrice: 20000 }],
        ])('filters SOLD/OFFER_ACCEPTED for %s query', async (_, params) => {
            prisma.listing.findMany.mockResolvedValue([]);
            prisma.listing.count.mockResolvedValue(0);
            await service.findAll(params as any);
            const listQuery = prisma.listing.findMany.mock.calls[0][0];
            const countQuery = prisma.listing.count.mock.calls[0][0];
            expect(listQuery.where.status).toBe('ACTIVE');
            expect(countQuery.where.status).toBe('ACTIVE');
            expect(listQuery.where.type).toBe('CLASSIFIED');
        });

        it('excludes closed retail cars before geospatial candidate search and pagination', async () => {
            prisma.listing.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
            prisma.listing.count.mockResolvedValue(0);
            await service.findAll({ maxDistanceMi: 25, originLatitude: 52.48, originLongitude: -1.89 } as any);
            expect(prisma.listing.findMany.mock.calls[0][0].where.status).toBe('ACTIVE');
            expect(prisma.listing.findMany.mock.calls[1][0].where.status).toBe('ACTIVE');
            expect(prisma.listing.count.mock.calls[0][0].where.status).toBe('ACTIVE');
        });
    });
});
