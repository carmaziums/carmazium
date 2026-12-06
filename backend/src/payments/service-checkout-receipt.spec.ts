import { assertServiceCheckoutReceipt } from './service-checkout-receipt';

const payment = { id: 'payment', jobId: 'job', grossPence: 20000, stripeCheckoutSessionId: 'cs_test', job: { customerId: 'customer' } };
const receipt = () => ({ id: 'cs_test', mode: 'payment', status: 'complete', payment_status: 'paid', payment_intent: 'pi_test', amount_total: 20000, currency: 'gbp', livemode: false, metadata: { type: 'SERVICE_JOB', paymentId: 'payment', jobId: 'job', userId: 'customer' } });

describe('Service payment receipt binding', () => {
    it('accepts only the paid receipt belonging to the expected booking', () => {
        expect(() => assertServiceCheckoutReceipt(receipt(), payment, true)).not.toThrow();
        expect(() => assertServiceCheckoutReceipt({ ...receipt(), livemode: true }, payment, false)).not.toThrow();
    });
    it.each([
        ['amount', { amount_total: 19999 }], ['missing amount', { amount_total: undefined }],
        ['currency', { currency: 'usd' }], ['session', { id: 'cs_other' }],
        ['unpaid', { payment_status: 'unpaid' }], ['incomplete', { status: 'open' }],
        ['subscription', { mode: 'subscription' }], ['missing intent', { payment_intent: null }],
        ['live receipt in sandbox', { livemode: true }], ['unknown environment', { livemode: undefined }],
        ['other booking', { metadata: { ...receipt().metadata, jobId: 'other' } }],
        ['other payment', { metadata: { ...receipt().metadata, paymentId: 'other' } }],
        ['other customer', { metadata: { ...receipt().metadata, userId: 'other' } }],
        ['other purpose', { metadata: { ...receipt().metadata, type: 'LISTING_FEE' } }],
    ])('rejects %s without authorising settlement', (_name, patch) => {
        expect(() => assertServiceCheckoutReceipt({ ...receipt(), ...patch }, payment, true)).toThrow('reconciliation');
    });
    it('rejects missing payment and sandbox receipts in production', () => {
        expect(() => assertServiceCheckoutReceipt(receipt(), null, true)).toThrow('reconciliation');
        expect(() => assertServiceCheckoutReceipt(receipt(), payment, false)).toThrow('reconciliation');
    });
});
