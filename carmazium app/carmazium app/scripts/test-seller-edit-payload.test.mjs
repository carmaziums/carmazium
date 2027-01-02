import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const source = readFileSync(new URL('../src/screens/sell/SellCarFlowScreen.tsx', import.meta.url), 'utf8');
const parse = text => ts.createSourceFile('actual-source.tsx', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function find(tree, predicate) {
  let found;
  const visit = node => { if (!found && predicate(node)) found = node; if (!found) ts.forEachChild(node, visit); };
  visit(tree);
  assert.ok(found, 'the actual declaration must remain present');
  return found;
}
function actualFunction(path, name, context = {}) {
  const tree = parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
  const declaration = find(tree, node => ts.isFunctionDeclaration(node) && node.name?.text === name);
  const output = ts.transpileModule(declaration.getText(tree), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  runInNewContext(output, { exports, ...context });
  return exports[name];
}
const withoutDamageCreateIntent = actualFunction('../src/lib/damageModelContract.ts', 'withoutDamageCreateIntent');
const bindNativeWorkspaceOperations = actualFunction('../src/lib/nativeWorkspaceScope.ts', 'bindNativeWorkspaceOperations');
const screenTree = parse(source);
const unprotected = find(screenTree, node => ts.isVariableStatement(node)
  && node.declarationList.declarations.some(item => ts.isObjectBindingPattern(item.name)
    && item.name.elements.some(element => element.dotDotDotToken && element.name.getText(screenTree) === 'unprotectedPayload')));
const editable = find(screenTree, node => ts.isVariableStatement(node)
  && node.declarationList.declarations.some(item => item.name.getText(screenTree) === 'editablePayload'));
const serializeEdit = payload => JSON.parse(runInNewContext(
  unprotected.getText(screenTree) + '\n' + editable.getText(screenTree) + '\nJSON.stringify(editablePayload)',
  { payload, withoutDamageCreateIntent },
));

test('seller edit and HPI draft PATCH omit protected fields without mutating creation payload', async () => {
  const payload = { price: 500, badgeTier: 'PREMIUM', listingType: 'CLASSIFIED', description: 'updated', damageModelIntent: 'V2_FRESH' };
  const result = serializeEdit(payload);
  assert.deepEqual(result, { price: 500, description: 'updated' });
  assert.equal(payload.badgeTier, 'PREMIUM');
  assert.equal(payload.listingType, 'CLASSIFIED');
  assert.equal(payload.damageModelIntent, 'V2_FRESH');
  for (const id of ['editListingId', 'hpiDraftListingId']) {
    assert.ok(source.includes('`/listings/${' + id + '}`, { method: \'PATCH\', body: JSON.stringify(editablePayload) }'));
  }
  assert.ok(source.includes('body: JSON.stringify(payload)'));
  assert.match(source, /bindNativeWorkspaceOperations\(sellerScope, SELL_WORKSPACE_OPERATIONS\)/);
  assert.match(source, /const SELL_WORKSPACE_OPERATIONS = \{ apiClient,/);
  const calls = []; let current = true;
  const scope = { snapshot: { userId: 'seller-a', workspace: 'dealer:a' }, assertCurrent: () => { if (!current) throw Error('scope changed'); } };
  const bound = bindNativeWorkspaceOperations(scope, { apiClient: async (...args) => { calls.push(args); return { saved: true }; } });
  for (const id of ['edit-listing', 'hpi-draft']) await bound.apiClient(`/listings/${id}`, { method: 'PATCH', body: JSON.stringify(result) });
  assert.equal(calls.length, 2);
  assert.deepEqual(calls.map(([, options]) => JSON.parse(options.body)), [result, result]);
  current = false;
  assert.throws(() => bound.apiClient('/listings/edit-listing', { method: 'PATCH', body: JSON.stringify(result) }), /scope changed/);
  assert.equal(calls.length, 2, 'a stale account/workspace cannot submit the previous form');
});

test('seller edits retain prices, mileage, description, photos and vehicle data', () => {
  const editable = { price: 2750, priceMin: 2150, priceMax: 2750, mileage: 65000, description: 'Updated', images: ['photo1','photo2'], title: 'Vehicle', features: ['Air conditioning'] };
  for (const listingType of ['CLASSIFIED','AUCTION']) {
    for (const badgeTier of ['FREE','BASIC','STANDARD','PREMIUM']) {
      const payload = { ...editable, listingType, badgeTier, damageModelIntent: 'LEGACY' };
      assert.deepEqual(serializeEdit(payload), editable);
      assert.deepEqual(payload, { ...editable, listingType, badgeTier, damageModelIntent: 'LEGACY' });
    }
  }
});

test('web import selects package locally and uses dedicated checkout with the captured account and workspace', async () => {
  const modal = readFileSync(new URL('../../../src/components/features/ImportListingModal.tsx', import.meta.url), 'utf8');
  assert.ok(!modal.includes('updateListing(importedListingId'));
  const tree = parse(modal);
  const activate = find(tree, node => ts.isVariableDeclaration(node) && node.name.getText(tree) === 'handleActivate');
  const handler = ts.transpileModule('const activate = ' + activate.initializer.getText(tree) + '; activate;', {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText;
  // Execute the actual handler and wrapper: the scope remains transport metadata,
  // while the checkout body contains only the chosen listing and paid package.
  const calls = []; const session = { ownerId: 'seller-a', workspace: 'dealer:a' }; let current = true;
  const isCurrent = () => current;
  const browser = { location: { href: '' } };
  const checkout = actualFunction('../../../src/lib/listingApi.ts', 'createListingCheckout', {
    apiClient: async (...args) => { calls.push(args); return { data: { url: 'https://checkout.example.test/session' } }; },
  });
  const run = runInNewContext(handler, { importedListingId: 'imported-row', selectedTier: 'STANDARD', session, isCurrent,
    createListingCheckout: checkout, setCheckoutLoading: () => {}, setError: () => {}, window: browser });
  await run();
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], '/payments/listing-checkout');
  assert.equal(calls[0][1].method, 'POST');
  assert.deepEqual(JSON.parse(calls[0][1].body), { listingId: 'imported-row', badgeTier: 'STANDARD' });
  assert.equal(calls[0][2].ownerId, session.ownerId);
  assert.equal(calls[0][2].workspace, session.workspace);
  assert.equal(calls[0][2].isCurrent, isCurrent);
  assert.equal(browser.location.href, 'https://checkout.example.test/session');
  current = false;
  await run();
  assert.equal(calls.length, 1, 'the previous import session cannot start another checkout');
});
