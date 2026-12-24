import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { create as createStore } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { decode } from 'base64-arraybuffer';
import React from 'react';
import { act, create as render } from 'react-test-renderer';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const compiled = new Map();
function compile(path, modules = {}, globals = {}) {
  if (!compiled.has(path)) compiled.set(path, ts.transpileModule(readFileSync(new URL('../src/' + path, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true },
  }).outputText);
  const exports = {};
  runInNewContext(compiled.get(path), {
    exports, require(name) { assert.ok(name in modules, `Unexpected import ${path}: ${name}`); return modules[name]; },
    setTimeout, clearTimeout, setInterval, clearInterval, console, Date, Headers, AbortController, FormData, Uint8Array,
    TypeError, URL, URLSearchParams, process: { env: {} }, __DEV__: false, ...globals,
  });
  return exports;
}
const model = compile('lib/nativeWorkspace.ts');
const routes = compile('lib/workspaceRoutes.ts');
const auctionAccess = compile('lib/workspaceAuctionAccess.ts').workspaceAuctionAccess;
const plain = value => JSON.parse(JSON.stringify(value));
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
const tick = () => new Promise(setImmediate);
async function until(check) { for (let i = 0; i < 20 && !check(); i++) await tick(); assert.ok(check(), 'expected async checkpoint'); }
const jwt = id => 'fixture.' + Buffer.from(JSON.stringify({ sub: id })).toString('base64url') + '.fixture';
const member = (id, role = 'SALES_AGENT', extra = {}) => ({ role, dealerProfile: { id, companyName: id, isVerified: true }, ...extra });
const employee = (id = 'user-a') => ({ id, role: 'BUYER', dealerStaffMemberships: [member('company-a'), member('company-b', 'FINANCE_MANAGER')] });
const owner = (id = 'user-a') => ({ id, role: 'DEALER', dealerProfile: { id: 'own-company', companyName: 'My business', isVerified: true } });

function harness({ profile = employee(), initialToken, respond } = {}) {
  const workspace = compile('store/workspaceStore.ts', { zustand: { create: createStore }, '../lib/nativeWorkspace': model });
  if (profile) workspace.useWorkspaceStore.getState().reconcileProfile(profile);
  let token = initialToken ?? jwt(profile?.id ?? 'user-a');
  let tokenReader = async () => token;
  let redirectCount = 0;
  const calls = [];
  let handler = respond;
  const fetch = async (url, options = {}) => {
    const call = { path: new URL(url).pathname + new URL(url).search, options, headers: new Headers(options.headers) };
    calls.push(call);
    if (handler) { const result = await handler(call); if (result !== undefined) return result; }
    if (call.path === '/dealers/workspace-context') return Response.json({ data: { version: 1, workspace: call.headers.get('X-Carmazium-Workspace') } });
    if (call.path === '/dealers/access') return Response.json({ success: true, data: {
      ownerUserId: 'owner-' + call.headers.get('X-Carmazium-Workspace'),
      dealerProfileId: call.headers.get('X-Carmazium-Workspace')?.replace('dealer:', ''),
      isOwner: false, role: 'SALES_AGENT', isVerified: true, permissions: ['VIEW_TRADE', 'MANAGE_INVENTORY'],
    } });
    return Response.json({ success: true });
  };
  const compatibility = compile('lib/workspaceCompatibility.ts', { '../store/workspaceStore': workspace }, { fetch });
  const api = compile('lib/apiClient.ts', {
    './supabase': { getAccessToken: () => tokenReader() }, './authEvents': { emitAuthRedirect() { redirectCount++; } },
    './network': { isOnline: () => true }, '../store/workspaceStore': workspace,
    './workspaceCompatibility': compatibility, 'base64-arraybuffer': { decode },
  }, { fetch });
  const access = compile('lib/dealerAccessApi.ts', { './apiClient': api, '../store/workspaceStore': workspace });
  const adapter = compile('lib/tradeWorkspaceAdapter.ts', {
    'base64-arraybuffer': { decode }, '../store/workspaceStore': workspace, './nativeWorkspace': model,
  });
  const select = id => workspace.useWorkspaceStore.getState().selectWorkspace(id);
  return { workspace, model, compatibility, api, access, adapter, calls, select,
    setToken(value) { token = value; }, setTokenReader(value) { tokenReader = value; }, respond(value) { handler = value; },
    get redirects() { return redirectCount; },
  };
}

test('only authenticated ownership and active, valid memberships produce Work choices', () => {
  const input = { ...owner(), dealerStaffMemberships: [member('own-company'), member('company-a'), member('company-a'),
    member('inactive', 'ADMIN', { isActive: false }), member('forged', 'OWNER'), member('../unsafe'), null] };
  const choices = model.availableNativeWorkspaces(input);
  assert.deepEqual(plain(choices.map(choice => choice.id)), ['personal', 'dealer:own-company', 'dealer:company-a']);
  assert.equal(choices[1].isOwner, true);
  assert.equal(choices[2].isOwner, false);
  assert.equal(model.availableNativeWorkspaces({ id: 'buyer', role: 'BUYER', dealerProfile: { id: 'unearned' } }).length, 1);
  assert.equal(model.availableNativeWorkspaces({ id: 'admin', role: 'ADMIN' }).length, 0);
});

