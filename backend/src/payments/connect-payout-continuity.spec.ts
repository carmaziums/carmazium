import { matchConnectPayout } from './connect-payout-match';

function fixture() {
    const account = 'acct_supplier';
    const payment = { id: 'payment1', stripeTransferId: 'tr_booking', originalTransferId: 'tr_booking',
        settlementTransferId: null, stripePaymentIntentId: 'pi_booking',
        contractor: { user: { stripeConnectAccountId: account } } };
    const db = { servicePayment: { findUnique: jest.fn().mockResolvedValue(payment) } };
    const payout = { object: 'payout', id: 'po_batch', livemode: false, currency: 'gbp',
        automatic: true, reconciliation_status: 'completed', status: 'paid', amount: 8830 };
    const stripe = {
        transfers: { retrieve: jest.fn().mockResolvedValue({ object: 'transfer', id: 'tr_booking',
            livemode: false, currency: 'gbp', amount: 4550, metadata: { serviceJobId: 'job1', servicePaymentId: 'payment1' },
            transfer_group: 'service-job-job1', destination: account, destination_payment: 'py_credit', source_transaction: 'ch_booking' }) },
        paymentIntents: { retrieve: jest.fn().mockResolvedValue({ id: 'pi_booking', livemode: false,
            currency: 'gbp', status: 'succeeded', latest_charge: 'ch_booking' }) },
        payouts: { retrieve: jest.fn().mockResolvedValue(payout) },
        balanceTransactions: { list: jest.fn().mockResolvedValue({ object: 'list', has_more: false, data: [
            { id: 'txn_credit', object: 'balance_transaction', source: 'py_credit', currency: 'gbp',
                amount: 4550, fee: 0, net: 4550, exchange_rate: null, type: 'payment', status: 'available' }
        ] }) }
    };
    const run = () => matchConnectPayout(db as any, stripe as any, 'sk_test_synthetic', 'job1', { payoutId: 'po_batch' });
    return { payout, stripe, db, run };
}

describe('canonical connected payout amount continuity', () => {
    it('rejects conflicting gross payout amounts across the membership scan', async () => {
        const f = fixture();
        f.stripe.payouts.retrieve.mockResolvedValueOnce(f.payout)
            .mockResolvedValueOnce({ ...f.payout, amount: 8831 });
        await expect(f.run()).rejects.toMatchObject({ status: 409 });
    });
    it.each([0, -1, 1.5, undefined, Number.MAX_SAFE_INTEGER + 1])(
        'rejects invalid canonical payout amount %s before scanning membership', async amount => {
            const f = fixture();
            f.stripe.payouts.retrieve.mockResolvedValue({ ...f.payout, amount });
            await expect(f.run()).rejects.toMatchObject({ status: 409 });
            expect(f.stripe.balanceTransactions.list).not.toHaveBeenCalled();
        });
    it('reports a later in_transit status without asserting paid or allocating the gross batch', async () => {
        const f = fixture();
        f.stripe.payouts.retrieve.mockResolvedValueOnce(f.payout)
            .mockResolvedValueOnce({ ...f.payout, status: 'in_transit' });
        await expect(f.run()).resolves.toMatchObject({ status: 'in_transit', creditPence: 4550, live: false });
        expect(f.stripe.payouts.retrieve).toHaveBeenCalledTimes(2);
    });
    it('allows a later failed status when the immutable batch amount agrees', async () => {
        const f = fixture();
        f.stripe.payouts.retrieve.mockResolvedValueOnce(f.payout)
            .mockResolvedValueOnce({ ...f.payout, status: 'failed' });
        await expect(f.run()).resolves.toMatchObject({ status: 'failed', creditPence: 4550, live: false });
    });
    it('does not assert inclusion after an interrupted canonical re-read', async () => {
        const f = fixture();
        f.stripe.payouts.retrieve.mockResolvedValueOnce(f.payout).mockRejectedValueOnce(new Error('synthetic outage'));
        await expect(f.run()).rejects.toMatchObject({ status: 503 });
    });
});
