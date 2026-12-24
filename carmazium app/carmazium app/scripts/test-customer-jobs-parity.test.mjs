import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const compile = file => ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), { compilerOptions: { jsx: ts.JsxEmit.React, module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText;
const requestViews = {};
runInNewContext(compile('../src/lib/serviceRequestViews.ts'), { exports: requestViews });

async function mount(items, availability = { DELIVERY: true, INSPECTION: true }, pageRead) {
  const navigation = [], reads = [], settingsReads = [];
  const modules = {
    react: React,
    'react-native': { ActivityIndicator: 'Loading', FlatList: 'FlatList', RefreshControl: 'Refresh', StatusBar: 'Status', StyleSheet: { create: x => x }, Text: 'Text', TouchableOpacity: 'Touch', View: 'View' },
    '@react-navigation/native': { useFocusEffect: callback => React.useEffect(callback, [callback]) },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0 }) },
    '@/components/BrandIcon': { Ionicons: 'Icon' },
    '../../constants/colors': { Colors: {}, themeStatusBarStyle: 'dark-content' },
    '../../constants/typography': { FontFamily: {}, FontSize: {} },
    '../../constants/spacing': { Elevation: {}, Radius: {} },
    '../../lib/servicesApi': { SERVICE_LABELS: { INSPECTION: 'Vehicle inspections' }, formatPence: x => String(x), getMyServiceJobsPage: async cursor => { reads.push(cursor); return pageRead ? pageRead(cursor, reads.length) : { items, nextCursor: null }; }, getServiceSettings: async () => { settingsReads.push(true); if (availability === null) throw Error('Unavailable'); return { availability }; } },
    '../../lib/serviceRequestViews': requestViews,
    '../../store/authStore': { useAuthStore: select => select({ user: { id: 'customer-fixture' } }) },
    '../../components/IconButton': { IconButton: 'IconButton' },
    '../../components/HamburgerButton': { HamburgerButton: 'Menu' },
    '../../components/Button': { Button: 'Button' },
  };
  const exports = {};
  runInNewContext(compile('../src/screens/main/CustomerServiceJobsScreen.tsx'), { exports, require: name => { if (!(name in modules)) throw Error(name); return modules[name]; } });
  let tree, headerTree;
  await act(async () => { tree = create(React.createElement(exports.CustomerServiceJobsScreen, { navigation: { navigate: (...args) => navigation.push(args) } })); });
  await act(async () => { headerTree = create(tree.root.findByType('FlatList').props.ListHeaderComponent); });
  return { tree, headerTree, navigation, reads, settingsReads, async dispose() { await act(async () => { headerTree.unmount(); tree.unmount(); }); } };
}

for (const items of [[], [{ id: 'past', status: 'CANCELLED' }, { id: 'active', status: 'OPEN' }]]) {
  test(`direct service requests remain available with ${items.length} existing jobs and only navigate`, async () => {
    const h = await mount(items);
    const buttons = h.headerTree.root.findAllByType('Button');
    for (const label of ['Request transport', 'Request inspection']) await act(async () => buttons.find(x => x.props.label === label).props.onPress());
    assert.deepEqual(JSON.parse(JSON.stringify(h.navigation)), [['CreateServiceJob', { serviceType: 'DELIVERY' }], ['CreateServiceJob', { serviceType: 'INSPECTION' }]]);
    assert.equal(h.reads.length, 1); assert.equal(h.settingsReads.length, 1);
    assert.deepEqual(Array.from(h.tree.root.findByType('FlatList').props.data, x => x.id), items.map(x => x.id));
    await act(async () => buttons.find(x => x.props.label === 'Quotes').props.onPress());
    assert.deepEqual(Array.from(h.tree.root.findByType('FlatList').props.data, x => x.id), items.filter(x => x.status === 'OPEN').map(x => x.id));
    await h.dispose();
  });
}