test('dedicated owner/provider keep Work default; mixed employment starts Personal', () => {
  for (const profile of [owner(), { id: 'provider', role: 'CONTRACTOR' }]) {
    const choices = model.availableNativeWorkspaces(profile);
    assert.notEqual(model.defaultNativeWorkspace(profile, choices).kind, 'personal');
  }
  for (const profile of [employee(), { ...owner(), dealerStaffMemberships: [member('own-company')] }]) {
    assert.equal(model.defaultNativeWorkspace(profile, model.availableNativeWorkspaces(profile)).id, 'personal');
  }
  assert.equal(model.nativeWorkspaceHeader({ id: 'provider', kind: 'provider' }), 'personal');
  assert.equal(model.nativeWorkspaceHeader({ id: 'dealer', kind: 'dealer', isOwner: true }), 'personal');
});

test('selection cannot create a membership, survives same-account refresh, and resets on account/revocation', () => {
  const h = harness(); const store = h.workspace.useWorkspaceStore;
  assert.equal(h.select('dealer:unknown'), false);
  assert.equal(h.select('dealer:company-b'), true);
  const old = h.workspace.captureWorkspace();
  store.getState().reconcileProfile(employee());
  assert.equal(store.getState().selected.id, 'dealer:company-b');
  assert.equal(h.workspace.workspaceIsCurrent(old), true);
  store.getState().reconcileProfile({ ...employee(), dealerStaffMemberships: [member('company-a')] });
  assert.equal(store.getState().selected.id, 'personal');
  assert.equal(h.workspace.workspaceIsCurrent(old), false);
  h.select('dealer:company-a');
  store.getState().reconcileProfile(employee('user-b'));
  assert.equal(store.getState().selected.id, 'personal');
  store.getState().reset();
  assert.equal(store.getState().userId, null);
  assert.equal(store.getState().choices.length, 0);
});

test('membership role/verification changes invalidate existing requests even with the same selected ID', () => {
  const h = harness(); h.select('dealer:company-a');
  const before = h.workspace.captureWorkspace();
  h.workspace.useWorkspaceStore.getState().reconcileProfile({ ...employee(), dealerStaffMemberships: [member('company-a', 'FINANCE_MANAGER')] });
  assert.equal(h.workspace.useWorkspaceStore.getState().selected.id, before.id);
  assert.equal(h.workspace.workspaceIsCurrent(before), false);
});

test('route boundaries and tour content follow intent without creating owner authority', () => {
  const personal = { id: 'personal', kind: 'personal' }, work = { id: 'dealer:a', kind: 'dealer', isOwner: false };
  assert.equal(routes.workspaceRouteRequirement('DealerInventory', personal, true), 'work');
  assert.equal(routes.workspaceRouteRequirement('PartnerDashboard', personal, false), null);
  assert.equal(routes.workspaceRouteRequirement('DealerKYC', work, true), 'owner');
  assert.equal(routes.workspaceRouteRequirement('UnifiedDashboard', work, true), 'personal');
  assert.equal(model.nativeWorkspaceTourRole('buyer', work), 'dealer');
  assert.equal(model.nativeWorkspaceTourRole('dealer', personal), 'buyer');
  assert.equal(model.nativeWorkspaceTourRole('admin', work), 'admin');
});

test('Personal and mismatched workplaces never inherit verified auction bidding permissions', () => {
  const access = { ownerUserId: 'owner-a', dealerProfileId: 'a', isOwner: false, isVerified: true,
    permissions: ['PLACE_BID', 'PAY_AUCTION_FEE', 'MANAGE_INVENTORY'] };
  for (const workspace of [{ id: 'personal', kind: 'personal' }, { id: 'dealer:b', kind: 'dealer', dealerProfileId: 'b' }, { id: 'dealer', kind: 'dealer', isOwner: true }]) {
    const result = auctionAccess(workspace, access, 'employee', 'owner-a');
    assert.equal(result.isDealerVerified, false);
    assert.equal(result.canPlaceBid, false);
    assert.equal(result.canManageSellerAuction, false);
  }
  const ownPersonal = auctionAccess({ id: 'personal', kind: 'personal' }, null, 'employee', 'employee');
  assert.equal(ownPersonal.canManageSellerAuction, true);
  const work = auctionAccess({ id: 'dealer:a', kind: 'dealer', dealerProfileId: 'a' }, access, 'employee', 'owner-a');
  assert.equal(work.canPlaceBid, true);
  assert.equal(work.businessUserId, 'owner-a');
});

test('HTTP actions carry exact selected scope, overwrite forged headers and probe once per generation', async () => {
  const h = harness();
  await h.api.apiClient('/listings/my', { headers: { 'X-Carmazium-Workspace': 'dealer:forged' } });
  await h.api.apiClient('/listings/my');
  assert.equal(h.calls.filter(call => call.path === '/dealers/workspace-context').length, 1);
  assert.equal(h.calls.at(-1).headers.get('X-Carmazium-Workspace'), 'personal');
  h.select('dealer:company-a');
  await h.api.apiClient('/listings', { method: 'POST', body: '{}' });
  assert.equal(h.calls.filter(call => call.path === '/dealers/workspace-context').length, 2);
  assert.equal(h.calls.at(-1).headers.get('X-Carmazium-Workspace'), 'dealer:company-a');
  h.select('dealer:company-b');
  await h.api.apiClient('/listings/my');
  assert.equal(h.calls.at(-1).headers.get('X-Carmazium-Workspace'), 'dealer:company-b');
});

