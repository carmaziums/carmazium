import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';
import { create as createStore } from 'zustand';
import { decode } from 'base64-arraybuffer';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const src = resolve(dirname(fileURLToPath(import.meta.url)), '../src');
const plain = value => JSON.parse(JSON.stringify(value));
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
const categories = ['delivery', 'collection', 'recovery', 'inspection'];
const entry = { category: 'delivery', businessUserId: 'provider-a', collectionPostcode: 'B19 1ES',
    destinationPostcode: 'B1 1AA', vehicleType: 'CAR', vehicleCondition: 'NON_RUNNING', preferredDate: '2026-12-10',
    listingId: 'listing-selected', sourceAuctionId: 'auction-selected', vehicleRegistration: 'TEST123', vehicleDetails: 'Synthetic selected car' };
const profile = id => ({ id, displayName: id, accountLabel: 'Partner Account',
    business: { id: 'business-' + id, companyName: 'Synthetic ' + id }, rating: { average: 0, count: 0 }, badges: [] });
const providers = id => categories.map(category => ({ id: 'revision-' + id + '-' + category, businessUserId: id,
    businessId: 'business-' + id, businessName: 'Synthetic ' + id, category, description: 'Synthetic service',
    collectionCoverage: { kind: 'UK_NATIONWIDE' }, destinationCoverage: { kind: 'UK_NATIONWIDE' },
    pricing: { model: { kind: 'FIXED', pricePence: 5000 }, minimumPence: 0, basePence: 0, tax: { mode: 'NONE' } },
    inspectionPackages: [], rating: { average: 0, count: 0 }, verified: true }));

