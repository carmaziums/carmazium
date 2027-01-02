import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
function compile(file) {
  return ts.transpileModule(readFileSync(new URL('../src/' + file, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true, target: ts.ScriptTarget.ES2022 },
  }).outputText;
}
const api = compile('lib/apiClient.ts');
const verify = compile('screens/auth/VerifyEmailScreen.tsx');
const root = compile('navigation/RootNavigator.tsx');

async function mount({ intro = true, fail = false, readOnly = false, dealer = false } = {}) {
  const routes = [], requests = [];
  let listener, tree;
  const state = {
    pendingEmailVerification: true, isAuthenticated: false, hasSeenIntro: intro,
    user: { email: 'signup@example.invalid' }, accountRole: dealer ? 'dealer' : 'buyer',
    logout: async () => { state.pendingEmailVerification = false; state.user = null; },
    initializeAuth: async () => { state.pendingEmailVerification = false; state.isAuthenticated = true; },
  };
  const store = Object.assign(sel => sel ? sel(state) : state, { getState: () => state });
  const modules = {
    react: React,
    'react-native': { View: 'View', Text: 'Text', ScrollView: 'Scroll', TouchableOpacity: 'Press',
      ActivityIndicator: 'Spinner', StyleSheet: { create: styles => styles } },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) },
    '@/components/BrandIcon': { Ionicons: 'Icon' }, '../../components/Logo': { Logo: 'Logo' },
    '../../lib/supabase': { supabase: { auth: { getSession: async () => ({ data: { session: null } }) } } },
    '../../lib/authSubscription': { subscribeDeferredAuthChanges: fn => { listener = fn; return () => { listener = null; }; } },
    './supabase': { getAccessToken: async () => null },
    '../store/workspaceStore': { captureWorkspace: () => ({ userId: null }), workspaceIsCurrent: () => true,
      useWorkspaceStore: Object.assign(sel => sel({}), { getState: () => ({ userId: null }), subscribe: () => () => {} }) },
    '../../constants/colors': { Colors: {} }, '../../constants/typography': { FontFamily: {}, FontSize: {} },
    '../../constants/spacing': { Radius: {} }, '../../store/authStore': { useAuthStore: store },
    '../store/authStore': { useAuthStore: store }, '../constants/colors': { Colors: {} },
    '../lib/navigationRef': { navigationRef: { isReady: () => true, navigate: (name, args) => routes.push(args.params ? [name, args.screen, JSON.stringify(args.params)] : [name, args.screen]) } },
    '@react-navigation/native-stack': { createNativeStackNavigator: () => ({
      Navigator: ({ children }) => children,
      Screen: ({ name, children }) => name === 'VerifyEmail' ? children() : null,
    }) },
  };
  const fetch = async (url, options) => {
    assert.equal(options.method, 'POST');
    assert.equal(options.headers.has('Authorization'), false);
    assert.equal(options.headers.has('X-Carmazium-Workspace'), false);
    assert.equal(options.headers.has('X-CarMazium-Damage-Schema'), false);
    requests.push([new URL(url).pathname, JSON.parse(options.body)]);
    return new Response('{}', { status: fail ? 429 : 200 });
  };
  function load(js) {
    const exports = {};
    runInNewContext(js, { exports, fetch, Headers, AbortController,
      process: { env: { EXPO_PUBLIC_API_URL: 'https://example.invalid', EXPO_PUBLIC_QA_READ_ONLY: readOnly ? '1' : '0' } },
      require: id => modules[id] ?? {}, setTimeout, clearTimeout });
    return exports;
  }
  modules['./damageModelContract'] = load(compile('lib/damageModelContract.ts'));
  modules['../../lib/apiClient'] = load(api);
  modules['../screens/auth/VerifyEmailScreen'] = load(verify);
  const { RootNavigator } = load(root);
  const render = () => React.createElement(RootNavigator);
  await act(async () => { tree = create(render()); });
  const button = name => tree.root.findAllByType('Press').find(b =>
    b.findAllByType('Text').some(t => t.children.join('') === name));
  return {
    state, requests, routes, button, client: modules['../../lib/apiClient'].apiClient,
    pinned: label => !tree.root.findByType('Scroll').findAllByType('Press').includes(button(label)),
    text: () => tree.root.findAllByType('Text').map(t => t.children.join('')).join(' '),
    tap: async label => act(async () => { await button(label).props.onPress(); tree.update(render()); }),
    callback: () => act(async () => { await listener('SIGNED_IN'); tree.update(render()); }),
    close: () => act(async () => tree.unmount()),
  };
}