for (const failure of ['forbidden', 'mismatch', 'old-server']) test(`workspace probe ${failure} prevents the actual mutation`, async () => {
  const h = harness({ respond: call => call.path === '/dealers/workspace-context'
    ? failure === 'forbidden' ? new Response('', { status: 403 })
      : failure === 'old-server' ? new Response('', { status: 404 })
        : Response.json({ data: { version: 1, workspace: 'dealer:other' } })
    : undefined });
  h.select('dealer:company-a');
  await assert.rejects(h.api.apiClient('/listings', { method: 'POST', body: '{}' }));
  assert.equal(h.calls.length, 1);
});

test('a token for another account cannot use a selected workplace', async () => {
  const h = harness({ initialToken: jwt('other-user') });
  await assert.rejects(h.api.apiClient('/listings/my'), /signed-in account changed/);
  assert.equal(h.calls.length, 0);
});

test('switching while token lookup is pending prevents dispatch', async () => {
  const h = harness(); const pending = deferred(); h.setTokenReader(() => pending.promise);
  const request = h.api.apiClient('/listings', { method: 'POST', body: '{}' });
  h.select('dealer:company-a'); pending.resolve(jwt('user-a'));
  await assert.rejects(request, /WORKSPACE_CHANGED/);
  assert.equal(h.calls.length, 0);
});

for (const status of [200, 204, 401]) test(`late ${status} response from an old workplace is discarded without replay or sign-out`, async () => {
  const late = deferred(); const h = harness({ respond: call => call.path === '/listings' ? late.promise : undefined });
  h.select('dealer:company-a');
  const request = h.api.apiClient('/listings', { method: 'POST', body: '{}' });
  await until(() => h.calls.some(call => call.path === '/listings'));
  const sent = h.calls.at(-1);
  h.select('dealer:company-b');
  assert.equal(sent.options.signal.aborted, true);
  assert.equal(sent.headers.get('X-Carmazium-Workspace'), 'dealer:company-a');
  late.resolve(status === 200 ? Response.json({ data: { id: 'old-listing' } }) : new Response(null, { status }));
  await assert.rejects(request, /WORKSPACE_CHANGED/);
  assert.equal(h.calls.filter(call => call.path === '/listings').length, 1);
  assert.equal(h.redirects, 0);
});

test('scope changes during successful body parsing are also rejected', async () => {
  const body = deferred(); const h = harness({ respond: call => call.path === '/listings/my'
    ? { ok: true, status: 200, text: () => body.promise } : undefined });
  const request = h.api.apiClient('/listings/my');
  await until(() => h.calls.some(call => call.path === '/listings/my'));
  h.select('dealer:company-a'); body.resolve('{"data":["old"]}');
  await assert.rejects(request, /WORKSPACE_CHANGED/);
});

test('account bootstrap has no business scope and works before profile hydration', async () => {
  const h = harness({ profile: null });
  await h.api.apiClient('/users/me');
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].headers.has('X-Carmazium-Workspace'), false);
  await assert.rejects(h.api.apiClient('/listings/my'), /AUTH_RECOVERY_REQUIRED/);
  assert.equal(h.calls.length, 1, 'unverified profile must not dispatch scoped requests');
});

test('caller cancellation reaches the real fetch without retrying a mutation', async () => {
  const h = harness({ respond: call => call.path === '/listings' ? new Promise((resolve, reject) => {
    call.options.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
  }) : undefined });
  const controller = new AbortController();
  const request = h.api.apiClient('/listings', { method: 'POST', body: '{}', signal: controller.signal });
  await until(() => h.calls.some(call => call.path === '/listings'));
  controller.abort();
  await assert.rejects(request, /REQUEST_CANCELLED/);
  assert.equal(h.calls.filter(call => call.path === '/listings').length, 1);
});

test('dealer access cache is scoped, and a server answer for another business fails closed', async () => {
  const h = harness(); h.select('dealer:company-a');
  assert.equal((await h.access.getDealerAccess()).dealerProfileId, 'company-a');
  await h.access.getDealerAccess();
  assert.equal(h.calls.filter(call => call.path === '/dealers/access').length, 1);
  h.select('dealer:company-b');
  assert.equal((await h.access.getDealerAccess()).dealerProfileId, 'company-b');
  h.respond(call => call.path === '/dealers/access' ? Response.json({ success: true, data: { dealerProfileId: 'company-a', permissions: ['VIEW_TRADE'] } }) : undefined);
  await assert.rejects(h.access.getDealerAccess(true), /selected workplace could not be confirmed/);
});

