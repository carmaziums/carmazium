import { ConflictException } from '@nestjs/common';
import { findUnboundSandboxCheckout } from './marketplace-checkout-recovery';

describe('Unbound sandbox Checkout discovery', () => {
    const now = new Date('2026-12-03T12:00:00Z');
    const payment = { id: 'pay', jobId: 'job', grossPence: 5000,
        createdAt: new Date('2026-12-03T11:10:00Z'),
        job: { customerId: 'customer', expiresAt: new Date('2026-12-03T12:10:00Z') } };
    const valid = () => ({ id: 'cs_test_match', mode: 'payment', livemode: false, currency: 'gbp',
        amount_total: 5000, expires_at: payment.job.expiresAt.getTime() / 1000,
        status: 'open', payment_status: 'unpaid', url: 'https://checkout.stripe.com/test',
        metadata: { type: 'SERVICE_JOB', paymentId: 'pay', jobId: 'job', userId: 'customer' } });
    const fixture = () => ({
        balance: { retrieve: jest.fn().mockResolvedValue({ livemode: false }) },
        checkout: { sessions: {
            list: jest.fn().mockResolvedValue({ data: [valid()], has_more: false }),
            retrieve: jest.fn().mockResolvedValue(valid()), create: jest.fn(), expire: jest.fn(),
        } },
    });
    it('scans later pages, refreshes the unique binding and never creates or expires a session', async () => {
        const stripe = fixture();
        stripe.checkout.sessions.list.mockResolvedValueOnce({ data: [{ id: 'unrelated' }], has_more: true });
        expect(await findUnboundSandboxCheckout(stripe as any, payment, now)).toEqual(valid());
        expect(stripe.checkout.sessions.list).toHaveBeenNthCalledWith(2, expect.objectContaining({
            limit: 100, starting_after: 'unrelated',
            created: { gte: payment.createdAt.getTime() / 1000 - 60, lte: now.getTime() / 1000 },
        }));
        expect(stripe.checkout.sessions.retrieve).toHaveBeenCalledWith('cs_test_match');
        expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
        expect(stripe.checkout.sessions.expire).not.toHaveBeenCalled();
    });
    it('treats an empty complete scan as unresolved, not permission to release capacity', async () => {
        const stripe = fixture(); stripe.checkout.sessions.list.mockResolvedValue({ data: [], has_more: false });
        expect(await findUnboundSandboxCheckout(stripe as any, payment, now)).toBeNull();
        expect(stripe.checkout.sessions.retrieve).not.toHaveBeenCalled();
        expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
    });
    it('does not stop at the first match and rejects another match on a later page', async () => {
        const stripe = fixture();
        stripe.checkout.sessions.list.mockResolvedValueOnce({ data: [valid()], has_more: true })
            .mockResolvedValueOnce({ data: [{ ...valid(), id: 'cs_test_other' }], has_more: false });
        await expect(findUnboundSandboxCheckout(stripe as any, payment, now)).rejects.toThrow('Multiple');
    });
    it.each([
        { amount_total: 5001 }, { currency: 'eur' }, { livemode: true }, { mode: 'subscription' },
        { expires_at: 1 }, { metadata: { ...valid().metadata, jobId: 'foreign' } },
        { metadata: { ...valid().metadata, userId: 'foreign' } },
        { metadata: { ...valid().metadata, type: 'RETAIL' } },
    ])('rejects a contradictory payment binding: %j', async change => {
        const stripe = fixture();
        stripe.checkout.sessions.list.mockResolvedValue({ data: [{ ...valid(), ...change }], has_more: false });
        await expect(findUnboundSandboxCheckout(stripe as any, payment, now)).rejects.toThrow(ConflictException);
        expect(stripe.checkout.sessions.retrieve).not.toHaveBeenCalled();
    });
    it.each([{ id: 'different' }, { status: 'unknown' }, { expires_at: 1 }, { amount_total: 5001 }])(
        'revalidates refreshed canonical session: %j', async change => {
            const stripe = fixture(); stripe.checkout.sessions.retrieve.mockResolvedValue({ ...valid(), ...change });
            await expect(findUnboundSandboxCheckout(stripe as any, payment, now)).rejects.toThrow(ConflictException);
        });
    it.each(['open', 'complete', 'expired'])('recovers %s for the existing lifecycle to reconcile', async status => {
        const stripe = fixture(); stripe.checkout.sessions.retrieve.mockResolvedValue({ ...valid(), status });
        expect((await findUnboundSandboxCheckout(stripe as any, payment, now))?.status).toBe(status);
    });
    it('rejects live account state before scanning', async () => {
        const stripe = fixture(); stripe.balance.retrieve.mockResolvedValue({ livemode: true });
        await expect(findUnboundSandboxCheckout(stripe as any, payment, now)).rejects.toThrow('Live');
        expect(stripe.checkout.sessions.list).not.toHaveBeenCalled();
    });
    it('fails closed on network errors', async () => {
        const stripe = fixture(); stripe.checkout.sessions.list.mockRejectedValue(Error('timeout'));
        await expect(findUnboundSandboxCheckout(stripe as any, payment, now)).rejects.toThrow('timeout');
        expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
    });
    it('rejects an incomplete repeated cursor', async () => {
        const stripe = fixture(); stripe.checkout.sessions.list.mockResolvedValue({ data: [{ id: 'same' }], has_more: true });
        await expect(findUnboundSandboxCheckout(stripe as any, payment, now)).rejects.toThrow('incomplete');
        expect(stripe.checkout.sessions.list).toHaveBeenCalledTimes(2);
    });
    it('bounds the scan even when every page contains a different cursor', async () => {
        const stripe = fixture(); let count = 0;
        stripe.checkout.sessions.list.mockImplementation(async () => ({ data: [{ id: 'unrelated-' + ++count }], has_more: true }));
        await expect(findUnboundSandboxCheckout(stripe as any, payment, now)).rejects.toThrow('limits');
        expect(count).toBe(5);
    });
    it.each([new Date('invalid'), new Date('2026-12-04')])('rejects an invalid payment time', async createdAt => {
        const stripe = fixture();
        await expect(findUnboundSandboxCheckout(stripe as any, { ...payment, createdAt }, now)).rejects.toThrow();
        expect(stripe.balance.retrieve).not.toHaveBeenCalled();
    });
});
