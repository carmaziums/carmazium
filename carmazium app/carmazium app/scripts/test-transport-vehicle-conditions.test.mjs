import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.window = { addEventListener() {}, removeEventListener() {}, location: { origin: 'https://example.invalid', pathname: '/provider' } };
globalThis.document = { addEventListener() {}, removeEventListener() {} };
const app = path.resolve(import.meta.dirname, '..'), repo = path.resolve(app, '../..');
const copy = value => JSON.parse(JSON.stringify(value));
const condition = (...supported) => ({ version: 1, supported });
const config = (extra = {}) => ({ schemaVersion: 1, title: 'Vehicle delivery', description: 'Retain description', vehicleTypes: ['CAR'],
 collectionCoverage: { kind: 'UK_NATIONWIDE' }, destinationCoverage: { kind: 'UK_NATIONWIDE' }, inspectionPackages: [],
 pricing: { version: 'price-1', model: { kind: 'FIXED', pricePence: 5000 }, billableLegs: ['COLLECTION_TO_DESTINATION'], basePence: 0, minimumPence: 0, discountTiming: 'BEFORE_MINIMUM', charges: [], discounts: [], tax: { mode: 'NONE' } },
 availability: { timeZone: 'Europe/London', weekly: [{ day: 1, startMinute: 540, endMinute: 1020, capacity: 1 }], unavailableDates: [], bookingMode: 'PROVIDER_CONFIRMED' }, ...extra });
function fixture(options = {}) {
 const state = { auth: { user: { id: 'owner' } }, scope: { userId: 'owner', selected: 'dealer:business', version: 1 }, focused: true,
 profile: { id: 'owner', role: 'DEALER', dealerProfile: { id: 'business', userId: 'owner' }, contractorProfile: { id: 'provider', userId: 'owner' } },
 capabilities: [{ id: 'cap', contractorId: 'provider', serviceType: 'DELIVERY', status: 'APPROVED' }, { id: 'inspection-cap', contractorId: 'provider', serviceType: 'INSPECTION', status: 'APPROVED' }],
 rows: ['delivery', 'collection', 'recovery'].map(category => ({ id: category + '-1', capabilityId: 'cap', category, revision: 1, configuration: config() })), calls: [], ...options };
 async function apiClient(url, request = {}) {
  state.calls.push({ url, request });
  if (!request.method) return { data: copy(state.rows) };
  if (state.write) return state.write(url, request);
  const body = JSON.parse(request.body);
  assert.ok(url.endsWith('/transport-settings'));
  const saved = ['delivery', 'collection', 'recovery'].map(category => ({ id: category + '-2', capabilityId: 'cap', category, revision: body.expectedRevisions[category] + 1,
   configuration: { ...copy(body.settings.defaults), ...copy(body.settings.overrides[category] ?? {}), ...(category === 'delivery' ? { transportSettings: copy(body.settings) } : {}) } }));
  state.rows = [...saved, ...state.rows.filter(row => row.category === 'inspection')];
  return { data: copy(saved) };
 }
 const cache = new Map();
 function load(filename) {
  filename = path.resolve(filename);
  if (cache.has(filename)) return cache.get(filename);
  const exports = {}; cache.set(filename, exports);
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText;
  function require(name) {
   if (name === 'react') return React;
   if (name === 'next/link') return { __esModule: true, default: props => React.createElement('a', props) };
   if (name === 'react-native') return { View: 'View', Text: 'Text', TouchableOpacity: 'Press', ScrollView: 'ScrollView', ActivityIndicator: 'Loading', Alert: { alert() {} } };
   if (name === '@react-navigation/native') return { useFocusEffect: callback => React.useEffect(() => state.focused ? callback() : undefined, [callback, state.focused]), useIsFocused: () => state.focused };
   if (name.endsWith('/apiClient')) return { apiClient };
   if (name.endsWith('/servicesApi')) return { getPartnerProfile: async () => copy(state.profile), getMyCapabilities: async () => ({ profile: { id: 'provider' }, capabilities: copy(state.capabilities) }) };
   if (name.endsWith('/tradeWorkspaceAdapter')) return { getWorkspaceSnapshot: () => state.scope };
   if (name.endsWith('/useNativeWorkspace')) return { useNativeWorkspace: () => state.scope };
   if (name.endsWith('/authStore')) return { useAuthStore: select => select(state.auth) };
   if (name.endsWith('/WebsiteTopBar')) return { WebsiteTopBar: () => null };
   if (name.endsWith('/MarketplaceFields')) return { marketStyles: { body: {}, card: {}, page: {}, content: {}, title: {} }, MarketButton: props => React.createElement('Button', props), MarketChoice: props => React.createElement('Choice', props) };
   if (name.endsWith('/NativePriceRuleEditor')) return { NativePriceRuleEditor: () => null };
   if (name.endsWith('/PriceRuleEditor')) return { PriceRuleEditor: () => null };
   if (name.endsWith('/ServiceEarningsPreview')) return { ServiceEarningsPreview: () => null };
   if (name.endsWith('/ServiceAvailabilityEditor')) return { ServiceAvailabilityEditor: () => null };
   if (name.endsWith('/ui/Button')) return { Button: props => React.createElement('button', props) };
   let resolved = name.startsWith('@/') ? path.join(repo, 'src', name.slice(2)) : name.startsWith('.') ? path.resolve(path.dirname(filename), name) : null;
   if (!resolved) throw Error('Unexpected dependency: ' + name);
   resolved += fs.existsSync(resolved + '.ts') ? '.ts' : '.tsx'; return load(resolved);
  }
  new Function('exports', 'require', 'process', 'React', code)(exports, require, { env: { EXPO_PUBLIC_TRADEXCHANGE_PROVIDER_DRAFTS_ENABLED: 'true' } }, React);
  return exports;
 }
 const native = name => load(path.join(app, 'src', name));
 const web = name => load(path.join(repo, 'src', name));
 const navigation = { addListener: () => () => {}, goBack() {}, dispatch() {} };
 return { state, native, web, async mountNative() {
  const Screen = native('screens/main/ProviderPricingScreen.tsx').ProviderPricingScreen; let tree;
  await act(async () => { tree = create(React.createElement(Screen, { navigation })); });
  return { tree, update: async () => act(async () => tree.update(React.createElement(Screen, { navigation }))), close: async () => act(async () => tree.unmount()) };
 }, async mountWeb() {
  const Manager = web('components/tradexchange/marketplace/ProviderServiceManager.tsx').ProviderServiceManager; let tree;
  await act(async () => { tree = create(React.createElement(Manager, { capabilities: state.capabilities })); });
  return { tree, close: async () => act(async () => tree.unmount()) };
 }};
}
const nativeField = (tree, name) => tree.root.findAllByType('Press').find(node => node.props.accessibilityLabel === 'Supported vehicle condition: ' + name);
const nativeButton = (tree, label) => tree.root.findAllByType('Button').find(node => node.props.label === label);
const nativeChoice = (tree, label) => tree.root.findAllByType('Choice').find(node => node.props.label === label);
const webFields = (tree, name) => tree.root.findAllByType('input').filter(node => node.props['aria-label'] === 'Supported vehicle condition: ' + name);
const writes = state => state.calls.filter(call => call.request.method);
const payload = state => JSON.parse(writes(state).at(-1).request.body);
const readSettings = (helpers, settings, category) => helpers.readTransportVehicleConditions(({ ...settings.defaults, ...settings.overrides[category] }).transportVehicleConditions);

