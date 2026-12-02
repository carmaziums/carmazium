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
    it('keeps pre-migration history working while the release flag is off', async () => {
        const { prisma, service } = setup(false);
        const jobs = [{ id: 'legacy', status: 'ACCEPTED' }];
        expect(await (service as any).directBookingMetadata(jobs)).toEqual(jobs);
        expect(prisma.marketplaceBooking.findMany).not.toHaveBeenCalled();
    });
    it('distinguishes pending provider confirmation without changing legacy or cancelled statuses', async () => {
        const { prisma, service } = setup();
        prisma.marketplaceBooking.findMany.mockResolvedValue([
            { jobId: 'pending', events: [{ action: 'REQUESTED' }] },
            { jobId: 'confirmed', events: [{ action: 'CONFIRMED' }] },
            { jobId: 'cancelled', events: [{ action: 'CANCELLED' }] },
        ]);
        const items = await (service as any).directBookingMetadata([
            { id: 'pending', status: 'ACCEPTED' }, { id: 'confirmed', status: 'ACCEPTED' },
            { id: 'cancelled', status: 'CANCELLED' }, { id: 'legacy', status: 'ACCEPTED' },
        ]);
        expect(items.map((j: any) => j.directBookingStatus)).toEqual(['AWAITING_PROVIDER', 'AWAITING_PAYMENT', undefined, undefined]);
        expect(items.map((j: any) => j.directBooking)).toEqual([true, true, true, false]);
    });
    it('prevents the old cancellation/reschedule endpoint from reopening a direct booking', async () => {
        const { prisma, service } = setup();
        prisma.serviceJob.findUnique.mockResolvedValue({ id: 'direct', customerId: 'customer', status: 'ACCEPTED' });
        prisma.marketplaceBooking.findUnique.mockResolvedValue({ jobId: 'direct' });
        await expect(service.requestJobChange('customer', null, 'direct', { kind: 'CANCEL', reason: 'Changed plans' } as any))
            .rejects.toThrow('Use the direct booking controls');
        expect(prisma.$transaction).not.toHaveBeenCalled();
    });
});
