import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const compile = path => ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true, target: ts.ScriptTarget.ES2022 },
}).outputText;
const compiled = compile('../src/components/tradexchange/NativeOperatingBasePanel.tsx');
const copy = value => JSON.parse(JSON.stringify(value));
const deferred = () => { let resolve, reject; const promise = new Promise((a,b) => { resolve=a; reject=b; }); return {promise,resolve,reject}; };
const submission = (revision, status = 'APPROVED') => ({
    id: 'submission-' + revision, revision, addressSource: 'BUSINESS_ADDRESS', status,
    submittedAt: '2026-12-05T01:00:00.000Z', submittedById: 'owner', reviewVersion: 'review-' + revision,
    point: { latitude: 52.49, longitude: -1.91, accuracyMetres: 10, capturedAt: '2026-12-05T01:00:00.000Z', source: 'FIRST_PARTY_DEVICE' },
    review: { decision: 'APPROVED', reviewedById: 'admin', reviewedAt: '2026-12-05T01:01:00.000Z', note: 'Existing review note' },
});
const record = () => ({ businessId: 'business', currentRevision: 2, radiusCoverageEnabled: false, privateProofAvailable: true,
    addresses: { BUSINESS_ADDRESS: '10 Existing Street B19 1ES', KYC_TRADING_ADDRESS: '20 Existing Street B20 3AA' }, submissions: [submission(2)] });
const text = tree => tree.root.findAllByType('Text').map(node => node.children.join('')).join('|');
async function mount(options = {}) {
    const calls = [], listeners = new Set();
    let clock = Date.parse('2026-12-05T03:00:00.000Z'), focused = true;
    const auth = { isAuthenticated: true, user: { id: 'owner' } }, workspace = { userId: 'owner', selected: 'dealer:business', version: 1, ...options.workspace };
    const current = { record: record(), profile: { id: 'owner', role: 'DEALER', dealerProfile: { id: 'business', userId: 'owner' } },
        permission: { status: 'granted' }, point: { timestamp: clock, coords: { latitude: 52.495, longitude: -1.90, accuracy: 8 }, mocked: false }, ...options };
    class ClockDate extends Date { constructor(...args) { super(...(args.length ? args : [clock])); } static now() { return clock; } }
    const authHook = selector => selector(auth); authHook.getState = () => auth;
    const modules = {
        react: React, 'react-native': { View: 'View', Text: 'Text', Switch: 'Switch', StyleSheet: { create: value => value },
            AppState: { addEventListener: (_event, callback) => { listeners.add(callback); return { remove: () => listeners.delete(callback) }; } } },
        'expo-location': { Accuracy: { Highest: 6 }, requestForegroundPermissionsAsync: async () => { calls.push(['permission']); return current.permission; },
            getCurrentPositionAsync: async input => { calls.push(['position', input]); return current.positionPromise ? current.positionPromise.promise : copy(current.point); } },
        '@react-navigation/native': { useIsFocused: () => focused, useFocusEffect: callback => React.useEffect(callback, [callback]) },
        '../Button': { Button: 'Button' }, '../../constants/colors': { Colors: { textPrimary: '#111111', textSecondary: '#444444', bgTertiary: '#eeeeee', border: '#bbbbbb' } },
        '../../store/authStore': { useAuthStore: authHook }, '../../lib/useNativeWorkspace': { useNativeWorkspace: () => ({ ...workspace }) },
        '../../lib/tradeWorkspaceAdapter': { getWorkspaceSnapshot: () => ({ ...workspace }) },
        '../../lib/servicesApi': { getPartnerProfile: async () => { calls.push(['profile']); return current.profilePromise ? current.profilePromise.promise : copy(current.profile); } },
        '../../lib/serviceOperationsApi': {
            getOperatingBase: async id => { calls.push(['get', id]); if (current.getFailure) throw Error('Load unavailable'); return current.recordPromise ? current.recordPromise.promise : copy(current.record); },
            submitOperatingBase: async (id, input) => { calls.push(['submit', id, copy(input)]); if (current.postFailure) throw Error('Response lost');
                if (current.postPromise) return current.postPromise.promise; current.record.currentRevision++; current.record.submissions.unshift(submission(current.record.currentRevision, 'UNVERIFIED')); return current.record.submissions[0]; },
        },
    };
    const exports = {};
    runInNewContext(compiled, { exports, require: name => { assert.ok(name in modules, 'Unmocked ' + name); return modules[name]; },
        Date: ClockDate, Error, Number, JSON, Map, NaN, setTimeout, clearTimeout, setInterval, clearInterval });
    const props = { capabilityId: 'cap-delivery', businessSource: '10 Existing Street B19 1ES', onVerifyBusiness: () => calls.push(['verify-business']) };
    let tree;
    await act(async () => { tree = create(React.createElement(exports.NativeOperatingBasePanel, props)); });
    const flush = () => act(async () => { await new Promise(resolve => setImmediate(resolve)); });
    const button = label => tree.root.findAllByType('Button').find(node => node.props.label === label);
    const click = async (label, force = false) => {
        const node = button(label); assert.ok(node, 'Button ' + label);
        if (!force) assert.equal(!!node.props.disabled, false, 'Disabled button ' + label);
        await act(async () => { node.props.onPress(); }); await flush();
    };
    const toggle = async (label, value) => {
        const node = tree.root.findAllByType('Switch').find(item => item.props.accessibilityLabel === label); assert.ok(node, 'Switch ' + label);
        assert.equal(!!node.props.disabled, false); await act(async () => node.props.onValueChange(value));
    };
    const capture = async () => { await toggle('I am at the selected premises', true); await click('Capture device location'); };
    const ready = async () => { await capture(); await toggle('Use existing private address proof', true); };
    const refresh = () => act(async () => tree.update(React.createElement(exports.NativeOperatingBasePanel, props)));
    return { tree, calls, current, auth, workspace, props, button, click, toggle, capture, ready, refresh, flush,
        clock: value => { clock = value; }, background: state => act(async () => { for (const callback of listeners) callback(state); }),
        unmount: () => act(async () => tree.unmount()), focused: value => { focused = value; } };
}

