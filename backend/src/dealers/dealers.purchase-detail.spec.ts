import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { DealersService } from './dealers.service';

describe('DealersService purchased vehicle detail', () => {
    let prisma: any;
    let service: DealersService;

    const sale = (type: 'CLASSIFIED' | 'AUCTION', auction: any) => ({
        id: 'sale-1',
        listingId: 'listing-1',
        soldPrice: 7500,
        createdAt: new Date('2026-10-30T16:46:00Z'),
        purchaseStatus: 'AWAITING_CONFIRMATION',
        listing: {
            id: 'listing-1',
            slug: 'volvo-xc60-2017',
            type,
            status: 'SOLD',
            title: 'Volvo XC60 2017',
            images: ['https://example.test/volvo.jpg'],
            year: 2017, make: 'Volvo', model: 'XC60',
            mileage: 84000, vrm: 'EX17 ABC',
            location: 'Birmingham',
            auction,
        },
    });

    beforeEach(() => {
        prisma = {
            dealerProfile: {
                findUnique: jest.fn().mockResolvedValue({
                    id: 'dealer-1', userId: 'owner-1', isVerified: true,
                }),
            },
            dealerStaff: { findFirst: jest.fn().mockResolvedValue(null) },
            sale: { findFirst: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
            analyticsEvent: { findFirst: jest.fn().mockResolvedValue(null) },
            serviceJob: { findFirst: jest.fn().mockResolvedValue(null) },
        };
        service = new DealersService(prisma, {} as any, {} as any, {} as any);
    });

    it('requires VIEW_PURCHASES and returns no sales to strangers', async () => {
        prisma.dealerProfile.findUnique.mockResolvedValue(null);
        await expect(service.getDealerPurchaseDetail('stranger', 'sale-1'))
            .rejects.toBeInstanceOf(ForbiddenException);
        expect(prisma.sale.findFirst).not.toHaveBeenCalled();
    });

    it('scopes the Sale ID to the purchasing dealership and hides foreign sales', async () => {
        prisma.sale.findFirst.mockResolvedValue(null);
        await expect(service.getDealerPurchaseDetail('owner-1', 'foreign-sale'))
            .rejects.toBeInstanceOf(NotFoundException);
        expect(prisma.sale.findFirst).toHaveBeenCalledWith(expect.objectContaining({
            where: { id: 'foreign-sale', buyerId: 'owner-1' },
        }));
    });

    it('does not charge a retail purchase for a historical auction without a winner', async () => {
        prisma.sale.findFirst.mockResolvedValue(sale('CLASSIFIED', {
            id: 'old-auction', winnerId: null,
            buyerFeePaid: false, buyerFeeTransactionId: null,
        }));
        const result = await service.getDealerPurchaseDetail('owner-1', 'sale-1');
        expect(result).toMatchObject({
            id: 'sale-1',
            channel: 'RETAIL',
            retailSold: true,
            purchaseStatus: 'AWAITING_CONFIRMATION',
            buyerFee: { required: false, settled: true },
            payment: { route: 'DIRECT_TO_SELLER', sellerFundsConfirmedAt: null },
            delivery: null,
        });
        expect(result).not.toHaveProperty('sellerEmail');
        expect(result).not.toHaveProperty('sellerPhone');
        expect(result).not.toHaveProperty('sellerAddress');
        expect(prisma.serviceJob.findFirst).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({
                customerId: 'owner-1',
                serviceType: 'DELIVERY',
                vehicles: { some: { listingId: 'listing-1' } },
            }),
        }));
    });

    it('preserves unpaid auction fee and missing handover evidence', async () => {
        prisma.sale.findFirst.mockResolvedValue(sale('AUCTION', {
            id: 'auction-1', winnerId: 'owner-1',
            buyerFeePaid: false, buyerFeeTransactionId: null,
            sellerFundsConfirmedAt: null, handoverSubmittedAt: null,
            handoverRejectedAt: null, sellerBonusReleased: false,
        }));
        const result = await service.getDealerPurchaseDetail('owner-1', 'sale-1');
        expect(result.channel).toBe('AUCTION');
        expect(result.buyerFee).toEqual({ required: true, settled: false });
        expect(result.documents.handoverSubmittedAt).toBeNull();
        expect(result.payment.sellerFundsConfirmedAt).toBeNull();
    });

    it('returns the full advert record for inspection, labelled as the current listing, without seller contact', async () => {
        const base = sale('AUCTION', {
            id: 'auction-1', winnerId: 'owner-1', status: 'ENDED',
            wonAt: new Date('2026-10-30T10:00:00Z'), winningBidAmount: 7400,
            buyerFeePaid: false, buyerFeeTransactionId: null,
            sellerFundsConfirmedAt: null, handoverSubmittedAt: null,
            handoverRejectedAt: null, sellerBonusReleased: false,
        });
        Object.assign(base.listing, {
            images: ['https://example.test/1.jpg', 'https://example.test/2.jpg'],
            description: 'One owner, full history', numberOfKeys: 2, owners: '1',
            serviceHistory: 'Full Main Dealer', mechanicalIssues: 'Slight clutch judder',
            updatedAt: new Date('2026-10-31T09:00:00Z'), deletedAt: null,
            damageRecords: [{ id: 'd1', part: 'Front Bumper', type: 'Scratch', size: '0-5cm',
                coords: { x: 1, y: 2, view: 'FRONT' }, imageUrl: 'https://example.test/d1.jpg' }],
        });
        prisma.sale.findFirst.mockResolvedValue(base);
        const result = await service.getDealerPurchaseDetail('owner-1', 'sale-1');
        expect(result.listingRecord!.source).toBe('CURRENT_LISTING');
        expect(result.listingRecord!.images).toHaveLength(2);
        expect(result.listingRecord!.sellerDeclarations.mechanicalIssues).toBe('Slight clutch judder');
        expect(result.listingRecord!.damage[0]).toMatchObject({ part: 'Front Bumper', imageUrl: 'https://example.test/d1.jpg' });
        expect(result.auction).toEqual({
            wonAt: '2026-10-30T10:00:00.000Z', winningBid: 7400,
            buyerFeeDeadlineAt: '2026-11-02T10:00:00.000Z',
        });
        // Unpaid fee: listing evidence is visible, seller contact never is.
        const json = JSON.stringify(result);
        for (const key of ['sellerEmail', 'sellerPhone', 'sellerAddress']) expect(json).not.toContain(key);
    });

    describe('optional advert capability boundary', () => {
        const previousSnapshots = process.env.PURCHASE_SNAPSHOTS_ENABLED;
        const evidence = [{ id: 'saved-evidence', part: 'tank', type: 'SCRATCH', size: 'SMALL',
            coords: { referenceSchemaVersion: 2, referenceModelId: 'motorcycle-v1', surfacePoint: { fx: 0.2, fy: 0.3, fz: 0.4 } },
            imageUrl: 'https://example.test/saved.jpg' }];
        beforeEach(() => {
            process.env.PURCHASE_SNAPSHOTS_ENABLED = 'true';
            prisma.purchaseListingSnapshot = { findUnique: jest.fn().mockResolvedValue(null) };
            const base = sale('AUCTION', { id: 'auction-1', winnerId: 'owner-1', buyerFeePaid: false,
                buyerFeeTransactionId: null, handoverSubmittedAt: new Date('2026-10-31T12:00:00Z') });
            Object.assign(base.listing, { damageSchemaVersion: 2, damageModelId: 'motorhome-v1', damageRecords: [],
                updatedAt: new Date('2026-11-01T12:00:00Z'), price: 8000 });
            prisma.sale.findFirst.mockResolvedValue(base);
        });
        afterEach(() => {
            if (previousSnapshots === undefined) delete process.env.PURCHASE_SNAPSHOTS_ENABLED;
            else process.env.PURCHASE_SNAPSHOTS_ENABLED = previousSnapshots;
        });
        const capture = (data: unknown) => ({ capturedAt: new Date('2026-10-30T16:46:00Z'), data });

        it('omits the entire incompatible captured advert while retaining all purchase obligations', async () => {
            const data = { damageSchemaVersion: 2, damageModelId: 'motorcycle-v1', damage: evidence, advertisedPrice: 7600 };
            prisma.purchaseListingSnapshot.findUnique.mockResolvedValue(capture(data));
            const oldClient = await service.getDealerPurchaseDetail('owner-1', 'sale-1');
            expect(oldClient).not.toHaveProperty('listingRecord');
            expect(oldClient).toMatchObject({ id: 'sale-1', listingId: 'listing-1', purchasePrice: 7500,
                advertisedPrice: 7600, advertisedPriceSource: 'PURCHASE_SNAPSHOT',
                buyerFee: { required: true, settled: false },
                payment: { route: 'DIRECT_TO_SELLER' },
                documents: { handoverSubmittedAt: '2026-10-31T12:00:00.000Z' } });
            const modern = await service.getDealerPurchaseDetail('owner-1', 'sale-1', '2');
            expect(modern.listingRecord).toMatchObject({ source: 'PURCHASE_SNAPSHOT', damageSchemaVersion: 2,
                damageModelId: 'motorcycle-v1', damage: evidence });
            expect(data.damage).toBe(evidence);
        });

        it('uses a legacy snapshot binding even when the current listing has a v2 model', async () => {
            prisma.purchaseListingSnapshot.findUnique.mockResolvedValue(capture({ damageSchemaVersion: null, damageModelId: null,
                title: 'Captured legacy advert', damage: [{ id: 'legacy-evidence', coords: { x: 12, y: 50, view: 'SIDE' } }] }));
            expect((await service.getDealerPurchaseDetail('owner-1', 'sale-1')).listingRecord)
                .toMatchObject({ source: 'PURCHASE_SNAPSHOT', damageSchemaVersion: null, title: 'Captured legacy advert' });
        });

        it('keeps explicit manual-only snapshots available to capable clients', async () => {
            prisma.purchaseListingSnapshot.findUnique.mockResolvedValue(capture({ damageSchemaVersion: 2, damageModelId: null, damage: [] }));
            expect((await service.getDealerPurchaseDetail('owner-1', 'sale-1', '2')).listingRecord)
                .toMatchObject({ source: 'PURCHASE_SNAPSHOT', damageSchemaVersion: 2, damageModelId: null, damage: [] });
        });

        it.each([
            { damageSchemaVersion: 2 },
            { damageSchemaVersion: 2, damageModelId: '' },
            { damageSchemaVersion: 2, damageModelId: 'future-v9' },
            { damageSchemaVersion: 99, damageModelId: 'motorcycle-v1' },
            { damageSchemaVersion: '2', damageModelId: 'motorcycle-v1' },
            [], null,
        ])('never repairs unsupported snapshot %j from a compatible current advert', async data => {
            prisma.purchaseListingSnapshot.findUnique.mockResolvedValue(capture(data));
            const result = await service.getDealerPurchaseDetail('owner-1', 'sale-1', '2');
            expect(result).not.toHaveProperty('listingRecord');
            expect(result.id).toBe('sale-1');
        });

        it('retains the labelled CURRENT_LISTING fallback using only its own compatibility', async () => {
            expect(await service.getDealerPurchaseDetail('owner-1', 'sale-1')).not.toHaveProperty('listingRecord');
            expect((await service.getDealerPurchaseDetail('owner-1', 'sale-1', '2')).listingRecord)
                .toMatchObject({ source: 'CURRENT_LISTING', damageModelId: 'motorhome-v1', damage: [] });
        });
    });

    it('reports confirmed auction funds and actual recorded delivery job only', async () => {
        prisma.sale.findFirst.mockResolvedValue(sale('AUCTION', {
            id: 'auction-1', winnerId: 'owner-1',
            buyerFeePaid: true, buyerFeeTransactionId: 'transaction-1',
            sellerFundsConfirmedAt: new Date('2026-10-31T10:00:00Z'),
            handoverSubmittedAt: new Date('2026-10-31T12:00:00Z'),
            handoverRejectedAt: null, sellerBonusReleased: false,
        }));
        prisma.serviceJob.findFirst.mockResolvedValue({
            id: 'job-1', status: 'OPEN', createdAt: new Date('2026-10-31T13:00:00Z'),
            requestedFor: null,
        });
        const result = await service.getDealerPurchaseDetail('owner-1', 'sale-1');
        expect(result.buyerFee).toEqual({ required: true, settled: true });
        expect(result.delivery).toMatchObject({ jobId: 'job-1', status: 'OPEN' });
        expect(result.payment.sellerFundsConfirmedAt).toContain('2026-10-31');
        expect(result.documents.handoverSubmittedAt).toContain('2026-10-31');
    });
    // A Free Purchase Grant records a completed £0 commission transaction and
    // marks the fee paid. It must read exactly like a paid £125 fee: settled,
    // no deadline, no second checkout, seller contact unlocked.
    it('treats a Free Purchase Grant (£0 fee transaction) as settled, with no deadline', async () => {
        prisma.sale.findFirst.mockResolvedValue(sale('AUCTION', {
            id: 'auction-1', winnerId: 'owner-1', status: 'ENDED',
            wonAt: new Date('2026-10-30T10:00:00Z'), winningBidAmount: 7400,
            buyerFeePaid: true, buyerFeeTransactionId: 'free-grant-transaction',
            sellerFundsConfirmedAt: null, handoverSubmittedAt: null,
            handoverRejectedAt: null, sellerBonusReleased: false,
        }));
        const result: any = await service.getDealerPurchaseDetail('owner-1', 'sale-1');
        expect(result.buyerFee).toEqual({ required: true, settled: true });
        expect(result.auction.buyerFeeDeadlineAt).toBeNull();
    });

    it('a Free Purchase Grant unlocks seller contact like a paid fee', async () => {
        const base: any = sale('AUCTION', {
            id: 'auction-1', winnerId: 'owner-1',
            buyerFeePaid: true, buyerFeeTransactionId: 'free-grant-transaction',
        });
        base.listing.seller = undefined;
        prisma.sale.findFirst.mockResolvedValue({
            ...base,
            seller: {
                firstName: 'Sam', lastName: 'Seller', email: 'sam@example.test', phone: '07000000000',
                isAddressVerified: false, addressVerifications: [],
                dealerProfile: null,
            },
        });
        const details: any = await service.getPurchaseSellerDetails('owner-1', 'sale-1');
        expect(details.contactUnlocked).toBe(true);
        expect(details.sellerEmail).toBe('sam@example.test');

        // Unpaid and no grant: contact stays locked.
        prisma.sale.findFirst.mockResolvedValue({
            ...base,
            listing: { ...base.listing, auction: { ...base.listing.auction, buyerFeePaid: false, buyerFeeTransactionId: null } },
            seller: { firstName: 'Sam', lastName: 'Seller', email: 'sam@example.test', phone: '07000000000', isAddressVerified: false, addressVerifications: [], dealerProfile: null },
        });
        const locked: any = await service.getPurchaseSellerDetails('owner-1', 'sale-1');
        expect(locked.contactUnlocked).toBe(false);
        expect(locked.sellerEmail).toBeNull();
        expect(locked.sellerPhone).toBeNull();
    });

    it('lookup returns only dealer-owned purchases for validated auction listing UUIDs', async () => {
        const listingId = '11111111-2222-3333-4444-555555555555';
        prisma.sale.findMany.mockResolvedValue([{ id: 'sale-1', listingId }]);
        const data = await service.getDealerPurchaseLookup('owner-1', [listingId]);
        expect(data).toEqual([{ id: 'sale-1', listingId }]);
        expect(prisma.sale.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: {
                buyerId: 'owner-1',
                listingId: { in: [listingId] },
            },
            select: { id: true, listingId: true },
        }));
    });

    it('purchase lookup rejects bad identifiers and foreign actors', async () => {
        await expect(service.getDealerPurchaseLookup('owner-1', ['../someone-else']))
            .rejects.toThrow('Provide 1 to 50 valid listing IDs');
        prisma.dealerProfile.findUnique.mockResolvedValue(null);
        await expect(service.getDealerPurchaseLookup('outsider',
            ['11111111-2222-3333-4444-555555555555']))
            .rejects.toBeInstanceOf(ForbiddenException);
        expect(prisma.sale.findMany).not.toHaveBeenCalled();
    });

});
