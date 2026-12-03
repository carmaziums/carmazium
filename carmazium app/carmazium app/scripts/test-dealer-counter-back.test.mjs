import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function compile(path, modules = {}) {
  const source = readFileSync(new URL('../src/' + path, import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  runInNewContext(code, { exports, require: name => { assert.ok(name in modules, name); return modules[name]; }, Date, Number, Error, Intl, encodeURIComponent });
  return exports;
}
const helpers = compile('lib/dealerCounterResponse.ts');
const record = () => ({
  id: 'test-offer', amount: 7000, status: 'COUNTERED', lastCounteredBy: 'SELLER',
  sellerCounterAmount: 9000, counterAmount: 9000, counterAttemptsBuyer: 0,
  counterExpiresAt: new Date(Date.now() + 48 * 3600000).toISOString(),
  listing: { id: 'test-car', title: 'Test car', price: 10000, status: 'ACTIVE' },
});
test('turn, expiry, availability and five-counter boundaries', () => {
  const offer = record();
  assert.equal(helpers.dealerCounterState(offer).canCounter, true);
  for (const change of [
    { status: 'PENDING' }, { status: 'WITHDRAWN' }, { status: 'ACCEPTED' },
    { lastCounteredBy: 'BUYER' }, { lastCounteredBy: null },
    { counterExpiresAt: new Date(0).toISOString() }, { counterExpiresAt: 'bad-date' },
    { listing: { status: 'SOLD' } }, { counterAttemptsBuyer: 5 },
  ]) assert.equal(helpers.dealerCounterState({ ...offer, ...change }).canCounter, false, JSON.stringify(change));
  assert.equal(helpers.dealerCounterState({ ...offer, counterAttemptsBuyer: 4 }).canCounter, true);
  assert.equal(helpers.dealerCounterState({ ...offer, counterAttemptsBuyer: 5 }).canRespond, true);
});
test('amount validation preserves pennies and rejects malformed, low and excessive amounts', () => {
  assert.equal(helpers.validateDealerCounter(record(), '7500.25'), 7500.25);
  assert.equal(helpers.validateDealerCounter(record(), '7000'), 7000);
  for (const value of ['', 'abc', '1e4', '-8000', '7500.123', 'NaN', 'Infinity', '0', '6999.99', '9000', '9500', '7,500']) {
    assert.throws(() => helpers.validateDealerCounter(record(), value), undefined, value);
  }
});

const navigation = { navigate() {}, goBack() {} };
const rn = {
  ...Object.fromEntries(['View', 'Text', 'TextInput', 'ScrollView', 'StatusBar', 'TouchableOpacity'].map(name => [name, name])),
  FlatList: props => React.createElement('FlatList', props, props.data.map(item => React.createElement(React.Fragment, { key: item.id }, props.renderItem({ item })))),
  StyleSheet: { create: x => x, absoluteFillObject: {} }, Alert: { alert() {} },
};
const base = {
  react: React, 'react-native': rn, '@/components/BrandIcon': { Ionicons: 'Icon' },
  'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) },
  'expo-linear-gradient': { LinearGradient: 'LinearGradient' },
  '@react-navigation/native': { useNavigation: () => navigation, useRoute: () => ({ params: {} }), useFocusEffect: fn => React.useEffect(fn, [fn]) },
  '../../constants/colors': { Colors: {} }, '../../constants/typography': { FontFamily: {}, FontSize: {} },
  '../../constants/spacing': { Elevation: {}, Radius: {} },
  '../../components/offers/CounterLedger': { CounterLedger: 'CounterLedger' },
  '../../components/purchases/CompletePurchaseButton': { CompletePurchaseButton: 'CompletePurchaseButton' },
  '../../components/ui/ErrorBanner': { ErrorBanner: 'ErrorBanner' },
  '../../lib/dealerCounterResponse': helpers,
};
for (const name of ['BottomSheet', 'SaleCancellationSheet', 'IconButton', 'HamburgerButton']) base['../../components/' + name] = { [name]: name };
const texts = tree => tree.root.findAllByType('Text').map(n => n.children.join('')).join('|');
const button = (tree, label) => tree.root.findAllByType('TouchableOpacity').find(n => n.findAllByType('Text').some(t => t.children.join('') === label));
const press = async (tree, label) => { const found = button(tree, label); assert.ok(found, label); await act(async () => found.props.onPress()); };

async function harness(change = {}, options = {}) {
  let current = { ...record(), ...change }, reads = 0, patches = 0;
  const calls = [];
  const apiClient = async (path, init) => {
    calls.push([path, init]);
    if (init?.method === 'PATCH') {
      patches++;
      if (options.failPatch) throw new Error('Network failed; please try again.');
      if (options.gate) await options.gate;
      const payload = JSON.parse(init.body);
      current = { ...current, buyerCounterAmount: payload.counterAmount, counterAmount: payload.counterAmount, lastCounteredBy: 'BUYER', counterAttemptsBuyer: current.counterAttemptsBuyer + 1 };
      return { success: true, data: current };
    }
    reads++;
    if (options.failRead && reads >= options.failRead) throw new Error('offline');
    if (reads > 1 && options.changed) current = { ...current, ...options.changed };
    return { success: true, data: [current] };
  };
  const { DealerMyOffersScreen } = compile('screens/main/DealerMyOffersScreen.tsx', { ...base, '../../lib/apiClient': { apiClient } });
  let tree;
  await act(async () => { tree = create(React.createElement(DealerMyOffersScreen)); });
  return { tree, calls, get patches() { return patches; }, close: async () => act(async () => tree.unmount()) };
}
async function fill(h, value = '7500.25') {
  await press(h.tree, 'Counter Back');
  await act(async () => h.tree.root.findByType('TextInput').props.onChangeText(value));
}
test('dealer sends a counter and then sees awaiting seller, including after refresh', async () => {
  const h = await harness();
  await fill(h);
  await press(h.tree, 'Send Counter');
  assert.equal(h.patches, 1);
  const [path, init] = h.calls.find(([, init]) => init?.method === 'PATCH');
  assert.equal(path, '/offers/test-offer/respond-counter');
  assert.deepEqual(JSON.parse(init.body), { status: 'COUNTERED', counterAmount: 7500.25 });
  assert.match(texts(h.tree), /Awaiting seller/);
  assert.equal(button(h.tree, 'Counter Back'), undefined);
  assert.equal(button(h.tree, 'Accept Counter'), undefined);
  assert.equal(h.tree.root.findByType('BottomSheet').props.visible, false);
  await act(async () => h.tree.root.findByType('FlatList').props.onRefresh());
  assert.match(texts(h.tree), /Awaiting seller/);
  await h.close();
});
test('dealer cannot counter on seller turn, expiry, sold vehicle or exhausted limit', async () => {
  for (const change of [{ lastCounteredBy: 'BUYER' }, { counterExpiresAt: new Date(0).toISOString() }, { listing: { status: 'SOLD' } }, { counterAttemptsBuyer: 5 }]) {
    const h = await harness(change);
    assert.equal(button(h.tree, 'Counter Back'), undefined);
    if (change.counterAttemptsBuyer === 5) {
      assert.ok(button(h.tree, 'Accept Counter'));
      assert.match(texts(h.tree), /Counter limit reached/);
    } else assert.equal(button(h.tree, 'Accept Counter'), undefined);
    assert.equal(h.patches, 0);
    await h.close();
  }
});
test('invalid input stays open without submitting', async () => {
  const h = await harness();
  await fill(h, '9000');
  await press(h.tree, 'Send Counter');
  assert.equal(h.patches, 0);
  assert.match(texts(h.tree), /must be below/);
  assert.equal(h.tree.root.findByType('TextInput').props.value, '9000');
  await h.close();
});
test('changed/withdrawn/expired offers and failed preflight do not send stale counters', async () => {
  for (const options of [{ changed: { sellerCounterAmount: 8500 } }, { changed: { status: 'WITHDRAWN' } }, { changed: { lastCounteredBy: 'BUYER' } }, { changed: { counterAttemptsBuyer: 5 } }, { changed: { counterExpiresAt: new Date(0).toISOString() } }, { failRead: 2 }]) {
    const h = await harness({}, options);
    await fill(h);
    await press(h.tree, 'Send Counter');
    assert.equal(h.patches, 0);
    assert.equal(h.tree.root.findByType('BottomSheet').props.visible, true);
    assert.equal(h.tree.root.findAllByProps({ accessibilityRole: 'alert' }).length, 1);
    await h.close();
  }
});
test('network errors preserve the entered counter for retry', async () => {
  const h = await harness({}, { failPatch: true });
  await fill(h);
  await press(h.tree, 'Send Counter');
  assert.equal(h.patches, 1);
  assert.match(texts(h.tree), /Network failed/);
  assert.equal(h.tree.root.findByType('TextInput').props.value, '7500.25');
  assert.equal(h.tree.root.findByType('BottomSheet').props.visible, true);
  await h.close();
});
test('rapid duplicate taps send only one counter', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const h = await harness({}, { gate });
  await fill(h);
  const send = button(h.tree, 'Send Counter').props.onPress;
  let first, second;
  await act(async () => { first = send(); second = send(); });
  assert.equal(h.patches, 1);
  await act(async () => { release(); await Promise.all([first, second]); });
  assert.match(texts(h.tree), /Awaiting seller/);
  await h.close();
});
test('successful counter remains awaiting seller if the follow-up refresh fails', async () => {
  const h = await harness({}, { failRead: 3 });
  await fill(h);
  await press(h.tree, 'Send Counter');
  assert.equal(h.patches, 1);
  assert.match(texts(h.tree), /Awaiting seller/);
  assert.equal(button(h.tree, 'Counter Back'), undefined);
  assert.ok(h.tree.root.findByType('ErrorBanner').props.onRetry);
  await h.close();
});