function authFor(h, authOverrides = {}) {
  return compile('store/authStore.ts', {
    zustand: { create: createStore }, './workspaceStore': h.workspace,
    '../lib/tradeWorkspaceAdapter': h.adapter,
    '../lib/dealerAccessApi': h.access, '../lib/workspaceCompatibility': h.compatibility,
    '../lib/supabase': { supabase: { auth: authOverrides }, hybridStorageAdapter: {} },
    '../lib/authSubscription': { subscribeDeferredAuthChanges() { return () => {}; } },
    '../lib/apiClient': h.api, 'expo-secure-store': { getItemAsync: async () => null },
    '../lib/authEvents': { setAuthRedirectHandler() {}, resetAuthRedirectLatch() {} },
    '../lib/navigationRef': { navigationRef: {} }, '../lib/sellWizardStore': { async detachSellWizardDraft() {} },
  }).useAuthStore;
}
function signedInProfile(profile) {
  return { isAuthenticated: true, isLoading: false, accountRole: profile.role.toLowerCase(), role: 'buyer',
    user: { ...profile, firstName: 'Fixture', lastName: 'Account', email: 'fixture@example.invalid', isDealerStaff: !!profile.dealerStaffMemberships?.length } };
}

test('real auth bridge preserves employee accountRole while switching, and clears scope on sign-out', () => {
  const h = harness({ profile: null }); const auth = authFor(h);
  auth.setState(signedInProfile(employee()));
  assert.equal(h.workspace.useWorkspaceStore.getState().selected.id, 'personal');
  assert.throws(() => auth.getState().setRole('dealer'), /Choose the business/);
  assert.equal(h.workspace.useWorkspaceStore.getState().selected.id, 'personal');
  auth.getState().chooseWorkspace('dealer:company-a');
  assert.equal(h.workspace.useWorkspaceStore.getState().selected.id, 'dealer:company-a');
  assert.equal(auth.getState().accountRole, 'buyer');
  assert.equal(auth.getState().role, 'dealer');
  auth.getState().setRole('buyer');
  assert.equal(h.workspace.useWorkspaceStore.getState().selected.id, 'personal');
  auth.setState({ isAuthenticated: false, user: null });
  assert.equal(h.workspace.useWorkspaceStore.getState().userId, null);
  assert.equal(h.calls.length, 0, 'selection never calls account elevation');
});

test('late membership refresh cannot attach the previous account to a new signed-in account', async () => {
  const pending = deferred(); const h = harness({ profile: null, respond: call => call.path === '/users/me' ? pending.promise : undefined });
  const auth = authFor(h); auth.setState(signedInProfile(employee()));
  const refresh = auth.getState().refreshWorkspaces();
  await until(() => h.calls.length > 0);
  auth.setState(signedInProfile(employee('user-b'))); h.setToken(jwt('user-b'));
  pending.resolve(Response.json({ success: true, data: employee() }));
  await assert.rejects(refresh, /changed/);
  assert.equal(auth.getState().user.id, 'user-b');
  assert.equal(h.workspace.useWorkspaceStore.getState().userId, 'user-b');
});

for (const outcome of ['success', '401', 'network']) test(`cold bootstrap ${outcome} cannot replace or sign out a newer account`, async () => {
  const pending = deferred(); const h = harness({ profile: null, respond: call => call.path === '/users/me' ? pending.promise : undefined });
  const auth = authFor(h, { getSession: async () => ({ data: { session: {
    access_token: jwt('user-a'), user: { id: 'user-a', email_confirmed_at: '2026-12-18' },
  } } }) });
  const initial = auth.getState().initializeAuth();
  await until(() => h.calls.some(call => call.path === '/users/me'));
  h.setToken(jwt('user-b')); auth.setState(signedInProfile(employee('user-b')));
  if (outcome === 'network') pending.reject(new TypeError('fixture disconnected'));
  else pending.resolve(outcome === '401' ? new Response('', { status: 401 }) : Response.json({ success: true, data: employee() }));
  await initial;
  assert.equal(auth.getState().user.id, 'user-b');
  assert.equal(auth.getState().isAuthenticated, true);
  assert.equal(h.workspace.useWorkspaceStore.getState().userId, 'user-b');
  assert.equal(h.redirects, 0);
});

test('bootstrap rejects a profile whose identity does not match its Supabase session before role elevation', async () => {
  const h = harness({ profile: null, respond: call => call.path === '/users/me'
    ? Response.json({ success: true, data: employee('wrong-account') }) : undefined });
  const auth = authFor(h, { getSession: async () => ({ data: { session: {
    access_token: jwt('user-a'), user: { id: 'user-a', email_confirmed_at: '2026-12-18' },
  } } }) });
  await auth.getState().initializeAuth('DEALER');
  assert.equal(auth.getState().isAuthenticated, false);
  assert.equal(h.calls.some(call => call.path === '/users/elevate'), false);
});

for (const method of ['login', 'signup']) test(`late ${method} profile failure leaves the newer signed-in account intact`, async () => {
  const pending = deferred(); const h = harness({ profile: null, respond: call => call.path === '/users/me' ? pending.promise : undefined });
  const fixture = { data: { user: { id: 'user-a', email_confirmed_at: '2026-12-18' }, session: { access_token: jwt('user-a') } }, error: null };
  const auth = authFor(h, { signInWithPassword: async () => fixture, signUp: async () => fixture });
  const initial = auth.getState()[method]('fixture@example.invalid', 'fixture-password', 'Fixture User');
  await until(() => h.calls.some(call => call.path === '/users/me'));
  h.setToken(jwt('user-b')); auth.setState(signedInProfile(employee('user-b')));
  pending.resolve(new Response('', { status: 401 }));
  await assert.rejects(initial, /AUTH_STATE_CHANGED/);
  assert.equal(auth.getState().user.id, 'user-b');
  assert.equal(auth.getState().isAuthenticated, true);
  assert.equal(h.redirects, 0);
});