test('loads only the selected owner shared business, without any automatic location permission or capture', async () => {
    const h = await mount(); assert.deepEqual(h.calls.map(c => c[0]), ['profile', 'get']);
    assert.match(text(h.tree), /10 Existing Street/); assert.match(text(h.tree), /Service publication and other eligibility/);
    assert.equal(h.tree.root.findAllByType('TextInput').length, 0);
    assert.equal(h.button('Capture device location').props.disabled, true);
    assert.equal(h.tree.root.findAllByType('Switch').every(n => n.props.value === false), true);
    await h.unmount();
});
test('personal workspace has no operating-base requests or controls', async () => {
    const h = await mount({ workspace: { selected: 'personal' } });
    assert.deepEqual(h.calls, []); assert.equal(h.tree.root.findAllByType('Button').length, 0); await h.unmount();
});
test('staff cannot read or submit an employer operating base from a fresh profile', async () => {
    const h = await mount({ profile: { id: 'owner', role: 'EMPLOYEE', dealerProfile: null } });
    assert.equal(h.calls.filter(c => c[0] === 'get').length, 0); assert.match(text(h.tree), /Only the selected business owner/); await h.unmount();
});
test('captures once on explicit action, submits the existing capability with current revision and unchecked consents, then reloads', async () => {
    const h = await mount(); await h.ready(); await h.click('Submit operating base for review');
    const writes = h.calls.filter(c => c[0] === 'submit'); assert.equal(writes.length, 1);
    assert.deepEqual(writes[0], ['submit', 'cap-delivery', { expectedRevision: 2, addressSource: 'BUSINESS_ADDRESS',
        latitude: 52.495, longitude: -1.9, accuracyMetres: 8, capturedAt: '2026-12-05T03:00:00.000Z',
        firstPartyAtPremises: true, useExistingPrivateAddressProof: true }]);
    assert.equal(h.calls.filter(c => c[0] === 'profile').length, 3);
    assert.match(text(h.tree), /Awaiting review/); assert.equal(h.tree.root.findAllByType('Switch').every(n => n.props.value === false), true);
    assert.doesNotMatch(text(h.tree), /52\.495|-1\.9|submission-2/); await h.unmount();
});
test('permission denial does not request position or write evidence', async () => {
    const h = await mount({ permission: { status: 'denied' } }); await h.capture();
    assert.equal(h.calls.filter(c => c[0] === 'position' || c[0] === 'submit').length, 0);
    assert.match(text(h.tree), /Location access was denied/); await h.unmount();
});
for (const [name, change] of [
    ['inaccurate', p => { p.coords.accuracy = 101; }], ['missing accuracy', p => { p.coords.accuracy = null; }],
    ['outside UK', p => { p.coords.latitude = 40; }], ['stale', p => { p.timestamp -= 16 * 60000; }],
    ['future', p => { p.timestamp += 31000; }], ['mocked', p => { p.mocked = true; }],
]) test('rejects ' + name + ' location without persisting coordinates', async () => {
    const h = await mount(); change(h.current.point); await h.capture();
    assert.match(text(h.tree), /fresh UK device reading/); assert.equal(h.button('Submit operating base for review').props.disabled, true);
    assert.equal(h.calls.filter(c => c[0] === 'submit').length, 0); await h.unmount();
});
test('switching existing address clears captured location and both consents', async () => {
    const h = await mount(); await h.ready(); await h.click('Trading address');
    assert.match(text(h.tree), /20 Existing Street/); assert.doesNotMatch(text(h.tree), /Device reading captured/);
    assert.equal(h.tree.root.findAllByType('Switch').every(n => n.props.value === false), true); await h.unmount();
});
test('source changes during fresh pre-write read require reload, new capture and consent', async () => {
    const h = await mount(); await h.ready(); h.current.record.currentRevision = 3;
    await h.click('Submit operating base for review');
    assert.equal(h.calls.filter(c => c[0] === 'submit').length, 0); assert.match(text(h.tree), /address, proof or review changed/);
    assert.equal(h.button('Submit operating base for review'), undefined); await h.unmount();
});
test('fresh owner loss before write blocks submission', async () => {
    const h = await mount(); await h.ready(); h.current.profile.dealerProfile.userId = 'another-owner';
    await h.click('Submit operating base for review');
    assert.equal(h.calls.filter(c => c[0] === 'submit').length, 0); assert.match(text(h.tree), /Only the selected business owner/); await h.unmount();
});
test('lost submission response requires explicit reload and never replays the write', async () => {
    const h = await mount({ postFailure: true }); await h.ready(); await h.click('Submit operating base for review');
    assert.equal(h.calls.filter(c => c[0] === 'submit').length, 1); assert.match(text(h.tree), /Reload the current record and check its status/);
    assert.equal(h.button('Submit operating base for review'), undefined);
    await h.click('Reload operating-base record'); assert.equal(h.calls.filter(c => c[0] === 'submit').length, 1);
    assert.equal(h.button('Submit operating base for review').props.disabled, true); await h.unmount();
});
test('rapid repeated submission handlers dispatch only one write', async () => {
    const h = await mount(); await h.ready(); h.current.postPromise = deferred();
    const press = h.button('Submit operating base for review').props.onPress;
    await act(async () => { press(); press(); }); await h.flush();
    assert.equal(h.calls.filter(c => c[0] === 'submit').length, 1);
    await act(async () => h.current.postPromise.resolve(submission(3, 'UNVERIFIED'))); await h.flush(); await h.unmount();
});
test('a stale GPS result after workspace switch is ignored', async () => {
    const h = await mount(); h.current.positionPromise = deferred(); await h.capture();
    h.workspace.selected = 'personal'; h.workspace.version++; await h.refresh();
    await act(async () => h.current.positionPromise.resolve(copy(h.current.point))); await h.flush();
    assert.equal(h.tree.root.findAllByType('Button').length, 0); assert.equal(h.calls.filter(c => c[0] === 'submit').length, 0); await h.unmount();
});
test('a stale initial private response after account switch is not rendered', async () => {
    const pending = deferred(), h = await mount({ recordPromise: pending }); h.auth.user.id = 'other'; h.workspace.userId = 'other'; h.workspace.version++;
    h.workspace.selected = 'personal'; await h.refresh(); await act(async () => pending.resolve(record())); await h.flush();
    assert.equal(h.tree.root.findAllByType('Button').length, 0); assert.doesNotMatch(text(h.tree), /10 Existing Street/); await h.unmount();
});
test('backgrounding invalidates captures and fresh reload is required on return', async () => {
    const h = await mount(); await h.ready(); await h.background('background');
    assert.doesNotMatch(text(h.tree), /Device reading captured/); assert.equal(h.button('Submit operating base for review'), undefined);
    await h.background('active'); await h.flush(); assert.equal(h.button('Submit operating base for review').props.disabled, true);
    assert.equal(h.tree.root.findAllByType('Switch').every(n => n.props.value === false), true); await h.unmount();
});
test('missing existing proof blocks capture and reuses business verification navigation', async () => {
    const value = record(); value.privateProofAvailable = false;
    const h = await mount({ record: value }); await h.toggle('I am at the selected premises', true);
    assert.equal(h.button('Capture device location').props.disabled, true); await h.click('Open existing business verification');
    assert.equal(h.calls.filter(c => c[0] === 'verify-business').length, 1); assert.equal(h.calls.filter(c => c[0] === 'permission').length, 0); await h.unmount();
});
test('withdrawal history remains readable after a newer submission without exposing coordinates', async () => {
    const value = record(); const old = submission(1, 'WITHDRAWN'); old.withdrawal = { reason: 'Prior premises no longer verified', withdrawnAt: '2026-12-05T02:00:00Z', revokedRevision: 2, withdrawnById: 'admin' };
    value.submissions.push(old); const h = await mount({ record: value });
    await h.click('Previous operating-base submissions'); assert.match(text(h.tree), /Prior premises no longer verified/);
    assert.doesNotMatch(text(h.tree), /52\.49|-1\.91/); await h.unmount();
});
test('capture expiring before submit does not write even if a stale enabled handler is invoked', async () => {
    const h = await mount(); await h.ready(); h.clock(Date.parse('2026-12-05T03:16:00.000Z'));
    await h.click('Submit operating base for review', true); assert.equal(h.calls.filter(c => c[0] === 'submit').length, 0); await h.unmount();
});

