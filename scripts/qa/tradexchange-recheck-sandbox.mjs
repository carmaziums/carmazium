/** Read-only replay of the 5 December sandbox fixtures. Never create or retry a payment here. */
import { reconcileSandboxBatch } from './tradexchange-sandbox-batch.mjs';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../backend/package.json', import.meta.url));
require('ts-node').register({ project: require.resolve('./tsconfig.json'), transpileOnly: true });
const Stripe = require('stripe');
const { reviewAdjustments, reviewTransferPosition } = require('./src/payments/service-adjustment-review.ts');
const { readServiceProcessingFeeEvidence } = require('./src/payments/service-processing-fee-evidence.ts');
const { PROVIDER_PROCESSING_POLICY } = require('./src/services/marketplace-provider-fees.ts');
const destination = 'acct_1UiMeIGUkXaDdHT0';
const jobId = 'cm-pulse-synthetic-20261205-01';
const paymentId = jobId + '-payment';
const movement = x => ({ amount:x.amount, fee:x.fee, net:x.net, status:x.status,
    availableOn:new Date(x.available_on * 1000).toISOString(), type:x.type, category:x.reporting_category });

export async function inspectSandbox(key) {
    if (!key?.startsWith('sk_test_')) throw Error('A sandbox credential is required');
    const stripe = new Stripe(key, { apiVersion:'2026-02-25.clover' });
    assert.equal((await stripe.accounts.retrieve()).id, 'acct_1RbThB2ffgrHICc5');
    assert.equal((await stripe.balance.retrieve()).livemode, false);
    const report = { checkedAt:new Date().toISOString(), mode:'sandbox', currency:'gbp', unit:'pence', cases:[] };
    for (const id of ['ch_3UjPCq2ffgrHICc50Tp3JmU2','pi_3UjPEB2ffgrHICc50ELZ5ALr','pi_3UjPED2ffgrHICc50OKH57mC']) {
        const charge = await stripe.charges.retrieve(id.startsWith('ch_') ? id : (await stripe.paymentIntents.retrieve(id)).latest_charge,
            { expand:['balance_transaction'] });
        assert.equal(charge.livemode,false);
        assert.equal(charge.metadata.purpose,'sandbox-only');
        const original = { chargeId:charge.id, paymentIntentId:charge.payment_intent, grossPence:charge.amount,
            processingFeePence:charge.balance_transaction.fee, testMode:true };
        const refunds = await stripe.refunds.list({ charge:charge.id, expand:['data.balance_transaction'] });
        const disputes = await stripe.disputes.list({ charge:charge.id });
        const review = reviewAdjustments(original, charge, refunds, disputes);
        const row = { id, original:movement(charge.balance_transaction), review,
            refunds:refunds.data.map(r=>({status:r.status,movement:movement(r.balance_transaction)})),
            disputes:disputes.data.map(d=>({status:d.status,movements:d.balance_transactions.map(movement)})) };
        if (id.startsWith('ch_')) {
            const sessions = await stripe.checkout.sessions.list({ payment_intent:charge.payment_intent });
            assert.equal(sessions.data.length,1);
            const fee = await readServiceProcessingFeeEvidence(stripe,{ ...original, paymentId, jobId,
                customerId:jobId+'-customer', checkoutSessionId:sessions.data[0].id, policyVersion:PROVIDER_PROCESSING_POLICY,
                approvedFeeSource:'STANDARD_CARD_BALANCE_TRANSACTION' });
            assert.equal(fee.status,'VERIFIED');
            assert.equal(fee.chargeId,charge.id);
            row.checkoutFeeEvidence = fee.status;
            const transfers = await stripe.transfers.list({transfer_group:'service-job-'+jobId});
            assert.equal(transfers.data.length,1);
            const transfer = transfers.data[0];
            assert.equal(transfer.id,'tr_3UjPCq2ffgrHICc50tYG6MQb');
            assert.equal(transfer.destination,destination);
            assert.equal(transfer.source_transaction,charge.id);
            row.transferred = transfer.amount;
            row.reversed = transfer.amount_reversed;
            if (review.status === 'ALLOCATION_ONLY') row.position = reviewTransferPosition({
                jobId,paymentId,chargeId:charge.id,grossPence:charge.amount,testMode:true,destination,
                released:true,transferIds:[transfer.id],reversalId:null
            },transfers,review.supplierNetBeforeTransfersPence);
        }
        report.cases.push(row);
    }
    const transfer = await stripe.transfers.retrieve('tr_3UjPGV2ffgrHICc50n2AKSRD');
    assert.equal(transfer.destination,destination);
    assert.equal(transfer.source_transaction,'ch_3UjPGV2ffgrHICc50eZ6tdCU');
    const source = await stripe.charges.retrieve(transfer.source_transaction,{expand:['balance_transaction']});
    const opts = {stripeAccount:destination};
    const receipt = await stripe.charges.retrieve(transfer.destination_payment,{expand:['balance_transaction']},opts);
    const payout = await stripe.payouts.retrieve('po_1UjPHZGUkXaDdHT06CJxoogq',{expand:['balance_transaction']},opts);
    assert.equal(payout.metadata.transfer,transfer.id);
    assert([source,transfer,receipt,payout].every(x=>x.livemode===false && x.currency==='gbp'));
    assert.equal(receipt.amount,transfer.amount);
    assert.equal(payout.amount,transfer.amount);
    // Equal amounts and metadata do not prove a booking's inclusion in a payout.
    // This manual payout is also a debit in the next automatic batch.
    assert.equal(payout.automatic,false);
    assert.equal(payout.status,'paid');
    assert.equal(receipt.id,transfer.destination_payment);
    assert.equal(receipt.status,'succeeded');
    assert.equal(receipt.balance_transaction.net,transfer.amount);
    assert.equal(payout.balance_transaction.net,-transfer.amount);
    const batch = await stripe.payouts.retrieve('po_1UjTBnGUkXaDdHT0DsVuF0tX',{},opts);
    const rows = await stripe.balanceTransactions.list({payout:batch.id,limit:100},opts);
    report.automaticBatch = reconcileSandboxBatch(batch,rows,receipt,payout);
    report.standardPayout = { id:payout.id,status:payout.status,amount:payout.amount,method:payout.method,
        original:movement(source.balance_transaction),supplierReceipt:movement(receipt.balance_transaction),
        payoutMovement:movement(payout.balance_transaction) };
    return report;
}

if (process.argv[1] && require('node:url').pathToFileURL(process.argv[1]).href === import.meta.url) {
    try { console.log(JSON.stringify(await inspectSandbox(process.env.TRADE_STRIPE_TEST_KEY),null,2)); }
    catch (error) { console.error('Sandbox replay failed',error.name,error.code || 'verification'); process.exitCode=1; }
}
