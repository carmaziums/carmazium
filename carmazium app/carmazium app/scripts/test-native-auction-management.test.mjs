import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const src = resolve(dirname(fileURLToPath(import.meta.url)), '../src');
function evaluate(path, require) {
  const exports = {};
  runInNewContext(ts.transpileModule(readFileSync(path, 'utf8'), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true,
  } }).outputText, { exports, require, Date, setInterval: () => 1, clearInterval() {}, console, process: { env: {} } });
  return exports;
}
const simple = (path, modules = {}) => evaluate(path, name => {
  assert.ok(name in modules, `Unexpected module ${name}`); return modules[name];
});
const management = simple(resolve(src, 'lib/auctionManagement.ts'), { './apiClient': { apiClient() { throw Error('No network in pure test'); } } });
const webEligibility = simple(resolve(src, '../../../src/lib/auctionListingEligibility.ts'));
const backendPolicy = simple(resolve(src, '../../../backend/src/auctions/auction-management-policy.ts'));
const future = () => new Date(Date.now() + 60 * 60 * 1000);
const policy = overrides => ({ canEditVehicle: false, canEditAuction: false, canRelist: false, canArchive: false, archived: false, relistReason: null, ...overrides });
function auction(id, overrides = {}) {
  return { id, listingId: `listing-${id}`, status: 'SCHEDULED', startTime: future().toISOString(), endTime: new Date(Date.now() + 25 * 60 * 60 * 1000).toISOString(),
    reservePrice: 5000, startingBid: 7000, minIncrement: 100, buyItNowPrice: 9000,
    listing: { id: `listing-${id}`, title: `Car ${id}`, price: 10000, type: 'AUCTION', status: 'ACTIVE', images: [] },
    sellerManagement: policy({ canEditVehicle: true, canEditAuction: true }), ...overrides };
}
const plain = value => JSON.parse(JSON.stringify(value));

test('complete-inventory eligibility matches the website for fresh, cancelled, sold, paired and provisional vehicles', () => {
  const now = Date.now();
  const cases = [
    [{ id: 'one', type: 'CLASSIFIED', status: 'ACTIVE' }, []],
    [{ id: 'one', type: 'CLASSIFIED', status: 'ACTIVE', linkedListingId: 'paired' }, []],
    ...['SOLD', 'OFFER_ACCEPTED', 'WITHDRAWN', 'DRAFT', 'PENDING_REVIEW'].map(status => [{ id: 'one', type: 'CLASSIFIED', status }, []]),
    ...['ACTIVE', 'DRAFT', 'PENDING_REVIEW'].map(status => [{ id: 'one', type: 'AUCTION', status }, []]),
    ...['SCHEDULED', 'ACTIVE', 'ENDED', 'CANCELLED'].map(status => [{ id: 'one', type: 'AUCTION', status: 'DRAFT' }, [{ listingId: 'one', status }]]),
    [{ id: 'one', type: 'CLASSIFIED', status: 'DRAFT' }, [{ listingId: 'one', status: 'CANCELLED' }]],
    [{ id: 'one', type: 'AUCTION', status: 'DRAFT' }, [{ listingId: 'one', status: 'ENDED', winnerId: 'winner' }]],
    ...[null, new Date(now).toISOString()].map(provisionalExpiredAt => [
      { id: 'one', type: 'AUCTION', status: 'DRAFT' },
      [{ listingId: 'one', status: 'ENDED', provisionalOfferBidId: 'bid', provisionalOfferedAt: new Date(now - 1000).toISOString(), provisionalExpiredAt }],
    ]),
    [{ id: 'one', type: 'AUCTION', status: 'DRAFT' }, [{ listingId: 'one', status: 'ENDED', provisionalOfferBidId: 'bid', provisionalOfferedAt: new Date(now - 73 * 60 * 60 * 1000).toISOString() }]],
  ];
  for (const [listing, auctions] of cases) {
    const snapshot = JSON.stringify([listing, auctions]);
    assert.deepEqual(plain(management.eligibleAuctionListings([listing], auctions, now)), plain(webEligibility.eligibleAuctionListings([listing], auctions)));
    assert.equal(JSON.stringify([listing, auctions]), snapshot);
  }
});

