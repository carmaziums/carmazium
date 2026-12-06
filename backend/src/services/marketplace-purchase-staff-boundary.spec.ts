import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MarketplaceBookingsService } from './marketplace-bookings.service';
import { dealerWorkspaceRequests } from '../dealers/dealer-workspace-context';

const listingId = '11111111-1111-4111-8111-111111111111';
const sourceAuctionId = '22222222-2222-4222-8222-222222222222';
const sourceOfferId = '33333333-3333-4333-8333-333333333333';
const denial = 'Ask the business owner to arrange this purchase-linked service. The vehicle has no verified business assignment.';
const scope = <T>(userId: string, workspace: string, action: () => T) =>
    dealerWorkspaceRequests.run({ user: { id: userId }, headers: { 'x-carmazium-workspace': workspace } }, action);

function fixture() {
    const membershipUpdatedAt = new Date('2026-01-01T00:00:00Z');
    const quotation = { customerId: 'owner', revisionId: 'revision', expiresAt: new Date(Date.now() + 600000),
        details: { purchaseWorkspace: 'dealer:business', precision: 'ADDRESS_ESTIMATE', collectionPostcode: 'B1 1AA', collectionAddress: '1 Test Road', destinationPostcode: 'B2 2AA', destinationAddress: '2 Test Road' },
        snapshot: { price: { grossPence: 10000, platformFeePence: 900, contractorPence: 9100 } } };
    const hold: any = { id: 'hold', quotation, quotationId: 'quote', booking: null, cancellation: null,
        expiresAt: new Date(Date.now() + 600000), serviceDate: new Date('2030-01-02'), startMinute: 600, endMinute: 660 };
    const listing = { id: listingId, title: 'Owner private vehicle', vrm: 'AB12CDE', deletedAt: null, status: 'SOLD', sale: { buyerId: 'owner' } };
    let savedJob: any;
    let savedEvent: any;
    const db: any = {
        dealerProfile: { findFirst: jest.fn().mockResolvedValue({ id: 'business', userId: 'owner' }) },
        dealerStaff: { findFirst: jest.fn().mockResolvedValue({ id: 'member', updatedAt: membershipUpdatedAt }) },
        $queryRaw: jest.fn().mockImplementation(async (query: any) => query.strings.join('').includes('FROM service_customer_permissions')
            ? [{ staffId: 'member', canBook: true, canPay: true, revision: 1, membershipUpdatedAt }] : []),
        $executeRaw: jest.fn().mockResolvedValue(1),
        listing: { findUnique: jest.fn(), findMany: jest.fn() },
        auction: { findUnique: jest.fn().mockResolvedValue({ id: sourceAuctionId, winnerId: 'owner', status: 'ENDED', deletedAt: null,
            buyerFeePaid: true, buyerRefusedAt: null, sellerBonusReleased: false, listing }) },
        offer: { findUnique: jest.fn().mockResolvedValue({ id: sourceOfferId, buyerId: 'owner', status: 'ACCEPTED', listing }) },
        marketplaceCapacityHold: { findFirst: jest.fn().mockResolvedValue(hold), findUniqueOrThrow: jest.fn().mockResolvedValue(hold) },
        serviceJob: { count: jest.fn().mockResolvedValue(0), findFirst: jest.fn().mockResolvedValue(null),
            create: jest.fn().mockImplementation(async ({ data }: any) => savedJob = { ...data, id: 'new-job', payment: null, contractor: { userId: 'provider' } }) },
        contractorCapability: { findUniqueOrThrow: jest.fn().mockResolvedValue({ contractorId: 'contractor' }) },
        serviceJobVehicle: { findFirst: jest.fn().mockResolvedValue({ listingId, registration: 'AB12CDE' }) },
        marketplaceBooking: { create: jest.fn().mockResolvedValue({}), findUnique: jest.fn().mockImplementation(async () =>
            ({ jobId: savedJob.id, job: savedJob, hold, mode: 'INSTANT', events: [savedEvent] })) },
        marketplaceBookingEvent: { create: jest.fn().mockImplementation(async ({ data }: any) => savedEvent = data) },
    };
    db.$transaction = jest.fn().mockImplementation((run: any) => run(db));
    const catalogue = { lockReservationRevision: jest.fn().mockResolvedValue({ businessUserId: 'provider', capabilityId: 'capability',
        category: 'delivery', configuration: { title: 'Transport', availability: { bookingMode: 'INSTANT' } } }) };
    const reservations = { assertConvertibleCapacity: jest.fn().mockResolvedValue(undefined) };
    const config = new ConfigService({ TRADEXCHANGE_MARKETPLACE_ENABLED: 'true', TRADEXCHANGE_DIRECT_BOOKINGS_ENABLED: 'true',
        TRADEXCHANGE_STAFF_PURCHASES_ENABLED: 'true', TRADEXCHANGE_SANDBOX_CHECKOUT_ENABLED: 'false' });
    const service = new MarketplaceBookingsService(db, config, catalogue as any, reservations as any, {} as any, {} as any);
    return { db, hold, quotation, service, catalogue };
}
const payload = { acceptedGrossPence: 10000, vehicleRegistration: 'AB12CDE', vehicleDetails: 'Selected vehicle' };
const noSourcesRead = (db: any) => {
    for (const call of [db.listing.findUnique, db.listing.findMany, db.auction.findUnique, db.offer.findUnique])
        expect(call).not.toHaveBeenCalled();
};

