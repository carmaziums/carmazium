import { MarketplaceBookingsService } from './marketplace-bookings.service';

describe('Direct booking cancellation payment safety', () => {
    function setup(enabled = true) {
        const state: any = {
            jobId: 'job', mode: 'INSTANT', events: [{ action: 'CONFIRMED' }],
            hold: { serviceDate: new Date('2027-01-04'), startMinute: 540, endMinute: 600,
                quotation: { revision: { capabilityId: 'cap' } } },
            job: { id: 'job', customerId: 'customer', contractor: { userId: 'provider' },
                status: 'ACCEPTED', expiresAt: new Date(Date.now() + 3600000), agreedAmountPence: 20000,
                platformFeePence: 1800, contractorAmountPence: 18200,
                payment: { id: 'payment', status: 'PENDING', stripeCheckoutSessionId: 'cs_test' } },
        };
        const db: any = {
            marketplaceBooking: { findUnique: jest.fn(async () => structuredClone(state)) },
            serviceJob: { update: jest.fn(async ({ data }) => Object.assign(state.job, data)) },
            servicePayment: { update: jest.fn(async ({ data }) => Object.assign(state.job.payment, data)) },
            marketplaceBookingEvent: { create: jest.fn(async ({ data }) => state.events.unshift(data)) },
            $queryRaw: jest.fn().mockResolvedValue([]),
        };
        db.$transaction = jest.fn(async (fn) => fn(db));
        const sessions = {
            retrieve: jest.fn().mockResolvedValue({ id: 'cs_test', status: 'open', payment_status: 'unpaid' }),
            expire: jest.fn().mockResolvedValue({ id: 'cs_test', status: 'expired' }),
        };
        const payments = { isStripeInTestMode: () => false, getStripeClient: jest.fn(async () => ({ checkout: { sessions } })), validateServiceCheckoutReceipt: jest.fn().mockResolvedValue(undefined) };
        const services = { markPaid: jest.fn().mockResolvedValue(undefined), recoverDirectBookingCheckoutSession: jest.fn().mockResolvedValue(null) };
        const service = new MarketplaceBookingsService(db, { get: () => enabled ? 'true' : 'false' } as any, {} as any, {} as any, payments as any, services as any);
        return { state, db, sessions, payments, services, service };
    }
    it.each([true, false])('expires checkout and retains price/payment history, including when creation is disabled (%s)', async enabled => {
        const { service, state, sessions, db } = setup(enabled);
        expect((await service.act('customer', 'job', 'CANCEL')).status).toBe('CANCELLED');
        expect(sessions.expire).toHaveBeenCalledWith('cs_test');
        expect(state.job).toMatchObject({ agreedAmountPence: 20000, platformFeePence: 1800, contractorAmountPence: 18200, payment: { id: 'payment', status: 'FAILED', stripeCheckoutSessionId: 'cs_test' } });
        expect(db.marketplaceBookingEvent.create).toHaveBeenCalledTimes(1);
        expect((await service.act('customer', 'job', 'CANCEL')).status).toBe('CANCELLED');
        expect(db.marketplaceBookingEvent.create).toHaveBeenCalledTimes(1);
        expect(sessions.expire).toHaveBeenCalledTimes(1);
    });
    it('allows the selected provider to decline without reopening bidding', async () => {
        const { service, db, state } = setup();
        await service.act('provider', 'job', 'DECLINE');
        expect(state.job.status).toBe('CANCELLED');
        expect(db.marketplaceBookingEvent.create).toHaveBeenCalledWith({ data: { jobId: 'job', actorUserId: 'provider', action: 'DECLINED' } });
    });
    it.each(['outsider', 'customer'])('denies an unauthorised decline by %s before Stripe', async actor => {
        const { service, payments, db } = setup();
        await expect(service.act(actor, 'job', 'DECLINE')).rejects.toThrow('Booking not found');
        expect(payments.getStripeClient).not.toHaveBeenCalled();
        expect(db.serviceJob.update).not.toHaveBeenCalled();
    });
    it('allows existing history access and unpaid cancellation while new confirmations are disabled', async () => {
        const { service, state } = setup(false);
        state.events = [{ action: 'REQUESTED' }]; state.job.payment = null;
        expect((await service.get('provider', 'job')).canConfirm).toBe(false);
        await expect(service.act('provider', 'job', 'CONFIRM')).rejects.toThrow('not available');
        expect((await service.act('customer', 'job', 'CANCEL')).status).toBe('CANCELLED');
    });
    it.each(['offline', 'processing', 'unknown', 'missing-session', 'wrong-session', 'expire-failed', 'paid-local'])('preserves capacity and history for %s', async scenario => {
        const { service, state, sessions, db } = setup();
        if (scenario === 'offline') sessions.retrieve.mockRejectedValue(new Error('offline'));
        if (scenario === 'processing') sessions.retrieve.mockResolvedValue({ id: 'cs_test', status: 'complete', payment_status: 'unpaid' });
        if (scenario === 'unknown') sessions.retrieve.mockResolvedValue({ id: 'cs_test', status: 'unknown' });
        if (scenario === 'missing-session') state.job.payment.stripeCheckoutSessionId = null;
        if (scenario === 'wrong-session') sessions.retrieve.mockResolvedValue({ id: 'cs_other', status: 'expired' });
        if (scenario === 'expire-failed') sessions.expire.mockResolvedValue({ id: 'cs_test', status: 'complete' });
        if (scenario === 'paid-local') state.job.payment.status = 'PAID';
        await expect(service.act('customer', 'job', 'CANCEL')).rejects.toThrow();
        expect(db.serviceJob.update).not.toHaveBeenCalled();
        expect(db.servicePayment.update).not.toHaveBeenCalled();
        expect(db.marketplaceBookingEvent.create).not.toHaveBeenCalled();
    });
    it('reconciles paid receipt before refusing unpaid cancellation', async () => {
        const { service, sessions, services, payments, db } = setup();
        sessions.retrieve.mockResolvedValue({ id: 'cs_test', status: 'complete', payment_status: 'paid', payment_intent: 'pi_test' });
        await expect(service.act('customer', 'job', 'CANCEL')).rejects.toThrow('Payment was received');
        expect(payments.validateServiceCheckoutReceipt).toHaveBeenCalledWith(expect.any(Object), 'job', 'payment');
        expect(services.markPaid).toHaveBeenCalledWith('job', 'payment', 'pi_test');
        expect(sessions.expire).not.toHaveBeenCalled();
        expect(db.serviceJob.update).not.toHaveBeenCalled();
    });
    it('does not reconcile a paid receipt with invalid identity or money', async () => {
        const { service, sessions, services, payments } = setup();
        sessions.retrieve.mockResolvedValue({ id: 'cs_test', status: 'complete', payment_status: 'paid', payment_intent: 'pi_test' });
        payments.validateServiceCheckoutReceipt.mockRejectedValue(new Error('receipt mismatch'));
        await expect(service.act('customer', 'job', 'CANCEL')).rejects.toThrow('receipt mismatch');
        expect(services.markPaid).not.toHaveBeenCalled();
    });
    it.each(['paid-webhook', 'replaced-session', 'booking-expired', 'checkout-created'])('rechecks the transaction after concurrent %s', async race => {
        const { service, state, sessions, db } = setup();
        const mutate = () => {
            if (race === 'paid-webhook') state.job.payment.status = 'PAID';
            if (race === 'replaced-session') state.job.payment.stripeCheckoutSessionId = 'cs_new';
            if (race === 'booking-expired') state.job.status = 'EXPIRED';
            if (race === 'checkout-created') state.job.payment = { id: 'new', status: 'PENDING', stripeCheckoutSessionId: null };
        };
        if (race === 'checkout-created') {
            state.job.payment = null;
            db.$transaction.mockImplementation(async fn => { mutate(); return fn(db); });
        } else sessions.expire.mockImplementation(async () => { mutate(); return { id: 'cs_test', status: 'expired' }; });
        await expect(service.act('customer', 'job', 'CANCEL')).rejects.toThrow('state changed');
        expect(db.serviceJob.update).not.toHaveBeenCalled();
        expect(db.servicePayment.update).not.toHaveBeenCalled();
        expect(db.marketplaceBookingEvent.create).not.toHaveBeenCalled();
    });
});