test('scheduled edits reject invalid dates/prices and preserve optional Buy It Now clearing', () => {
  const base = { reserve: '5000.25', increment: '50.5', buyItNow: '', start: future() };
  const changes = management.scheduledAuctionEdit(base);
  assert.deepEqual(plain(changes), { reservePrice: 5000.25, minIncrement: 50.5, buyItNowPrice: null, startTime: base.start.toISOString() });
  assert.equal(management.scheduledAuctionEdit({ ...base, buyItNow: '5000.25' }).buyItNowPrice, 5000.25);
  for (const patch of [{ reserve: '' }, { reserve: '100x' }, { reserve: '-1' }, { increment: 'Infinity' }, { increment: '0' }, { start: new Date('invalid') }, { start: new Date(Date.now() - 1) }, { buyItNow: '5000' }, { buyItNow: 'invalid' }]) {
    assert.throws(() => management.scheduledAuctionEdit({ ...base, ...patch }));
  }
});

test('archive and edit APIs validate the real StandardResponse envelope and encode the ID', async () => {
  const calls = [];
  let response = { success: true, data: { id: 'safe/id', archived: true } };
  const api = simple(resolve(src, 'lib/auctionManagement.ts'), { './apiClient': { apiClient: async (...args) => { calls.push(args); return response; } } });
  assert.equal((await api.updateAuctionArchive('safe/id', true)).archived, true);
  assert.equal(calls[0][0], '/auctions/safe%2Fid/archive');
  assert.deepEqual(JSON.parse(calls[0][1].body), { archived: true });
  for (const invalid of [{ id: 'safe/id', archived: true }, { success: false, data: response.data }, { success: true, data: { id: 'other', archived: true } }, { success: true, data: { id: 'safe/id', archived: false } }, {}]) {
    response = invalid;
    await assert.rejects(api.updateAuctionArchive('safe/id', true), /Could not confirm/);
  }
  const input = { reserve: '1000', increment: '10', buyItNow: '', start: future() };
  response = { success: true, data: { id: 'safe/id' } };
  await api.updateScheduledAuction('safe/id', input);
  assert.equal(calls.at(-1)[0], '/auctions/safe%2Fid');
  const payload = JSON.parse(calls.at(-1)[1].body);
  assert.equal(payload.buyItNowPrice, null);
  assert.equal(payload.startTime, input.start.toISOString());
  assert.equal('startingBid' in payload, false, 'the opening bid remains server-owned');
  response = { success: false, data: { id: 'safe/id' } };
  await assert.rejects(api.updateScheduledAuction('safe/id', input), /Could not confirm/);
  const before = calls.length;
  await assert.rejects(api.updateScheduledAuction('safe/id', { ...input, start: new Date(0) }), /future/);
  assert.equal(calls.length, before);
});

