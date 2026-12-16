import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { ServicesService } from './services.service';
import { dealerWorkspaceRequests } from '../dealers/dealer-workspace-context';

const auctionId = '11111111-1111-4111-8111-111111111111';
const denial = 'Ask the business owner to arrange this purchase-linked service. The vehicle has no verified business assignment.';
const scope = <T>(userId: string, workspace: string | undefined, action: () => T) =>
    dealerWorkspaceRequests.run({ user: { id: userId }, headers: workspace ? { 'x-carmazium-workspace': workspace } : {} }, action);
function fixture() {
    const db: any = {
        user: { findUnique: jest.fn().mockResolvedValue({ role: 'DEALER', deletedAt: null }) },
        dealerProfile: { findUnique: jest.fn().mockImplementation(async ({ where }: any) => where.userId === 'owner'
            ? { id: 'business', userId: 'owner', isVerified: true, deletedAt: null } : null) },
        dealerStaff: { findFirst: jest.fn().mockResolvedValue({ role: 'ADMIN', dealerProfile: { id: 'business', userId: 'owner', isVerified: true, deletedAt: null } }) },
        auction: { findUnique: jest.fn().mockResolvedValue(null) },
        offer: { findUnique: jest.fn().mockResolvedValue(null) },
        serviceJob: { create: jest.fn(), findFirst: jest.fn() },
    };
    const service: ServicesService = Object.assign(Object.create(ServicesService.prototype), { prisma: db });
    return { service, db };
}
const paths = [
    { name: 'delivery', run: (service: ServicesService, actor: string) => service.createJobFromPurchase(actor, { auctionId, deliveryPostcode: 'B1 1AA' }) },
    { name: 'inspection', run: (service: ServicesService, actor: string) => service.createInspectionFromAuction(actor, { auctionId }) },
];

describe('legacy purchase sources do not delegate owner vehicles', () => {
    const previousDelivery = process.env.NEXT_PUBLIC_FEATURE_DELIVERY;
    const previousInspection = process.env.NEXT_PUBLIC_FEATURE_INSPECTION;
    beforeAll(() => {
        process.env.NEXT_PUBLIC_FEATURE_DELIVERY = 'true';
        process.env.NEXT_PUBLIC_FEATURE_INSPECTION = 'true';
    });
    afterAll(() => {
        if (previousDelivery === undefined) delete process.env.NEXT_PUBLIC_FEATURE_DELIVERY;
        else process.env.NEXT_PUBLIC_FEATURE_DELIVERY = previousDelivery;
        if (previousInspection === undefined) delete process.env.NEXT_PUBLIC_FEATURE_INSPECTION;
        else process.env.NEXT_PUBLIC_FEATURE_INSPECTION = previousInspection;
    });
    for (const path of paths) {
        it.each([undefined, 'dealer:business'])('blocks ' + path.name + ' staff canonicalization in workspace %p before reading a source', async workspace => {
            const { service, db } = fixture();
            await expect(scope('staff', workspace, () => path.run(service, 'staff'))).rejects.toThrow(denial);
            expect(db.auction.findUnique).not.toHaveBeenCalled();
            expect(db.offer.findUnique).not.toHaveBeenCalled();
            expect(db.serviceJob.findFirst).not.toHaveBeenCalled();
            expect(db.serviceJob.create).not.toHaveBeenCalled();
        });
        it.each([undefined, 'personal', 'dealer:business'])('preserves ' + path.name + ' owner source checks in workspace %p', async workspace => {
            const { service, db } = fixture();
            await expect(scope('owner', workspace, () => path.run(service, 'owner'))).rejects.toBeInstanceOf(NotFoundException);
            expect(db.auction.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: auctionId } }));
            expect(db.serviceJob.create).not.toHaveBeenCalled();
        });
        it('keeps ' + path.name + ' personal staff purchases on the actual user account', async () => {
            const { service, db } = fixture();
            db.auction.findUnique.mockResolvedValue({ winnerId: 'owner' });
            await expect(scope('staff', 'personal', () => path.run(service, 'staff'))).rejects.toBeInstanceOf(ForbiddenException);
            expect(db.auction.findUnique).toHaveBeenCalledTimes(1);
            expect(db.dealerStaff.findFirst).not.toHaveBeenCalled();
            expect(db.serviceJob.create).not.toHaveBeenCalled();
        });
    }
    it('keeps retail sources on the actual buyer rather than the selected employer', async () => {
        const { service, db } = fixture();
        db.offer.findUnique.mockResolvedValue({ buyerId: 'owner' });
        await expect(scope('staff', 'dealer:business', () => service.createJobFromPurchase('staff', {
            offerId: auctionId, deliveryPostcode: 'B1 1AA',
        }))).rejects.toBeInstanceOf(ForbiddenException);
        expect(db.dealerStaff.findFirst).not.toHaveBeenCalled();
        expect(db.serviceJob.create).not.toHaveBeenCalled();
    });
});
