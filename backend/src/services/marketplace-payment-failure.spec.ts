import { MarketplaceBookingsService } from './marketplace-bookings.service';
import { assertServiceCheckoutReceipt } from '../payments/service-checkout-receipt';

describe('Direct booking failure reconciliation preserves funds and capacity', () => {
    function setup(asyncFailure = false) {
        const state: any = { id: 'payment', jobId: 'job', customerId: 'customer', status: 'PENDING',
            grossPence: 6250, platformFeePence: 563, contractorPence: 5687, stripeCheckoutSessionId: 'cs_test',
            stripePaymentIntentId: null, job: { id: 'job', customerId: 'customer', status: 'ACCEPTED',
                marketplaceBooking: { jobId: 'job' }, contractorId: 'provider', agreedAmountPence: 6250 } };
        const eventType = asyncFailure ? 'checkout.session.async_payment_failed' : 'checkout.session.expired';
        const event: any = { id: 'cs_test', mode: 'payment', livemode: false, currency: 'gbp', amount_total: 6250,
            status: asyncFailure ? 'complete' : 'expired', payment_status: 'unpaid', payment_intent: asyncFailure ? 'pi_test' : null,
            metadata: { type: 'SERVICE_JOB', paymentId: 'payment', jobId: 'job', userId: 'customer' } };
        const session = structuredClone(event);
        const intent: any = { id: 'pi_test', amount: 6250, currency: 'gbp', livemode: false,
            amount_received: 0, status: 'requires_payment_method', last_payment_error: { code: 'payment_failed' } };
        const db: any = {
            servicePayment: { findUnique: jest.fn(async () => structuredClone(state)),
                update: jest.fn(async ({ data }) => Object.assign(state, data)) },
            serviceJob: { update: jest.fn(async ({ data }) => Object.assign(state.job, data)) },
            marketplaceBookingEvent: { create: jest.fn().mockResolvedValue({}) },
            $queryRaw: jest.fn().mockResolvedValue([]),
        };
        db.$transaction = jest.fn(async fn => fn(db));
        const stripe = { checkout: { sessions: { retrieve: jest.fn(async () => structuredClone(session)) } },
            paymentIntents: { retrieve: jest.fn(async () => structuredClone(intent)) } };
        const payments = { isStripeInTestMode: () => true, getStripeClient: jest.fn(async () => stripe),
            validateServiceCheckoutReceipt: jest.fn(async (receipt: any) => assertServiceCheckoutReceipt(receipt, state, true)) };
        const services = { markPaid: jest.fn(async () => { state.status = 'PAID'; state.job.status = 'PAID'; }) };
        // All creation flags are OFF: historical reconciliation must still work.
        const service = new MarketplaceBookingsService(db, { get: () => 'false' } as any, {} as any, {} as any, payments as any, services as any);
        return { state, event, eventType, session, intent, db, stripe, payments, services, service,
            reconcile: () => service.reconcileFailedCheckout(eventType, event) };
    }
    it.each([false, true])('expires verified unpaid checkout, retaining money/history and applying duplicate once (async=%s)', async asyncFailure => {
        const f = setup(asyncFailure);
        expect(await f.reconcile()).toEqual({ outcome: 'EXPIRED' });
        expect(f.state).toMatchObject({ status: 'FAILED', grossPence: 6250, platformFeePence: 563, contractorPence: 5687,
            stripeCheckoutSessionId: 'cs_test', job: { status: 'EXPIRED', contractorId: 'provider', agreedAmountPence: 6250 } });
        if (asyncFailure) expect(f.state.stripePaymentIntentId).toBe('pi_test');
        expect(await f.reconcile()).toEqual({ outcome: 'UNCHANGED' });
        expect(f.db.marketplaceBookingEvent.create).toHaveBeenCalledTimes(1);
        expect(f.db.marketplaceBookingEvent.create).toHaveBeenCalledWith({ data: { jobId: 'job', action: 'EXPIRED' } });
        expect(f.stripe.checkout.sessions.retrieve).toHaveBeenCalledTimes(1);
        expect(f.services.markPaid).not.toHaveBeenCalled();
    });
    it('keeps historical competitive bookings on their existing lifecycle', async () => {
        const f = setup(); f.state.job.marketplaceBooking = null;
        expect(await f.reconcile()).toEqual({ outcome: 'LEGACY_UNCHANGED' });
        expect(f.payments.getStripeClient).not.toHaveBeenCalled(); expect(f.db.$transaction).not.toHaveBeenCalled();
    });
    it.each(['PAID', 'RELEASED', 'REFUNDED', 'DISPUTED', 'FAILED'])('does not change an existing %s payment', async status => {
        const f = setup(); f.state.status = status;
        expect(await f.reconcile()).toEqual({ outcome: 'UNCHANGED' });
        expect(f.payments.getStripeClient).not.toHaveBeenCalled(); expect(f.db.$transaction).not.toHaveBeenCalled();
    });
    it.each(['PAID', 'IN_PROGRESS', 'COMPLETED', 'RELEASED', 'DISPUTED', 'CANCELLED', 'EXPIRED'])('does not change a %s job', async status => {
        const f = setup(); f.state.job.status = status;
        expect(await f.reconcile()).toEqual({ outcome: 'UNCHANGED' }); expect(f.db.$transaction).not.toHaveBeenCalled();
    });
    it.each(['id', 'amount_total', 'currency', 'livemode', 'mode', 'paymentId', 'jobId', 'userId'])('rejects an event with mismatched %s before Stripe', async key => {
        const f = setup();
        if (key in f.event.metadata) f.event.metadata[key] = 'other';
        else f.event[key] = key === 'amount_total' ? 1 : key === 'livemode' ? true : 'other';
        await expect(f.reconcile()).rejects.toThrow('reconciliation');
        expect(f.payments.getStripeClient).not.toHaveBeenCalled(); expect(f.db.$transaction).not.toHaveBeenCalled();
    });
    it('does not treat a retryable decline in an open checkout as terminal', async () => {
        const f = setup(true); f.event.status = 'open'; f.session.status = 'open';
        await expect(f.reconcile()).rejects.toThrow('reconciliation'); expect(f.db.$transaction).not.toHaveBeenCalled();
    });
    it('reconciles newer paid checkout instead of applying a stale failure', async () => {
        const f = setup(true); Object.assign(f.session, { payment_status: 'paid', payment_intent: 'pi_paid' });
        expect(await f.reconcile()).toEqual({ outcome: 'PAID' });
        expect(f.payments.validateServiceCheckoutReceipt).toHaveBeenCalledTimes(1);
        expect(f.services.markPaid).toHaveBeenCalledWith('job', 'payment', 'pi_paid');
        expect(f.db.$transaction).not.toHaveBeenCalled();
    });
    it('requests reconciliation if newer funds cannot be applied after a concurrent cancellation', async () => {
        const f = setup(true); Object.assign(f.session, { payment_status: 'paid', payment_intent: 'pi_paid' });
        f.services.markPaid.mockImplementation(async () => { f.state.status = 'FAILED'; f.state.job.status = 'CANCELLED'; });
        await expect(f.reconcile()).rejects.toThrow('Received funds require reconciliation');
        expect(f.db.$transaction).not.toHaveBeenCalled();
    });
    it('rejects mismatched newer paid receipts without marking paid or failed', async () => {
        const f = setup(true); Object.assign(f.session, { payment_status: 'paid', amount_total: 1 });
        await expect(f.reconcile()).rejects.toThrow('reconciliation');
        expect(f.services.markPaid).not.toHaveBeenCalled(); expect(f.db.$transaction).not.toHaveBeenCalled();
    });
    it.each(['session-offline', 'intent-offline', 'open-session', 'different-session', 'unknown-session', 'missing-intent', 'changed-intent'])('retains reservation for %s', async reason => {
        const f = setup(true);
        if (reason === 'session-offline') f.stripe.checkout.sessions.retrieve.mockRejectedValue(new Error('PRIVATE_API_ERROR'));
        if (reason === 'intent-offline') f.stripe.paymentIntents.retrieve.mockRejectedValue(new Error('PRIVATE_API_ERROR'));
        if (reason === 'open-session') f.session.status = 'open';
        if (reason === 'different-session') f.session.id = 'cs_other';
        if (reason === 'unknown-session') f.session.status = 'unknown';
        if (reason === 'missing-intent') f.session.payment_intent = null;
        if (reason === 'changed-intent') f.session.payment_intent = 'pi_other';
        const failure = await f.reconcile().catch(e => e);
        expect(failure).toBeInstanceOf(Error); expect(failure.message).not.toContain('PRIVATE_API_ERROR');
        expect(f.db.$transaction).not.toHaveBeenCalled(); expect(f.state.status).toBe('PENDING');
    });
    it.each([
        { status: 'succeeded' }, { status: 'processing' }, { status: 'requires_action' }, { status: 'requires_capture' },
        { status: 'requires_confirmation' }, { status: 'unknown' }, { amount_received: 1 }, { amount_received: undefined },
        { amount: 1 }, { currency: 'usd' }, { livemode: true }, { id: 'pi_other' }, { last_payment_error: null },
    ])('retains reservation for uncertain or mismatched intent %j', async change => {
        const f = setup(true); Object.assign(f.intent, change);
        await expect(f.reconcile()).rejects.toThrow('unresolved');
        expect(f.db.$transaction).not.toHaveBeenCalled(); expect(f.state.status).toBe('PENDING');
    });
    it('accepts a confirmed canceled intent with zero received funds', async () => {
        const f = setup(true); Object.assign(f.intent, { status: 'canceled', last_payment_error: null });
        expect(await f.reconcile()).toEqual({ outcome: 'EXPIRED' });
    });
    it.each(['paid', 'cancelled', 'replacement-session', 'changed-money'])('rechecks after a concurrent %s change', async race => {
        const f = setup();
        f.db.$transaction.mockImplementation(async fn => {
            if (race === 'paid') { f.state.status = 'PAID'; f.state.job.status = 'PAID'; }
            if (race === 'cancelled') f.state.job.status = 'CANCELLED';
            if (race === 'replacement-session') f.state.stripeCheckoutSessionId = 'cs_new';
            if (race === 'changed-money') f.state.grossPence = 100;
            return fn(f.db);
        });
        if (['paid', 'cancelled'].includes(race)) expect(await f.reconcile()).toEqual({ outcome: 'UNCHANGED' });
        else await expect(f.reconcile()).rejects.toThrow('reconciliation');
        expect(f.db.servicePayment.update).not.toHaveBeenCalled();
        expect(f.db.serviceJob.update).not.toHaveBeenCalled();
        expect(f.db.marketplaceBookingEvent.create).not.toHaveBeenCalled();
    });
});
