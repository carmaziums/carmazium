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

test('seller edits retain prices, mileage, description, photos and vehicle data', () => {
  const line = source.match(/const \{ badgeTier: _badgeTier, listingType: _listingType, \.\.\.editablePayload \} = payload;/)?.[0];
  const editable = { price: 2750, priceMin: 2150, priceMax: 2750, mileage: 65000, description: 'Updated', images: ['photo1','photo2'], title: 'Vehicle', features: ['Air conditioning'] };
  for (const listingType of ['CLASSIFIED','AUCTION']) {
    for (const badgeTier of ['FREE','BASIC','STANDARD','PREMIUM']) {
      const payload = { ...editable, listingType, badgeTier };
      const result = runInNewContext(line + ' JSON.stringify(editablePayload)', { payload });
      assert.deepEqual(JSON.parse(result), editable);
    }
  }
});

test('web import selects package locally and uses dedicated checkout', () => {
  const modal = readFileSync(new URL('../../../src/components/features/ImportListingModal.tsx', import.meta.url), 'utf8');
  assert.ok(!modal.includes('updateListing(importedListingId'));
  assert.ok(modal.includes('createListingCheckout(importedListingId, selectedTier)'));
});
