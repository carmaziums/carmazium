import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const root = new URL('../../../', import.meta.url);
function compile(path, modules, globals = {}) {
  const code = ts.transpileModule(readFileSync(new URL(path, root), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {}; runInNewContext(code, { exports, require: name => { assert.ok(name in modules, name); return modules[name]; }, process: {env:{NEXT_PUBLIC_BUSINESS_DASHBOARD_ENABLED:'false'}}, ...globals }); return exports;
}
const prefs = compile('src/lib/dashboardPreferences.ts', {});
const catalog = JSON.parse(readFileSync(new URL('src/data/dashboardCards.json', root), 'utf8'));
async function harness(mode = 'personal', permissions = []) {
  const saved = new Map(); let account = 'buyer-a', fail = false;
  const modules = {
    'react/jsx-runtime': await import('react/jsx-runtime'), react: React,
    './BusinessDashboardCards': { BusinessDashboardCards: () => { throw Error('Disabled unified dashboard must not render in legacy compatibility tests'); } },
    'next/link': 'a', 'lucide-react': new Proxy({}, { get: () => 'svg' }),
    '@/context/AuthContext': { useAuth: () => ({ user: { id: account } }) },
    '@/context/DealerAccessContext': { useDealerAccess: () => ({ loading: false, hasPermission: p => permissions.includes(p) }) },
    '@/components/ui/Button': { Button: 'button' }, '@/data/dashboardCards.json': catalog,
    '@/lib/dashboardPreferences': prefs,
  };
  modules['./DashboardMetricCard'] = compile('src/components/dashboard/DashboardMetricCard.tsx', modules);
  modules['./BusinessDashboardCards.module.css'] = { container:'container',grid:'grid',editing:'editing',wide:'wide' };
  const { DashboardCards } = compile('src/components/dashboard/DashboardCards.tsx', modules, { window:{addEventListener(){},removeEventListener(){}},document:{addEventListener(){},removeEventListener(){}},requestAnimationFrame:fn=>fn(),localStorage: { getItem: key => saved.get(key), setItem: (key, value) => { if (fail) throw Error('storage'); saved.set(key, value); } } });
  let tree; await act(async () => { tree = create(React.createElement(DashboardCards, { mode })); });
  const button = label => tree.root.findAllByType('button').find(n => n.props['aria-label'] === label || n.props.children === label);
  const cards = () => tree.root.findAllByType('a').map(n => n.props['aria-label']);
  return { tree, button, cards, saved, fail: v => { fail = v; }, switch: async next => { account = next; await act(async () => tree.update(React.createElement(DashboardCards, { mode }))); } };
}
test('website cards preserve visibility/order per account and restore after a fresh mount', async () => {
  const h = await harness(); assert.equal(h.cards().length, catalog.personal.length);
  await act(async () => h.button('Customise dashboard').props.onClick());
  await act(async () => h.button('Show My Cars').props.onClick());
  await act(async () => h.button('Move Messages earlier').props.onClick());
  await act(async () => h.button('Save layout').props.onClick());
  assert.ok(!h.cards().includes('My Cars')); const order = h.cards();
  await h.switch('buyer-b'); assert.ok(h.cards().includes('My Cars'));
  await h.switch('buyer-a'); assert.deepEqual(h.cards(), order);
  await act(async () => h.tree.unmount());
});
test('website staff permission filtering matches native cards and offers-only fallback', async () => {
  const h = await harness('dealer', ['VIEW_INVENTORY', 'MANAGE_OFFERS']);
  assert.ok(h.cards().includes('Stock')); assert.ok(h.cards().includes('Bids & Offers'));
  for (const name of ['Team', 'Analytics', 'Add Vehicle', 'Guest Enquiries', 'Live Auctions', 'Purchases']) assert.ok(!h.cards().includes(name), name);
  assert.equal(h.tree.root.findAllByType('a').find(n => n.props['aria-label'] === 'Bids & Offers').props.href, '/dashboard/dealer/my-offers');
  await act(async () => h.tree.unmount());
});
test('website failed preference writes remain visible and can be retried', async () => {
  const h = await harness(); h.fail(true);
  await act(async () => h.button('Customise dashboard').props.onClick());
  await act(async () => h.button('Show My Cars').props.onClick());
  assert.equal(h.saved.size,0);
  await act(async () => h.button('Save layout').props.onClick());
  assert.ok(h.tree.root.findAll(n => n.props.role === 'alert').length);
  assert.ok(h.button('Save layout'));
  h.fail(false); await act(async () => h.button('Save layout').props.onClick());
  assert.ok(JSON.parse(h.saved.get('carmazium:dashboard:v1:buyer-a:personal')).hidden.includes('user-cars'));
  await act(async () => h.tree.unmount());
});

test('website Cancel discards edits and leaves persisted preferences unchanged',async()=>{
 const h=await harness();const initial=h.cards();
 await act(async()=>h.button('Customise dashboard').props.onClick());
 await act(async()=>h.button('Show My Cars').props.onClick());
 await act(async()=>h.button('Move Messages earlier').props.onClick());
 await act(async()=>h.button('Cancel').props.onClick());
 assert.deepEqual(h.cards(),initial);assert.equal(h.saved.size,0);
 await act(async()=>h.tree.unmount());
});

test('website colour choice persists per account and reset restores category defaults', async () => {
  const h = await harness();
  const card = () => h.tree.root.findAllByType('a').find(n => n.props['aria-label'] === 'My Cars');
  assert.equal(card().props.style.backgroundColor, prefs.dashboardThemeColors.rose);
  await act(async () => h.button('Customise dashboard').props.onClick());
  const article = h.tree.root.findAllByType('article').find(n => n.props['data-card-id'] === 'user-cars');
  const select = article.findAllByType('select').find(n => n.props.value === 'rose');
  await act(async () => select.props.onChange({target:{value:'teal'}}));
  await act(async () => h.button('Save layout').props.onClick());
  assert.equal(card().props.style.backgroundColor, prefs.dashboardThemeColors.teal);
  await h.switch('buyer-b'); assert.equal(card().props.style.backgroundColor, prefs.dashboardThemeColors.rose);
  await h.switch('buyer-a'); assert.equal(card().props.style.backgroundColor, prefs.dashboardThemeColors.teal);
  await act(async () => h.button('Customise dashboard').props.onClick());
  await act(async () => h.button('Reset to default').props.onClick());
  await act(async () => h.button('Save layout').props.onClick());
  assert.equal(card().props.style.backgroundColor, prefs.dashboardThemeColors.rose);
  await act(async () => h.tree.unmount());
});
