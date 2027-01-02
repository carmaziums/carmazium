import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { AdminUpdateListingDto } from './dto/admin-update-listing.dto';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { AdminService } from './admin.service';
import * as trustpilot from '../email/trustpilot-invitations';

describe('AdminService listing approval readiness', () => {
    const makeService = (listing: any) => {
        const prisma: any = {
            listing: {
                findUnique: jest.fn().mockResolvedValue(listing),
                findMany: jest.fn(),
                count: jest.fn(),
                update: jest.fn(),
                updateMany: jest.fn().mockResolvedValue({ count: 1 }),
            },
            auction: {
                update: jest.fn(),
                updateMany: jest.fn().mockResolvedValue({ count: 1 }),
                count: jest.fn(),
                findMany: jest.fn(),
            },
            bid: {
                updateMany: jest.fn().mockResolvedValue({ count: 0 }),
            },
            user: { findUnique: jest.fn() },
            transaction: { findFirst: jest.fn() },
            analyticsEvent: { create: jest.fn().mockResolvedValue({ id: 'analytics-1' }) },
        };
        prisma.$queryRaw = jest.fn().mockResolvedValue([]);
        prisma.$transaction = jest.fn(async (arg: any) =>
            Array.isArray(arg) ? Promise.all(arg) : arg(prisma),
        );

        const auctionsService = {
            adminCorrectReservePrice: jest.fn().mockResolvedValue({ id: 'auction-1' }),
            adminUpdateScheduledAuction: jest.fn().mockResolvedValue({ id: 'auction-1' }),
        };

        const service = new AdminService(
            prisma,
            {} as any,
            {} as any,
            { sendNotification: jest.fn() } as any,
            { create: jest.fn().mockResolvedValue(null) } as any,
            { incrementListings: jest.fn() } as any,
            auctionsService as any,
            { deleteProof: jest.fn(), hydrateMany: jest.fn(async (r: any) => r) } as any,
        );

        return { service, prisma, auctionsService };
    };

    it('accepts declared faults through the strict admin DTO whitelist', () => {
        const dto = plainToInstance(AdminUpdateListingDto, { mechanicalIssues: 'No known faults', electricalIssues: 'Window switch broken' });
        expect(validateSync(dto, { whitelist: true, forbidNonWhitelisted: true })).toEqual([]);
        expect(dto.mechanicalIssues).toBe('No known faults');
        expect(validateSync(plainToInstance(AdminUpdateListingDto, { electricalIssues: 'x'.repeat(2001) }))).not.toHaveLength(0);
    });

    it.each(['damageSchemaVersion', 'damageModelId', 'damageModelIntent'])('rejects writable admin provenance field %s', field => {
        const dto = plainToInstance(AdminUpdateListingDto, { [field]: field === 'damageSchemaVersion' ? 2 : 'motorcycle-v1' });
        expect(validateSync(dto, { whitelist: true, forbidNonWhitelisted: true })).not.toHaveLength(0);
    });

    it('blocks an admin correction that would change v2 geometry before writing other fields', async () => {
        const listing = { id: 'listing-1', status: 'PENDING_REVIEW', auction: null, vehicleType: 'CAR', bodyType: 'SUV',
            damageSchemaVersion: 2, damageModelId: 'suv-v1' };
        const { service, prisma } = makeService(listing);
        await expect(service.updateListing('listing-1', { title: 'New title', bodyType: 'MOTORHOME' } as any)).rejects.toBeInstanceOf(ConflictException);
        expect(prisma.listing.update).not.toHaveBeenCalled();
    });

    it.each([null, 1])('retains legacy schema %j through ordinary admin body corrections', async version => {
        const listing = { id: 'listing-1', status: 'PENDING_REVIEW', auction: null, bodyType: 'SUV',
            damageSchemaVersion: version, damageModelId: null };
        const { service, prisma } = makeService(listing);
        prisma.listing.update.mockImplementation(async ({ data }: any) => ({ ...listing, ...data }));
        await expect(service.updateListing('listing-1', { bodyType: 'SEDAN' } as any)).rejects.toBeInstanceOf(ConflictException);
        expect(prisma.listing.update).not.toHaveBeenCalled();
        const saved = await service.updateListing('listing-1', { bodyType: 'MPV', damageSchemaVersion: 2, damageModelId: 'mpv-v1' } as any);
        expect(saved).toMatchObject({ bodyType: 'MPV', damageSchemaVersion: version, damageModelId: null });
        expect(prisma.listing.update.mock.calls[0][0].data).toEqual({ bodyType: 'MPV' });
    });

    it('saves confirmed fault declarations without changing approval status or other fields', async () => {
        const listing = { id: 'listing-1', status: 'PENDING_REVIEW', auction: null };
        const { service, prisma } = makeService(listing);
        prisma.listing.update.mockImplementation(async ({ data }: any) => ({ ...listing, ...data }));
        const result = await service.updateListing('listing-1', { mechanicalIssues: 'No known faults', electricalIssues: ' Rear window switch broken ' });
        expect(prisma.listing.update).toHaveBeenCalledWith({ where: { id: 'listing-1' }, data: { mechanicalIssues: 'No known faults', electricalIssues: 'Rear window switch broken' } });
        expect(result.status).toBe('PENDING_REVIEW');
    });

    it.each(['', '  ', 'Yes', 'Yes!'])('rejects incomplete admin fault declarations: %s', async value => {
        const { service, prisma } = makeService({ id: 'listing-1', status: 'PENDING_REVIEW' });
        await expect(service.updateListing('listing-1', { electricalIssues: value })).rejects.toThrow(BadRequestException);
        expect(prisma.listing.update).not.toHaveBeenCalled();
    });

    it('allows an unrelated partial correction while legacy declarations remain unanswered', async () => {
        const { service, prisma } = makeService({ id: 'listing-1', status: 'PENDING_REVIEW', mechanicalIssues: null, electricalIssues: null });
        await service.updateListing('listing-1', { location: 'Birmingham' });
        expect(prisma.listing.update).toHaveBeenCalledWith({ where: { id: 'listing-1' }, data: { location: 'Birmingham' } });
    });

    const completeFields = {
        createdAt: new Date('2026-09-19T01:00:00.000Z'),
        images: Array.from({ length: 10 }, (_, i) => `image-${i}`),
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
        doors: 5,
        seats: 5,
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

    const validLinkedAuction = {
        id: 'auction-listing-1',
        sellerId: 'seller-1',
        type: 'AUCTION',
        status: 'PENDING_REVIEW',
        badgeTier: 'FREE',
        linkedListingId: 'retail-listing-1',
        hpiReport: null,
        ...completeFields,
        auction: {
            id: 'auction-1',
            status: 'SCHEDULED',
            deletedAt: null,
            startTime: new Date(Date.now() + 60_000),
            endTime: new Date(Date.now() + 24 * 60 * 60 * 1000),
        },
        linkedListing: {
            id: 'retail-listing-1',
            sellerId: 'seller-1',
            type: 'CLASSIFIED',
            status: 'ACTIVE',
            linkedListingId: 'auction-listing-1',
            deletedAt: null,
            hpiReport: { id: 'hpi-source-1' },
        },
    };

    const manualCaravan = {
        ...validLinkedAuction, linkedListingId: null, linkedListing: null,
        bodyType: 'CARAVAN', title: 'Synthetic caravan QA', images: ['synthetic-photo'],
        vrm: null, vin: null, make: null, model: null, year: null, mileage: null,
        fuelType: null, transmission: null, owners: null, numberOfKeys: null,
        serviceHistory: null, mechanicalIssues: null, electricalIssues: null,
        description: null, condition: null, partnerDistributionAcceptedAt: new Date(),
    };
    it.each(['AUCTION', 'CLASSIFIED'])('admin can approve a complete manual %s caravan without invented motor details', async (type) => {
        const listing = { ...manualCaravan, type, badgeTier: type === 'AUCTION' ? 'FREE' : 'BASIC' };
        const { service, prisma } = makeService(listing);
        prisma.user.findUnique.mockResolvedValue({ role: 'SELLER' });
        prisma.transaction.findFirst.mockResolvedValue({ id: 'synthetic-paid-fee' });
        prisma.listing.update.mockResolvedValue({ ...listing, status: 'ACTIVE' });
        await expect(service.approveListing(listing.id)).resolves.toMatchObject({ status: 'ACTIVE' });
        expect(prisma.listing.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'ACTIVE' }) }));
    });
    it('captures the review invitation inside the successful publication transaction', async () => {
        const listing = { ...manualCaravan, type: 'CLASSIFIED', badgeTier: 'BASIC' };
        const { service, prisma } = makeService(listing);
        prisma.user.findUnique.mockResolvedValue({ role: 'SELLER' });
        prisma.transaction.findFirst.mockResolvedValue({ id: 'synthetic-paid-fee' });
        prisma.listing.update.mockResolvedValue({ ...listing, status: 'ACTIVE' });
        const capture = jest.spyOn(trustpilot, 'queueTrustpilotListingPublication').mockImplementation(async (tx, item) => {
            expect(tx).toBe(prisma); expect(item.id).toBe(listing.id);
            expect(prisma.listing.update).toHaveBeenCalled();
        });
        try { await service.approveListing(listing.id); expect(capture).toHaveBeenCalledTimes(1); }
        finally { capture.mockRestore(); }
    });
    it('admin cannot approve an unpaid retail caravan', async () => {
        const { service, prisma } = makeService({ ...manualCaravan, type: 'CLASSIFIED', badgeTier: 'BASIC' });
        prisma.user.findUnique.mockResolvedValue({ role: 'SELLER' });
        prisma.transaction.findFirst.mockResolvedValue(null);
        await expect(service.approveListing(manualCaravan.id)).rejects.toThrow(/fee has not been paid/);
        expect(prisma.listing.update).not.toHaveBeenCalled();
    });

    describe('admin inventory status filters', () => {
        it.each(['ACTIVE', 'PENDING_REVIEW', 'DRAFT', 'OFFER_ACCEPTED', 'SOLD', 'REJECTED', 'WITHDRAWN'])(
            'filters and paginates non-deleted %s listings on the server',
            async (status) => {
                const { service, prisma } = makeService(validLinkedAuction);
                prisma.listing.findMany.mockResolvedValue([]);
                prisma.listing.count.mockResolvedValue(3);

                await expect(service.getAllListings(2, 10, 'ADMIN', status))
                    .resolves.toEqual({ data: [], total: 3 });
                const where = {
                    seller: { is: { role: 'ADMIN' } },
                    status,
                    deletedAt: null,
                };
                expect(prisma.listing.findMany).toHaveBeenCalledWith(
                    expect.objectContaining({ where, skip: 10, take: 10 }),
                );
                expect(prisma.listing.count).toHaveBeenCalledWith({ where });
            },
        );

        it('shows only soft-deleted listings even when they retain ACTIVE or DRAFT status', async () => {
            const { service, prisma } = makeService(validLinkedAuction);
            prisma.listing.findMany.mockResolvedValue([]);
            prisma.listing.count.mockResolvedValue(2);
            await expect(service.getAllListings(1, 20, undefined, 'DELETED'))
                .resolves.toEqual({ data: [], total: 2 });
            expect(prisma.listing.count).toHaveBeenCalledWith({
                where: { deletedAt: { not: null } },
            });
        });

        it('keeps the complete inventory accessible through All while default callers stay compatible', async () => {
            const { service, prisma } = makeService(validLinkedAuction);
            prisma.listing.findMany.mockResolvedValue([]);
            prisma.listing.count.mockResolvedValue(5);
            await service.getAllListings(1, 20, undefined, 'ALL');
            await service.getAllListings(1, 20);
            expect(prisma.listing.count).toHaveBeenNthCalledWith(1, { where: {} });
            expect(prisma.listing.count).toHaveBeenNthCalledWith(2, { where: {} });
        });

        it('rejects unsupported filters without running a listing query', async () => {
            const { service, prisma } = makeService(validLinkedAuction);
            await expect(service.getAllListings(1, 20, undefined, 'ARCHIVED'))
                .rejects.toBeInstanceOf(BadRequestException);
            expect(prisma.listing.findMany).not.toHaveBeenCalled();
        });

        it('searches listings by every seller-name or registration term on the server', async () => {
            const { service, prisma } = makeService(validLinkedAuction);
            prisma.listing.findMany.mockResolvedValue([]);
            prisma.listing.count.mockResolvedValue(1);

            await expect(service.getAllListings(1, 20, undefined, 'ALL', 'Gaurav KU68UDD'))
                .resolves.toEqual({ data: [], total: 1 });

            const where = prisma.listing.findMany.mock.calls[0][0].where;
            expect(where.AND).toHaveLength(2);
            expect(where.AND[0].OR).toEqual(expect.arrayContaining([
                { vrm: { contains: 'Gaurav', mode: 'insensitive' } },
                expect.objectContaining({
                    seller: expect.objectContaining({
                        is: expect.objectContaining({
                            OR: expect.arrayContaining([
                                { firstName: { contains: 'Gaurav', mode: 'insensitive' } },
                                { lastName: { contains: 'Gaurav', mode: 'insensitive' } },
                            ]),
                        }),
                    }),
                }),
            ]));
            expect(where.AND[1].OR).toEqual(expect.arrayContaining([
                { vrm: { contains: 'KU68UDD', mode: 'insensitive' } },
            ]));
            expect(prisma.listing.count).toHaveBeenCalledWith({ where });
        });
    });

    describe('admin auction search', () => {
        it('applies the same seller-name and registration search to active-first auction pagination', async () => {
            const { service, prisma } = makeService(validLinkedAuction);
            prisma.auction.count
                .mockResolvedValueOnce(1)
                .mockResolvedValueOnce(1);
            prisma.auction.findMany.mockResolvedValue([]);

            await expect(service.getAllAuctions(1, 20, 'Jacob AB12CDE'))
                .resolves.toEqual({ data: [], total: 1 });

            const activeWhere = prisma.auction.count.mock.calls[0][0].where;
            expect(activeWhere.status).toBe('ACTIVE');
            expect(activeWhere.AND).toHaveLength(2);
            expect(activeWhere.AND[0].listing.is.OR).toEqual(expect.arrayContaining([
                { vrm: { contains: 'Jacob', mode: 'insensitive' } },
                expect.objectContaining({
                    seller: expect.objectContaining({
                        is: expect.objectContaining({
                            OR: expect.arrayContaining([
                                { firstName: { contains: 'Jacob', mode: 'insensitive' } },
                                { lastName: { contains: 'Jacob', mode: 'insensitive' } },
                            ]),
                        }),
                    }),
                }),
            ]));
            expect(activeWhere.AND[1].listing.is.OR).toEqual(expect.arrayContaining([
                { vrm: { contains: 'AB12CDE', mode: 'insensitive' } },
            ]));

            expect(prisma.auction.findMany).toHaveBeenCalledWith(
                expect.objectContaining({
                    where: expect.objectContaining({
                        status: 'ACTIVE',
                        AND: activeWhere.AND,
                    }),
                }),
            );
        });
    });

    it('returns only listings awaiting a decision, leaving rejected listings in history until resubmitted', async () => {
        const { service, prisma } = makeService(validLinkedAuction);
        prisma.listing.findMany.mockResolvedValue([validLinkedAuction]);

        await expect(service.getPendingListingReviews()).resolves.toEqual([validLinkedAuction]);

        expect(prisma.listing.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { status: 'PENDING_REVIEW', deletedAt: null },
                include: expect.objectContaining({
                    seller: expect.any(Object),
                    auction: true,
                }),
            }),
        );
    });

    it('accepts linked-source HPI as satisfying the linked auction HPI gate', async () => {
        const { service, prisma } = makeService(validLinkedAuction);
        prisma.listing.update.mockResolvedValue({ id: 'auction-listing-1' });

        await service.approveListing('auction-listing-1');

        expect(prisma.listing.update).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { id: 'auction-listing-1' },
            }),
        );
        expect(prisma.analyticsEvent.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                type: 'listing_approved',
                userId: 'seller-1',
                payload: expect.objectContaining({
                    listing_id: 'auction-listing-1',
                    listing_type: 'auction',
                }),
            }),
        });
    });

    it('rejects an incomplete listing even if it is already PENDING_REVIEW', async () => {
        const { service, prisma } = makeService({
            ...validLinkedAuction,
            images: [],
        });

        await expect(service.approveListing('auction-listing-1'))
            .rejects.toThrow(/at least 10 photos/i);

        expect(prisma.listing.update).not.toHaveBeenCalled();
    });

    it('allows a complete standalone auction with no HPI request', async () => {
        const { service, prisma } = makeService({
            ...validLinkedAuction,
            linkedListingId: null,
            linkedListing: null,
            hpiReport: null,
        });
        prisma.listing.update.mockResolvedValue({ id: 'auction-listing-1' });

        await expect(service.approveListing('auction-listing-1'))
            .resolves.toEqual({ id: 'auction-listing-1' });

        expect(prisma.listing.update).toHaveBeenCalled();
    });

    it.each([
        ['SOLD', 'auction-listing-1', null],
        ['WITHDRAWN', 'auction-listing-1', null],
        ['ACTIVE', null, null],
        ['ACTIVE', 'different-auction', null],
        ['ACTIVE', 'auction-listing-1', new Date()],
    ])(
        'refuses approval when linked retail source is invalid: status=%s reverseLink=%s deleted=%s',
        async (status, reverseLink, deletedAt) => {
            const listing = {
                ...validLinkedAuction,
                linkedListing: {
                    ...validLinkedAuction.linkedListing,
                    status,
                    linkedListingId: reverseLink,
                    deletedAt,
                },
            };
            const { service, prisma } = makeService(listing);

            await expect(service.approveListing('auction-listing-1'))
                .rejects.toBeInstanceOf(BadRequestException);

            expect(prisma.listing.update).not.toHaveBeenCalled();
        },
    );

    it('refuses approval if the auction changes between review and activation', async () => {
        const { service, prisma } = makeService(validLinkedAuction);
        prisma.auction.updateMany.mockResolvedValue({ count: 0 });

        await expect(service.approveListing('auction-listing-1'))
            .rejects.toThrow(/auction changed while this listing was being approved/i);

        expect(prisma.listing.update).not.toHaveBeenCalled();
    });

    it('rejects a listing and cancels its scheduled auction in one transaction', async () => {
        const listing = {
            ...validLinkedAuction,
            linkedListingId: null,
            linkedListing: null,
        };
        const { service, prisma } = makeService(listing);
        prisma.listing.update.mockResolvedValue({
            ...listing,
            status: 'REJECTED',
            rejectionReason: 'Needs correction',
        });

        await service.rejectListing('auction-listing-1', { reason: 'Needs correction' } as any);

        expect(prisma.$transaction).toHaveBeenCalled();
        expect(prisma.auction.update).toHaveBeenCalledWith({
            where: { id: 'auction-1' },
            data: {
                status: 'CANCELLED',
                buyItNowPendingBuyerId: null,
                buyItNowPendingAt: null,
            },
        });
    });

    it('rejects invalid SCHEDULED reserve/BIN pricing before writing other listing fields', async () => {
        const listing = {
            ...validLinkedAuction,
            auction: {
                ...validLinkedAuction.auction,
                reservePrice: 9000,
                buyItNowPrice: 12000,
                startingBid: 7000,
                minIncrement: 100,
            },
        };
        const { service, prisma, auctionsService } = makeService(listing);

        await expect(
            service.updateListing('auction-listing-1', {
                title: 'Corrected vehicle title',
                reservePrice: 12500,
            } as any),
        ).rejects.toMatchObject({
            message: 'Buy It Now price must be equal to or higher than the reserve price.',
        });

        expect(prisma.listing.update).not.toHaveBeenCalled();
        expect(auctionsService.adminUpdateScheduledAuction).not.toHaveBeenCalled();
    });

    it('routes SCHEDULED auction pricing edits through the locked auction-domain editor', async () => {
        const listing = {
            ...validLinkedAuction,
            auction: {
                ...validLinkedAuction.auction,
                reservePrice: 9000,
                buyItNowPrice: 12000,
                startingBid: 7000,
                minIncrement: 100,
            },
        };
        const { service, prisma, auctionsService } = makeService(listing);

        await service.updateListing('auction-listing-1', {
            reservePrice: 10000,
            buyItNowPrice: 13000,
            minIncrement: 250,
        } as any);

        expect(auctionsService.adminUpdateScheduledAuction).toHaveBeenCalledWith(
            'auction-1',
            {
                reservePrice: 10000,
                buyItNowPrice: 13000,
                minIncrement: 250,
            },
        );
        expect(prisma.auction.update).not.toHaveBeenCalled();
    });

    it('handles an ACTIVE auction reserve-only correction without a no-op Listing update', async () => {
        const listing = {
            ...validLinkedAuction,
            status: 'ACTIVE',
            auction: {
                ...validLinkedAuction.auction,
                status: 'ACTIVE',
                reservePrice: 8500,
                startingBid: 6650,
                minIncrement: 100,
                buyItNowPrice: null,
            },
        };
        const { service, prisma, auctionsService } = makeService(listing);

        const result = await service.updateListing('auction-listing-1', { reservePrice: 8000 } as any);

        expect(prisma.listing.update).not.toHaveBeenCalled();
        expect(auctionsService.adminCorrectReservePrice).toHaveBeenCalledWith(
            'auction-1',
            8000,
            'Corrected by CarMazium admin from the listing editor.',
        );
        expect(result).toBe(listing);
    });

    it('force-deletes an open auction and its listing as one lifecycle operation', async () => {
        const listing = {
            ...validLinkedAuction,
            status: 'ACTIVE',
            auction: {
                ...validLinkedAuction.auction,
                status: 'ACTIVE',
            },
            linkedListingId: null,
            linkedListing: null,
        };
        const { service, prisma } = makeService(listing);
        prisma.listing.update.mockResolvedValue({
            ...listing,
            deletedAt: new Date(),
        });

        await service.deleteListing('auction-listing-1');

        expect(prisma.auction.update).toHaveBeenCalledWith({
            where: { id: 'auction-1' },
            data: expect.objectContaining({
                status: 'CANCELLED',
                deletedAt: expect.any(Date),
                buyItNowPendingBuyerId: null,
                buyItNowPendingAt: null,
            }),
        });
        expect(prisma.bid.updateMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: expect.objectContaining({
                    listingId: 'auction-listing-1',
                    archivedAt: null,
                }),
                data: { archivedAt: expect.any(Date) },
            }),
        );
        expect(prisma.listing.update).toHaveBeenCalledWith({
            where: { id: 'auction-listing-1' },
            data: {
                deletedAt: expect.any(Date),
                linkedListingId: null,
            },
        });
    });
});