for (const platform of ['web', 'native']) {
 test(platform + ': legacy adoption preserves each existing category across JSON, including explicit running-only overrides', () => {
  const h = fixture(), helpers = h[platform]('lib/tradeMarketplaceEditing.ts');
  const rows = [{ category: 'delivery', configuration: config({ transportVehicleConditions: condition('RUNNING', 'NON_RUNNING', 'DAMAGED') }) }, { category: 'collection', configuration: config() }, { category: 'recovery', configuration: config({ transportVehicleConditions: condition('DAMAGED') }) }];
  const settings = copy(helpers.transportSettingsFromRows(rows, config()));
  assert.deepEqual(readSettings(helpers, settings, 'delivery'), ['RUNNING', 'NON_RUNNING', 'DAMAGED']);
  assert.deepEqual(readSettings(helpers, settings, 'collection'), ['RUNNING']);
  assert.deepEqual(readSettings(helpers, settings, 'recovery'), ['DAMAGED']);
  assert.deepEqual(settings.overrides.collection.transportVehicleConditions, condition('RUNNING'));
  const copied = helpers.copyTransportSettings(rows[0].configuration, 'recovery', 'Recovery'); copied.transportVehicleConditions.supported.push('UNKNOWN');
  assert.equal(rows[0].configuration.transportVehicleConditions.supported.length, 3);
 });
 test(platform + ': malformed and future condition declarations are retained and never treated as legacy support', () => {
  const h = fixture(), helpers = h[platform]('lib/tradeMarketplaceEditing.ts');
  for (const value of [null, {}, { version: 2, supported: ['RUNNING'] }, condition(), condition('UNKNOWN'), condition('RUNNING', 'RUNNING'), { ...condition('RUNNING'), extra: true }]) {
   assert.equal(helpers.readTransportVehicleConditions(value), null);
   const settings = helpers.transportSettingsFromRows([{ category: 'delivery', configuration: config() }, { category: 'recovery', configuration: config({ transportVehicleConditions: value }) }], config());
   assert.deepEqual(settings.overrides.recovery.transportVehicleConditions, value);
   assert.equal(helpers.transportConditionSettingsEditable(settings), false);
  }
 });
}