async function harness(t, { initial = entry, standalone = false, profileOverride } = {}) {
    const calls = [], navigationCalls = [], restored = [], timers = new Map(), cache = new Map();
    let nextTimer = 0, services, root, login, routeEntry = initial, standaloneProps = { profileUserId: 'provider-a' };
    const state = { user: null, isAuthenticated: false, hasCompletedOnboarding: false, pendingEmailVerification: false,
        hasSeenIntro: true, accountRole: 'buyer', postLoginRedirect: null, isLoading: false,
        setPostLoginRedirect(target) { state.postLoginRedirect = target; },
        consumePostLoginRedirect() { const target = state.postLoginRedirect; state.postLoginRedirect = null; return target; },
        completeIntro: async () => { state.hasSeenIntro = true; },
        login: async () => { state.user = { id: 'customer' }; state.isAuthenticated = true; state.hasCompletedOnboarding = true; } };
    const useAuthStore = selector => selector ? selector(state) : state;
    useAuthStore.getState = () => state;
    const navigation = { navigate: (...args) => navigationCalls.push(plain(args)), setParams() {}, canGoBack: () => true,
        goBack: () => navigationCalls.push(['back']), getParent: () => ({ canGoBack: () => true, goBack: () => navigationCalls.push(['parent-back']) }) };
    const native = Object.fromEntries(['View', 'Text', 'TextInput', 'ScrollView', 'TouchableOpacity',
        'StatusBar', 'ActivityIndicator'].map(name => [name, name]));
    Object.assign(native, { StyleSheet: { create: value => value }, Platform: { OS: 'android' },
        useWindowDimensions: () => ({ width: 390, fontScale: 1 }), Share: { share: async () => {} } });
    const api = async (path, options = {}) => {
        calls.push({ path, method: options.method || 'GET' });
        if (path.startsWith('/profiles/')) {
            const id = path.slice('/profiles/'.length);
            return profileOverride ? profileOverride(id) : { data: profile(id) };
        }
        const url = new URL(path, 'https://fixture.invalid');
        if (url.pathname === '/services/marketplace/providers') {
            const id = url.searchParams.get('businessUserId') || 'provider-a';
            return { data: { items: providers(id), total: 4, page: 1, pageSize: 20 } };
        }
        throw Error('Unexpected request ' + path);
    };
    const component = name => props => React.createElement(name, props, props.children);
    const globalModules = {
        react: React, 'react-native': native, zustand: { create: createStore }, 'base64-arraybuffer': { decode },
        '@react-navigation/native': { useNavigation: () => navigation, useFocusEffect: callback => React.useEffect(callback, [callback]) },
        '@react-navigation/native-stack': { createNativeStackNavigator: () => ({
            Navigator: component('Navigator'), Screen: component('Screen') }) },
        'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) },
        'expo-image': { Image: component('Image') }, 'expo-linear-gradient': { LinearGradient: component('Gradient') },
        'expo-linking': { openURL: async () => assert.fail('No external browser expected') },
        '@/components/BrandIcon': { Ionicons: component('Icon'), GoogleIcon: component('GoogleIcon'), AppleIcon: component('AppleIcon') },
    };
    function load(relative) {
        const file = resolve(src, relative);
        if (cache.has(file)) return cache.get(file);
        const exports = {}; cache.set(file, exports);
        const require = name => {
            if (Object.hasOwn(globalModules, name)) return globalModules[name];
            if (name.endsWith('/store/authStore')) return { useAuthStore };
            if (name.endsWith('/apiClient')) return { apiClient: api };
            if (name.endsWith('/servicesApi')) return { getServiceSettings: async () => ({ availability: { DELIVERY: true, INSPECTION: true } }) };
            if (name.endsWith('/supabase')) return { supabase: { auth: {} } };
            if (name.endsWith('/nativeOAuth')) return { signInWithNativeOAuth: async () => assert.fail('No OAuth expected') };
            if (name.endsWith('/navigationRef')) return { navigationRef: { isReady: () => true, reset() {},
                navigate: (...args) => restored.push(plain(args)) } };
            if (name.endsWith('/partnerAgreementApi')) return { fetchPartnerAgreementStatus: async () => ({ accepted: true }) };
            if (name.endsWith('/AuthNavigator')) return { AuthNavigator: component('AuthNavigator') };
            if (name.endsWith('/MainStackNavigator')) return { MainStackNavigator: component('MainStackNavigator') };
            if (name.endsWith('/PostSignupOnboardingScreen')) return { PostSignupOnboardingScreen: component('Onboarding') };
            if (name.endsWith('/VerifyEmailScreen')) return { VerifyEmailScreen: component('Verification') };
            if (name.endsWith('/PartnerAgreementScreen')) return { PartnerAgreementScreen: component('Agreement') };
            if (name.endsWith('/colors')) return { Colors: {}, themeStatusBarStyle: 'dark-content' };
            if (name.endsWith('/spacing')) return { Elevation: {}, Radius: {} };
            if (name.endsWith('/typography')) return { FontFamily: {}, FontSize: {} };
            if (name.endsWith('/Button')) return { Button: component('Button') };
            if (name.endsWith('/IconButton')) return { IconButton: component('IconButton') };
            if (name.endsWith('/HamburgerButton')) return { HamburgerButton: component('HamburgerButton') };
            if (name.endsWith('/Logo')) return { Logo: component('Logo') };
            if (name.endsWith('/KeyboardStickyView')) return { KeyboardStickyView: component('KeyboardStickyView') };
            if (name.endsWith('/PrimaryCTA')) return { PrimaryCTA: component('PrimaryCTA') };
            if (name.endsWith('/ErrorBanner')) return { ErrorBanner: component('ErrorBanner') };
            if (name.endsWith('/ListPickerSheet')) return { ListPickerSheet: component('Picker') };
            if (name.endsWith('/ProfileImagePresentation')) return { PresentedProfileImage: component('ProfileImage') };
            if (name.endsWith('/ProviderLocationFilters')) return { ProviderLocationFilters: component('LocationFilters') };
            if (name.endsWith('/WorkspaceSelector')) return { WorkspaceSelector: component('WorkspaceSelector') };
            if (name.endsWith('/NativeQuotation')) return { NativeQuotation: component('Quotation') };
            if (name.startsWith('.') && ['.webp', '.png', '.jpg'].some(ext => name.endsWith(ext))) return name;
            if (name.startsWith('.')) {
                const base = resolve(dirname(file), name);
                return load(existsSync(base + '.tsx') ? base + '.tsx' : base + '.ts');
            }
            throw Error('Unexpected module ' + name);
        };
        runInNewContext(ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: {
            module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true, target: ts.ScriptTarget.ES2022,
        } }).outputText, { exports, require, React, URL, URLSearchParams, Date, Error,
            process: { env: { EXPO_PUBLIC_TRADEXCHANGE_MARKETPLACE_ENABLED: 'true' } },
            setTimeout: fn => { timers.set(++nextTimer, fn); return nextTimer; },
            clearTimeout: id => timers.delete(id), console });
        return exports;
    }
    const adapter = load('lib/tradeWorkspaceAdapter.ts');
    const Services = load('screens/main/ServicesScreen.tsx').ServicesScreen;
    const Form = load('components/profile/ProfileReviewForm.tsx').ProfileReviewForm;
    const Root = load('navigation/RootNavigator.tsx').RootNavigator;
    const Login = load('screens/auth/LoginScreen.tsx').LoginScreen;
    const renderService = () => standalone ? React.createElement(Form, standaloneProps)
        : React.createElement(Services, { route: { params: { marketplace: routeEntry } } });
    const sync = async () => act(async () => {
        if (state.isAuthenticated && state.user) adapter.hydrateWorkspaceProfile({ id: state.user.id, role: 'BUYER' });
        else adapter.clearWorkspace();
        services.update(renderService()); root.update(React.createElement(Root));
    });
    await act(async () => { services = create(renderService()); root = create(React.createElement(Root)); });
    t.after(async () => act(async () => { services.unmount(); root.unmount(); login?.unmount(); }));
    const button = label => services.root.findAllByType('Button').find(node => node.props.label === label);
    return { state, services, calls, navigationCalls, restored, button, sync,
        press: async label => { const item = button(label); assert.ok(item, 'Missing ' + label); await act(async () => item.props.onPress()); },
        choose: async value => { const picker = services.root.findAllByType('Picker').find(node => node.props.title === 'Business service');
            assert.ok(picker); const label = picker.props.options.find(option => option.toLowerCase().includes(value));
            assert.ok(label); await act(async () => picker.props.onChange([label])); },
        changeProfile: async value => { routeEntry = { ...routeEntry, businessUserId: value }; await sync(); },
        formProps: async props => { standaloneProps = props; await sync(); },
        flush: async () => act(async () => { const pending = [...timers.values()]; timers.clear(); pending.forEach(fn => fn()); }),
        openLogin: async () => { await act(async () => { login = create(React.createElement(Login, { navigation })); }); return login; },
        resume: async target => { routeEntry = target.params.marketplace; await sync(); },
    };
}