for (const availability of [{ DELIVERY: false, INSPECTION: false }, null]) {
  test(`service entry is unavailable while existing history remains accessible: ${availability === null ? 'settings failure' : 'disabled services'}`, async () => {
    const h = await mount([{ id: 'past', status: 'CANCELLED' }], availability);
    const labels = h.headerTree.root.findAllByType('Button').map(x => x.props.label);
    assert.ok(!labels.includes('Request transport')); assert.ok(!labels.includes('Request inspection'));
    assert.ok(labels.includes('TradeXchange Services')); assert.ok(labels.includes('Warranty orders'));
    assert.deepEqual(Array.from(h.tree.root.findByType('FlatList').props.data, x => x.id), ['past']);
    assert.equal(h.navigation.length, 0);
    await h.dispose();
  });
}
const directJob = (status = 'ACCEPTED', directBookingStatus = 'AWAITING_PROVIDER') => ({
  id: 'direct-fixture', title: 'Booked transport', status, directBooking: true, directBookingStatus,
  serviceType: 'DELIVERY', pickupPostcode: 'B1 1AA', deliveryPostcode: 'B2 2BB', agreedAmountPence: 5000, vehicles: [],
});
const cases = [
  ['REQUESTED', directJob(), 'Waiting for provider confirmation', 'View booking status'],
  ['CONFIRMED', directJob('ACCEPTED', 'AWAITING_PAYMENT'), 'Provider confirmed — awaiting payment', 'View booking status'],
  ['paid', directJob('PAID'), 'Paid — ready', 'Awaiting provider start'],
  ['cancelled', directJob('CANCELLED'), 'Cancelled', 'View request'],
  ['expired', directJob('EXPIRED'), 'Expired', 'View request'],
  ['unknown pending phase', directJob('ACCEPTED', 'FUTURE_STATE'), 'Booking status unavailable', 'Check booking status'],
  ['missing pending phase', { ...directJob(), directBookingStatus: undefined }, 'Booking status unavailable', 'Check booking status'],
  ['contradictory direct flag', { ...directJob('ACCEPTED', 'AWAITING_PAYMENT'), directBooking: false }, 'Booking status unavailable', 'Check booking status'],
  ['unknown job phase', directJob('FUTURE_STATE'), 'Status unavailable', 'View request'],
  ['prototype-like unknown phase', directJob('constructor'), 'Status unavailable', 'View request'],
];
for (const [name, job, expectedStatus, expectedAction] of cases) test('actual customer card uses canonical '+name+' and only navigates to detail', async () => {
  const h = await mount([job]); let card;
  await act(async () => { card = create(h.tree.root.findByType('FlatList').props.renderItem({ item: job })); });
  const texts = card.root.findAllByType('Text').map(node => node.children.join(''));
  assert.ok(texts.includes(expectedStatus), JSON.stringify(texts));
  assert.ok(texts.includes(expectedAction), JSON.stringify(texts));
  assert.ok(!texts.includes('Continue to payment'));
  await act(async () => card.root.findByType('Touch').props.onPress());
  assert.deepEqual(JSON.parse(JSON.stringify(h.navigation)), [['CustomerServiceJobDetail', { jobId: job.id }]]);
  assert.equal(h.reads.length, 1);
  await act(async () => card.unmount()); await h.dispose();
});
test('legacy accepted request retains the existing payment-review path and requested direct bookings need no customer action', async () => {
  const job = { ...directJob(), directBooking: false, directBookingStatus: undefined }, h = await mount([job]); let card;
  await act(async () => { card = create(h.tree.root.findByType('FlatList').props.renderItem({ item: job })); });
  const texts = card.root.findAllByType('Text').map(node => node.children.join(''));
  assert.ok(texts.includes('Awaiting payment')); assert.ok(texts.includes('Continue to payment'));
  assert.equal(requestViews.requestMatches(directJob(), 'action'), false);
  assert.equal(requestViews.requestMatches(directJob('ACCEPTED', 'AWAITING_PAYMENT'), 'action'), true);
  assert.equal(requestViews.requestMatches(directJob('ACCEPTED', 'UNKNOWN'), 'action'), false);
  await act(async () => card.unmount()); await h.dispose();
});