describe('staff purchase source privacy', () => {
    it.each([{ listingId }, { sourceAuctionId }, { sourceOfferId }])('does not expose an unclassified owner source: %p', async source => {
        const { service, db } = fixture();
        await expect(scope('staff', 'dealer:business', () => service.purchaseContext('staff', { category: 'delivery', ...source }))).rejects.toThrow(denial);
        noSourcesRead(db);
        expect(db.serviceJob.findFirst).not.toHaveBeenCalled();
    });
    it.each([{ listingId }, { listingId, sourceAuctionId }, { listingId, sourceOfferId }])('rejects a new staff listing link before reads or writes: %p', async source => {
        const { service, db } = fixture();
        await expect(scope('staff', 'dealer:business', () => service.create('staff', 'hold', { ...payload, ...source }))).rejects.toThrow(denial);
        noSourcesRead(db);
        expect(db.serviceJob.create).not.toHaveBeenCalled();
        expect(db.marketplaceBooking.create).not.toHaveBeenCalled();
        expect(db.$executeRaw).not.toHaveBeenCalled();
    });
    it.each([{ listingId: null, sourceAuctionId }, { listingId: '' }, { sourceOfferId: null }, { sourceAuctionId: '' }])('does not accept a null/blank source bypass: %p', async source => {
        const { service, db } = fixture();
        await expect(scope('staff', 'dealer:business', () => service.create('staff', 'hold', { ...payload, ...source }))).rejects.toBeInstanceOf(BadRequestException);
        noSourcesRead(db);
        expect(db.serviceJob.create).not.toHaveBeenCalled();
    });
    it.each(['personal', 'dealer:business'])('preserves owner source lookup from %s', async workspace => {
        const { service, db } = fixture();
        const result = await scope('owner', workspace, () => service.purchaseContext('owner', { category: 'delivery', sourceOfferId, listingId }));
        expect(result).toEqual({ sourceOfferId, listingId, vehicleRegistration: 'AB12CDE', vehicleDetails: 'Owner private vehicle', existingJob: null });
        expect(db.offer.findUnique).toHaveBeenCalledTimes(1);
    });
    it('still creates a source-free business booking using the canonical owner and staff audit', async () => {
        const { service, db } = fixture();
        const result = await scope('staff', 'dealer:business', () => service.create('staff', 'hold', payload));
        expect(result.jobId).toBe('new-job');
        expect(db.serviceJob.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ customerId: 'owner' }) }));
        expect(db.marketplaceBookingEvent.create).toHaveBeenCalledWith({ data: expect.objectContaining({ actorUserId: 'staff' }) });
        expect(db.$executeRaw).toHaveBeenCalledTimes(1);
        noSourcesRead(db);
    });
    it('preserves idempotent recovery of an already assigned business source-linked booking', async () => {
        const { service, db, hold } = fixture();
        hold.booking = { jobId: 'existing-job' };
        db.marketplaceBooking.findUnique.mockResolvedValue({ jobId: 'existing-job', mode: 'INSTANT', hold, events: [{ action: 'CONFIRMED' }],
            job: { id: 'existing-job', customerId: 'owner', contractor: { userId: 'provider' }, status: 'ACCEPTED', payment: null,
                expiresAt: new Date(Date.now() + 600000), sourceAuctionId, sourceOfferId: null,
                agreedAmountPence: 10000, description: payload.vehicleDetails } });
        const result = await scope('staff', 'dealer:business', () => service.create('staff', 'hold', { ...payload, listingId, sourceAuctionId }));
        expect(result.jobId).toBe('existing-job');
        noSourcesRead(db);
        expect(db.serviceJob.create).not.toHaveBeenCalled();
    });
    it('still rejects a personal quotation even when its hold points at an existing booking', async () => {
        const { service, db, hold, quotation } = fixture();
        quotation.details.purchaseWorkspace = 'personal';
        hold.booking = { jobId: 'existing-job' };
        await expect(scope('staff', 'dealer:business', () => service.create('staff', 'hold', { ...payload, listingId, sourceAuctionId }))).rejects.toBeInstanceOf(ForbiddenException);
        expect(db.marketplaceBooking.findUnique).not.toHaveBeenCalled();
        noSourcesRead(db);
    });
});
