import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create } from 'react-test-renderer';
import { create as createStore } from 'zustand';
import ts from 'typescript';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const text = tree => tree.root.findAllByType('Text').flatMap(node => node.children.filter(child => typeof child === 'string' || typeof child === 'number')).join(' ');
const tick = () => new Promise(setImmediate);
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const read = path => readFileSync(new URL('../src/' + path, import.meta.url), 'utf8');
function evaluate(source, modules = {}, globals = {}) {
  const exports = {};
  runInNewContext(ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true,
  } }).outputText, { exports, require: name => { assert.ok(name in modules, name); return modules[name]; },
    console, Date, setTimeout, clearTimeout, process: { env: {} }, ...globals });
  return exports;
}
const model = evaluate(read('lib/nativeWorkspace.ts'));
const engine = existsSync(new URL('../src/lib/engineDisplacement.ts', import.meta.url))
  ? evaluate(read('lib/engineDisplacement.ts')) : {};
const damageContract = evaluate(read('lib/damageModelContract.ts'));
const sellerDamage = evaluate(read('lib/sellerDamageEvidence.ts'), { './damageModelContract': damageContract });
const importDamage = evaluate(read('lib/importDamageDraft.ts'), { './damageModelContract': damageContract, './sellerDamageEvidence': sellerDamage });
const profile = id => ({ id, role: 'BUYER', dealerStaffMemberships: ['company-a', 'company-b'].map(company => ({
  role: 'SALES_AGENT', dealerProfile: { id: company, companyName: company, isVerified: true },
})) });

function harness() {
  const workspace = evaluate(read('store/workspaceStore.ts'), { zustand: { create: createStore }, '../lib/nativeWorkspace': model });
  workspace.useWorkspaceStore.getState().reconcileProfile(profile('user-a'));
  workspace.useWorkspaceStore.getState().selectWorkspace('dealer:company-a');
  const scope = evaluate(read('lib/nativeWorkspaceScope.ts'), { '../store/workspaceStore': workspace });
  const currentAuth = () => ({ user: { id: workspace.useWorkspaceStore.getState().userId }, isAuthenticated: true, isLoading: false });
  const useAuthStore = Object.assign(selector => selector(currentAuth()), { getState: currentAuth });
  const calls = [], alerts = [], holds = new Map();
  const values = {
    intent: { customerId: 'fixture-customer', ephemeralKey: 'fixture-ephemeral', clientSecret: 'fixture-secret', transactionId: 'fixture-transaction' },
    init: {}, present: {}, reconcile: { applied: true },
    preview: { originalUrl: 'https://example.test/car', title: 'Fixture car', price: 1000, vrm: 'AB12CDE', images: [] },
    import: { id: 'fixture-import' },
  };
  const operation = stage => async (...args) => { calls.push({ stage, args }); return holds.get(stage)?.promise ?? values[stage]; };
  const payments = { createPaymentSheet: operation('intent'), reconcileAuctionFeeIntent: operation('reconcile') };
  const stripe = { initPaymentSheet: operation('init'), presentPaymentSheet: operation('present') };
  const rn = { View: 'View', Text: 'Text', TouchableOpacity: 'TouchableOpacity', ScrollView: 'ScrollView',
    StatusBar: 'StatusBar', ActivityIndicator: 'ActivityIndicator', Modal: 'Modal', TextInput: 'TextInput',
    Platform: { OS: 'ios', select: value => value.ios ?? value.default },
    StyleSheet: { create: value => value, absoluteFillObject: {} }, Alert: { alert: (...args) => alerts.push(args) } };
  const constants = {
    colors: { Colors: new Proxy({}, { get: () => '#112233' }), themeStatusBarStyle: 'light-content' },
    typography: { FontFamily: {}, FontSize: {} }, spacing: { Radius: {} }, layout: { Layout: {} },
  };
  function load(path) {
    const prefix = path.startsWith('screens/') ? '../../' : '../';
    return evaluate(read(path), {
      react: React, 'react-native': rn, 'expo-image': { Image: 'Image' },
      '@/components/BrandIcon': { Ionicons: 'Icon' }, 'expo-linear-gradient': { LinearGradient: 'Gradient' },
      'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) },
      '@stripe/stripe-react-native': { useStripe: () => stripe },
      '@react-navigation/native': { useNavigation: () => ({ navigate() {} }) },
      [prefix + 'store/authStore']: { useAuthStore }, [prefix + 'store/workspaceStore']: workspace,
      [prefix + 'lib/damageApi']: { getDamageCapabilities: async () => ({ activeSchemaVersion: 1, supportedSchemaVersions: [1, 2], models: [] }) },
      [prefix + 'lib/importDamageDraft']: importDamage,
      [prefix + 'lib/nativeWorkspaceScope']: scope, [prefix + 'lib/paymentsApi']: payments,
      [prefix + 'lib/engineDisplacement']: engine,
      [prefix + 'lib/listingsApi']: { previewImport: operation('preview'), importFromUrl: operation('import') },
      [prefix + 'lib/haptics']: { haptics: { success() {} } },
      ...Object.fromEntries(Object.entries(constants).map(([key, value]) => [prefix + 'constants/' + key, value])),
      '../../components/IconButton': { IconButton: 'IconButton' }, './IconButton': { IconButton: 'IconButton' },
      './KeyboardStickyView': { KeyboardStickyView: 'KeyboardStickyView' },
      './filters/ListPickerSheet': { ListPickerSheet: 'ListPickerSheet' },
    });
  }
  return { workspace, scope, calls, alerts, values, load,
    pause(stage) { const hold = deferred(); holds.set(stage, hold); return hold; },
    switchWorkspace() { assert.equal(workspace.useWorkspaceStore.getState().selectWorkspace('dealer:company-b'), true); },
    switchAccount() { workspace.useWorkspaceStore.getState().reconcileProfile(profile('user-b')); },
  };
}
async function mount(Component, props = {}) { let tree; await act(async () => { tree = create(React.createElement(Component, props)); }); return tree; }
const payButton = tree => tree.root.findAllByType('TouchableOpacity').find(node => node.findAllByType('Text').some(t => /PAY FEE|CONFIRM PAYMENT STATUS/.test(t.children.join(''))));
const handlerButton = (tree, name) => tree.root.findAllByType('TouchableOpacity').find(node => node.props.onPress?.name === name);
async function start(tree, button) { let task; await act(async () => { task = button(tree).props.onPress(); await tick(); }); return { task }; }
const purchaseProps = { route: { params: { listingId: 'fixture-car', auctionId: 'fixture-auction', paymentType: 'COMMISSION', buyerFee: 125, salePrice: 1000, listingTitle: 'Fixture car' } } };

