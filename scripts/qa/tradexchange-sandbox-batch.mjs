import assert from 'node:assert/strict';

// This is a read-only verifier of the recorded 5 December sandbox case,
// not a general-purpose allocation engine or evidence of actual bank receipt.
const reference = value => typeof value === 'string' ? value : value?.id;
function validateMovement(row) {
    assert.equal(row?.object,'balance_transaction');
    assert.match(row.id,/^txn_[A-Za-z0-9]+$/);
    assert.equal(row.currency,'gbp');
    assert.equal(row.status,'available');
    for (const field of ['amount','fee','net']) assert.ok(Number.isSafeInteger(row[field]),'Invalid integer '+field);
    assert.equal(BigInt(row.amount)-BigInt(row.fee),BigInt(row.net),'Amount less fee must equal net');
}
function assertBoundMovement(ledger, entry, allowedTypes) {
    const expected = entry.balance_transaction;
    validateMovement(expected);
    const actual = ledger.get(expected.id);
    assert.ok(actual,'Missing bound transaction');
    for (const field of ['amount','fee','net','currency','status','type']) assert.equal(actual[field],expected[field]);
    assert.ok(allowedTypes.includes(actual.type));
    assert.equal(reference(actual.source),entry.id);
    assert.equal(reference(expected.source),entry.id);
    assert.equal([...ledger.values()].filter(row=>reference(row.source)===entry.id).length,1,'Ambiguous bound source');
    return actual;
}

export function reconcileSandboxBatch(batch,rows,receipt,payout) {
    assert.equal(batch.object,'payout');
    assert.match(batch.id,/^po_[A-Za-z0-9]+$/);
    assert.equal(batch.livemode,false);
    assert.equal(batch.currency,'gbp');
    assert.equal(batch.automatic,true);
    assert.equal(batch.reconciliation_status,'completed');
    assert.equal(batch.status,'paid');
    assert.equal(batch.amount,4405);
    assert.equal(rows.object,'list');
    assert.equal(rows.has_more,false);
    assert.ok(Array.isArray(rows.data) && rows.data.length===8);
    assert.equal(receipt.object,'charge');
    assert.equal(receipt.livemode,false);
    assert.equal(receipt.currency,'gbp');
    assert.equal(receipt.status,'succeeded');
    assert.match(receipt.id,/^(py|ch)_[A-Za-z0-9]+$/);
    assert.equal(receipt.amount,8830);
    assert.equal(payout.object,'payout');
    assert.equal(payout.livemode,false);
    assert.equal(payout.currency,'gbp');
    assert.equal(payout.automatic,false);
    assert.equal(payout.status,'paid');
    assert.match(payout.id,/^po_[A-Za-z0-9]+$/);
    assert.notEqual(payout.id,batch.id);
    assert.equal(payout.amount,8830);
    const ledger = new Map();
    for (const row of rows.data) {
        validateMovement(row);
        assert.ok(!ledger.has(row.id),'Duplicate transaction');
        ledger.set(row.id,row);
    }
    const credit = assertBoundMovement(ledger,receipt,['payment','charge']);
    const debit = assertBoundMovement(ledger,payout,['payout']);
    assert.notEqual(credit.id,debit.id);
    assert.equal(credit.net,8830);
    assert.equal(debit.net,-8830);
    assert.equal(credit.amount,8830);
    assert.equal(debit.amount,-8830);

    // Exact integer arithmetic prevents compensated arithmetic errors or unsafe
    // intermediate sums. Negative fees are permitted only if amount-fee=net.
    const credits = rows.data.filter(row=>row.net>0);
    const otherDebits = rows.data.filter(row=>row.net<0 && row.id!==debit.id);
    const sum = entries=>entries.reduce((total,row)=>total+BigInt(row.net),0n);
    assert.equal(credits.length,4);
    assert.equal(otherDebits.length,3);
    assert.equal(sum(credits),26885n);
    assert.equal(sum(otherDebits),-13650n);
    assert.equal(sum(rows.data),BigInt(batch.amount));
    return { id:batch.id, status:batch.status, netPence:batch.amount,
        entries:ledger.size, bookingCreditPence:credit.net,
        manualPayoutDebitPence:debit.net,
        creditTotalPence:Number(sum(credits)), otherDebitTotalPence:Number(sum(otherDebits)),
        netAdditionalBookingPence:credit.net+debit.net };
}
