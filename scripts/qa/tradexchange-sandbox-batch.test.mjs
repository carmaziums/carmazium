import assert from 'node:assert/strict';
import test from 'node:test';
import { reconcileSandboxBatch } from './tradexchange-sandbox-batch.mjs';

function fixture() {
    const data = [8830,-8830,4405,9100,-3640,-5460,4550,-4550].map((net,i)=>({
        id:'txn_'+i,source:'source_'+i,currency:'gbp',status:'available',net,
    }));
    const entry = i=>({id:data[i].source,balance_transaction:{...data[i]}});
    const batch = {id:'po_auto',livemode:false,currency:'gbp',automatic:true,
        reconciliation_status:'completed',status:'paid',amount:4405};
    return [batch,{data,has_more:false},entry(0),entry(1)];
}

test('the manual debit offsets the same credit in the later automatic batch',()=>{
    const report = reconcileSandboxBatch(...fixture());
    assert.equal(report.entries,8);
    assert.equal(report.netPence,4405);
    assert.equal(report.netAdditionalBookingPence,0);
});

for (const [name,change] of Object.entries({
    'wrong source': ([,rows])=>{rows.data[1].source='other';},
    'duplicate transaction': ([,rows])=>{rows.data[3].id=rows.data[0].id;},
    'incomplete history': ([,rows])=>{rows.has_more=true;},
    'wrong net': ([,rows])=>{rows.data[3].net++;},
    'live mode': ([batch])=>{batch.livemode=true;},
    'unsettled': ([batch])=>{batch.reconciliation_status='in_progress';},
    'missing offset pair': ([,rows])=>{rows.data.splice(0,2);},
})) test('rejects '+name,()=>{
    const args=fixture();
    change(args);
    assert.throws(()=>reconcileSandboxBatch(...args),assert.AssertionError);
});
