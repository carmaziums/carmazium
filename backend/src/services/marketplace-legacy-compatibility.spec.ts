import { ServicesService } from './services.service';
import { ConfigService } from '@nestjs/config';

describe('Direct bookings in existing job history and legacy endpoints', () => {
    function setup(enabled = true) {
        const prisma = {
            marketplaceBooking: { findMany: jest.fn(), findUnique: jest.fn() },
            serviceJob: { findUnique: jest.fn() }, $transaction: jest.fn(),
        };
        const service = new ServicesService(prisma as any, {} as any, {} as any, {} as any,
            new ConfigService({ TRADEXCHANGE_DIRECT_BOOKINGS_ENABLED: enabled ? 'true' : 'false' }));
        return { prisma, service };
    }
    it('retains direct booking navigation when new creation is disabled', async () => {
        const { prisma, service } = setup(false);
        prisma.marketplaceBooking.findMany.mockResolvedValue([{ jobId: 'direct', mode: 'INSTANT', events: [{ action: 'CONFIRMED' }] }]);
        const jobs = await (service as any).directBookingMetadata([{ id: 'direct', status: 'ACCEPTED', acceptedAt: new Date() }, { id: 'legacy', status: 'OPEN' }]);
        expect(jobs[0]).toMatchObject({ directBooking: true, directBookingStatus: 'AWAITING_PAYMENT' });
        expect(jobs[1]).toMatchObject({ directBooking: false });
    });
    it('distinguishes pending provider confirmation without changing legacy or cancelled statuses', async () => {
        const { prisma, service } = setup();
        prisma.marketplaceBooking.findMany.mockResolvedValue([
            { jobId: 'pending', mode: 'PROVIDER_CONFIRMED', events: [{ action: 'REQUESTED' }] },
            { jobId: 'confirmed', mode: 'PROVIDER_CONFIRMED', events: [{ action: 'CONFIRMED' }] },
            { jobId: 'cancelled', events: [{ action: 'CANCELLED' }] },
        ]);
        const items = await (service as any).directBookingMetadata([
            { id: 'pending', status: 'ACCEPTED', acceptedAt: null }, { id: 'confirmed', status: 'ACCEPTED', acceptedAt: new Date() },
            { id: 'cancelled', status: 'CANCELLED' }, { id: 'legacy', status: 'ACCEPTED' },
        ]);
        expect(items.map((j: any) => j.directBookingStatus)).toEqual(['AWAITING_PROVIDER', 'AWAITING_PAYMENT', undefined, undefined]);
        expect(items.map((j: any) => j.directBooking)).toEqual([true, true, true, false]);
    });
    it.each([true, false])('prevents the old cancellation/reschedule endpoint from reopening a direct booking (enabled=%s)', async enabled => {
        const { prisma, service } = setup(enabled);
        prisma.serviceJob.findUnique.mockResolvedValue({ id: 'direct', customerId: 'customer', status: 'ACCEPTED' });
        prisma.marketplaceBooking.findUnique.mockResolvedValue({ jobId: 'direct' });
        await expect(service.requestJobChange('customer', null, 'direct', { kind: 'CANCEL', reason: 'Changed plans' } as any))
            .rejects.toThrow('Use the direct booking controls');
        expect(prisma.$transaction).not.toHaveBeenCalled();
    });
});
