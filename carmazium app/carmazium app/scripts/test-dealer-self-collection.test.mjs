import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const engineDisplacement = {};
runInNewContext(ts.transpileModule(readFileSync(new URL('../src/lib/engineDisplacement.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText, { exports: engineDisplacement });
const base = {
  id: 'sale-1', listingId: 'listing-1', purchaseStatus: 'AWAITING_CONFIRMATION',
  purchasePrice: 7000, purchasedAt: '2026-11-28', channel: 'AUCTION', retailSold: false,
  buyerCollectedAt: null, buyerFee: { required: true, settled: true },
  vehicle: { title: 'Test vehicle', registration: 'TEST', imageUrl: null },
  payment: { sellerFundsConfirmedAt: null }, documents: {}, delivery: null,
};
const text = tree => tree.root.findAllByType('Text').map(n => n.children.join('')).join('|');

async function render(overrides = {}, deliveryAvailable = true, marketplace = false) {
  let detail = { ...base, ...overrides };
  const calls = [];
  const navigations = [];
  const modules = {
    react: React,
    '../../lib/tradeMarketplace': { marketplaceExperienceEnabled: marketplace },
    '../../components/marketplace/usePurchaseService': { usePurchaseService: () => ({ busy: false, open: (category, source) => calls.push({ purchaseCheck: { category, source } }) }) },
    'react-native': {
      ...Object.fromEntries(['View', 'Text', 'ScrollView', 'TouchableOpacity', 'ActivityIndicator'].map(n => [n, n])),
      StyleSheet: { create: x => x }, Alert: { alert() {} }, Linking: { openURL: async () => {} },
    },
    '@react-navigation/native': {
      useRoute: () => ({ params: { saleId: 'sale-1' } }),
      useNavigation: () => ({ navigate: (...a) => navigations.push(a), goBack() {} }),
    },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) },
    'expo-image': { Image: 'Image' },
    '@/components/BrandIcon': { Ionicons: 'Icon' },
    '../../components/ListingText': { ListingText: 'Text' },
    '../../lib/scrollLock': { useScrollLocked: () => false },
    '../../lib/engineDisplacement': engineDisplacement,
    '../../constants/colors': { Colors: {} },
    '../../constants/typography': { FontFamily: {} },
    '../../constants/layout': { Layout: {} },
    '../../components/BottomSheet': { BottomSheet: ({ visible, children }) => visible ? children : null },
    '../../components/ImageLightbox': { ImageLightbox: 'Lightbox' },
    '../../components/damage/BuyerDamageViewer': { BuyerDamageViewer: 'DamageViewer' },
    '../../components/dealer/PurchaseInspectionNotes': { PurchaseInspectionNotes: 'InspectionNotes' },
    '../../components/SaleCancellationSheet': { SaleCancellationSheet: 'CancellationSheet' },
    './ReconciledPurchaseScreen': { ReconciledPurchaseScreen: 'ReconciledPurchase' },
    '../../components/purchases/BuyerCollectedButton': { BuyerCollectedButton: 'CollectVehicle' },
    '../../components/purchases/PurchaseReceiptButton': { PurchaseReceiptButton: 'Receipt' },
    '../../lib/servicesApi': { getServiceSettings: async () => ({ availability: { DELIVERY: deliveryAvailable } }) },
    '../../lib/apiClient': { apiClient: async (path, options) => {
      calls.push({ path, options });
      return { data: path.endsWith('/seller') ? { sellerName: 'Seller', contactUnlocked: false } : detail };
    } },
  };
  const exports = {};
  const source = readFileSync(new URL('../src/screens/main/DealerPurchaseDetailScreen.tsx', import.meta.url), 'utf8');
  const output = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  runInNewContext(output, { exports, require: n => { assert.ok(n in modules, n); return modules[n]; } });
  let tree;
  await act(async () => { tree = create(React.createElement(exports.DealerPurchaseDetailScreen)); });
  return { tree, calls, navigations, update: next => { detail = { ...detail, ...next }; } };
}

for (const [allowed,fee] of [[true,true],[false,true],[true,false]]) {
  test('purchase transport adapter respects service and buyer-fee checks '+allowed+'/'+fee, async () => {
    const {tree,calls}=await render({buyerFee:{required:true,settled:fee}},allowed,true);
    const button=tree.root.findAllByType('TouchableOpacity').find(n=>n.findAllByType('Text').some(t=>t.children.join('')==='Book delivery'));
    if(button && !button.props.disabled) await act(async()=>button.props.onPress());
    const checks=calls.filter(c=>c.purchaseCheck);
    assert.equal(checks.length,allowed&&fee?1:0);
    if(checks.length) assert.equal(JSON.stringify(checks[0].purchaseCheck),JSON.stringify({category:'delivery',source:{listingId:'listing-1'}}));
    assert.ok(calls.every(c=>!c.options?.method||c.options.method==='GET'));
    await act(async()=>tree.unmount());
  });
}

for (const status of ['AWAITING_CONFIRMATION', 'REVIEWING_DOCS']) {
  test('settled auction in ' + status + ' can be self-collected without booking transport', async () => {
    const { tree, calls, navigations } = await render({ purchaseStatus: status }, false);
    assert.equal(tree.root.findByType('CollectVehicle').props.saleId, 'sale-1');
    assert.match(text(tree), /No TradeXchange delivery booking is needed/);
    assert.ok(calls.every(c => !c.options?.method || c.options.method === 'GET'));
    assert.equal(navigations.length, 0);
    await act(async () => tree.unmount());
  });
}
test('retail purchase does not need an auction fee to confirm collection', async () => {
  const { tree } = await render({ channel: 'RETAIL', buyerFee: { required: false, settled: false } });
  assert.equal(tree.root.findAllByType('CollectVehicle').length, 1);
  await act(async () => tree.unmount());
});
for (const overrides of [
  { buyerFee: { required: true, settled: false } },
  { purchaseStatus: 'CHECKS_COMPLETE' },
  { purchaseStatus: 'DELIVERY_REQUESTED' },
  { purchaseStatus: 'CANCELLED' },
]) {
  test('collection control respects existing website eligibility ' + JSON.stringify(overrides), async () => {
    const { tree } = await render(overrides);
    assert.equal(tree.root.findAllByType('CollectVehicle').length, 0);
    await act(async () => tree.unmount());
  });
}
test('successful collection refreshes recorded status and receipt, and stops offering a new delivery', async () => {
  const { tree, update, calls } = await render();
  update({ purchaseStatus: 'CHECKS_COMPLETE', buyerCollectedAt: '2026-11-30T16:16:57.144Z' });
  await act(async () => tree.root.findByType('CollectVehicle').props.onCollected());
  assert.equal(tree.root.findAllByType('CollectVehicle').length, 0);
  assert.equal(tree.root.findByType('Receipt').props.saleId, 'sale-1');
  assert.match(text(tree), /Vehicle collected/);
  assert.match(text(tree), /You confirmed collection/);
  assert.match(text(tree), /This purchase is now under Completed/);
  assert.doesNotMatch(text(tree), /Book delivery/);
  assert.equal(calls.filter(c => c.path === '/dealers/purchases/sale-1').length, 2);
  await act(async () => tree.unmount());
});
test('already collected purchases still retain access to an existing transport job', async () => {
  const { tree, navigations } = await render({
    buyerCollectedAt: '2026-11-30T16:16:57.144Z', purchaseStatus: 'CHECKS_COMPLETE',
    delivery: { jobId: 'job-1', status: 'IN_PROGRESS', createdAt: '2026-11-29' },
  });
  const button = tree.root.findAllByType('TouchableOpacity').find(n =>
    n.findAllByType('Text').some(t => t.children.join('') === 'View delivery'));
  assert.ok(button);
  await act(async () => button.props.onPress());
  assert.equal(navigations[0][0], 'CustomerServiceJobDetail');
  assert.equal(navigations[0][1].jobId, 'job-1');
  await act(async () => tree.unmount());
});

async function renderTransport({ serviceType = 'DELIVERY', stored = null, purchase = { listingId: 'listing-1', registration: 'TEST' }, kind } = {}) {
  const calls = [], saves = [], alerts = [];
  let back = 0;
  const modules = {
    react: React,
    'react-native': {
      ...Object.fromEntries(['View', 'Text', 'ScrollView', 'TouchableOpacity', 'ActivityIndicator', 'TextInput', 'Switch'].map(n => [n, n])),
      StyleSheet: { create: x => x }, Alert: { alert: (...args) => alerts.push(args) }, Platform: { OS: 'android' },
    },
    '../../lib/tradeMarketplace': { marketplaceExperienceEnabled: false },
    '../../lib/nativeContentLinks': { nativeContentTarget: () => { throw Error('Marketplace must not run while disabled'); } },
    '../../components/ScreenBackBar': { ScreenBackBar: 'BackBar' },
    '../../constants/colors': { Colors: {} }, '../../constants/spacing': { Elevation: {} },
    '../../store/authStore': { useAuthStore: select => select({ user: { id: 'buyer-1' } }) },
    '../../lib/apiClient': { apiClient: async (...args) => { calls.push(args); return { data: { id: 'job-1' } }; } },
    '@react-native-async-storage/async-storage': {
      getItem: async () => stored,
      setItem: async (...args) => saves.push(args), removeItem: async () => {},
    },
    '@react-native-community/datetimepicker': { __esModule: true, default: 'DatePicker' },
    '../../lib/ukServiceDateTime': { formatUkServiceDateTime: x => x, parseUkServiceDateTime: () => null },
  };
  const exports = {};
  const source = readFileSync(new URL('../src/screens/main/CreateServiceJobScreen.tsx', import.meta.url), 'utf8');
  runInNewContext(ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true, target: ts.ScriptTarget.ES2022,
  } }).outputText, { exports, setTimeout, clearTimeout, require: n => { assert.ok(n in modules, n); return modules[n]; } });
  let tree;
  const props = { route: { params: { serviceType, purchase, kind } },
    navigation: { goBack: () => back++, replace: (...args) => calls.push(['navigate', ...args]) } };
  await act(async () => { tree = create(React.createElement(exports.CreateServiceJobScreen, props)); });
  return { tree, calls, saves, alerts, backCount: () => back };
}
async function pressText(tree, label) {
  const button = tree.root.findAllByType('TouchableOpacity').find(n =>
    n.findAllByType('Text').some(t => t.children.join('').startsWith(label)));
  assert.ok(button, 'Missing choice: ' + label);
  await act(async () => button.props.onPress());
}
test('transport choices include self collection and never post or complete a purchase when selected', async () => {
  const { tree, calls, saves, backCount } = await renderTransport();
  const choices = tree.root.findAllByType('TouchableOpacity').filter(n => n.props.accessibilityRole === 'radio');
  assert.equal(choices.length, 4);
  await pressText(tree, "I'm collecting this car myself");
  assert.match(text(tree), /This choice does not mark the car collected/);
  assert.doesNotMatch(text(tree), /Request quotes/);
  assert.equal(tree.root.findAllByType('TextInput').length, 0);
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 400)); });
  assert.equal(JSON.parse(saves.at(-1)[1]).transportKind, 'self');
  assert.equal(calls.length, 0);
  await pressText(tree, 'Back to vehicle');
  assert.equal(backCount(), 1);
  assert.equal(calls.length, 0);
  await act(async () => tree.unmount());
});
test('saved self-collection preference restores and can be changed back to provider recovery', async () => {
  const { tree, calls } = await renderTransport({ stored: JSON.stringify({ transportKind: 'self' }) });
  assert.match(text(tree), /Collect the vehicle yourself/);
  assert.doesNotMatch(text(tree), /Request quotes/);
  await pressText(tree, 'Recovery');
  assert.match(text(tree), /Request quotes/);
  assert.match(text(tree), /Describe non-running vehicles/);
  assert.ok(tree.root.findAllByType('TextInput').length > 0);
  assert.equal(calls.length, 0);
  await act(async () => tree.unmount());
});
test('inspection requests do not acquire a self-collection option', async () => {
  const { tree } = await renderTransport({ serviceType: 'INSPECTION' });
  assert.doesNotMatch(text(tree), /I'm collecting this car myself/);
  assert.match(text(tree), /Request quotes/);
  await act(async () => tree.unmount());
});

for (const purchase of [null, {}, { registration: 'TEST' }, { listingId: ' ' }]) {
  test('standalone transport has no self-collection plan: ' + JSON.stringify(purchase), async () => {
    const { tree, calls } = await renderTransport({ purchase, kind: 'collection' });
    assert.equal(tree.root.findAllByType('TouchableOpacity').filter(n => n.props.accessibilityRole === 'radio').length, 3);
    assert.doesNotMatch(text(tree), /I'm collecting this car myself|Collect the vehicle yourself/);
    assert.match(text(tree), /Collection.*selected/);
    assert.match(text(tree), /Request quotes/);
    assert.equal(calls.length, 0);
    await act(async () => tree.unmount());
  });
}
test('an old standalone self-collection draft restores a provider form without creating a job', async () => {
  const { tree, calls, saves } = await renderTransport({ purchase: null, stored: JSON.stringify({ transportKind: 'self' }) });
  assert.doesNotMatch(text(tree), /I'm collecting this car myself|Collect the vehicle yourself/);
  assert.match(text(tree), /Delivery.*selected/);
  assert.ok(tree.root.findAllByType('TextInput').length > 0);
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 400)); });
  assert.equal(JSON.parse(saves.at(-1)[1]).transportKind, 'delivery');
  assert.equal(calls.length, 0);
  await act(async () => tree.unmount());
});