test('web owner controls save and reload a condition-only override without changing pricing or the other services', async () => {
 const h = fixture(), view = await h.mountWeb(), before = copy(h.state.rows);
 assert.equal(webFields(view.tree, 'Running and driveable')[1].props.checked, true);
 assert.equal(webFields(view.tree, 'Running and driveable')[1].props.disabled, true);
 await act(async () => webFields(view.tree, 'Non-running')[1].props.onChange({ target: { checked: true } }));
 await act(async () => view.tree.root.findByType('form').props.onSubmit({ preventDefault() {} }));
 const body = payload(h.state);
 assert.deepEqual(body.expectedRevisions, { delivery: 1, collection: 1, recovery: 1 });
 assert.deepEqual(body.settings.overrides.recovery.transportVehicleConditions, condition('RUNNING', 'NON_RUNNING'));
 assert.equal(body.settings.defaults.transportVehicleConditions, undefined);
 assert.deepEqual(body.settings.defaults.pricing, { ...before[0].configuration.pricing, version: 'draft' });
 assert.equal(webFields(view.tree, 'Non-running')[1].props.checked, true);
 assert.equal(webFields(view.tree, 'Non-running')[0].props.checked, false);
 assert.equal(writes(h.state).length, 1); await view.close();
});

test('web unknown saved support is read-only, retained, and rejects a manually invoked submit', async () => {
 const h = fixture(); h.state.rows[2].configuration.transportVehicleConditions = { version: 2, supported: ['DAMAGED'] };
 const before = copy(h.state.rows), view = await h.mountWeb();
 assert.equal(webFields(view.tree, 'Non-running').length, 0);
 assert.ok(view.tree.root.findAllByProps({ role: 'alert' }).some(node => node.children.join('').includes('cannot be edited')));
 await act(async () => view.tree.root.findByType('form').props.onSubmit({ preventDefault() {} }));
 assert.equal(writes(h.state).length, 0); assert.deepEqual(h.state.rows, before); await view.close();
});

test('web inspection exposes no transport condition editor', async () => {
 const h = fixture(); const Editor = h.web('components/tradexchange/marketplace/ServiceConfigurationEditor.tsx').ServiceConfigurationEditor;
 let tree; await act(async () => { tree = create(React.createElement(Editor, { category: 'inspection', value: config({ pricing: null, destinationCoverage: null }), onChange() { throw Error('unexpected mutation'); } })); });
 assert.equal(webFields(tree, 'Non-running').length, 0); await act(async () => tree.unmount());
});

test('native owner condition-only opt-in survives the actual save client, canonical reload, and independent service settings', async () => {
 const h = fixture(), view = await h.mountNative();
 assert.equal(nativeField(view.tree, 'Running and driveable').props.accessibilityState.checked, true);
 assert.equal(nativeField(view.tree, 'Running and driveable').props.disabled, true);
 await act(async () => nativeChoice(view.tree, 'Transportation settings').props.onChange('recovery'));
 await act(async () => nativeField(view.tree, 'Non-running').props.onPress());
 assert.equal(nativeButton(view.tree, 'Save draft prices').props.disabled, false);
 await act(async () => nativeButton(view.tree, 'Save draft prices').props.onPress());
 const body = payload(h.state);
 assert.deepEqual(body.settings.overrides.recovery.transportVehicleConditions, condition('RUNNING', 'NON_RUNNING'));
 assert.equal(body.settings.defaults.transportVehicleConditions, undefined);
 await act(async () => nativeChoice(view.tree, 'Transportation settings').props.onChange('recovery'));
 assert.equal(nativeField(view.tree, 'Non-running').props.accessibilityState.checked, true);
 await act(async () => nativeButton(view.tree, 'Use shared vehicle conditions for this service').props.onPress());
 assert.equal(nativeField(view.tree, 'Non-running').props.accessibilityState.checked, false);
 await act(async () => nativeButton(view.tree, 'Save draft prices').props.onPress());
 assert.equal(payload(h.state).settings.overrides.recovery?.transportVehicleConditions, undefined);
 assert.equal(writes(h.state).length, 2); await view.close();
});