describe('AdminService platform statistics', () => {
    it('uses live entities, canonical Sale count and retained platform revenue', async () => {
        const prisma: any = {
            user: { count: jest.fn().mockResolvedValue(503) },
            listing: { count: jest.fn()
                .mockResolvedValueOnce(479)
                .mockResolvedValueOnce(121) },
            sale: { count: jest.fn().mockResolvedValue(59) },
            auction: { count: jest.fn()
                .mockResolvedValueOnce(311)
                .mockResolvedValueOnce(2)
                .mockResolvedValueOnce(25) },
            bid: { count: jest.fn().mockResolvedValue(293) },
            transaction: {
                aggregate: jest.fn().mockResolvedValue({ _sum: { amount: 202.92 } }),
                count: jest.fn().mockResolvedValue(8),
            },
        };

        const service = new AdminService(
            prisma,
            {} as any,
            {} as any,
            {} as any,
            {} as any,
            {} as any,
            {} as any,
            {} as any,
        );

        const result = await service.getPlatformStats();

        expect(result).toEqual(expect.objectContaining({
            totalUsers: 503,
            totalListings: 479,
            activeListings: 121,
            soldListings: 59,
            totalAuctions: 311,
            activeAuctions: 2,
            endedAuctions: 25,
            totalBids: 293,
            totalRevenue: 402.92,
        }));
        expect(prisma.user.count).toHaveBeenCalledWith({ where: { deletedAt: null } });
        expect(prisma.sale.count).toHaveBeenCalledWith();
        expect(prisma.transaction.count).toHaveBeenCalledWith({where:{status:'COMPLETED',deletedAt:null,type:'COMMISSION',amount:{gt:0}}});
        expect(prisma.transaction.aggregate).toHaveBeenCalledWith(
            expect.objectContaining({
                where: expect.objectContaining({
                    status: 'COMPLETED',
                    deletedAt: null,
                }),
            }),
        );
    });
});


