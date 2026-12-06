import { readServiceProcessingFeeEvidence as read, ServiceProcessingFeeBinding } from './service-processing-fee-evidence';
import { PROVIDER_PROCESSING_POLICY, calculateProviderProcessingSettlement } from '../services/marketplace-provider-fees';
const binding: ServiceProcessingFeeBinding = { policyVersion: PROVIDER_PROCESSING_POLICY, paymentId: 'payment', jobId: 'job', customerId: 'customer',
    checkoutSessionId: 'cs_test_fixture', paymentIntentId: 'pi_fixture', grossPence: 10000, testMode: true, approvedFeeSource: 'STANDARD_CARD_BALANCE_TRANSACTION' };
function fixture() {
    const session: any = { id: binding.checkoutSessionId, metadata: { type: 'SERVICE_JOB', paymentId: 'payment', jobId: 'job', userId: 'customer' },
        mode: 'payment', status: 'complete', payment_status: 'paid', amount_total: 10000, currency: 'gbp', livemode: false, payment_intent: 'pi_fixture' };
    const balance: any = { id: 'txn_fixture', object: 'balance_transaction', source: 'ch_fixture', type: 'charge', currency: 'gbp', amount: 10000,
        exchange_rate: null, status: 'available', fee: 170, net: 9830, fee_details: [{ type: 'stripe_fee', application: null, amount: 170, currency: 'gbp' }] };
    const charge: any = { id: 'ch_fixture', object: 'charge', payment_intent: 'pi_fixture', currency: 'gbp', livemode: false, amount: 10000,
        amount_captured: 10000, paid: true, captured: true, status: 'succeeded', payment_method_details: { type: 'card' },
        application_fee: null, application_fee_amount: null, transfer_data: null, on_behalf_of: null, balance_transaction: balance };
    const intent: any = { id: 'pi_fixture', object: 'payment_intent', currency: 'gbp', livemode: false, status: 'succeeded', amount: 10000,
        amount_received: 10000, amount_capturable: 0, latest_charge: charge };
    const stripe = { checkout: { sessions: { retrieve: jest.fn(async () => session) } }, paymentIntents: { retrieve: jest.fn(async () => intent) } };
    return { stripe, session, intent, charge, balance };
}
describe('canonical original processing-fee evidence', () => {
    it('reuses the paid Checkout binding and reads expanded evidence without requiring copied intent metadata', async () => {
        const f = fixture(), result = await read(f.stripe, binding);
        expect(result).toEqual({ status: 'VERIFIED', policyVersion: PROVIDER_PROCESSING_POLICY, paymentIntentId: 'pi_fixture', chargeId: 'ch_fixture', balanceTransactionId: 'txn_fixture', currency: 'gbp', grossPence: 10000, processingFeePence: 170 });
        expect(f.stripe.checkout.sessions.retrieve).toHaveBeenCalledWith('cs_test_fixture');
        expect(f.stripe.paymentIntents.retrieve).toHaveBeenCalledWith('pi_fixture', { expand: ['latest_charge.balance_transaction'] });
        expect(Object.isFrozen(result)).toBe(true);
        if (result.status !== 'VERIFIED' || result.policyVersion !== PROVIDER_PROCESSING_POLICY) throw Error('Missing provider policy evidence');
        expect(calculateProviderProcessingSettlement({ policyVersion: result.policyVersion, grossPence: result.grossPence, refundedPence: 10000,
            processingFeePence: result.processingFeePence, processingFeeReturnedPence: 0 })).toMatchObject({ providerTransferPence: 0, providerLiabilityPence: 170, platformFeePence: 0 });
    });
    it.each([null, 'PAYMENT_FEES_REPORT'] as const)('does not infer zero or make API calls for unapproved/report fee source %s', async approvedFeeSource => {
        const f = fixture(); expect(await read(f.stripe, { ...binding, approvedFeeSource })).toEqual({ status: 'REVIEW_REQUIRED', reason: 'FEE_SOURCE' });
        expect(f.stripe.checkout.sessions.retrieve).not.toHaveBeenCalled(); expect(f.stripe.paymentIntents.retrieve).not.toHaveBeenCalled();
    });
    it('only reads customer charge evidence in test mode', async () => {
        const f=fixture();
        const policyVersion='CUSTOMER_SERVICE_3_V1';
        expect(await read(f.stripe,{...binding,policyVersion,testMode:false})).toMatchObject({status:'REVIEW_REQUIRED'});
        expect(f.stripe.checkout.sessions.retrieve).not.toHaveBeenCalled();
        expect(await read(f.stripe,{...binding,policyVersion})).toMatchObject({status:'VERIFIED',policyVersion,processingFeePence:170});
    });
    it('leaves historical policy untouched and rejects an unknown future version without fetching', async () => {
        const f = fixture(); expect(await read(f.stripe, { ...binding, policyVersion: null })).toEqual({ status: 'LEGACY_UNCHANGED' });
        expect(await read(f.stripe, { ...binding, policyVersion: 'unknown' })).toEqual({ status: 'REVIEW_REQUIRED', reason: 'POLICY' });
        expect(f.stripe.checkout.sessions.retrieve).not.toHaveBeenCalled();
    });
    it('keeps an asynchronously missing balance transaction pending, with no fee amount', async () => {
        const f = fixture(); f.charge.balance_transaction = null;
        expect(await read(f.stripe, binding)).toEqual({ status: 'PENDING', reason: 'BALANCE_TRANSACTION_PENDING' });
    });
    it.each(['checkout', 'intent'])('recovers from %s read failure without exposing upstream errors or substituting zero', async step => {
        const f = fixture(); const fail = jest.fn(async () => { throw Error('private upstream details'); });
        if (step === 'checkout') f.stripe.checkout.sessions.retrieve = fail; else f.stripe.paymentIntents.retrieve = fail;
        expect(await read(f.stripe, binding)).toEqual({ status: 'PENDING', reason: 'STRIPE_UNAVAILABLE' });
    });
    it('accepts a genuinely confirmed zero only with the reviewed fee source and complete canonical binding', async () => {
        const f = fixture(); Object.assign(f.balance, { fee: 0, net: 10000, fee_details: [], status: 'pending' });
        expect(await read(f.stripe, binding)).toMatchObject({ status: 'VERIFIED', processingFeePence: 0 });
    });
    const cases: Array<[string, (f: ReturnType<typeof fixture>) => void, string]> = [
        ['other customer', f => { f.session.metadata.userId = 'other'; }, 'BINDING'],
        ['other payment', f => { f.session.metadata.paymentId = 'other'; }, 'BINDING'],
        ['other session', f => { f.session.id = 'cs_other'; }, 'BINDING'],
        ['other intent in session', f => { f.session.payment_intent = 'pi_other'; }, 'BINDING'],
        ['unpaid receipt', f => { f.session.payment_status = 'unpaid'; }, 'BINDING'],
        ['other intent', f => { f.intent.id = 'pi_other'; }, 'PAYMENT'],
        ['wrong live mode', f => { f.intent.livemode = true; }, 'PAYMENT'],
        ['partial capture', f => { f.intent.amount_received = 9000; }, 'PAYMENT'],
        ['unexpanded charge', f => { f.intent.latest_charge = 'ch_fixture'; }, 'CHARGE'],
        ['wrong charge link', f => { f.charge.payment_intent = 'pi_other'; }, 'CHARGE'],
        ['uncaptured charge', f => { f.charge.captured = false; }, 'CHARGE'],
        ['different payment method', f => { f.charge.payment_method_details.type = 'sepa_debit'; }, 'CHARGE'],
        ['destination transfer', f => { f.charge.transfer_data = { destination: 'acct_other' }; }, 'CHARGE'],
        ['application fee', f => { f.charge.application_fee_amount = 900; }, 'CHARGE'],
        ['missing balance field', f => { delete f.charge.balance_transaction; }, 'BALANCE_TRANSACTION'],
        ['unexpanded balance', f => { f.charge.balance_transaction = 'txn_fixture'; }, 'BALANCE_TRANSACTION'],
        ['wrong balance source', f => { f.balance.source = 'ch_other'; }, 'BALANCE_TRANSACTION'],
        ['FX conversion', f => { f.balance.exchange_rate = 1.1; }, 'BALANCE_TRANSACTION'],
        ['different currency', f => { f.balance.currency = 'usd'; }, 'BALANCE_TRANSACTION'],
        ['incorrect net', f => { f.balance.net = 10000; }, 'BALANCE_TRANSACTION'],
        ['fractional fee', f => { f.balance.fee = 1.5; }, 'BALANCE_TRANSACTION'],
        ['negative fee', f => { f.balance.fee = -10; }, 'BALANCE_TRANSACTION'],
        ['missing detail', f => { f.balance.fee_details = []; }, 'FEE_BREAKDOWN'],
        ['tax requires review', f => { f.balance.fee_details[0].type = 'tax'; }, 'FEE_BREAKDOWN'],
        ['passthrough requires review', f => { f.balance.fee_details[0].type = 'payment_method_passthrough_fee'; }, 'FEE_BREAKDOWN'],
        ['fee mismatch', f => { f.balance.fee_details[0].amount = 169; }, 'FEE_BREAKDOWN'],
        ['fee currency mismatch', f => { f.balance.fee_details[0].currency = 'usd'; }, 'FEE_BREAKDOWN'],
    ];
    it.each(cases)('requires reconciliation for %s', async (_name, alter, reason) => {
        const f = fixture(); alter(f); expect(await read(f.stripe, binding)).toEqual({ status: 'REVIEW_REQUIRED', reason });
    });
});