function harness({ auctions = [], listings = [], scope = 'personal', permissions = [], accessLoading = false, route = {}, platform = 'ios', apiOverride } = {}) {
  const calls = [], navigation = [], alerts = [];
  let generation = 1;
  let currentAuctions = auctions;
  const apiClient = async (path, options = {}) => {
    calls.push({ path, options });
    if (apiOverride) {
      const result = apiOverride(path, options);
      if (result !== undefined) return result;
    }
    if (path.startsWith('/auctions/my/list?')) {
      const page = Number(new URLSearchParams(path.split('?')[1]).get('page'));
      return { success: true, data: { data: currentAuctions.slice((page - 1) * 50, page * 50), total: currentAuctions.length } };
    }
    if (path.startsWith('/auctions/my/won?')) return { success: true, data: { data: [], total: 0 } };
    if (path.startsWith('/listings/my?')) {
      const query = new URLSearchParams(path.split('?')[1]);
      assert.equal(query.get('includeSold'), 'true');
      assert.equal(query.get('limit'), '50');
      const page = Number(query.get('page'));
      return { success: true, data: listings.slice((page - 1) * 50, page * 50), pagination: { page, limit: 50, total: listings.length, totalPages: Math.ceil(listings.length / 50) } };
    }
    const match = path.match(/^\/auctions\/([^/]+)(\/archive)?$/);
    if (match && options.method === 'PATCH') {
      const id = decodeURIComponent(match[1]);
      const body = JSON.parse(options.body);
      if (match[2]) {
        currentAuctions = currentAuctions.map(item => item.id === id ? { ...item, sellerManagement: { ...item.sellerManagement, archived: body.archived } } : item);
        return { success: true, data: { id, archived: body.archived } };
      }
      currentAuctions = currentAuctions.map(item => item.id === id ? { ...item, ...body } : item);
      return { success: true, data: { id } };
    }
    if (path === '/users/stripe-connect/status') return { success: true, data: {} };
    throw Error(`Unexpected API call: ${path}`);
  };
  const nav = { navigate: (...args) => navigation.push(args), setParams() {}, goBack() {} };
  const native = {
    ...Object.fromEntries(['View', 'Text', 'TextInput', 'TouchableOpacity', 'ScrollView', 'StatusBar', 'RefreshControl', 'ActivityIndicator'].map(name => [name, name])),
    StyleSheet: { create: value => value }, Platform: { OS: platform }, Alert: { alert: (...args) => alerts.push(args) },
    FlatList: ({ data, renderItem, ListHeaderComponent, ListFooterComponent, ListEmptyComponent }) => React.createElement('List', null, ListHeaderComponent,
      data.length ? data.map(item => React.createElement(React.Fragment, { key: item.id }, renderItem({ item }))) : ListEmptyComponent, ListFooterComponent),
  };
  const mocks = {
    react: React, 'react-native': native,
    '@react-navigation/native': { useFocusEffect: cb => React.useEffect(cb, [cb]), useRoute: () => ({ params: route }), useNavigation: () => nav },
    'expo-image': { Image: 'Image' }, 'expo-image-picker': {}, 'expo-linear-gradient': { LinearGradient: 'Gradient' },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) },
    '@react-native-community/datetimepicker': { __esModule: true, default: 'DateTimePicker' },
    '@stripe/stripe-react-native': { useStripe: () => ({}) }, '@/components/BrandIcon': { Ionicons: 'Icon', MaterialCommunityIcons: 'Icon' },
    'lib/apiClient': { apiClient }, 'lib/listingsApi': { getListingById: async id => ({ id }), alsoListRetail() {} },
    'lib/storageHelper': {}, 'lib/haptics': { haptics: { success() {}, medium() {} } }, 'lib/paymentsApi': {}, 'lib/auctionApi': {},
    'hooks/useDealerAccess': { useDealerAccess: () => ({ loading: accessLoading, hasPermission: name => permissions.includes(name) }) },
    'store/workspaceStore': {
      useWorkspaceStore: select => select({ selected: { kind: scope } }),
      captureWorkspace: () => ({ userId: 'actor', generation }),
      workspaceIsCurrent: snapshot => snapshot.userId === 'actor' && snapshot.generation === generation,
    },
    'components/Button': { Button: props => React.createElement('Button', props, props.label) },
    'components/BottomSheet': { BottomSheet: ({ visible, children, ...props }) => visible ? React.createElement('Sheet', props, children) : null },
    'components/SaleCancellationSheet': { SaleCancellationSheet: 'SaleCancellationSheet' },
    'components/ui/Skeleton': { Skeleton: 'Skeleton' }, 'components/ui/EmptyState': { EmptyState: 'EmptyState' },
    'components/ui/ErrorBanner': { ErrorBanner: 'ErrorBanner' }, 'components/IconButton': { IconButton: 'Button' },
    'components/HamburgerButton': { HamburgerButton: 'HamburgerButton' }, 'components/WebsiteTopBar': { WebsiteTopBar: 'WebsiteTopBar' },
    'components/ImportListingModal': { ImportListingModal: 'ImportListingModal' },
    'constants/colors': { Colors: {}, themeMode: 'dark', themeStatusBarStyle: 'light-content' },
    'constants/typography': { FontFamily: {}, FontSize: {} }, 'constants/spacing': { Radius: {}, Elevation: {} }, 'constants/layout': { Layout: {} },
  };
  const cache = new Map();
  function load(relative) {
    const key = relative.replaceAll("\\", "/").replace(/\.(ts|tsx)$/, '');
    if (key in mocks) return mocks[key];
    if (cache.has(key)) return cache.get(key);
    let file;
    try { readFileSync(resolve(src, key + '.ts')); file = resolve(src, key + '.ts'); }
    catch { file = resolve(src, key + '.tsx'); }
    const result = evaluate(file, name => {
      if (name in mocks) return mocks[name];
      assert.ok(name.startsWith('.'), `Unexpected external module ${name}`);
      return load(resolve(dirname(file), name).slice(src.length + 1));
    });
    cache.set(key, result); return result;
  }
  return { load, calls, navigation, alerts, nav, changeWorkspace: () => { generation++; } };
}
function text(tree) {
  return tree.root.findAllByType('Text').map(node => node.children.filter(child => typeof child === 'string' || typeof child === 'number').join('')).join('|');
}
function control(tree, label) {
  return tree.root.findAll(node => node.type === 'Button' || node.type === 'TouchableOpacity')
    .find(node => node.props.accessibilityLabel === label || node.props.label === label || node.findAllByType('Text').some(child => child.children.join('') === label));
}
async function press(tree, label) {
  const button = control(tree, label);
  assert.ok(button, `Missing action: ${label}`);
  await act(async () => { button.props.onPress(); });
}
async function mount(Component, props = {}) {
  let tree; await act(async () => { tree = create(React.createElement(Component, props)); }); return tree;
}

