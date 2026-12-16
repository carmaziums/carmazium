/** Read-only verification of the authorised Pulse Cars sandbox exercise.
 * The original hosted session identifier stays in the operator's private journal.
 * No payments, transfers, refunds or account changes can be created here.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createRequire} from 'node:module';
const require=createRequire(new URL('../../backend/package.json',import.meta.url));
require('ts-node').register({project:require.resolve('./tsconfig.json'),transpileOnly:true});
const Stripe=require('stripe');
const {customerChargeSplit,customerChargeCheckoutItems,customerChargeRefund} =
    require('./src/services/marketplace-customer-charge.ts');
const run='cm-pulse-proportional-20261205-01';
const chargeId='ch_3UjSWn2ffgrHICc50tADczwt',transferId='tr_3UjSWn2ffgrHICc50cjhqFRX';
const price={...customerChargeSplit(10000),currency:'GBP'};

export async function exercise(key,journal) {
    assert(/^sk_test_/.test(key));
    const stripe=new Stripe(key,{maxNetworkRetries:1});
    assert.equal((await stripe.accounts.retrieve()).id,'acct_1RbThB2ffgrHICc5');
    assert.equal((await stripe.balance.retrieve()).livemode,false);
    const saved=JSON.parse(fs.readFileSync(journal,'utf8'));
    assert(saved.run===run && saved.session.startsWith('cs_test_'));
    const session=await stripe.checkout.sessions.retrieve(saved.session,{expand:['payment_intent.latest_charge.balance_transaction']});
    const bound=x=>x.metadata.exercise===run && x.metadata.policy===price.customerChargePolicy;
    assert(!session.livemode && bound(session) && session.currency==='gbp' && session.amount_total===10300 && session.payment_status==='paid');
    const items=await stripe.checkout.sessions.listLineItems(saved.session);
    assert(!items.has_more);
    assert.deepEqual(items.data.map(x=>[x.description,x.amount_total]),
        customerChargeCheckoutItems(price).map(x=>[x.price_data.product_data.name,x.price_data.unit_amount]));
    const pi=session.payment_intent,charge=pi.latest_charge;
    assert(!pi.livemode && pi.status==='succeeded' && bound(pi) && pi.amount_received===10300);
    assert(charge.id===chargeId && !charge.livemode && charge.paid && !charge.disputed && charge.amount_captured===10300 &&
        charge.currency==='gbp' && charge.refunded && charge.amount_refunded===10300);
    const fee=charge.balance_transaction;
    assert(fee.source===charge.id && fee.currency==='gbp' && fee.amount===10300 && fee.net===10300-fee.fee);
    const transfers=await stripe.transfers.list({transfer_group:run,limit:10});
    assert(!transfers.has_more && transfers.data.length===1);
    const transfer=transfers.data[0];
    assert(transfer.id===transferId && !transfer.livemode && transfer.destination==='acct_1UiMeIGUkXaDdHT0' &&
        transfer.source_transaction===charge.id && transfer.amount===9100 && bound(transfer) &&
        transfer.currency==='gbp' && transfer.reversed && transfer.amount_reversed===9100);
    const plans=[customerChargeRefund(price,0,4000),customerChargeRefund(price,4000,6000)];
    const refunds=await stripe.refunds.list({charge:charge.id,limit:10});
    const reversals=await stripe.transfers.listReversals(transfer.id,{limit:10});
    for(const list of [refunds,reversals]){
        assert(!list.has_more && list.data.length===2);
        assert.deepEqual(list.data.map(x=>x.metadata.step).sort(),['0','1']);
        assert(list.data.every(x=>bound(x) && x.currency==='gbp'));
    }
    const {reviewCustomerChargePosition}=require('./src/payments/customer-charge-review.ts');
    const rows=[];
    for(const [i,p] of plans.entries()){
        const refund=refunds.data.find(x=>x.metadata.step===String(i));
        const reversal=reversals.data.find(x=>x.metadata.step===String(i));
        assert(refund.charge===charge.id && refund.amount===p.customerRefundPence && refund.status==='succeeded');
        assert(reversal.transfer===transfer.id && reversal.amount===p.supplierReductionPence);
        const movement=await stripe.balanceTransactions.retrieve(refund.balance_transaction);
        assert(movement.source===refund.id && movement.amount===-refund.amount && movement.currency==='gbp' &&
            movement.status==='available' && movement.fee<=0 && movement.net===movement.amount-movement.fee);
        rows.push({id:refund.id,status:refund.status,movementStatus:movement.status,servicePence:p.serviceRefundPence,customerPence:refund.amount,processingCreditPence:-movement.fee});
        console.log(JSON.stringify(p));
    }
    const result=reviewCustomerChargePosition(price,{chargedPence:charge.amount,refundedPence:charge.amount_refunded,
        processingPence:fee.fee,transferredPence:transfer.amount,reversedPence:transfer.amount_reversed,
        disputed:charge.disputed,refunds:rows});
    assert.equal(result.status,'RECONCILED');
    console.log(JSON.stringify(result));
}