describe('fee evidence boundary invariants', () => {
    it.each([{ grossPence: 0 }, { grossPence: 1.5 }, { paymentIntentId: 'wrong' }, { checkoutSessionId: 'wrong' }, { customerId: '' }, { testMode: undefined }])('rejects malformed persisted binding before network calls: %j', async patch => {
        const f = fixture(); expect(await read(f.stripe, { ...binding, ...patch } as any)).toEqual({ status: 'REVIEW_REQUIRED', reason: 'BINDING' });
        expect(f.stripe.checkout.sessions.retrieve).not.toHaveBeenCalled();
    });
    it('accepts expanded original references and multiple reviewed processing lines without rounding', async () => {
        const f = fixture(); f.charge.payment_intent = { id: 'pi_fixture' }; f.balance.source = { id: 'ch_fixture' };
        f.balance.fee_details = [100, 70].map(amount => ({ type: 'stripe_fee', currency: 'gbp', amount, application: null }));
        expect(await read(f.stripe, binding)).toMatchObject({ status: 'VERIFIED', processingFeePence: 170 });
    });
    it('retains the original fee even after a full refund; fee credits require separate evidence', async () => {
        const f = fixture(); f.charge.amount_refunded = 10000; f.charge.refunded = true;
        expect(await read(f.stripe, binding)).toMatchObject({ status: 'VERIFIED', processingFeePence: 170 });
    });
    it('binds the configured environment through receipt, intent and charge', async () => {
        const f = fixture(); f.session.livemode = f.intent.livemode = f.charge.livemode = true;
        expect(await read(f.stripe, { ...binding, testMode: false })).toMatchObject({ status: 'VERIFIED' });
        f.charge.livemode = false;
        expect(await read(f.stripe, { ...binding, testMode: false })).toEqual({ status: 'REVIEW_REQUIRED', reason: 'CHARGE' });
    });
});