test('server management policy suppresses retired, sold, pending and unauthorized relists in the shared actions', async () => {
  const h = harness();
  const { AuctionManagementActions } = h.load('components/AuctionManagementActions');
  const cases = [
    { status: 'ENDED', listing: { type: 'AUCTION', status: 'DRAFT', deletedAt: new Date() } },
    { status: 'ENDED', listing: { type: 'AUCTION', status: 'SOLD' } },
    { status: 'ENDED', provisionalOfferBidId: 'bid', provisionalOfferedAt: new Date().toISOString(), listing: { type: 'AUCTION', status: 'DRAFT' } },
    { status: 'ACTIVE', listing: { type: 'AUCTION', status: 'ACTIVE' } },
  ];
  for (const fixture of cases) {
    const sellerManagement = { ...backendPolicy.auctionManagementPolicy(fixture), archived: false };
    const tree = await mount(AuctionManagementActions, { auction: { id: 'one', ...fixture, sellerManagement }, canManage: true, onEditVehicle() {}, onEditAuction() {}, onRelist() {}, onChanged() {} });
    assert.equal(control(tree, 'Relist vehicle'), undefined);
    if (fixture.status === 'ENDED') assert.ok(text(tree).includes(sellerManagement.relistReason));
    await act(async () => tree.unmount());
  }
  const permitted = auction('one', { status: 'CANCELLED', sellerManagement: policy({ canRelist: true, canEditVehicle: true, canArchive: true }) });
  for (const canManage of [false, true]) {
    const tree = await mount(AuctionManagementActions, { auction: permitted, canManage, onEditVehicle() {}, onEditAuction() {}, onRelist() {}, onChanged() {} });
    assert.equal(!!control(tree, 'Relist vehicle'), canManage);
    assert.equal(!!control(tree, 'Archive from list'), canManage);
    await act(async () => tree.unmount());
  }
});

test('archive confirms before writing, ignores duplicate taps, and cancels safely on unmount', async () => {
  const h = harness();
  const { AuctionArchiveAction } = h.load('components/AuctionArchiveAction');
  const changed = [];
  let tree = await mount(AuctionArchiveAction, { auctionId: 'one', policy: policy({ canArchive: true }), canManage: true, onChanged: value => changed.push(value) });
  const button = control(tree, 'Archive from list');
  await act(async () => { button.props.onPress(); button.props.onPress(); });
  assert.equal(h.alerts.length, 1);
  assert.equal(h.calls.length, 0);
  await act(async () => h.alerts[0][2].find(action => action.text === 'Cancel').onPress());
  assert.equal(h.calls.length, 0);
  await press(tree, 'Archive from list');
  await act(async () => h.alerts[1][2].find(action => action.text === 'Archive from list').onPress());
  assert.equal(h.calls.length, 1);
  assert.deepEqual(changed, [true]);
  await act(async () => tree.unmount());
  tree = await mount(AuctionArchiveAction, { auctionId: 'two', policy: policy({ canArchive: true }), canManage: true, onChanged() {} });
  await press(tree, 'Archive from list');
  await act(async () => tree.unmount());
  await act(async () => h.alerts[2][2].find(action => action.text === 'Archive from list').onPress());
  assert.equal(h.calls.length, 1, 'a dismissed scope/screen cannot continue a pending archive');
});