test('session-expiry sign-out shares the cleanup barrier with the next explicit login', async () => {
  const cleanup = deferred(); let passwordCalls = 0;
  const h = harness({ profile: null, respond: call => call.path === '/users/me'
    ? Response.json({ success: true, data: employee('user-b') }) : undefined });
  const auth = authFor(h, { signOut: () => cleanup.promise,
    getSession: async () => ({ data: { session: { access_token: jwt('user-b'), user: { id: 'user-b' } } }, error: null }),
    signInWithPassword: async () => {
    passwordCalls++; return { data: { user: { id: 'user-b', email_confirmed_at: '2026-12-18' }, session: { access_token: jwt('user-b') } }, error: null };
  } });
  auth.setState(signedInProfile(employee()));
  const logout = auth.getState().forceLogout();
  const login = auth.getState().login('new@example.invalid', 'fixture-password');
  await tick(); assert.equal(passwordCalls, 0);
  h.setToken(jwt('user-b')); cleanup.resolve({ error: null });
  await Promise.all([logout, login]);
  assert.equal(passwordCalls, 1);
  assert.equal(auth.getState().user.id, 'user-b');
  assert.equal(auth.getState().authInitialized, true);
});

function draftsFor(h, initial = new Map()) {
  const values = initial;
  const storage = { async getItem(key) { return values.get(key) ?? null; }, async setItem(key, value) { values.set(key, value); }, async removeItem(key) { values.delete(key); } };
  const drafts = compile('lib/sellWizardStore.ts', {
    zustand: { create: createStore }, 'zustand/middleware': { persist, createJSONStorage },
    '@react-native-async-storage/async-storage': storage, '../store/workspaceStore': h.workspace,
    './apiClient': h.api, './dealerAccessApi': h.access,
  });
  return { ...drafts, storage, values };
}

test('Personal and each workplace use independent durable drafts; no other account is imported', async () => {
  const h = harness(); const d = draftsFor(h);
  await d.loadSellWizardDraftForUser('user-a'); d.useSellWizardStore.getState().updateDraft({ make: 'Personal car' });
  h.select('dealer:company-a'); await d.loadSellWizardDraftForUser('user-a');
  assert.equal(d.useSellWizardStore.getState().make, ''); d.useSellWizardStore.getState().updateDraft({ make: 'Company A car' });
  h.select('dealer:company-b'); await d.loadSellWizardDraftForUser('user-a');
  assert.equal(d.useSellWizardStore.getState().make, '');
  h.select('personal'); await d.loadSellWizardDraftForUser('user-a');
  assert.equal(d.useSellWizardStore.getState().make, 'Personal car');
  h.select('dealer:company-a'); await d.loadSellWizardDraftForUser('user-a');
  assert.equal(d.useSellWizardStore.getState().make, 'Company A car');
  assert.equal(await d.loadSellWizardDraftForUser('user-b'), false);
});

test('v2 drafts remain untouched until an explicit named-workspace recovery choice', async () => {
  const h = harness(); const raw = JSON.stringify({ state: { make: 'Old car', vehicleType: 'CAR', lastStep: 2, declAcknowledged: true } });
  const d = draftsFor(h, new Map([['czm-sell-wizard-v2:user-a', raw]]));
  await d.loadSellWizardDraftForUser('user-a');
  assert.equal(d.useSellWizardStore.getState().make, '');
  assert.equal(await d.recoverPreviousSellerDraftForUser('user-a', async details => {
    assert.match(details.workspaceLabel, /Personal/); return false;
  }), false);
  assert.equal(d.useSellWizardStore.getState().make, '');
  assert.equal(await d.recoverPreviousSellerDraftForUser('user-a', async () => true), true);
  assert.equal(d.useSellWizardStore.getState().make, 'Old car');
  assert.equal(d.useSellWizardStore.getState().declAcknowledged, false);
  assert.equal(d.values.get('czm-sell-wizard-v2:user-a'), raw);
  assert.equal(JSON.parse(d.values.get(d.nativeSellerDraftKey('user-a', 'personal'))).state.make, 'Old car');
});

test('recovering a stored backend edit requires current workplace inventory ownership', async () => {
  let listingId = 'other'; const h = harness({ respond: call => call.path.startsWith('/listings/my')
    ? Response.json({ data: [{ id: listingId }], pagination: { total: 1 } }) : undefined });
  h.select('dealer:company-a');
  const raw = JSON.stringify({ state: { make: 'Business draft', savedListingId: 'old-listing', lastStep: 2 } });
  const d = draftsFor(h, new Map([['czm-sell-wizard-v2:user-a', raw]]));
  await d.loadSellWizardDraftForUser('user-a');
  await assert.rejects(d.recoverPreviousSellerDraftForUser('user-a', async () => true), /could not be confirmed/);
  assert.equal(d.useSellWizardStore.getState().make, '');
  assert.equal(d.values.get('czm-sell-wizard-v2:user-a'), raw);
  listingId = 'old-listing';
  assert.equal(await d.recoverPreviousSellerDraftForUser('user-a', async () => true), true);
  assert.equal(d.useSellWizardStore.getState().savedListingId, 'old-listing');
  assert.equal(h.calls.filter(call => call.path.startsWith('/listings/my')).every(call => call.headers.get('X-Carmazium-Workspace') === 'dealer:company-a'), true);
});

