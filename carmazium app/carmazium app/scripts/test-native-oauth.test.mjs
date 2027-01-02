import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createMutableStore, workspaceAuthModules } from './helpers/native-workspace-harness.mjs';

const source = new URL('../src/', import.meta.url);
const compiled = new Map();
const callback = 'carmazium://auth/callback';
const tokens = '#access_token=fixture-access&refresh_token=fixture-refresh';

function compile(path, modules, globals) {
  if (!compiled.has(path)) compiled.set(path, ts.transpileModule(readFileSync(new URL(path, source), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText);
  const exports = {};
  runInNewContext(compiled.get(path), {
    exports,
    require: name => { assert.ok(name in modules, `Unexpected import: ${name}`); return modules[name]; },
    URLSearchParams, Date, ...globals,
  });
  return exports;
}


test('only Apple sends its provider grant to the backend, never the Supabase refresh token', async () => {
  for (const provider of ['apple','google']) {
    const requests = [];
    const h = harness({ enableGrants: true, sendGrant: async (...args) => { requests.push(args); return {ok:true}; },
      result: { type: 'success', url: callback + tokens + '&provider_refresh_token=fixture-grant' } });
    assert.equal(await h.signInWithNativeOAuth(provider), 'signed-in');
    assert.equal(requests.length, provider === 'apple' ? 1 : 0);
    if (requests.length) {
      const [url, request] = requests[0];
      assert.equal(url, 'https://carmazium-hjoh9w.fly.dev/auth/apple-grant');
      assert.equal(JSON.parse(request.body).refreshToken, 'fixture-grant');
      assert.equal(request.redirect, 'error');
      assert.equal(request.headers.Authorization, 'Bearer fixture-access');
    }
  }
});

function harness(options = {}) {
  let state, authListener, oauth;
  let session = options.previousSession ?? null;
  let sessionReads = 0;
  let now = Date.now();
  const oauthRequests = [], browserRequests = [], installedSessions = [], exchangedCodes = [], apiCalls = [], passwordRequests = [], signupRequests = [];
  const timers = new Map(); let nextTimer = 0;
  const globals = {
    process: { env: { EXPO_PUBLIC_APPLE_GRANTS: options.enableGrants ? 'true' : 'false' } },
    AbortController, fetch: options.sendGrant,
    setTimeout(fn, delay) { timers.set(++nextTimer, { fn, delay }); return nextTimer; },
    clearTimeout(id) { timers.delete(id); },
    console: { warn() {} },
    Date: class extends Date { static now() { return now; } },
  };
  const profile = {
    id: 'fixture-user', email: 'test@example.invalid', role: 'BUYER',
    firstName: 'Test', lastName: 'User', phone: '07000000000', location: 'London', postcode: 'SW1A 1AA',
    ...options.profile,
  };
  const makeSession = () => ({
    access_token: 'fixture-access', refresh_token: 'fixture-refresh',
    user: { id: profile.id, email: profile.email, email_confirmed_at: options.unverified ? null : '2026-12-18' },
  });
  const emit = (event, current = session) => authListener?.(event, current);
  const auth = {
    onAuthStateChange(listener) {
      authListener = listener;
      return { data: { subscription: { unsubscribe() { authListener = null; } } } };
    },
    async signInWithOAuth(request) {
      oauthRequests.push(request);
      return { data: { url: 'https://auth.example.invalid/authorize', ...options.oauthData }, error: options.oauthError ?? null };
    },
    async signInWithPassword(request) {
      passwordRequests.push(request);
      session = makeSession(); emit('SIGNED_IN');
      return { data: { session, user: session.user }, error: null };
    },
    async signUp(request) {
      signupRequests.push(request);
      session = makeSession(); emit('SIGNED_IN');
      return { data: { session, user: session.user }, error: null };
    },
    async setSession(value) {
      installedSessions.push(value);
      if (options.sessionError) return { data: { session: null }, error: options.sessionError };
      session = makeSession(); emit('SIGNED_IN');
      return { data: { session }, error: null };
    },
    async exchangeCodeForSession(code) {
      exchangedCodes.push(code);
      if (options.exchangeError) return { data: { session: null }, error: options.exchangeError };
      session = makeSession(); emit('SIGNED_IN');
      return { data: { session }, error: null };
    },
    async getSession() { sessionReads++; return { data: { session }, error: null }; },
    async signOut() { await options.signOutGate; session = null; emit('SIGNED_OUT'); return { error: null }; },
  };
  const supabase = { auth };
  const subscription = compile('lib/authSubscription.ts', { './supabase': { supabase } }, globals);
  const { useAuthStore } = compile('store/authStore.ts', {
    ...workspaceAuthModules(compile),
    zustand: { create(factory) { const store = createMutableStore(factory); state = store.getState(); return store; } },
    '../lib/supabase': { supabase, hybridStorageAdapter: {} },
    '../lib/authSubscription': subscription,
    '../lib/apiClient': { async apiClient(path, request) {
      apiCalls.push({ path, request });
      if (path === '/auth/logout') await options.logoutGate;
      if (path === '/users/me') {
        await options.profileGate;
        if (options.profileError) throw options.profileError;
        return { success: !options.emptyProfile, data: options.emptyProfile ? null : { ...profile } };
      }
      if (path === '/users/elevate') {
        if (options.elevationError) throw options.elevationError;
        profile.role = JSON.parse(request.body).newRole;
      }
      return { success: true };
    } },
    'expo-secure-store': { async getItemAsync() { return null; } },
    '../lib/authEvents': { setAuthRedirectHandler() {}, resetAuthRedirectLatch() {} },
    '../lib/navigationRef': { navigationRef: {} },
    '../lib/sellWizardStore': { async detachSellWizardDraft() {} },
  }, globals);
  oauth = compile('lib/nativeOAuth.ts', {
    './supabase': { supabase },
    '../store/authStore': { useAuthStore },
    'expo-web-browser': { async openAuthSessionAsync(url, redirectTo) {
      browserRequests.push({ url, redirectTo });
      if (options.openBrowser) return options.openBrowser({ url, redirectTo, oauth });
      return options.result ?? { type: 'success', url: redirectTo + tokens };
    } },
  }, globals);
  state.subscribeToAuthChanges();

  return {
    options, state, auth, useAuthStore, replaceSession(value) { session = value; }, oauthRequests, browserRequests, installedSessions, exchangedCodes, apiCalls, passwordRequests, signupRequests,
    ...oauth,
    get sessionReads() { return sessionReads; },
    get session() { return session; },
    emitAuth: emit,
    advanceClock(ms) { now += ms; },
    fireTimers(delay) {
      for (const [id, timer] of [...timers.entries()]) if (timer.delay === delay) { timers.delete(id); timer.fn(); }
    },
    async flushDeferred() {
      for (;;) {
        const queued = [...timers.entries()].filter(([, value]) => value.delay === 0);
        if (!queued.length) break;
        for (const [id, { fn }] of queued) { timers.delete(id); fn(); }
        await new Promise(setImmediate);
      }
    },
    expireCallbacks() {
      for (const [id, { fn, delay }] of [...timers.entries()]) if (delay === 60_000) { timers.delete(id); fn(); }
    },
  };
}

for (const provider of ['google', 'apple']) {
  test(`${provider} signs in through one in-app auth session and hydrates once`, async () => {
    const h = harness();
    assert.equal(await h.signInWithNativeOAuth(provider), 'signed-in');
    await h.flushDeferred();
    assert.equal(h.oauthRequests.length, 1);
    assert.equal(h.oauthRequests[0].provider, provider);
    assert.equal(h.oauthRequests[0].options.redirectTo, callback);
    assert.equal(h.oauthRequests[0].options.skipBrowserRedirect, true);
    assert.equal(h.browserRequests[0].redirectTo, callback);
    assert.equal(h.installedSessions.length, 1);
    assert.equal(h.installedSessions[0].access_token, 'fixture-access');
    assert.equal(h.apiCalls.filter(call => call.path === '/users/me').length, 1);
    assert.equal(h.state.isAuthenticated, true);
    assert.equal(h.state.isLoading, false);
  });
}

test('a superseded OAuth profile cannot replace or sign out the newer account', async () => {
  let release;
  const profileGate = new Promise(resolve => { release = resolve; });
  const h = harness({ profileGate });
  const pending = h.signInWithNativeOAuth('google');
  for (let i = 0; i < 20 && !h.apiCalls.some(call => call.path === '/users/me'); i++) await new Promise(setImmediate);
  assert.ok(h.apiCalls.some(call => call.path === '/users/me'));
  h.replaceSession({ access_token: 'new-access', user: { id: 'new-user', email_confirmed_at: '2026-12-18' } });
  h.useAuthStore.setState({ isAuthenticated: true, user: { id: 'new-user', email: 'new@example.invalid' }, accountRole: 'buyer' });
  release();
  await assert.rejects(pending, /Another account replaced/);
  assert.equal(h.state.user.id, 'new-user');
  assert.equal(h.state.isAuthenticated, true);
  assert.equal(h.session.user.id, 'new-user');
  assert.equal(h.apiCalls.filter(call => call.path === '/auth/logout').length, 0);
});

test('Partner registration preserves the selected role through one profile initialization', async () => {
  const h = harness();
  assert.equal(await h.signInWithNativeOAuth('apple', 'DEALER'), 'signed-in');
  await h.flushDeferred();
  assert.equal(h.oauthRequests[0].options.redirectTo, callback + '?role=DEALER');
  assert.equal(h.browserRequests[0].redirectTo, callback + '?role=DEALER');
  assert.equal(h.apiCalls.filter(call => call.path === '/auth/supabase-session').length, 1);
  assert.equal(h.apiCalls.filter(call => call.path === '/users/elevate').length, 1);
  assert.equal(h.state.accountRole, 'dealer');
});

test('a callback cannot replace the Personal Account choice with a dealer role', async () => {
  const h = harness({ result: { type: 'success', url: callback + '?role=DEALER' + tokens } });
  assert.equal(await h.signInWithNativeOAuth('google', 'BUYER'), 'signed-in');
  assert.equal(h.state.accountRole, 'buyer');
  assert.equal(h.apiCalls.filter(call => call.path === '/users/elevate').length, 0);
});

test('Android Linking callbacks defer during authentication and after its promise resolves', async () => {
  const returnedUrl = callback + tokens;
  const h = harness({ openBrowser: async ({ oauth }) => {
    assert.equal(oauth.shouldDeferNativeOAuthCallback(returnedUrl), true);
    assert.equal(oauth.shouldDeferNativeOAuthCallback('carmazium://reset-password#type=recovery&access_token=recovery'), true);
    assert.equal(oauth.shouldDeferNativeOAuthCallback(callback + '#type=signup&access_token=verify'), true);
    assert.equal(oauth.shouldDeferNativeOAuthCallback('carmazium://auctions'), false);
    return { type: 'success', url: returnedUrl };
  } });
  await h.signInWithNativeOAuth('google');
  assert.equal(h.shouldDeferNativeOAuthCallback(returnedUrl), true);
  assert.equal(h.installedSessions.length, 1);
  h.expireCallbacks();
  assert.equal(h.shouldDeferNativeOAuthCallback(returnedUrl), false, 'completed callback credentials are kept only briefly');
});

for (const type of ['cancel', 'dismiss']) {
  test(`${type} leaves the account signed out and permits another attempt`, async () => {
    const h = harness({ result: { type } });
    assert.equal(await h.signInWithNativeOAuth('apple'), 'cancelled');
    assert.equal(h.installedSessions.length, 0);
    assert.equal(h.apiCalls.length, 0);
    assert.equal(h.state.isAuthenticated, false);
    assert.equal(h.state.isLoading, false);
    delete h.options.result;
    assert.equal(await h.signInWithNativeOAuth('apple'), 'signed-in');
  });
}

test('rapid repeated calls cannot launch a second provider session', async () => {
  let finish;
  const h = harness({ openBrowser: () => new Promise(resolve => { finish = resolve; }) });
  const first = h.signInWithNativeOAuth('google');
  assert.equal(await h.signInWithNativeOAuth('apple'), 'busy');
  await new Promise(setImmediate);
  assert.equal(h.oauthRequests.length, 1);
  assert.equal(h.browserRequests.length, 1);
  finish({ type: 'cancel' });
  assert.equal(await first, 'cancelled');
  assert.equal(h.state.isLoading, false);
});

test('PKCE callback exchanges the code exactly once', async () => {
  const h = harness({ result: { type: 'success', url: callback + '?code=fixture-code' } });
  assert.equal(await h.signInWithNativeOAuth('google'), 'signed-in');
  await h.flushDeferred();
  assert.deepEqual(h.exchangedCodes, ['fixture-code']);
  assert.equal(h.installedSessions.length, 0);
  assert.equal(h.apiCalls.filter(call => call.path === '/users/me').length, 1);
});

test('an exchange failure cannot be rescued by an unrelated saved session', async () => {
  const h = harness({
    result: { type: 'success', url: callback + '?code=invalid' },
    previousSession: { access_token: 'old', user: { id: 'someone-else' } },
    exchangeError: new Error('Expired authorization code'),
  });
  await assert.rejects(h.signInWithNativeOAuth('google'), /Expired authorization code/);
  assert.equal(h.sessionReads, 0);
  assert.equal(h.apiCalls.length, 0);
  assert.equal(h.state.isLoading, false);
});

for (const [description, url] of [
  ['missing credentials', callback],
  ['missing refresh token', callback + '#access_token=fixture'],
  ['missing access token', callback + '#refresh_token=fixture'],
  ['mixed code and tokens', callback + '?code=fixture' + tokens],
  ['different route', 'carmazium://other' + tokens],
  ['different scheme', 'https://carmazium.com/auth/callback' + tokens],
  ['email action', callback + '#type=recovery&access_token=a&refresh_token=b'],
]) {
  test(`${description} cannot install an OAuth session`, async () => {
    const h = harness({ result: { type: 'success', url } });
    await assert.rejects(h.signInWithNativeOAuth('apple'));
    assert.equal(h.installedSessions.length, 0);
    assert.equal(h.exchangedCodes.length, 0);
    assert.equal(h.apiCalls.length, 0);
    assert.equal(h.state.isLoading, false);
  });
}

test('provider error descriptions are decoded once and do not become sessions', async () => {
  const h = harness({ result: { type: 'success', url: callback + '?error=access_denied&error_description=100%25+cancelled' } });
  await assert.rejects(h.signInWithNativeOAuth('google'), /100% cancelled/);
  assert.equal(h.installedSessions.length, 0);
  assert.equal(h.state.isLoading, false);
});

test('OAuth-start and session-installation errors both release the single-flight guard', async () => {
  const h = harness({ oauthError: new Error('Provider unavailable') });
  await assert.rejects(h.signInWithNativeOAuth('google'), /Provider unavailable/);
  assert.equal(h.browserRequests.length, 0);
  delete h.options.oauthError;
  h.options.sessionError = new Error('Invalid session');
  await assert.rejects(h.signInWithNativeOAuth('google'), /Invalid session/);
  assert.equal(h.state.isLoading, false);
  assert.equal(h.apiCalls.length, 0);
  delete h.options.sessionError;
  assert.equal(await h.signInWithNativeOAuth('google'), 'signed-in');
});

test('an unsafe authorization URL is never passed to the browser', async () => {
  const h = harness({ oauthData: { url: 'javascript:unexpected' } });
  await assert.rejects(h.signInWithNativeOAuth('google'), /service is unavailable/);
  assert.equal(h.browserRequests.length, 0);
  assert.equal(h.state.isLoading, false);
});

test('profile failure is reported once without queued role-less hydration, then can be retried', async () => {
  const h = harness({ profileError: new Error('Profile service unavailable') });
  await assert.rejects(h.signInWithNativeOAuth('apple', 'DEALER'), /Profile service unavailable/);
  await h.flushDeferred();
  assert.equal(h.apiCalls.filter(call => call.path === '/users/me').length, 1);
  assert.equal(h.state.isAuthenticated, false);
  assert.equal(h.state.isLoading, false);
  delete h.options.profileError;
  assert.equal(await h.signInWithNativeOAuth('apple', 'DEALER'), 'signed-in');
  await h.flushDeferred();
  assert.equal(h.state.accountRole, 'dealer');
});

test('an empty profile response is not presented as a successful sign-in', async () => {
  const h = harness({ emptyProfile: true });
  await assert.rejects(h.signInWithNativeOAuth('apple'), /account could not be loaded/);
  await h.flushDeferred();
  assert.equal(h.apiCalls.filter(call => call.path === '/users/me').length, 1);
  assert.equal(h.state.isAuthenticated, false);
});

test('failed Partner registration does not silently sign the user in as a Personal Account', async () => {
  const h = harness({ elevationError: new Error('Partner registration unavailable') });
  await assert.rejects(h.signInWithNativeOAuth('apple', 'DEALER'), /Partner registration unavailable/);
  await h.flushDeferred();
  assert.equal(h.state.isAuthenticated, false);
  assert.equal(h.apiCalls.filter(call => call.path === '/auth/supabase-session').length, 1);
  assert.equal(h.session, null, 'failed Partner setup must remove its installed session');
  h.advanceClock(20_000);
  h.emitAuth('TOKEN_REFRESHED', h.session);
  await h.flushDeferred();
  await h.state.initializeAuth();
  assert.equal(h.state.isAuthenticated, false, 'later refresh/startup cannot sign in as a buyer');
  assert.equal(h.apiCalls.filter(call => call.path === '/users/elevate').length, 1);
});

for (const method of ['oauth', 'password', 'signup']) {
  test(`${method} waits for an overlapping old logout before creating another session`, async () => {
    let releaseLogout;
    const h = harness({ logoutGate: new Promise(resolve => { releaseLogout = resolve; }) });
    const oldLogout = h.state.logout();
    const nextSignIn = method === 'oauth'
      ? h.signInWithNativeOAuth('google')
      : method === 'password'
        ? h.state.login('new@example.invalid', 'fixture-password')
        : h.state.signup('new@example.invalid', 'fixture-password', 'New User');
    await new Promise(setImmediate);
    assert.equal(h.oauthRequests.length + h.passwordRequests.length + h.signupRequests.length, 0);
    releaseLogout();
    await oldLogout; await nextSignIn; await h.flushDeferred();
    assert.equal(h.state.isAuthenticated, true);
    assert.ok(h.session);
    assert.equal(h.state.isLoading, false);
  });
}

test('a timed-out logout still blocks new sign-in until its underlying Supabase cleanup settles', async () => {
  let releaseSignOut;
  const h = harness({ signOutGate: new Promise(resolve => { releaseSignOut = resolve; }) });
  const oldLogout = h.state.logout();
  await new Promise(setImmediate);
  h.fireTimers(5000);
  await oldLogout;
  const nextSignIn = h.signInWithNativeOAuth('apple');
  await new Promise(setImmediate);
  assert.equal(h.oauthRequests.length, 0);
  releaseSignOut();
  await nextSignIn; await h.flushDeferred();
  assert.equal(h.state.isAuthenticated, true);
  assert.ok(h.session);
});

test('the cold-start handler ignores credentials on unrelated routes and schemes', async () => {
  const h = harness();
  for (const url of ['carmazium://buy-cars/unrelated?role=DEALER' + tokens, 'https://example.invalid/auth/callback' + tokens]) {
    assert.equal(await h.completeNativeAuthCallback(url), 'ignored');
  }
  assert.equal(h.installedSessions.length, 0);
  assert.equal(h.apiCalls.length, 0);
});

test('the cold-start handler rejects invalid sessions without stale-session or URL-role fallback', async () => {
  const h = harness({ previousSession: { access_token: 'old', user: { id: 'old-user' } }, sessionError: new Error('Invalid tokens') });
  await assert.rejects(h.completeNativeAuthCallback(callback + '?role=DEALER' + tokens), /Invalid tokens/);
  assert.equal(h.sessionReads, 0);
  assert.equal(h.apiCalls.length, 0);
});

test('valid cold-start callbacks are consumed once and never upgrade a role from URL parameters', async () => {
  const h = harness();
  const url = callback + '?role=DEALER' + tokens;
  const first = h.completeNativeAuthCallback(url);
  assert.equal(await h.completeNativeAuthCallback(url), 'ignored');
  assert.equal(await first, 'signed-in');
  await h.flushDeferred();
  assert.equal(h.installedSessions.length, 1);
  assert.equal(h.apiCalls.filter(call => call.path === '/users/me').length, 1);
  assert.equal(h.apiCalls.filter(call => call.path === '/users/elevate').length, 0);
  assert.equal(h.state.accountRole, 'buyer');
});

for (const url of ['carmazium://reset-password' + tokens, callback + '#type=recovery&access_token=a&refresh_token=b', 'carmazium://reset-password?code=recovery-code']) {
  test(`password recovery keeps its session without authenticating the dashboard: ${url.split(/[?#]/)[0]}`, async () => {
    const h = harness();
    assert.equal(await h.completeNativeAuthCallback(url), 'recovery');
    await h.flushDeferred();
    assert.ok(h.session);
    assert.equal(h.state.isAuthenticated, false);
    assert.equal(h.apiCalls.length, 0);
  });
}

test('email verification callbacks still initialize the verified account', async () => {
  const h = harness();
  assert.equal(await h.completeNativeAuthCallback(callback + tokens + '&type=signup'), 'signed-in');
  assert.equal(h.state.isAuthenticated, true);
});

test('a deliberate OAuth sign-in works immediately after sign-out', async () => {
  const h = harness();
  await h.state.logout();
  await h.flushDeferred();
  assert.equal(await h.signInWithNativeOAuth('apple'), 'signed-in');
  assert.equal(h.state.isAuthenticated, true);
  assert.equal(h.state.isLoading, false);
});

test('email-confirmation requirements remain enforced after OAuth', async () => {
  const h = harness({ unverified: true });
  assert.equal(await h.signInWithNativeOAuth('google'), 'verification-required');
  await h.flushDeferred();
  assert.equal(h.state.isAuthenticated, false);
  assert.equal(h.state.pendingEmailVerification, true);
  assert.equal(h.apiCalls.length, 0);
});

test('Apple grant delivery retries transient failures only and preserves sign-in', async () => {
  for (const [status, expected] of [[503, 2], [0, 2], [403, 1], [429, 1]]) {
    let calls = 0;
    const h = harness({ enableGrants: true, sendGrant: async () => {
      calls++;
      if (!status) throw new Error('offline');
      return { ok: calls === 2, status };
    }, result: { type: 'success', url: callback + tokens + '&provider_refresh_token=fixture-grant' } });
    assert.equal(await h.signInWithNativeOAuth('apple'), 'signed-in');
    assert.equal(calls, expected);
  }
});
