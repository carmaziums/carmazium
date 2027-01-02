import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const pureModules = new Map();
function loadPure(url) {
  if (pureModules.has(url.href)) return pureModules.get(url.href);
  const exports = {}; pureModules.set(url.href, exports);
  runInNewContext(ts.transpileModule(readFileSync(url, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, URL, require: name => {
    assert.ok(name.startsWith('.'), `Unexpected pure helper dependency: ${name}`);
    return loadPure(new URL(name + '.ts', url));
  } });
  return exports;
}
const buyerPresentation = loadPure(new URL('../src/lib/buyerDamagePresentation.ts', import.meta.url));
const buyerSource = readFileSync(new URL('../src/components/damage/BuyerDamageViewer.tsx', import.meta.url), 'utf8');
const buyerTree = ts.createSourceFile('BuyerDamageViewer.tsx', buyerSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const scopeHook = buyerTree.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'useNativeBuyerScope');
assert.ok(scopeHook, 'purchase tests must retain the actual buyer account/workspace guard');
function loadBuyerScope(auth, workspace) {
  const exports = {};
  const workspaceStore = {
    captureWorkspace: () => ({ ...workspace }),
    workspaceIsCurrent: snapshot => ['userId', 'id', 'generation'].every(key => snapshot[key] === workspace[key]),
    workspaceChangedError: () => Error('workspace changed'),
  };
  runInNewContext(ts.transpileModule(readFileSync(new URL('../src/lib/nativeWorkspaceScope.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, require: name => { assert.equal(name, '../store/workspaceStore'); return workspaceStore; } });
  const hook = {};
  runInNewContext(ts.transpileModule(scopeHook.getText(buyerTree), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { ...React, exports: hook, createNativeWorkspaceScope: exports.createNativeWorkspaceScope,
    useAuthStore: Object.assign(selector => selector(auth), { getState: () => auth }),
    useWorkspaceStore: selector => selector(workspace),
  });
  return hook.useNativeBuyerScope;
}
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

async function render(overrides = {}, deliveryAvailable = true) {
  let detail = { ...base, ...overrides };
  const calls = [];
  const navigations = [];
  const auth = { user: { id: 'buyer-1' }, isLoading: false };
  const workspace = { userId: 'buyer-1', id: 'personal', generation: 1 };
  const modules = {
    react: React,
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
    '../../components/damage/BuyerDamageViewer': { BuyerDamageViewer: 'DamageViewer', useNativeBuyerScope: loadBuyerScope(auth, workspace) },
    '../../lib/buyerDamagePresentation': buyerPresentation,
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
  return { tree, calls, navigations, update: next => { detail = { ...detail, ...next }; },
    changeOwner: async () => {
      auth.user = { id: 'buyer-2' }; auth.isLoading = true;
      await act(async () => tree.update(React.createElement(exports.DealerPurchaseDetailScreen)));
    },
  };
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
test('an account transition hides the previous purchase and rejects its retained collection refresh', async () => {
  const { tree, calls, changeOwner } = await render();
  const refresh = tree.root.findByType('CollectVehicle').props.onCollected;
  const before = calls.length;
  await changeOwner();
  assert.equal(tree.root.findAllByType('CollectVehicle').length, 0);
  assert.match(text(tree), /Checking your account/);
  assert.doesNotMatch(text(tree), /Test vehicle|No TradeXchange delivery booking is needed/);
  await act(async () => refresh());
  assert.equal(calls.length, before, 'the previous purchase cannot refetch private data after the account changed');
  await act(async () => tree.unmount());
});

async function renderTransport({ serviceType = 'DELIVERY', stored = null } = {}) {
  const calls = [], saves = [], alerts = [];
  let back = 0;
  const modules = {
    react: React,
    'react-native': {
      ...Object.fromEntries(['View', 'Text', 'ScrollView', 'TouchableOpacity', 'ActivityIndicator', 'TextInput', 'Switch'].map(n => [n, n])),
      StyleSheet: { create: x => x }, Alert: { alert: (...args) => alerts.push(args) }, Platform: { OS: 'android' },
    },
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
  const props = { route: { params: { serviceType, purchase: { listingId: 'listing-1', registration: 'TEST' } } },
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
