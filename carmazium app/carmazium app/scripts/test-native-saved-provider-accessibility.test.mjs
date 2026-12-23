import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const exports = {};
const source = readFileSync(new URL('../src/components/marketplace/NativeSavedProviders.tsx', import.meta.url), 'utf8');
const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true, target: ts.ScriptTarget.ES2022 } }).outputText;
const modules = { react: React, 'react-native': { Text: 'Text', View: 'View' }, '../../lib/tradeMarketplace': { isSavedProviderId: () => true }, './MarketplaceFields': { MarketButton: props => React.createElement('Button', props), MarketError: () => null, marketStyles: {} } };
runInNewContext(code, { exports, React, Map, require: name => { assert.ok(Object.hasOwn(modules, name), name); return modules[name]; } });
const provider = { businessId: 'synthetic-business', businessName: 'Example provider' };
const controller = (overrides = {}) => ({ actorId: 'synthetic-actor', ready: true, loading: false, authLoading: false, ids: new Set(), pending: new Set(), uncertain: new Set(), setSaved() { throw Error('No mutation permitted in accessibility fixture'); }, refresh() {}, ...overrides });
async function render(t, Component, props) {
 let renderer;
 await act(async () => { renderer = create(React.createElement(Component, props)); });
 t.after(async () => act(async () => renderer.unmount()));
 return renderer;
}
for (const selected of [false, true]) {
 for (const status of ['pending', 'uncertain']) {
  test('native save accessibility reflects ' + status + ' for ' + (selected ? 'saved' : 'unsaved') + ' provider', async t => {
   const saved = controller({ ids: new Set(selected ? [provider.businessId] : []), [status]: new Set([provider.businessId]) });
   const tree = await render(t, exports.NativeProviderSave, { provider, saved, onSignIn() {} });
   const button = tree.root.findByType('Button');
   assert.equal(button.props.disabled, true);
   assert.equal(button.props.accessibilityLabel, status === 'pending' ? 'Updating saved state for Example provider' : 'Refresh to confirm saved state for Example provider');
  });
 }
}
for (const status of ['pending', 'uncertain']) {
 test('native saved manager accessibility reflects ' + status, async t => {
  const saved = controller({ ids: new Set([provider.businessId]), [status]: new Set([provider.businessId]) });
  const tree = await render(t, exports.NativeSavedManager, { saved, visibleProviders: [provider] });
  await act(async () => tree.root.findByType('Button').props.onPress());
  const button = tree.root.findAllByType('Button')[1];
  assert.equal(button.props.disabled, true);
  assert.equal(button.props.accessibilityLabel, status === 'pending' ? 'Removing Example provider' : 'Refresh to confirm saved state for Example provider');
 });
}
for (const selected of [false,true]) {
 test('ordinary saved provider accessible label remains actionable', async t => {
  const saved = controller({ ids: new Set(selected ? [provider.businessId] : []) });
  const tree = await render(t, exports.NativeProviderSave, { provider, saved, onSignIn() {} });
  const button = tree.root.findByType('Button');
  assert.equal(button.props.disabled, false);
  assert.equal(button.props.accessibilityLabel, selected ? 'Remove Example provider from saved providers' : 'Save Example provider for your account');
 });
}