test('a workspace switch while the old-draft confirmation is open prevents import', async () => {
  const h = harness(); const d = draftsFor(h, new Map([['czm-sell-wizard-v2:user-a', JSON.stringify({ state: { make: 'Old car' } })]]));
  await d.loadSellWizardDraftForUser('user-a');
  const decision = deferred(); const recovery = d.recoverPreviousSellerDraftForUser('user-a', () => decision.promise);
  await tick(); h.select('dealer:company-a'); decision.resolve(true);
  await assert.rejects(recovery, /WORKSPACE_CHANGED/);
  assert.equal(d.useSellWizardStore.getState().make, '');
});

test('late storage hydration cannot revive a previous workspace draft', async () => {
  const h = harness(); const d = draftsFor(h); const pending = deferred();
  d.storage.getItem = key => key.endsWith(':personal') ? pending.promise : Promise.resolve(null);
  const hydration = d.loadSellWizardDraftForUser('user-a'); await tick();
  h.select('dealer:company-a');
  pending.resolve(JSON.stringify({ state: { make: 'Old personal draft' } }));
  assert.equal(await hydration, false);
  assert.equal(d.useSellWizardStore.getState().make, '');
  await d.loadSellWizardDraftForUser('user-a');
  assert.equal(d.useSellWizardStore.getState().make, '');
});

function scopeFor(h) {
  const helpers = compile('lib/nativeWorkspaceScope.ts', { '../store/workspaceStore': h.workspace });
  return { ...helpers, scope: helpers.createNativeWorkspaceScope() };
}

// Extract the real callback body, retaining all its conditions and awaited
// operations. The fixture supplies native boundaries; no handler logic is copied.
function actualHandler(path, name, globals) {
  const source = readFileSync(new URL('../src/' + path, import.meta.url), 'utf8');
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TSX);
  let found;
  const visit = node => {
    if (ts.isFunctionDeclaration(node) && node.name?.text === name) found = node;
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name) {
      found = ts.isCallExpression(node.initializer) ? node.initializer.arguments[0] : node.initializer;
    }
    ts.forEachChild(node, visit);
  };
  visit(file); assert.ok(found, name);
  const exports = {};
  runInNewContext(ts.transpileModule('exports.handler = ' + found.getText(file), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, Date, console, FormData: class { append() {} }, ...globals });
  return exports.handler;
}

test('the actual old Start Fresh confirmation cannot clear a newly selected durable draft', async () => {
  const h = harness(); const d = draftsFor(h); const { scope } = scopeFor(h); const alerts = [];
  await d.loadSellWizardDraftForUser('user-a');
  const oldActions = d.bindSellWizardDraftToWorkspace(scope.snapshot);
  const handler = actualHandler('screens/sell/SellCarFlowScreen.tsx', 'handleStartFresh', {
    editMode: false, workspaceScope: scope, clearDraft: oldActions.clearDraft, Alert: { alert: (...args) => alerts.push(args) },
    haptics: { light() {} }, navigation: { replace() { throw Error('old navigation must not run'); } },
  });
  handler(); h.select('dealer:company-a'); await d.loadSellWizardDraftForUser('user-a');
  d.useSellWizardStore.getState().updateDraft({ make: 'Business draft must survive' });
  alerts[0][2].find(button => button.text === 'Start Fresh').onPress();
  oldActions.updateDraft({ make: 'Old completion' });
  assert.equal(d.useSellWizardStore.getState().make, 'Business draft must survive');
  assert.equal(JSON.parse(d.values.get(d.nativeSellerDraftKey('user-a', 'dealer:company-a'))).state.make, 'Business draft must survive');
});

test('actual Confirm Bid callback cannot submit for a different valid dealership', async () => {
  const h = harness(); h.select('dealer:company-a'); const { scope, bindNativeWorkspaceOperations } = scopeFor(h);
  const alerts = []; const noop = () => {};
  const operations = bindNativeWorkspaceOperations(scope, { placeBid: (listingId, amount) => h.api.apiClient('/bids', { method: 'POST', body: JSON.stringify({ listingId, amount }) }) });
  const handler = actualHandler('screens/vehicle/AuctionDetailScreen.tsx', 'handleBid', {
    workspaceScope: scope, bidLoading: false, bidSubmissionInFlightRef: { current: false }, bidConfirmPendingRef: { current: false },
    dealerWorkspace: true, canPlaceBid: true, isDealerVerified: true,
    auction: { status: 'ACTIVE', listingId: 'vehicle', startingBid: 1000, reservePrice: 1200, minIncrement: 50, listing: { status: 'ACTIVE', sellerId: 'other', make: 'Fixture', model: 'Vehicle' } },
    currentUser: { id: 'user-a' }, businessUserId: 'company-a-owner', endTime: new Date(Date.now() + 60_000),
    bidHistory: [], getMinimumAuctionBid: () => 1000, fmt: String,
    setBidError: noop, setBidLoading: noop, setBidAmount: noop, setBidJustAccepted: noop,
    Keyboard: { dismiss: noop }, Alert: { alert: (...args) => alerts.push(args) }, ...operations,
    loadAuctionRef: { current: noop }, haptics: { success: noop },
  });
  handler('1000'); assert.equal(alerts.length, 1);
  h.select('dealer:company-b');
  await alerts[0][2].find(button => button.text === 'Confirm Bid').onPress();
  assert.equal(h.calls.length, 0);
});