describe('AdminService dealer KYC review', () => {

    it.each([
        [false, false, 'APPROVED'],
        [true, false, 'PENDING'],
        [null, false, 'PENDING'],
        [false, true, 'PENDING'],
    ])('reviews a company VAT declaration (%s) without waiving ID approval (%s)', async (vatRegistered, omitIdApproval, expectedStatus) => {
        const kyc = {
            id: 'kyc-vat', dealerProfileId: 'profile-vat', businessType: 'PRIVATE_LIMITED',
            vatRegistered, documentStatuses: {},
            dealerProfile: { id: 'profile-vat', companyName: 'Test Motors Ltd',
                user: { id: 'user-vat', email: 'review@example.com', firstName: 'Test', lastName: 'Reviewer' } },
        };
        const prisma: any = {
            dealerKyc: {
                findUnique: jest.fn().mockResolvedValue(kyc),
                update: jest.fn().mockImplementation(({ data }: any) => Promise.resolve({ ...kyc, ...data })),
            },
            dealerProfile: { update: jest.fn().mockResolvedValue({}) },
        };
        const email = { sendKycApprovedDealerAlert: jest.fn(), sendKycRejectedDealerAlert: jest.fn() };
        email.sendKycApprovedDealerAlert.mockResolvedValue(undefined);
        email.sendKycRejectedDealerAlert.mockResolvedValue(undefined);
        prisma.user = { updateMany: jest.fn().mockResolvedValue({ count: 1 }) };
        prisma.$transaction = jest.fn(async fn => fn(prisma));
        const service = new AdminService(prisma, {} as any, email as any,
            { sendNotification: jest.fn() } as any, { create: jest.fn().mockResolvedValue(null) } as any,
            {} as any, {} as any, {} as any);
        const fields = [
            'companyHouseName', 'representativeName', 'representativePosition', 'directorName',
            'directorIdProof', 'businessWebsite', 'businessRegisteredAddress', 'tradingAddress',
            'googleReviewsLink', 'paymentReference', 'paymentScreenshot',
            'vatNumber', 'companyRegistrationNumber', 'companyRegistrationProof', 'personOfSignificantControl',
        ].filter(field => !omitIdApproval || field !== 'directorIdProof')
            .map(field => ({ field, status: 'APPROVED' as const, note: '' }));
        const result = await service.reviewKyc(kyc.id, { fields } as any);
        expect(result.status).toBe(expectedStatus);
        if (expectedStatus === 'PENDING') {
            expect(prisma.user.updateMany).not.toHaveBeenCalled();
            expect(prisma.dealerProfile.update).not.toHaveBeenCalledWith(expect.objectContaining({
                data: expect.objectContaining({ isVerified: true }),
            }));
        }
    });


    it('can approve a sole trader without Companies House, VAT or PSC fields', async () => {
        const user = { id: 'dealer-user-1', email: 'sole@example.com', firstName: 'Sam', lastName: 'Trader' };
        const kyc = {
            id: 'kyc-sole-1',
            dealerProfileId: 'profile-sole-1',
            businessType: 'SOLE_PROPRIETORSHIP',
            documentStatuses: {},
            dealerProfile: {
                id: 'profile-sole-1',
                companyName: 'Sam Motors',
                user,
            },
        };
        const prisma: any = {
            dealerKyc: {
                findUnique: jest.fn().mockResolvedValue(kyc),
                update: jest.fn().mockImplementation(({ data }: any) =>
                    Promise.resolve({ ...kyc, ...data }),
                ),
            },
            dealerProfile: {
                update: jest.fn().mockResolvedValue({ id: 'profile-sole-1', isVerified: true }),
            },
        };
        const emailService = {
            sendKycApprovedDealerAlert: jest.fn().mockResolvedValue(undefined),
            sendKycRejectedDealerAlert: jest.fn().mockResolvedValue(undefined),
        };
        const notificationsService = {
            create: jest.fn().mockResolvedValue(null),
        };
        prisma.user = { updateMany: jest.fn().mockResolvedValue({ count: 1 }) };
        prisma.$transaction = jest.fn(async fn => fn(prisma));
        const service = new AdminService(
            prisma,
            {} as any,
            emailService as any,
            { sendNotification: jest.fn() } as any,
            notificationsService as any,
            {} as any,
            {} as any,
            {} as any,
        );

        const soleTraderFields = [
            'companyHouseName',
            'representativeName',
            'representativePosition',
            'directorName',
            'directorIdProof',
            'businessWebsite',
            'businessRegisteredAddress',
            'tradingAddress',
            'googleReviewsLink',
            'paymentReference',
            'paymentScreenshot',
            'proofOfAddress',
        ].map((field) => ({ field, status: 'APPROVED' as const, note: '' }));

        const result = await service.reviewKyc('kyc-sole-1', { fields: soleTraderFields } as any);

        expect(prisma.user.updateMany).toHaveBeenCalledWith({ where: { id: user.id, role: 'BUYER', deletedAt: null }, data: { role: 'DEALER' } });
        expect(result.status).toBe('APPROVED');
        expect(prisma.dealerProfile.update).toHaveBeenCalledWith({
            where: { id: 'profile-sole-1' },
            data: {
                isVerified: true,
                verificationDate: expect.any(Date),
            },
        });
        expect(emailService.sendKycApprovedDealerAlert).toHaveBeenCalled();
    });

    it('lets an admin correct a registered-company submission to sole trader during review', async () => {
        const user = { id: 'dealer-user-2', email: 'owner@example.com', firstName: 'Alex', lastName: 'Owner' };
        const kyc = {
            id: 'kyc-company-1',
            dealerProfileId: 'profile-company-1',
            businessType: 'PRIVATE_LIMITED',
            documentStatuses: {},
            dealerProfile: {
                id: 'profile-company-1',
                companyName: 'Alex Autos',
                user,
            },
        };
        const prisma: any = {
            dealerKyc: {
                findUnique: jest.fn().mockResolvedValue(kyc),
                update: jest.fn().mockImplementation(({ data }: any) =>
                    Promise.resolve({ ...kyc, ...data }),
                ),
            },
            dealerProfile: {
                update: jest.fn().mockResolvedValue({ id: 'profile-company-1', isVerified: true }),
            },
        };
        const emailService = {
            sendKycApprovedDealerAlert: jest.fn().mockResolvedValue(undefined),
            sendKycRejectedDealerAlert: jest.fn().mockResolvedValue(undefined),
        };
        const notificationsService = {
            create: jest.fn().mockResolvedValue(null),
        };
        prisma.user = { updateMany: jest.fn().mockResolvedValue({ count: 1 }) };
        prisma.$transaction = jest.fn(async fn => fn(prisma));
        const service = new AdminService(
            prisma,
            {} as any,
            emailService as any,
            { sendNotification: jest.fn() } as any,
            notificationsService as any,
            {} as any,
            {} as any,
            {} as any,
        );

        const soleTraderFields = [
            'companyHouseName',
            'representativeName',
            'representativePosition',
            'directorName',
            'directorIdProof',
            'businessWebsite',
            'businessRegisteredAddress',
            'tradingAddress',
            'googleReviewsLink',
            'paymentReference',
            'paymentScreenshot',
            'proofOfAddress',
        ].map((field) => ({ field, status: 'APPROVED' as const, note: '' }));

        const result = await service.reviewKyc('kyc-company-1', {
            businessType: 'SOLE_PROPRIETORSHIP',
            fields: soleTraderFields,
        } as any);

        expect(prisma.user.updateMany).toHaveBeenCalledWith({ where: { id: user.id, role: 'BUYER', deletedAt: null }, data: { role: 'DEALER' } });
        expect(result.status).toBe('APPROVED');
        expect(result.businessType).toBe('SOLE_PROPRIETORSHIP');
        expect(prisma.dealerKyc.update).toHaveBeenCalledWith({
            where: { id: 'kyc-company-1' },
            data: expect.objectContaining({
                businessType: 'SOLE_PROPRIETORSHIP',
                status: 'APPROVED',
            }),
        });
    });
});