const apiCompiled = compile('../src/lib/serviceOperationsApi.ts');
function apiHarness(response) {
    const calls = [], exports = {};
    runInNewContext(apiCompiled, { exports, require: name => { assert.equal(name, './apiClient'); return { apiClient: async (...args) => { calls.push(args); return { data: response }; } }; }, Error, Number, Date, JSON, encodeURIComponent });
    return { exports, calls };
}
test('native owner API uses authenticated capability endpoint, no-store read and explicit JSON submission', async () => {
    const h = apiHarness(record()); await h.exports.getOperatingBase('cap/one');
    assert.equal(h.calls[0][0], '/services/operations/capabilities/cap%2Fone/operating-base'); assert.equal(h.calls[0][1].cache, 'no-store');
    const input = { expectedRevision: 2, firstPartyAtPremises: true, useExistingPrivateAddressProof: true };
    await h.exports.submitOperatingBase('cap/one', input); assert.equal(h.calls[1][1].method, 'POST'); assert.deepEqual(JSON.parse(h.calls[1][1].body), input);
});
test('malformed private record fails closed before rendering', async () => {
    const value = record(); value.submissions[0].status = 'UNKNOWN';
    await assert.rejects(apiHarness(value).exports.getOperatingBase('cap'), /could not be verified/);
});