for (const change of [false, true]) test(`KYC document picker ${change ? 'rejects a changed account' : 'uploads once for its original account'}`, async () => {
  const pending = deferred(); const h = harness({ profile: owner() }); const helpers = scopeFor(h); const { scope } = helpers;
  const operations = helpers.bindNativeWorkspaceOperations(scope, {
    getDocumentAsync: () => pending.promise, launchImageLibraryAsync: async () => ({ canceled: true }),
    convertAndCompress: async () => { throw Error('PDF must not be compressed'); },
    apiClient: async (...args) => { await h.api.apiClient(...args); return { data: { url: 'https://private.invalid/preview' } }; },
  });
  let previews = 0;
  const handler = actualHandler('screens/main/DealerKYCScreen.tsx', 'handleDocumentCapture', {
    ...operations, workspaceScope: scope, setDocUploading() {}, setDocUrls() { previews++; }, haptics: { medium() {} },
    Alert: helpers.bindNativeWorkspaceAlert(scope, { alert() {} }),
  });
  const task = handler('passport', 'pdf');
  if (change) { h.workspace.useWorkspaceStore.getState().reconcileProfile(owner('user-b')); h.setToken(jwt('user-b')); }
  pending.resolve({ canceled: false, assets: [{ uri: 'file://private.pdf', mimeType: 'application/pdf' }] });
  await task;
  assert.equal(h.calls.filter(call => call.path === '/dealers/kyc/documents/passport').length, change ? 0 : 1);
  assert.equal(previews, change ? 0 : 1);
});

test('BulkImport stops after stale optional DVLA enrichment instead of creating records in the new business', async () => {
  const pending = deferred(); const h = harness({ respond: call => call.path === '/dvla/lookup' ? pending.promise : undefined });
  h.select('dealer:company-a'); const helpers = scopeFor(h); const { scope } = helpers;
  const operations = helpers.bindNativeWorkspaceOperations(scope, { apiClient: h.api.apiClient });
  const handler = actualHandler('components/BulkImportModal.tsx', 'runImport', {
    ...operations, workspaceScope: scope, setCurrent() {}, setImportedCount() {}, setErrorRows() {}, setStatus() {},
  });
  const task = handler([{ vrm: 'AB12CDE', price: 1000, mileage: 100, images: [] }, { vrm: 'CD12EFG' }]);
  await until(() => h.calls.some(call => call.path === '/dvla/lookup'));
  h.select('dealer:company-b'); pending.resolve(Response.json({ make: 'Old vehicle' })); await task;
  assert.equal(h.calls.filter(call => call.path === '/listings').length, 0);
  assert.equal(h.calls.filter(call => call.path === '/dvla/lookup').length, 1);
});

for (const name of ['handlePickProfilePhoto', 'handlePickDealerLogo']) test(`actual Settings ${name} stops after an old picker returns`, async () => {
  const pending = deferred(); const h = harness(); const helpers = scopeFor(h); const { scope } = helpers;
  let operations = 0;
  const handler = actualHandler('screens/main/SettingsScreen.tsx', name, {
    workspaceScope: scope, profileLoaded: true, uploadingPhoto: false, uploadingLogo: false,
    ImagePicker: { launchImageLibraryAsync: () => pending.promise },
    convertAndCompress: async () => { operations++; }, uploadToStorage: async () => { operations++; }, apiClient: async () => { operations++; },
  });
  const task = handler(); h.select('dealer:company-a'); pending.resolve({ canceled: false, assets: [{ uri: 'file://old.jpg' }] }); await task;
  assert.equal(operations, 0);
});

test('native alert guard preserves current callbacks/this/options and cancels stale awaiting decisions exactly once', async () => {
  const h = harness({ profile: null }); const dialogs = []; let pressed = 0, dismissed = 0;
  const Alert = { alert(...args) { assert.equal(this, Alert); dialogs.push(args); } };
  const { installWorkspaceAlertGuard } = compile('lib/workspaceAlertGuard.ts', { 'react-native': { Alert }, '../store/workspaceStore': h.workspace });
  const original = Alert.alert; const uninstall = installWorkspaceAlertGuard();
  assert.equal(installWorkspaceAlertGuard(), uninstall);
  Alert.alert('Cold informational alert', 'message', [{ text: 'OK', onPress(value) { pressed++; assert.equal(value, 'fixture'); } }], { cancelable: true, userInterfaceStyle: 'dark' });
  dialogs[0][2][0].onPress('fixture'); assert.equal(pressed, 1);
  assert.equal(dialogs[0][3].cancelable, true); assert.equal(dialogs[0][3].userInterfaceStyle, 'dark');
  const answer = new Promise(resolve => Alert.alert('Confirm', 'old action', [{ text: 'Confirm', onPress() { pressed++; resolve(true); } }], {
    cancelable: false, onDismiss() { dismissed++; resolve(false); },
  }));
  h.workspace.useWorkspaceStore.getState().reconcileProfile(employee());
  assert.equal(await answer, false);
  dialogs[1][2][0].onPress(); dialogs[1][3].onDismiss();
  assert.equal(pressed, 1); assert.equal(dismissed, 1);
  uninstall(); assert.equal(Alert.alert, original);
});

