import { workspaceViewFixture, workspaceScopeFixtureModules } from './helpers/native-workspace-view-fixture.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';
import { create as createStore } from 'zustand';
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
async function mount(platform, width, fontScale, role = 'dealer', staff = false, options = {}) {
  const nav = [], calls = { open: 0, assigned: 0 };
  const loads = {};
  runInNewContext(ts.transpileModule(readFileSync(new URL('../src/lib/tradeXchangeProviderJobLoad.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { exports: loads });
  const data = { user: { id: 'fixture-user', isDealerStaff: staff }, accountRole: role };
  const scope = createStore(() => ({...workspaceViewFixture(role === 'contractor' ? 'provider' : 'dealer', !staff).useWorkspaceStore.getState(), ...options.scope}));
  const modules = {
    '../../lib/tradeMarketplace': { marketplaceExperienceEnabled: options.marketplace === true },
    '../../components/tradexchange/ProviderPricingEntry': { ProviderPricingEntry: 'PricingEntry' },
    '../../store/workspaceStore': {useWorkspaceStore:scope},
    '../../components/WorkspaceSelector': { WorkspaceSelector: 'WorkspaceSelector' },
    '../../components/DashboardCards': { DashboardCards: () => { throw Error('Disabled business dashboard must not render in legacy layout tests'); } },
    react: React,
    'react-native': { ActivityIndicator: 'Loading', Text: 'Text', View: 'View', ScrollView: 'ScrollView', Platform: { OS: platform, isPad: false }, useWindowDimensions: () => ({ width, fontScale }), StyleSheet: { create: x => x } },
    '@react-navigation/native': { useFocusEffect: callback => React.useEffect(callback, [callback]) },
    '../../components/WebsiteTopBar': { WebsiteTopBar: 'TopBar' },
    '../../components/Button': { Button: 'Button' },
    '../../store/authStore': { useAuthStore: select => select(data) },
    '../../hooks/useTabBarClearance': { useTabBarClearance: () => 90 },
    '../../constants/colors': { Colors: {} },
    '../../constants/typography': { FontFamily: {} },
    '../../lib/servicesApi': { getMyCapabilities: async () => ({ capabilities: [{ status: 'APPROVED', serviceType: 'DELIVERY' }, { status: 'APPROVED', serviceType: 'INSPECTION' }] }), getJobFeedPage: async () => { calls.open++; if (options.failOpen) throw Error('Open feed unavailable'); return { items: [], nextCursor: null }; }, getAssignedJobsPage: async () => { calls.assigned++; if (options.failAssigned) throw Error('Assigned work unavailable'); if(options.assignedRead) return options.assignedRead(); return { items: options.jobs || [], nextCursor: null }; }, formatPence: p => '£' + (p / 100).toFixed(2) },
    '../../lib/tradeXchangeProviderJobLoad': loads,
  };
  const source = readFileSync(new URL('../src/screens/main/ProviderOverviewScreen.tsx', import.meta.url), 'utf8');
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  runInNewContext(output, { exports, process: { env: { EXPO_PUBLIC_BUSINESS_DASHBOARD_ENABLED: 'false' } }, require: name => { assert.ok(name in modules, name); return modules[name]; } });
  let tree;
  await act(async () => { tree = create(React.createElement(exports.ProviderOverviewScreen, { navigation: { navigate: (...args) => nav.push(args) } })); });
  return { tree, nav, calls, scope, button: label => tree.root.findAllByType('Button').find(x => x.props.label === label) };
}
test('iPhone provider metric rows remain paired across widths, font scales and account types', async () => {
  for (const width of [320, 339, 375, 393, 430, 852]) for (const scale of [1, 1.4, 1.8, 3.1]) for (const [role, staff] of [['dealer', false], ['dealer', true], ['contractor', false]]) {
    const h = await mount('ios', width, scale, role, staff);
    const grid = h.tree.root.findByProps({ testID: 'ios-provider-metrics' });
    assert.equal(grid.children.length, 2);
    for (const row of grid.children) {
      assert.equal(row.props.style.flexDirection, 'row');
      assert.equal(row.props.style.flexWrap, 'nowrap');
      assert.equal(row.children.length, 2);
      for (const tile of row.children) { assert.equal(tile.props.style[1].flex, 1); assert.equal(tile.props.style[1].minWidth, 0); }
    }
    assert.ok(h.tree.root.findByType('ScrollView'));
    await act(async () => h.button('Find jobs').props.onPress());
    assert.equal(h.nav.at(-1)[0], 'ProviderJobs');
    assert.equal(h.nav.at(-1)[1].initialTab, 'open');
    await act(async () => h.button('My work').props.onPress());
    assert.equal(h.nav.at(-1)[1].initialTab, 'assigned');
    assert.equal(!!h.button('Dealer dashboard'), role === 'dealer');
    await act(async () => h.tree.unmount());
  }
});
test('Android provider metrics preserve existing density and accessibility scaling', async () => {
  for (const [scale, expected] of [[1, '48%'], [1.4, '100%']]) {
    const h = await mount('android', 393, scale);
    assert.equal(h.tree.root.findAllByProps({ testID: 'ios-provider-metrics' }).length, 0);
    const metrics = h.tree.root.findAllByType('View').filter(x => Array.isArray(x.props.style) && x.props.style[1]?.width);
    assert.equal(metrics.length, 4);
    assert.ok(metrics.every(x => x.props.style[1].width === expected));
    await act(async () => h.tree.unmount());
  }
});
const fixedJobs = [
  { id: 'waiting', title: 'Confirmed price delivery', status: 'ACCEPTED', directBookingStatus: 'AWAITING_PROVIDER', serviceType: 'DELIVERY', updatedAt: '2026-12-05T10:00:00Z' },
  { id: 'historic', title: 'Existing accepted inspection', status: 'PAID', serviceType: 'INSPECTION', updatedAt: '2026-12-05T09:00:00Z' },
  { id: 'cancelled', title: 'Cancelled request', status: 'CANCELLED', directBookingStatus: 'AWAITING_PROVIDER', serviceType: 'DELIVERY', updatedAt: '2026-12-05T08:00:00Z' },
];
test('fixed-price overview never fetches or advertises competitive jobs and retains assigned history', async () => {
  for (const [role, staff] of [['dealer', false], ['dealer', true], ['contractor', false]]) {
    const h = await mount('android', 390, 1, role, staff, { marketplace: true, failOpen: true, jobs: fixedJobs });
    try {
      const text = JSON.stringify(h.tree.toJSON());
      assert.equal(h.calls.open, 0); assert.equal(h.calls.assigned, 1);
      for (const label of ['Find jobs', 'Available Jobs', 'Browse open jobs']) assert.equal(h.button(label), undefined);
      assert.match(text, /My services/); assert.match(text, /Awaiting confirmation/);
      assert.doesNotMatch(text, /submit quotes|manage jobs you win|Get ready to quote|receives 91% after release/);
      assert.match(text, /processing fees retained after refunds/);
      assert.match(text, /£103 including the 3% service charge/);
      assert.match(text, /£91 after 9% commission/);
      assert.doesNotMatch(text, /plus payment processing fees from the provider share/);
      assert.match(text, /Existing accepted inspection/);
      const pending = h.tree.root.findAllByType('View').find(node => Array.isArray(node.props.style)
        && node.findAllByType('Text').some(t => t.props.children === 'Awaiting confirmation'));
      assert.ok(pending);
      assert.ok(pending.findAllByType('Text').some(t => t.props.children === '1'));
      await act(async () => h.button('My work').props.onPress());
      assert.equal(h.nav.at(-1)[0], 'ProviderJobs'); assert.equal(h.nav.at(-1)[1].initialTab, 'assigned');
      await act(async () => h.button('View job').props.onPress());
      assert.equal(h.nav.at(-1)[0], 'ProviderJobDetail'); assert.equal(h.nav.at(-1)[1].jobId, 'waiting');
    } finally { await act(async () => h.tree.unmount()); }
  }
});
test('fixed-price empty and failed lists never offer bids or report missing work as zero', async () => {
  for (const failAssigned of [false, true]) {
    const h = await mount('ios', 390, 1.4, 'contractor', false, { marketplace: true, failAssigned });
    try {
      const text = JSON.stringify(h.tree.toJSON());
      assert.equal(h.calls.open, 0); assert.equal(h.button('Browse open jobs'), undefined);
      assert.match(text, failAssigned ? /Assigned jobs are unavailable/ : /No assigned bookings yet/);
      if (failAssigned) assert.match(text, /Unavailable/);
      assert.ok(h.button('My work'));
    } finally { await act(async () => h.tree.unmount()); }
  }
});
test('legacy overview preserves quote navigation and assigned work during feed failure', async () => {
  const h = await mount('android', 390, 1, 'dealer', false, { failOpen: true, jobs: fixedJobs });
  try {
    assert.equal(h.calls.open, 1); assert.equal(h.calls.assigned, 1);
    assert.ok(h.button('Find jobs')); assert.match(JSON.stringify(h.tree.toJSON()), /Existing accepted inspection/);
    await act(async () => h.button('My work').props.onPress());
    assert.equal(h.nav.at(-1)[1].initialTab, 'assigned');
  } finally { await act(async () => h.tree.unmount()); }
});

test('provider overview stays private during recovery and Personal mode', async () => {
  for (const scope of [{profileVerified:false},{userId:'different-account'},{selected:{id:'personal',kind:'personal'}}]) {
    const h=await mount('android',390,1,'dealer',false,{scope,marketplace:true});
    try {
      assert.equal(h.calls.open,0); assert.equal(h.calls.assigned,0);
      assert.doesNotMatch(JSON.stringify(h.tree.toJSON()),/Released share|My active jobs|My recent assigned jobs/);
    } finally { await act(async()=>h.tree.unmount()); }
  }
});
test('Work owners see service setup and pricing; staff retain assigned work', async () => {
  for (const staff of [false,true]) {
    const h=await mount('android',390,1,'dealer',staff,{marketplace:true,jobs:fixedJobs});
    try {
      assert.equal(!!h.button('Service setup'),!staff); assert.equal(!!h.button('Complete service setup'),!staff);
      assert.equal(h.tree.root.findAllByType('PricingEntry').length,staff?0:1);
      assert.ok(h.button('My work')); assert.match(JSON.stringify(h.tree.toJSON()),/Existing accepted inspection/);
    } finally { await act(async()=>h.tree.unmount()); }
  }
});
test('old workplace job callback cannot navigate after generation changes',async()=>{
  const h=await mount('android',390,1,'dealer',false,{marketplace:true,jobs:fixedJobs});
  try {
    const oldCallback=h.button('View job').props.onPress, old=h.scope.getState();
    await act(async()=>h.scope.setState({generation:old.generation+1,selected:{...old.selected,id:'dealer:next',dealerProfileId:'next'}}));
    await act(async()=>oldCallback()); assert.equal(h.nav.length,0);
    await act(async()=>h.button('View job').props.onPress()); assert.equal(h.nav.length,1);
  } finally { await act(async()=>h.tree.unmount()); }
});
test('late old workplace response is discarded after a generation switch',async()=>{
  let resolveOld, reads=0;
  const h=await mount('android',390,1,'dealer',false,{marketplace:true,assignedRead:()=>++reads===1?new Promise(r=>{resolveOld=r}):Promise.resolve({items:[{...fixedJobs[0],id:'current',title:'New workplace job'}],nextCursor:null})});
  try {
    const old=h.scope.getState();
    await act(async()=>h.scope.setState({generation:old.generation+1,selected:{...old.selected,id:'dealer:next',dealerProfileId:'next'}}));
    assert.match(JSON.stringify(h.tree.toJSON()),/New workplace job/);
    await act(async()=>resolveOld({items:[{...fixedJobs[0],id:'old',title:'Previous workplace private job'}],nextCursor:null}));
    assert.doesNotMatch(JSON.stringify(h.tree.toJSON()),/Previous workplace private job/);
  } finally {await act(async()=>h.tree.unmount());}
});