import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
const source = readFileSync(new URL('../src/screens/sell/SellCarFlowScreen.tsx', import.meta.url), 'utf8');
test('seller edit and HPI draft PATCH omit protected fields without mutating creation payload', () => {
  const line = source.match(/const \{ badgeTier: _badgeTier, listingType: _listingType, \.\.\.editablePayload \} = payload;/)?.[0];
  assert.ok(line);
  const payload = { price: 500, badgeTier: 'PREMIUM', listingType: 'CLASSIFIED', description: 'updated' };
  const result = runInNewContext(line + ' JSON.stringify(editablePayload)', { payload });
  assert.deepEqual(JSON.parse(result), { price: 500, description: 'updated' });
  assert.equal(payload.badgeTier, 'PREMIUM');
  assert.equal(payload.listingType, 'CLASSIFIED');
  for (const id of ['editListingId', 'hpiDraftListingId']) {
    assert.ok(source.includes('`/listings/${' + id + '}`, { method: \'PATCH\', body: JSON.stringify(editablePayload) }'));
  }
  assert.ok(source.includes('body: JSON.stringify(payload)'));
});