test('an upload started in another workspace cannot return a URL for a new form', async () => {
  const h = harness(); const uploaded = deferred(); let uploads = 0;
  const storage = compile('lib/storageHelper.ts', {
    'expo-image-manipulator': {}, 'expo-file-system/legacy': { readAsStringAsync: async () => 'AA==', EncodingType: { Base64: 'base64' } },
    'base64-arraybuffer': { decode }, '../store/workspaceStore': h.workspace,
    './supabase': { supabase: { storage: { from: () => ({ upload() { uploads++; return uploaded.promise; }, getPublicUrl() { throw Error('stale URL must not be read'); } }) } } },
  });
  const result = storage.uploadToStorage('file://fixture', 'listings', 'user-a/photo.jpg');
  await until(() => uploads === 1); h.select('dealer:company-a');
  uploaded.resolve({ data: { path: 'user-a/photo.jpg' }, error: null });
  await assert.rejects(result, /WORKSPACE_CHANGED/);
});

test('workspace selector confirms a real membership and rejects a stale confirmation', async () => {
  const h = harness(); const alerts = [];
  const { WorkspaceSelector } = compile('components/WorkspaceSelector.tsx', {
    react: React, 'react-native': { View: 'View', Text: 'Text', TouchableOpacity: 'TouchableOpacity', ScrollView: 'ScrollView', Modal: 'Modal',
      StyleSheet: { create: value => value }, Alert: { alert: (...args) => alerts.push(args) } },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) },
    '../store/authStore': { useAuthStore: selector => selector({ refreshWorkspaces: async () => {} }) },
    '../store/workspaceStore': h.workspace, '../constants/colors': { Colors: {} },
    '../constants/typography': { FontFamily: {}, FontSize: {} }, '../constants/spacing': { Radius: {}, Spacing: {} },
    './BrandIcon': { Ionicons: 'Icon' },
  });
  let tree; await act(async () => { tree = render(React.createElement(WorkspaceSelector)); });
  await act(async () => tree.root.findByProps({ accessibilityLabel: 'Work · company-a' }).props.onPress());
  assert.equal(h.workspace.useWorkspaceStore.getState().selected.id, 'personal');
  await act(async () => alerts.at(-1)[2][1].onPress());
  assert.equal(h.workspace.useWorkspaceStore.getState().selected.id, 'dealer:company-a');
  await act(async () => tree.root.findByProps({ accessibilityLabel: 'Work · company-b' }).props.onPress());
  await act(async () => h.workspace.useWorkspaceStore.getState().reconcileProfile({ ...employee(), dealerStaffMemberships: [member('company-a')] }));
  await act(async () => alerts.at(-1)[2][1].onPress());
  assert.equal(h.workspace.useWorkspaceStore.getState().selected.id, 'dealer:company-a');
  assert.ok(tree.root.findAllByProps({ accessibilityRole: 'alert' }).length > 0);
  await act(async () => tree.unmount());
});

test('unmounting during a chat token read prevents an orphan connection after workspace switch', async () => {
  const h = harness(); const pending = deferred(); let connections = 0; let tokenReads = 0;
  const auth = authFor(h); auth.setState(signedInProfile(employee()));
  const { ChatProvider } = compile('context/ChatContext.tsx', {
    react: React, 'socket.io-client': { io() { connections++; throw Error('orphan socket'); } },
    '../store/authStore': { useAuthStore: auth },
    '../lib/chatApi': { getChatRooms: async () => [], getUnreadCount: async () => 0 },
    '../lib/supabase': { getAccessToken: () => { tokenReads++; return pending.promise; } }, '../store/workspaceStore': h.workspace,
    '../lib/tradeWorkspaceAdapter': h.adapter,
    '../lib/useNativeWorkspace': compile('lib/useNativeWorkspace.ts', { react: React, './tradeWorkspaceAdapter': h.adapter }),
    '../lib/chatSocketScope': compile('lib/chatSocketScope.ts', {}, { atob, fetch: async () => { throw Error('Unexpected workspace network call'); } }),
  });
  let tree; await act(async () => { tree = render(React.createElement(ChatProvider, null, React.createElement('Text'))); });
  assert.ok(tokenReads > 0, 'the original socket attempt must be awaiting its token');
  await act(async () => { h.select('dealer:company-a'); tree.unmount(); });
  await act(async () => { pending.resolve(jwt('user-a')); await tick(); });
  assert.equal(connections, 0);
});