test('a stale enabled submit handler checks workspace synchronously before any fresh read or write', async () => {
    const h = await mount(); await h.ready(); const before = h.calls.length;
    h.workspace.selected = 'dealer:another-business'; h.workspace.version++;
    await h.click('Submit operating base for review', true);
    assert.equal(h.calls.length, before); await h.unmount();
});
test('a mismatched business record never reveals its private address', async () => {
    const value = record(); value.businessId = 'foreign-business'; value.addresses.BUSINESS_ADDRESS = 'Foreign private address';
    const h = await mount({ record: value }); assert.doesNotMatch(text(h.tree), /Foreign private address/);
    assert.match(text(h.tree), /business could not be verified/); await h.unmount();
});
test('changed proof availability before dispatch blocks an already captured submission', async () => {
    const h = await mount(); await h.ready(); h.current.record.privateProofAvailable = false;
    await h.click('Submit operating base for review'); assert.equal(h.calls.filter(c => c[0] === 'submit').length, 0);
    assert.match(text(h.tree), /address, proof or review changed/); await h.unmount();
});

test('native consent switches expand their touch targets inside centred rows at least 48dp high', async () => {
    const h = await mount();
    for (const control of h.tree.root.findAllByType('Switch')) {
        assert.deepEqual(copy(control.props.hitSlop), { top: 12, bottom: 12, left: 12, right: 12 });
        assert.equal(control.parent.props.style.minHeight, 48);
        assert.equal(control.parent.props.style.alignItems, 'center');
    }
    await h.unmount();
});

test('disabled operating-base actions remain opaque and readable while their handlers stay disabled', async () => {
    const h = await mount();
    for (const label of ['Capture device location', 'Submit operating base for review']) {
        const control = h.button(label); assert.equal(control.props.disabled, true);
        assert.equal(control.props.style[1].opacity, 1); assert.equal(control.props.style[1].backgroundColor, '#eeeeee');
        assert.equal(control.props.textStyle[1].color, '#444444');
    }
    await h.unmount();
});