for (const stage of ['intent', 'init', 'present', 'reconcile']) {
  test(`PurchaseFlow stops a stale account/workspace after ${stage}, including an already-presented sheet`, async () => {
    const h = harness(), hold = h.pause(stage);
    const tree = await mount(h.load('screens/main/PurchaseFlowScreen.tsx').PurchaseFlowScreen, purchaseProps);
    const { task } = await start(tree, payButton);
    assert.equal(h.calls.at(-1).stage, stage);
    const count = h.calls.length;
    stage === 'present' ? h.switchAccount() : h.switchWorkspace(); // Keep the old React tree mounted.
    await act(async () => { hold.resolve(h.values[stage]); await task; });
    assert.equal(h.calls.length, count, 'no subsequent native or API action under the replacement context');
    assert.equal(h.alerts.length, 0, 'do not claim that changing context cancelled/reversed a submitted charge');
    assert.doesNotMatch(text(tree), /Payment successful/);
    await act(async () => tree.unmount());
  });
}

test('PurchaseFlow preserves same-context success and retries only the existing intent', async () => {
  const h = harness(); h.values.reconcile = { applied: false };
  const tree = await mount(h.load('screens/main/PurchaseFlowScreen.tsx').PurchaseFlowScreen, purchaseProps);
  await act(async () => { await payButton(tree).props.onPress(); });
  assert.match(text(tree), /CONFIRM PAYMENT STATUS/);
  h.values.reconcile = { applied: true };
  await act(async () => { await payButton(tree).props.onPress(); });
  assert.deepEqual(h.calls.map(c => c.stage), ['intent', 'init', 'present', 'reconcile', 'reconcile']);
  assert.match(text(tree), /Payment successful/);
  await act(async () => tree.unmount());
});

test('an old PurchaseFlow button cannot start an intent before React remounts', async () => {
  const h = harness();
  const tree = await mount(h.load('screens/main/PurchaseFlowScreen.tsx').PurchaseFlowScreen, purchaseProps);
  h.switchAccount();
  await act(async () => { await payButton(tree).props.onPress(); });
  assert.equal(h.calls.length, 0);
  await act(async () => tree.unmount());
});