test('an archive confirmation cannot cross a workspace change before React commits its remount', async () => {
  const h = harness();
  const { AuctionArchiveAction } = h.load('components/AuctionArchiveAction');
  const tree = await mount(AuctionArchiveAction, { auctionId: 'one', policy: policy({ canArchive: true }), canManage: true, onChanged() { assert.fail('Stale scope refresh'); } });
  await press(tree, 'Archive from list');
  h.changeWorkspace(); // Deliberately keep the old component mounted.
  await act(async () => h.alerts[0][2].find(action => action.text === 'Archive from list').onPress());
  assert.equal(h.calls.length, 0);
  await press(tree, 'Archive from list');
  assert.equal(h.alerts.length, 1, 'old on-screen controls cannot initiate another scope-owned action');
  await act(async () => tree.unmount());
});

test('a scheduled cancellation confirmation cannot send an old auction under a new workspace', async () => {
  const h = harness({ auctions: [auction('one')] });
  const tree = await mount(h.load('screens/seller/SellerAuctionsScreen').SellerAuctionsScreen, { navigation: h.nav });
  const menu = tree.root.findAllByType('TouchableOpacity').find(node => node.children.some(child => typeof child === 'object' && child.type === 'Icon' && child.props.name === 'ellipsis-vertical'));
  assert.ok(menu);
  await act(async () => menu.props.onPress());
  await act(async () => h.alerts[0][2].find(action => action.text === 'Cancel Auction').onPress());
  h.changeWorkspace();
  await act(async () => h.alerts[1][2].find(action => action.text === 'Cancel Auction').onPress());
  assert.equal(h.calls.some(call => call.options.method), false);
  await act(async () => tree.unmount());
});

test('My cars keeps archived auctions out of every working filter and restores them without deleting records', async () => {
  const h = harness({ auctions: [auction('working'), auction('old', { status: 'ENDED', sellerManagement: policy({ canArchive: true, archived: true }) })] });
  const tree = await mount(h.load('screens/account/MyCarsScreen').MyCarsScreen);
  const auctionTab = tree.root.findAllByType('TouchableOpacity').find(node => node.findAllByType('Text').some(child => child.children.join('') === 'Auctions'));
  await act(async () => auctionTab.props.onPress());
  assert.match(text(tree), /Car working/);
  assert.doesNotMatch(text(tree), /Car old/);
  await press(tree, 'archived');
  assert.match(text(tree), /Car old/);
  assert.doesNotMatch(text(tree), /Car working/);
  await press(tree, 'Restore to list');
  assert.equal(h.alerts.length, 0, 'restore is reversible and does not need destructive confirmation');
  assert.doesNotMatch(text(tree), /Car old/);
  await press(tree, 'All');
  assert.match(text(tree), /Car old/);
  assert.equal(h.calls.filter(call => call.options.method === 'DELETE').length, 0);
  await act(async () => tree.unmount());
});

for (const scope of ['personal', 'dealer']) {
  test(`${scope} workspace determines create/edit permissions independently of account role`, async () => {
    const h = harness({ scope, auctions: [auction('one')], route: { openCreate: true } });
    const tree = await mount(h.load('screens/seller/SellerAuctionsScreen').SellerAuctionsScreen, { navigation: h.nav });
    assert.equal(!!control(tree, 'Edit auction'), scope === 'personal');
    assert.equal(h.calls.some(call => call.path.startsWith('/listings/my?')), scope === 'personal');
    await act(async () => tree.unmount());
  });
}

test('dealer permission loading cannot open a preselected create flow', async () => {
  const h = harness({ scope: 'dealer', accessLoading: true, permissions: ['MANAGE_INVENTORY'], route: { preselectListingId: 'one' } });
  const tree = await mount(h.load('screens/seller/SellerAuctionsScreen').SellerAuctionsScreen, { navigation: h.nav });
  assert.equal(h.calls.some(call => call.path.startsWith('/listings/my?')), false);
  await act(async () => tree.unmount());
});

