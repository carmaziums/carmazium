import { ConfigService } from '@nestjs/config';
import { MarketplaceBookingsService } from './marketplace-bookings.service';
import { ServicesService } from './services.service';

describe('Direct booking status reads use explicit canonical confirmation', () => {
    const accepted = new Date('2026-12-01T12:00:00Z');
    const invalid = [
        { name: 'missing event', mode: 'PROVIDER_CONFIRMED', events: [], acceptedAt: null },
        { name: 'unknown event', mode: 'INSTANT', events: [{ action: 'FUTURE_EVENT' }], acceptedAt: accepted },
        ...['CANCELLED', 'DECLINED', 'EXPIRED'].map(action => ({ name: action + ' with accepted job', mode: 'PROVIDER_CONFIRMED', events: [{ action }], acceptedAt: accepted })),
        { name: 'confirmed without acceptance', mode: 'PROVIDER_CONFIRMED', events: [{ action: 'CONFIRMED' }], acceptedAt: null },
        { name: 'instant without acceptance', mode: 'INSTANT', events: [{ action: 'CONFIRMED' }], acceptedAt: undefined },
        { name: 'requested after acceptance', mode: 'PROVIDER_CONFIRMED', events: [{ action: 'REQUESTED' }], acceptedAt: accepted },
        { name: 'requested instant booking', mode: 'INSTANT', events: [{ action: 'REQUESTED' }], acceptedAt: null },
        { name: 'unknown booking mode', mode: 'FUTURE_MODE', events: [{ action: 'CONFIRMED' }], acceptedAt: accepted },
        { name: 'missing booking mode', mode: undefined, events: [{ action: 'CONFIRMED' }], acceptedAt: accepted },
        { name: 'invalid acceptance date', mode: 'INSTANT', events: [{ action: 'CONFIRMED' }], acceptedAt: new Date(NaN) },
    ];
    function setup(input: { mode?: string; events: { action: string }[]; acceptedAt?: Date | null }, enabled = true, status = 'ACCEPTED') {
        const job = { id: 'job', customerId: 'customer', contractorId: 'contractor', contractor: { userId: 'provider' },
            status, acceptedAt: input.acceptedAt, expiresAt: new Date(Date.now() + 3600000),
            createdAt: accepted, updatedAt: accepted, agreedAmountPence: 5000, platformFeePence: 450, contractorAmountPence: 4550,
            payment: null, vehicles: [] };
        const booking = { jobId: job.id, mode: input.mode, events: input.events, job,
            hold: { serviceDate: new Date('2027-01-04'), startMinute: 540, endMinute: 600 } };
        const db: any = {
            marketplaceBooking: { findMany: jest.fn(async () => [structuredClone(booking)]),
                findUnique: jest.fn(async () => structuredClone(booking)) },
            serviceJob: { findMany: jest.fn(async () => [structuredClone(job)]), update: jest.fn() },
            servicePayment: { update: jest.fn() }, marketplaceBookingEvent: { create: jest.fn() },
        };
        db.$transaction = jest.fn(async fn => fn(db));
        const config = new ConfigService({
            TRADEXCHANGE_MARKETPLACE_ENABLED: enabled ? 'true' : 'false',
            TRADEXCHANGE_DIRECT_BOOKINGS_ENABLED: enabled ? 'true' : 'false',
            TRADEXCHANGE_SANDBOX_CHECKOUT_ENABLED: enabled ? 'true' : 'false',
        });
        const payments = { isStripeInTestMode: () => true, getStripeClient: jest.fn(async () => { throw new Error('Status reads must not contact Stripe'); }) };
        const services = new ServicesService(db, {} as any, {} as any, payments as any, config);
        const bookings = new MarketplaceBookingsService(db, config, {} as any, {} as any, payments as any, services);
        return { db, job, booking, payments, services, bookings };
    }
    function unchanged(f: ReturnType<typeof setup>) {
        expect(f.payments.getStripeClient).not.toHaveBeenCalled();
        expect(f.db.serviceJob.update).not.toHaveBeenCalled();
        expect(f.db.servicePayment.update).not.toHaveBeenCalled();
        expect(f.db.marketplaceBookingEvent.create).not.toHaveBeenCalled();
        expect(f.job).toMatchObject({ agreedAmountPence: 5000, platformFeePence: 450, contractorAmountPence: 4550 });
    }
    it.each(invalid)('customer and provider list APIs fail closed for $name', async input => {
        const f = setup(input);
        const customer = await f.services.myJobsPage('customer');
        const provider = await f.services.assignedPage('contractor', ['DELIVERY']);
        for (const page of [customer, provider]) {
            expect(page.items).toHaveLength(1);
            expect(page.items[0]).toMatchObject({ id: 'job', status: 'ACCEPTED', directBooking: true });
            expect((page.items[0] as any).directBookingStatus).toBeUndefined();
        }
        unchanged(f);
    });
    it.each(invalid)('booking detail API does not offer confirmation or payment for $name', async input => {
        const f = setup(input);
        for (const viewer of ['customer', 'provider']) {
            const result = await f.bookings.get(viewer, 'job');
            expect(result).toMatchObject({ status: 'STATUS_UNAVAILABLE', paymentAvailable: false, canConfirm: false,
                canCancel: true, grossPence: 5000, platformFeePence: 450, providerPence: 4550 });
            expect(result.message).not.toContain('provider and price are confirmed');
            expect(result.message).not.toContain('Use test payment details');
        }
        unchanged(f);
    });
    it.each([
        { mode: 'PROVIDER_CONFIRMED', action: 'REQUESTED', acceptedAt: null, status: 'AWAITING_PROVIDER' },
        { mode: 'PROVIDER_CONFIRMED', action: 'CONFIRMED', acceptedAt: accepted, status: 'AWAITING_PAYMENT' },
        { mode: 'INSTANT', action: 'CONFIRMED', acceptedAt: accepted, status: 'AWAITING_PAYMENT' },
    ])('retains valid $mode / $action behavior and history when flags are disabled', async input => {
        for (const enabled of [true, false]) {
            const f = setup({ ...input, events: [{ action: input.action }] }, enabled);
            const list = await f.services.myJobsPage('customer');
            expect((list.items[0] as any).directBookingStatus).toBe(input.status);
            const customer = await f.bookings.get('customer', 'job'), provider = await f.bookings.get('provider', 'job');
            expect(customer.status).toBe(input.status);
            expect(customer.paymentAvailable).toBe(enabled && input.action === 'CONFIRMED');
            expect(provider.canConfirm).toBe(enabled && input.action === 'REQUESTED');
            expect(provider.paymentAvailable).toBe(false);
            unchanged(f);
        }
    });
    it.each(['PAID', 'IN_PROGRESS', 'COMPLETED', 'RELEASED', 'DISPUTED', 'CANCELLED', 'EXPIRED'])(
        'retains historical %s obligations with missing event and creation disabled', async status => {
            const f = setup({ mode: 'PROVIDER_CONFIRMED', events: [], acceptedAt: null }, false, status);
            const page = await f.services.myJobsPage('customer'), result = await f.bookings.get('customer', 'job');
            expect(page.items[0]).toMatchObject({ status, directBooking: true });
            expect((page.items[0] as any).directBookingStatus).toBeUndefined();
            expect(result).toMatchObject({ status, paymentAvailable: false, canConfirm: false, canCancel: false });
            unchanged(f);
        });
});