test('native shared opt-in retains an existing legacy service limit while allowing explicit specialist-only support', async () => {
 const h = fixture(); h.state.rows[0].configuration.transportVehicleConditions = condition('RUNNING', 'NON_RUNNING');
 const view = await h.mountNative();
 await act(async () => nativeField(view.tree, 'Damaged').props.onPress());
 await act(async () => nativeField(view.tree, 'Running and driveable').props.onPress());
 await act(async () => nativeField(view.tree, 'Non-running').props.onPress());
 assert.equal(nativeField(view.tree, 'Damaged').props.disabled, true);
 await act(async () => nativeButton(view.tree, 'Save draft prices').props.onPress());
 const body = payload(h.state);
 assert.deepEqual(body.settings.defaults.transportVehicleConditions, condition('DAMAGED'));
 assert.deepEqual(body.settings.overrides.collection.transportVehicleConditions, condition('RUNNING'));
 assert.deepEqual(body.settings.overrides.recovery.transportVehicleConditions, condition('RUNNING'));
 await view.close();
});

test('native malformed/future support blocks writes and retains exact stored data', async () => {
 for (const value of [null, { version: 2, supported: ['DAMAGED'] }]) {
  const h = fixture(); h.state.rows[2].configuration.transportVehicleConditions = value; const before = copy(h.state.rows);
  const view = await h.mountNative(); assert.equal(nativeButton(view.tree, 'Save draft prices').props.disabled, true);
  await act(async () => { nativeField(view.tree, 'Non-running').props.onPress(); nativeButton(view.tree, 'Save draft prices').props.onPress(); });
  assert.equal(writes(h.state).length, 0); assert.deepEqual(h.state.rows, before); await view.close();
 }
});

test('native owner identity is rechecked before condition write and stale workspace callbacks cannot mutate', async () => {
 const h = fixture(), view = await h.mountNative();
 await act(async () => nativeField(view.tree, 'Non-running').props.onPress());
 h.state.profile.dealerProfile.userId = 'different-owner';
 await act(async () => nativeButton(view.tree, 'Save draft prices').props.onPress());
 assert.equal(writes(h.state).length, 0); await view.close();
 const other = fixture(), shown = await other.mountNative();
 const oldToggle = nativeField(shown.tree, 'Non-running').props.onPress;
 other.state.scope = { ...other.state.scope, selected: 'personal', version: 2 }; await shown.update();
 await act(async () => oldToggle()); assert.equal(writes(other.state).length, 0); await shown.close();
});

test('native failed condition save never retries and requires canonical reload before editing again', async () => {
 const h = fixture(), view = await h.mountNative(); h.state.write = async () => { throw Error('response lost'); };
 await act(async () => nativeField(view.tree, 'Non-running').props.onPress());
 const save = nativeButton(view.tree, 'Save draft prices').props.onPress;
 await act(async () => { save(); save(); });
 assert.equal(writes(h.state).length, 1); assert.equal(nativeButton(view.tree, 'Save draft prices').props.disabled, true);
 assert.equal(nativeField(view.tree, 'Damaged').props.disabled, true); await view.close();
});

test('native inspection has no transport condition controls', async () => {
 const h = fixture(), view = await h.mountNative();
 await act(async () => nativeChoice(view.tree, 'Service prices to edit').props.onChange('inspection'));
 assert.equal(nativeField(view.tree, 'Non-running'), undefined); await view.close();
});

test('web condition withdrawal cannot race a retained Save into persisting the preceding broader support', async () => {
 const h = fixture(); h.state.rows[0].configuration.transportVehicleConditions = condition('RUNNING', 'NON_RUNNING'); const view = await h.mountWeb();
 try {
  await act(async () => webFields(view.tree, 'Damaged')[0].props.onChange({ target: { checked: true } }));
  const save = view.tree.root.findByType('form').props.onSubmit;
  await act(async () => { webFields(view.tree, 'Non-running')[0].props.onChange({ target: { checked: false } }); save({ preventDefault() {} }); });
  assert.equal(writes(h.state).length, 0);
  await act(async () => view.tree.root.findByType('form').props.onSubmit({ preventDefault() {} }));
  assert.deepEqual(payload(h.state).settings.defaults.transportVehicleConditions, condition('RUNNING', 'DAMAGED'));
 } finally { await view.close(); }
});
test('native condition withdrawal cannot race a retained Save into persisting the preceding broader support', async () => {
 const h = fixture(); h.state.rows[0].configuration.transportVehicleConditions = condition('RUNNING', 'NON_RUNNING'); const view = await h.mountNative();
 try {
  await act(async () => nativeField(view.tree, 'Damaged').props.onPress());
  const save = nativeButton(view.tree, 'Save draft prices').props.onPress;
  await act(async () => { nativeField(view.tree, 'Non-running').props.onPress(); save(); });
  assert.equal(writes(h.state).length, 0);
  await act(async () => nativeButton(view.tree, 'Save draft prices').props.onPress());
  assert.deepEqual(payload(h.state).settings.defaults.transportVehicleConditions, condition('RUNNING', 'DAMAGED'));
 } finally { await view.close(); }
});