test('legacy profile review keeps SellerProfile fallback and follows the current profile prop', async t => {
    const h = await harness(t, { standalone: true });
    await h.press('Sign in to review');
    assert.deepEqual(plain(h.state.postLoginRedirect), { name: 'SellerProfile', params: { sellerId: 'provider-a' } });
    await h.formProps({ profileUserId: 'provider-b' });
    await h.press('Sign in to review');
    assert.deepEqual(plain(h.state.postLoginRedirect), { name: 'SellerProfile', params: { sellerId: 'provider-b' } });
    assert.equal(h.calls.length, 0);
});
for (const category of categories) test(category + ' review uses the real Services callback and retains the selected journey', async t => {
    const h = await harness(t, { initial: { ...entry, category } });
    await h.press('Sign in to review');
    assert.deepEqual(plain(h.state.postLoginRedirect), { name: 'Services', params: { marketplace: { ...entry, category } } });
    assert.deepEqual(h.navigationCalls.at(-1), ['Auth', { screen: 'Login' }]);
    assert.equal(h.calls.some(call => call.method !== 'GET'), false);
});
test('both review and booking sign-in follow a changed business service rather than the initial category', async t => {
    const h = await harness(t);
    await h.choose('recovery'); await h.press('Sign in to review');
    assert.equal(h.state.postLoginRedirect.params.marketplace.category, 'recovery');
    await h.choose('inspection'); await h.press('Sign in to calculate and book');
    assert.equal(h.state.postLoginRedirect.params.marketplace.category, 'inspection');
    assert.equal(h.state.postLoginRedirect.params.marketplace.listingId, entry.listingId);
});
test('cancelled authentication leaves the guest profile intact and does not navigate or submit a review', async t => {
    const h = await harness(t);
    await h.choose('collection'); await h.press('Sign in to review');
    const login = await h.openLogin();
    const cancel = login.root.findAllByType('TouchableOpacity').find(node => node.findAllByType('Text').some(text => text.children.join('').includes('Continue browsing without an account')));
    assert.ok(cancel, 'Actual Login guest return action');
    await act(async () => cancel.props.onPress());
    assert.equal(h.state.postLoginRedirect, null);
    assert.deepEqual(h.navigationCalls.at(-1), ['parent-back']);
    await h.sync(); await h.flush();
    assert.equal(h.restored.length, 0);
    assert.ok(h.button('Sign in to review'));
    await h.choose('recovery'); await h.press('Sign in to review');
    assert.equal(h.state.postLoginRedirect.params.marketplace.category, 'recovery');
    assert.equal(h.calls.some(call => call.method === 'POST'), false);
});
test('actual Login sign-up link preserves the target through verification and onboarding, then restores it once', async t => {
    const h = await harness(t); await h.choose('recovery'); await h.press('Sign in to review');
    const target = plain(h.state.postLoginRedirect), login = await h.openLogin();
    const signup = login.root.findAllByType('TouchableOpacity').find(node => node.findAllByType('Text').some(text => text.children.join('').includes('Create an account')));
    assert.ok(signup, 'Actual Login create-account action');
    await act(async () => signup.props.onPress());
    assert.deepEqual(h.navigationCalls.at(-1), ['Signup']);
    assert.deepEqual(plain(h.state.postLoginRedirect), target);
    h.state.pendingEmailVerification = true; await h.sync(); await h.flush(); assert.equal(h.restored.length, 0);
    h.state.pendingEmailVerification = false; h.state.user = { id: 'customer' }; h.state.isAuthenticated = true;
    await h.sync(); await h.flush(); assert.equal(h.restored.length, 0);
    h.state.hasCompletedOnboarding = true; await h.sync(); await h.flush();
    assert.deepEqual(h.restored, [['Main', { screen: 'Services', params: target.params }]]);
    assert.equal(h.state.postLoginRedirect, null);
    await h.resume(target); await h.flush();
    assert.equal(h.restored.length, 1);
    assert.ok(h.button('Save review'));
    assert.equal(h.calls.some(call => call.method === 'POST'), false, 'Returning never submits a review automatically');
});
test('a later provider selection replaces the old review return context', async t => {
    const h = await harness(t); await h.press('Sign in to review');
    await h.changeProfile('provider-b'); await h.choose('inspection'); await h.press('Sign in to review');
    assert.equal(h.state.postLoginRedirect.params.marketplace.businessUserId, 'provider-b');
    assert.equal(h.state.postLoginRedirect.params.marketplace.category, 'inspection');
    assert.equal(h.state.postLoginRedirect.params.marketplace.collectionPostcode, entry.collectionPostcode);
});
test('late old profile response cannot restore a stale review target', async t => {
    const pending = deferred();
    const h = await harness(t, { profileOverride: id => id === 'provider-a' ? pending.promise : { data: profile(id) } });
    assert.equal(h.button('Sign in to review'), undefined);
    await h.changeProfile('provider-b');
    await act(async () => pending.resolve({ data: profile('provider-a') }));
    await h.press('Sign in to review');
    assert.equal(h.state.postLoginRedirect.params.marketplace.businessUserId, 'provider-b');
});
test('mismatched public profile never exposes review sign-in for the wrong account', async t => {
    const h = await harness(t, { profileOverride: () => ({ data: profile('provider-b') }) });
    assert.equal(h.button('Sign in to review'), undefined);
    assert.equal(h.navigationCalls.length, 0);
});

test('actual Login submit restores the selected provider without automatically saving a review', async t => {
    const h = await harness(t); await h.choose('recovery'); await h.press('Sign in to review');
    const target = plain(h.state.postLoginRedirect), login = await h.openLogin();
    const fields = login.root.findAllByType('TextInput');
    await act(async () => { fields[0].props.onChangeText('synthetic@example.invalid'); fields[1].props.onChangeText('synthetic-password'); });
    await act(async () => login.root.findByType('PrimaryCTA').props.onPress());
    await h.sync(); await h.flush();
    assert.deepEqual(h.restored, [['Main', { screen: 'Services', params: target.params }]]);
    await h.resume(target);
    assert.ok(h.button('Save review'));
    assert.equal(h.calls.some(call => call.method === 'POST'), false);
});