for (const stage of ['intent', 'init', 'present']) {
  test(`shared listing-fee hook rejects stale ${stage} completion instead of returning paid or cancelled`, async () => {
    const h = harness(), hold = h.pause(stage);
    const { useListingFeePayment } = h.load('hooks/useListingFeePayment.ts');
    let hook;
    const tree = await mount(() => { hook = useListingFeePayment(); return null; });
    let task;
    await act(async () => { task = hook.triggerListingFeePayment('fixture-car', 'STANDARD').then(() => assert.fail('stale outcome'), error => error); await tick(); });
    assert.equal(h.calls.at(-1).stage, stage);
    const count = h.calls.length;
    h.switchWorkspace();
    hold.resolve(h.values[stage]);
    assert.match((await task).message, /WORKSPACE_CHANGED/);
    assert.equal(h.calls.length, count);
    assert.equal(hook.isListingPaymentCurrent(), false);
    await act(async () => tree.unmount());
  });
}

async function importReady(h) {
  const tree = await mount(h.load('components/ImportListingModal.tsx').ImportListingModal, { onClose() {}, onImported() {} });
  await act(async () => tree.root.findByType('TextInput').props.onChangeText('https://example.test/car'));
  await act(async () => { await handlerButton(tree, 'handleFetch').props.onPress(); });
  await act(async () => { await handlerButton(tree, 'handleSave').props.onPress(); });
  return tree;
}

for (const stage of ['intent', 'init', 'present']) {
  test(`import activation stops after stale ${stage} and does not show a false payment outcome`, async () => {
    const h = harness(), tree = await importReady(h), hold = h.pause(stage);
    const { task } = await start(tree, tree => handlerButton(tree, 'handleActivate'));
    assert.equal(h.calls.at(-1).stage, stage);
    const count = h.calls.length;
    await act(async () => { h.switchAccount(); });
    await act(async () => { hold.resolve(h.values[stage]); await task; });
    assert.equal(h.calls.length, count);
    assert.equal(h.alerts.length, 0);
    await act(async () => tree.unmount());
  });
}

test('import save cannot send old form data after switching workspace before a remount', async () => {
  const h = harness();
  const tree = await mount(h.load('components/ImportListingModal.tsx').ImportListingModal, { onClose() {} });
  await act(async () => tree.root.findByType('TextInput').props.onChangeText('https://example.test/car'));
  await act(async () => { await handlerButton(tree, 'handleFetch').props.onPress(); });
  const oldSave = handlerButton(tree, 'handleSave').props.onPress;
  await act(async () => { h.switchWorkspace(); await oldSave(); });
  assert.deepEqual(h.calls.map(c => c.stage), ['preview']);
  await act(async () => tree.unmount());
});

function sellerPublishHandler(globals) {
  const source = ts.createSourceFile('SellerListingsScreen.tsx', read('screens/seller/SellerListingsScreen.tsx'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let initializer;
  function visit(node) { if (ts.isVariableDeclaration(node) && node.name.getText(source) === 'handleAction') initializer = node.initializer.getText(source); ts.forEachChild(node, visit); }
  visit(source); assert.ok(initializer);
  return evaluate('export const handleAction = ' + initializer, {}, globals).handleAction;
}

for (const stage of ['sheet', 'publish']) {
  test(`SellerListings suppresses old-scope ${stage} follow-up and misleading charge messages`, async () => {
    const h = harness(), hold = deferred(), scope = h.scope.createNativeWorkspaceScope();
    let publishCalls = 0, refreshes = 0;
    const handle = sellerPublishHandler({
      setActionMenuListing() {}, setActionLoading() {}, setListings() {}, haptics: { success() {} },
      Alert: { alert: (...args) => h.alerts.push(args) },
      isListingPaymentCurrent: scope.isCurrent,
      triggerListingFeePayment: () => stage === 'sheet' ? hold.promise : Promise.resolve(true),
      apiClient: async () => ++publishCalls === 1 ? { success: true, data: { requiresPayment: true } } : hold.promise,
      fetchListings: async () => { refreshes++; },
    });
    const task = handle('publish', { id: 'fixture-car', badgeTier: 'BASIC' });
    await tick(); h.switchWorkspace();
    hold.reject(new Error('WORKSPACE_CHANGED'));
    await task;
    assert.equal(publishCalls, stage === 'sheet' ? 1 : 2);
    assert.equal(h.alerts.length, 0);
    assert.equal(refreshes, 0);
  });
}

test('native checkout only promises methods shown by Stripe', () => {
  for (const screen of ['AuctionCompleteScreen', 'PurchaseFlowScreen']) {
    const source = read('screens/main/' + screen + '.tsx');
    assert.doesNotMatch(source, /Apple Pay|Google Pay/i);
    assert.match(source, /Stripe will show the payment methods available at checkout/);
  }
});