for (const [label, screen] of [['Back to sign in','Login'], ['Forgot password?','ForgotPassword'], ['Change email','Signup']]) {
  for (const intro of [true, false]) {
    test(label + ' after verification prompt, intro seen=' + intro, async () => {
      const h = await mount({ intro });
      try {
        assert.match(h.text(), /Already verified/);
        assert.match(h.text(), /New account/);
        await h.tap(label);
        assert.deepEqual(h.routes, [['Auth', screen]]);
        assert.equal(h.state.isAuthenticated, false);
        assert.equal(h.state.user, null);
        assert.deepEqual(h.requests, []);
      } finally { await h.close(); }
    });
  }
}
test('missing local session does not claim the address is unverified', async () => {
  const h = await mount();
  try {
    await h.tap('Check verification');
    assert.match(h.text(), /No sign-in session/);
    assert.doesNotMatch(h.text(), /Email not verified yet/);
    assert.equal(h.state.pendingEmailVerification, true);
    await h.callback();
    assert.equal(h.state.isAuthenticated, true);
    assert.deepEqual(h.routes, []);
  } finally { await h.close(); }
});
for (const fail of [false, true]) {
  test('resend is explicit, with neutral acknowledgement or retry, failure=' + fail, async () => {
    const h = await mount({ fail });
    try {
      assert.deepEqual(h.requests, []);
      await h.tap('Request verification email');
      assert.deepEqual(h.requests, [['/auth/send-verification', {
        email: 'signup@example.invalid', redirectTo: 'carmazium://auth/callback',
      }]]);
      assert.match(h.text(), fail ? /Could not request/ : /Request received/);
      assert.equal(h.button(fail ? 'Request verification email' : 'Request again in 10 min').props.disabled, !fail);
      assert.equal(h.state.isAuthenticated, false);
    } finally { await h.close(); }
  });
}

for (const [label, screen] of [['Back to sign in', 'Login'], ['Change email', 'Signup']]) {
  test(label + ' stays above scrollable content after a failed resend or desktop verification', async () => {
    const h = await mount({ fail: true });
    try {
      await h.tap('Request verification email');
      await h.tap('Check verification');
      assert.match(h.text(), /No sign-in session/);
      assert.match(h.text(), /another device/);
      for (const action of ['Change email', 'Back to sign in']) {
        assert.ok(h.pinned(action));
        assert.equal(h.button(action).props.accessibilityRole, 'button');
        assert.ok(h.button(action).props.style.minHeight >= 48);
      }
      await h.tap(label);
      assert.deepEqual(h.routes, [['Auth', screen]]);
      assert.equal(h.requests.length, 1);
      assert.equal(h.state.pendingEmailVerification, false);
      assert.equal(h.state.isAuthenticated, false);
    } finally { await h.close(); }
  });
}

test('guest verification cannot reach adjacent methods, endpoints or protected actions', async () => {
  const h = await mount();
  try {
    for (const [url, method] of [
      ['/auth/send-verification', 'GET'], ['/auth/send-verification', 'DELETE'],
      ['/auth/send-verification/extra', 'POST'], ['/auth/send-verification?X=1', 'POST'],
      ['/auth/reset-password', 'POST'], ['/users/me', 'DELETE'], ['/bids', 'POST'],
    ]) await assert.rejects(h.client(url, { method }), /NO_SESSION/);
    assert.deepEqual(h.requests, []);
  } finally { await h.close(); }
});

test('the read-only QA build still rejects verification sends before fetch', async () => {
  const h = await mount({ readOnly: true });
  try {
    await assert.rejects(h.client('/auth/send-verification', { method: 'POST' }), /QA_READ_ONLY/);
    await h.tap('Request verification email');
    assert.deepEqual(h.requests, []);
    assert.match(h.text(), /Could not request/);
  } finally { await h.close(); }
});

test('Changing a dealer email carries only the role to a fresh form', async () => {
  const h = await mount({ dealer: true });
  try {
    await h.tap('Change email');
    assert.deepEqual(h.routes, [['Auth', 'Signup', JSON.stringify({ initialRole: 'DEALER' })]]);
    assert.equal(h.state.user, null);
    assert.deepEqual(h.requests, []);
  } finally { await h.close(); }
});
