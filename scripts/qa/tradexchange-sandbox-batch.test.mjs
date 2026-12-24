import assert from 'node:assert/strict';
import test from 'node:test';
import { reconcileSandboxBatch } from './tradexchange-sandbox-batch.mjs';

function fixture() {
    const data = [8830,-8830,4405,9100,-3640,-5460,4550,-4550].map((net,i)=>({
        object:'balance_transaction',id:'txn_'+i,source:i===0?'py_credit':i===1?'po_manual':'source_'+i,
        currency:'gbp',status:'available',amount:net,fee:0,net,
        type:i===1?'payout':net<0?'payment_refund':'payment',
    }));
    const receipt = {object:'charge',id:'py_credit',livemode:false,currency:'gbp',status:'succeeded',amount:8830,balance_transaction:{...data[0]}};
    const payout = {object:'payout',id:'po_manual',livemode:false,currency:'gbp',automatic:false,status:'paid',amount:8830,balance_transaction:{...data[1]}};
    const batch = {object:'payout',id:'po_auto',livemode:false,currency:'gbp',automatic:true,
        reconciliation_status:'completed',status:'paid',amount:4405};
    return [batch,{object:'list',data,has_more:false},receipt,payout];
}

test('the manual debit offsets the same credit in the later automatic batch',()=>{
    const report = reconcileSandboxBatch(...fixture());
    assert.equal(report.entries,8);
    assert.equal(report.netPence,4405);
    assert.equal(report.creditTotalPence,26885);
    assert.equal(report.otherDebitTotalPence,-13650);
    assert.equal(report.netAdditionalBookingPence,0);
});

test('legitimate fee and fee credit satisfy amount less fee equals net',()=>{
    const args=fixture();
    Object.assign(args[1].data[2],{amount:4500,fee:95});
    Object.assign(args[1].data[4],{amount:-3700,fee:-60});
    assert.equal(reconcileSandboxBatch(...args).netPence,4405);
});

test('accepts a matching expanded source reference, without allocating unrelated credits',()=>{
    const args=fixture();
    args[1].data[0].source={id:'py_credit'};
    args[2].balance_transaction.source={id:'py_credit'};
    assert.equal(reconcileSandboxBatch(...args).netAdditionalBookingPence,0);
});

for (const [name,change] of Object.entries({
    'wrong source': ([,rows])=>{rows.data[1].source='other';},
    'duplicate transaction': ([,rows])=>{rows.data[3].id=rows.data[0].id;},
    'incomplete history': ([,rows])=>{rows.has_more=true;},
    'wrong net': ([,rows])=>{rows.data[3].net++;},
    'live mode': ([batch])=>{batch.livemode=true;},
    'unsettled': ([batch])=>{batch.reconciliation_status='in_progress';},
    'missing offset pair': ([,rows])=>{rows.data.splice(0,2);},
    'malformed list envelope': ([,rows])=>{rows.object='invalid';},
    'unknown movement object': ([,rows])=>{rows.data[3].object='charge';},
    'missing fee evidence': ([,rows])=>{delete rows.data[3].fee;},
    'unrelated compensated fee error': ([,rows])=>{rows.data[3].fee=100;rows.data[4].fee=-100;},
    'fractional pennies': ([,rows])=>{rows.data[3].amount+=0.5;rows.data[3].net+=0.5;},
    'unsafe integers': ([,rows])=>{rows.data[3].amount=Number.MAX_SAFE_INTEGER+1;rows.data[3].net=rows.data[3].amount;},
    'incorrect credit and debit totals with the same batch net': ([,rows])=>{rows.data[3].net+=50;rows.data[3].amount+=50;rows.data[4].net-=50;rows.data[4].amount-=50;},
    'duplicate bound source with distinct transaction': ([,rows])=>{rows.data[3].source='py_credit';},
    'wrong expanded movement amount or fee despite matching net': ([,,receipt])=>{receipt.balance_transaction.amount+=10;receipt.balance_transaction.fee+=10;},
    'wrong expanded movement source': ([,,receipt])=>{receipt.balance_transaction.source='py_other';},
    'wrong debit movement type': ([,rows,,payout])=>{rows.data[1].type='refund';payout.balance_transaction.type='refund';},
    'manual payout is actually automatic': ([,,,payout])=>{payout.automatic=true;},
    'manual payout is not paid': ([,,,payout])=>{payout.status='failed';},
    'manual payout is live': ([,,,payout])=>{payout.livemode=true;},
    'receipt is live': ([,,receipt])=>{receipt.livemode=true;},
    'receipt is pending': ([,,receipt])=>{receipt.status='pending';},
    'same manual and automatic payout reference': ([batch,,,payout])=>{payout.id=batch.id;},
    'wrong transfer receipt currency': ([,,receipt])=>{receipt.currency='usd';},
    'wrong unrelated movement currency': ([,rows])=>{rows.data[5].currency='usd';},
    'unavailable unrelated movement': ([,rows])=>{rows.data[5].status='pending';},
})) test('rejects '+name,()=>{
    const args=fixture();
    change(args);
    assert.throws(()=>reconcileSandboxBatch(...args),assert.AssertionError);
});
