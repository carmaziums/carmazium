import assert from 'node:assert/strict';

export function reconcileSandboxBatch(batch,rows,receipt,payout) {
    assert.equal(batch.livemode,false);
    assert.equal(batch.currency,'gbp');
    assert.equal(batch.automatic,true);
    assert.equal(batch.reconciliation_status,'completed');
    assert.equal(batch.status,'paid');
    assert.equal(rows.has_more,false);
    assert.equal(receipt.balance_transaction.net,8830);
    assert.equal(payout.balance_transaction.net,-8830);
    const ledger = new Map();
    for (const row of rows.data) {
        assert.equal(row.currency,'gbp');
        assert.equal(row.status,'available');
        assert.ok(row.id && !ledger.has(row.id) && Number.isSafeInteger(row.net));
        ledger.set(row.id,row);
    }
    for (const entry of [receipt,payout]) {
        const row = ledger.get(entry.balance_transaction.id);
        assert.equal(row?.source,entry.id);
        assert.equal(row.net,entry.balance_transaction.net);
    }
    assert.equal(rows.data.reduce((total,row)=>total+row.net,0),batch.amount);
    assert.equal(batch.amount,4405);
    return { id:batch.id, status:batch.status, netPence:batch.amount,
        entries:ledger.size, bookingCreditPence:receipt.balance_transaction.net,
        manualPayoutDebitPence:payout.balance_transaction.net,
        netAdditionalBookingPence:receipt.balance_transaction.net+payout.balance_transaction.net };
}