test('create picker reaches stock beyond the first 100 and includes eligible cancelled-auction drafts', async () => {
  const listings = Array.from({ length: 121 }, (_, i) => ({ id: `listing-${i}`, title: `Inventory ${i}`, type: 'CLASSIFIED', status: i === 120 ? 'DRAFT' : 'SOLD', price: 10000, images: [] }));
  const h = harness({ listings, auctions: [auction('120', { status: 'CANCELLED', sellerManagement: policy({ canRelist: true }) })], route: { preselectListingId: 'listing-120' } });
  const tree = await mount(h.load('screens/seller/SellerAuctionsScreen').SellerAuctionsScreen, { navigation: h.nav });
  const pages = h.calls.filter(call => call.path.startsWith('/listings/my?')).map(call => new URLSearchParams(call.path.split('?')[1]).get('page'));
  assert.deepEqual(pages, ['1', '2', '3']);
  assert.match(text(tree), /Inventory 120/);
  assert.doesNotMatch(text(tree), /No eligible listings/);
  assert.equal(h.calls.some(call => call.options.method), false, 'opening a picker only reads');
  await act(async () => tree.unmount());
});

for (const platform of ['ios', 'android']) {
  test(`${platform} scheduled editor sends future start, reserve, increment and optional BIN and ignores duplicate saves`, async () => {
    let finish;
    const h = harness({ platform, auctions: [auction('one')], apiOverride: (path, options) => {
      if (path === '/auctions/one' && options.method === 'PATCH') return new Promise(resolve => { finish = resolve; });
    } });
    const tree = await mount(h.load('screens/seller/SellerAuctionsScreen').SellerAuctionsScreen, { navigation: h.nav });
    await press(tree, 'Edit auction');
    const field = label => tree.root.findAllByType('TextInput').find(node => node.props.accessibilityLabel === label);
    assert.equal(field('Reserve price').props.keyboardType, 'decimal-pad');
    assert.equal(field('Bid increment').props.keyboardType, 'decimal-pad');
    await act(async () => { field('Reserve price').props.onChangeText('5500.25'); field('Bid increment').props.onChangeText('75.5'); field('Buy It Now price').props.onChangeText(''); });
    if (platform === 'android') await press(tree, 'Change auction start date and time');
    const newStart = new Date(Date.now() + 2 * 60 * 60 * 1000);
    let picker = tree.root.findByType('DateTimePicker');
    assert.equal(picker.props.mode, platform === 'ios' ? 'datetime' : 'date');
    await act(async () => picker.props.onChange({ type: 'set' }, newStart));
    if (platform === 'android') {
      picker = tree.root.findByType('DateTimePicker');
      assert.equal(picker.props.mode, 'time');
      await act(async () => picker.props.onChange({ type: 'set' }, newStart));
    }
    const save = control(tree, 'Save Changes');
    await act(async () => { save.props.onPress(); save.props.onPress(); });
    const writes = h.calls.filter(call => call.options.method === 'PATCH');
    assert.equal(writes.length, 1);
    assert.deepEqual(JSON.parse(writes[0].options.body), { reservePrice: 5500.25, minIncrement: 75.5, buyItNowPrice: null, startTime: newStart.toISOString() });
    await act(async () => finish({ success: true, data: { id: 'one' } }));
    assert.doesNotMatch(text(tree), /Edit Scheduled Auction/);
    await act(async () => tree.unmount());
  });
}

test('results keep the server explanation instead of relisting a retired auction', async () => {
  const h = harness({ auctions: [auction('retired', { status: 'ENDED', sellerManagement: policy({ canArchive: true, relistReason: 'This auction copy has been retired.' }) })] });
  const tree = await mount(h.load('screens/seller/SellerAuctionsScreen').SellerAuctionsScreen, { navigation: h.nav });
  await press(tree, 'Results');
  assert.match(text(tree), /This auction copy has been retired/);
  assert.equal(control(tree, 'Re-auction'), undefined);
  assert.equal(control(tree, 'Relist vehicle'), undefined);
  await act(async () => tree.unmount());
});