async function currentSectionText(h, section = 'ListHeaderComponent') {
  let rendered;
  await act(async () => { rendered = create(h.tree.root.findByType('FlatList').props[section]); });
  const text = rendered.root.findAllByType('Text').map(node => node.children.join('')).join('\n');
  await act(async () => rendered.unmount()); return text;
}
test('denied history reports an unavailable count and a successful retry restores the genuine empty state', async () => {
  let denied = true;
  const h = await mount([], undefined, async () => { if (denied) throw Object.assign(Error('Owner permission required'), { status: 403 }); return { items: [], nextCursor: null }; });
  try {
    assert.match(await currentSectionText(h), /Request count unavailable/);
    assert.doesNotMatch(await currentSectionText(h), /0 matching requests/);
    assert.match(await currentSectionText(h, 'ListEmptyComponent'), /Owner permission required/);
    denied = false;
    await act(async () => { h.tree.root.findByType('FlatList').props.refreshControl.props.onRefresh(); });
    assert.match(await currentSectionText(h), /0 matching requests in 0 loaded/);
    assert.match(await currentSectionText(h, 'ListEmptyComponent'), /No jobs yet/);
  } finally { await h.dispose(); }
});
test('refresh hides old history while authority is checked and never revives it after a denied response', async () => {
  let rejectRefresh;
  const h = await mount([], undefined, async (_cursor, count) => count === 1 ? { items: [directJob()], nextCursor: 'older' } : new Promise((_resolve, reject) => { rejectRefresh = reject; }));
  try {
    assert.equal(h.tree.root.findByType('FlatList').props.data.length, 1);
    await act(async () => { h.tree.root.findByType('FlatList').props.refreshControl.props.onRefresh(); });
    assert.equal(h.tree.root.findByType('FlatList').props.data.length, 0);
    assert.match(await currentSectionText(h), /Checking requests/);
    await act(async () => { rejectRefresh(Object.assign(Error('Owner permission revoked'), { status: 403 })); });
    assert.equal(h.tree.root.findByType('FlatList').props.data.length, 0);
    assert.match(await currentSectionText(h), /Request count unavailable/);
    assert.match(await currentSectionText(h, 'ListEmptyComponent'), /Owner permission revoked/);
    await act(async () => { h.tree.root.findByType('FlatList').props.onEndReached(); });
    assert.equal(h.reads.length, 2);
  } finally { await h.dispose(); }
});
for (const [message, status, retain] of [['Denied', 403, false], ['Session expired', 401, false], ['WORKSPACE_CHANGED', undefined, false], ['AUTH_RECOVERY_REQUIRED', undefined, false], ['Network unavailable', 503, true]]) {
  test('pagination failure handles authority and recoverable network state: ' + message, async () => {
    const h = await mount([], undefined, async (_cursor, count) => { if (count > 1) throw Object.assign(Error(message), { status }); return { items: [directJob()], nextCursor: 'older' }; });
    try {
      await act(async () => { h.tree.root.findByType('FlatList').props.onEndReached(); });
      assert.equal(h.tree.root.findByType('FlatList').props.data.length, retain ? 1 : 0);
      assert.match(await currentSectionText(h), retain ? /1 matching requests in 1 loaded/ : /Request count unavailable/);
      assert.match(await currentSectionText(h, retain ? 'ListFooterComponent' : 'ListEmptyComponent'), new RegExp(message));
      if (!retain) { await act(async () => { h.tree.root.findByType('FlatList').props.onEndReached(); }); assert.equal(h.reads.length, 2); }
    } finally { await h.dispose(); }
  });
}
