import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';
import { create as createStore } from 'zustand';
import { decode } from 'base64-arraybuffer';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const src = resolve(dirname(fileURLToPath(import.meta.url)), '../src');
const flush = () => new Promise(setImmediate);
const price = { currency: 'GBP', pricingVersion: 'synthetic', servicePence: 8000, basePence: 0,
  minimumAdjustmentPence: 0, subtotalPence: 8000, tax: { mode: 'NONE' }, taxPence: 0, grossPence: 8000,
  platformFeePence: 720, contractorPence: 7280, billableMillimetres: 128747520 };
const ok = data => ({ ok: true, status: 200, text: async () => JSON.stringify(data) });
const comparisonInput = { category: 'delivery', collectionPostcode: 'B19 1ES', destinationPostcode: 'B20 3AA',
  vehicleType: 'CAR', vehicleCondition: 'RUNNING' };
function compile(file, modules, globals = {}) {
  const exports = {};
  runInNewContext(ts.transpileModule(readFileSync(resolve(src, file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true },
  }).outputText, { exports, React, URL, URLSearchParams, Headers, AbortController, FormData, atob, Date,
    process: { env: {} }, console: { error() {}, warn() {} }, require: name => {
      assert.ok(Object.hasOwn(modules, name), 'Unexpected import ' + name); return modules[name];
    }, ...globals });
  return exports;
}
const syntheticToken = 'fixture.' + Buffer.from(JSON.stringify({sub:'synthetic-user'})).toString('base64url') + '.fixture';
function clientHarness({ token = syntheticToken, readOnly = false } = {}) {
  const calls = [], scheduled = [], cleared = [], bridges = [], redirects = [];
  let elapsed = 0, sequence = 0, currentToken = token, serve = async () => ok({ data: {} });
  const timers = new Map();
  const model = compile('lib/nativeWorkspace.ts', {});
  const workspace = compile('store/workspaceStore.ts', { 'zustand': { create: createStore }, '../lib/nativeWorkspace': model });
  const store = workspace.useWorkspaceStore;
  store.getState().reconcileProfile({ id: 'synthetic-user', role: 'DEALER', dealerProfile: { id: 'synthetic-business', companyName: 'Synthetic', isVerified: true } });
  assert.equal(store.getState().selectWorkspace('personal'), true);
  const client = compile('lib/apiClient.ts', {
    '../store/workspaceStore': workspace,
    './workspaceCompatibility': { ensureNativeWorkspaceSupport: async (...args) => bridges.push(args) },
    'base64-arraybuffer': { decode },
    './supabase': { getAccessToken: async () => currentToken },
    './authEvents': { emitAuthRedirect: () => redirects.push(true) }, './network': { isOnline: () => true },
  }, {
    process: { env: { EXPO_PUBLIC_API_URL: 'https://synthetic.invalid', EXPO_PUBLIC_QA_READ_ONLY: readOnly ? '1' : '0' } },
    setTimeout: (callback, delay) => { const id = ++sequence; scheduled.push(delay); timers.set(id, { at: elapsed + delay, callback }); return id; },
    clearTimeout: id => { cleared.push(id); timers.delete(id); },
    fetch: async (url, options) => { calls.push({ url, options }); return serve(url, options); },
  });
  const contract = compile('lib/tradeMarketplace.ts', { './apiClient': client });
  return { ...client, contract, calls, scheduled, cleared, bridges, redirects, timers,
    serve(fn) { serve = fn; }, setToken(value) { currentToken = value; }, changeWorkspace() { assert.equal(store.getState().selectWorkspace('dealer:synthetic-business'), true); },
    advance(ms) { elapsed += ms; for (const [id, timer] of [...timers]) if (timer.at <= elapsed) { timers.delete(id); timer.callback(); } } };
}
function provider(kind = 'ordinary', category = 'delivery') {
  const radius = kind === 'radius';
  const rule = { model: { kind: 'MILEAGE', pencePerMile: 100 }, billableLegs: kind === 'base-legs'
    ? ['BASE_TO_COLLECTION', 'COLLECTION_TO_DESTINATION', 'DESTINATION_TO_BASE'] : ['COLLECTION_TO_DESTINATION'],
    minimumPence: 0, basePence: 0, tax: { mode: 'NONE' } };
  return { id: 'revision-' + category, category, businessUserId: 'provider', businessId: 'business', businessName: 'Synthetic provider',
    title: 'Synthetic', description: 'Synthetic', vehicleTypes: ['CAR'], coverageRequiresAddress: radius,
    collectionCoverage: { kind: radius ? 'BASE_RADIUS' : 'UK_NATIONWIDE', ...(radius ? { miles: 10 } : {}) },
    destinationCoverage: category === 'inspection' ? null : { kind: 'UK_NATIONWIDE' }, pricing: category === 'inspection' ? null : rule,
    inspectionPackages: category === 'inspection' ? [{ id: 'full', name: 'Full', description: 'Checks', includedChecks: ['Brakes'],
      durationMinutes: 60, vehicleTypes: ['CAR'], pricing: { ...rule, model: { kind: 'FIXED', pricePence: 8000 }, billableLegs: [] } }] : [] };
}
async function quoteHarness(t, { kind = 'ordinary', category = 'delivery', customProvider, reservationAvailable = false } = {}) {
  const h = clientHarness(), cache = new Map();
  h.serve(async (_url, options) => {
    const body = JSON.parse(options.body);
    return ok({ data: { id: 'quote-' + h.calls.length, expiresAt: new Date(Date.now() + 600000).toISOString(),
      precision: body.collectionAddress ? 'ADDRESS_ESTIMATE' : 'POSTCODE_ESTIMATE', reservationAvailable,
      price, routeMiles: category === 'inspection' ? null : 50, attribution: 'Synthetic routing', message: 'Synthetic quote' } });
  });
  function load(file) {
    const absolute = resolve(src, file);
    if (cache.has(absolute)) return cache.get(absolute);
    const exports = {}; cache.set(absolute, exports);
    const code = ts.transpileModule(readFileSync(absolute, 'utf8'), { compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true,
    } }).outputText;
    runInNewContext(code, { exports, React, Error, Date, URL, URLSearchParams, process: { env: {} },
      setInterval: () => 1, clearInterval() {}, console: { error() {}, warn() {} },
      require: name => {
        if (name === 'react') return React;
        if (name === 'react-native') return { View: 'View', Text: 'Text', TextInput: 'TextInput',
          StyleSheet: { create: value => value }, useWindowDimensions: () => ({ width: 390, fontScale: 1 }) };
        if (name.endsWith('/apiClient')) return { apiClient: h.apiClient };
        if (name.endsWith('/tradeMarketplace')) return h.contract;
        if (name.endsWith('/colors')) return { Colors: {} };
        if (name.endsWith('/Button')) return { Button: props => React.createElement('Button', props) };
        if (name.endsWith('/ListPickerSheet')) return { ListPickerSheet: props => React.createElement('Picker', props) };
        if (name.startsWith('.')) {
          const target = resolve(dirname(absolute), name);
          const extension = ['.tsx', '.ts'].find(suffix => existsSync(target + suffix));
          assert.ok(extension, 'Missing module ' + name); return load(target + extension);
        }
        throw Error('Unexpected native quotation import ' + name);
      } });
    return exports;
  }
  const { NativeQuotation } = load('components/marketplace/NativeQuotation.tsx');
  let rendered;
  await act(async () => { rendered = create(React.createElement(NativeQuotation, {
    provider: customProvider ?? provider(kind, category),
    initial: { collectionPostcode: 'B19 1ES', destinationPostcode: 'B20 3AA', vehicleType: 'CAR',
      vehicleCondition: 'RUNNING', ...(category === 'inspection' ? { packageId: 'full' } : {}) }, onBooked() {},
  })); });
  t.after(async () => act(async () => rendered.unmount()));
  const button = label => rendered.root.findAllByType('Button').find(node => node.props.label === label);
  const field = label => rendered.root.findAllByType('TextInput').find(node => node.props.accessibilityLabel === label);
  return { ...h, rendered, button, field, text: () => JSON.stringify(rendered.toJSON()),
    fill: async (label, value) => { const control = field(label); assert.ok(control, 'Missing field ' + label);
      await act(async () => control.props.onChangeText(value)); },
    press: async label => { const control = button(label); assert.ok(control, 'Missing button ' + label);
      assert.equal(!!control.props.disabled, false, 'Disabled button ' + label);
      await act(async () => { control.props.onPress(); await flush(); }); } };
}

test('native comparison gets30s while ordinary API helpers retain10s and request config stays private', async () => {
  const h = clientHarness();
  h.serve(async () => ok({ data: {} }));
  await h.contract.compareProviders(comparisonInput);
  await h.contract.findProviders(new URLSearchParams({ category: 'delivery' }));
  await h.contract.loadOfferings();
  assert.deepEqual(h.scheduled, [30000, 10000, 10000]);
  const { url, options } = h.calls[0];
  assert.equal(url, 'https://synthetic.invalid/services/marketplace/comparison');
  assert.equal(options.method, 'POST'); assert.deepEqual(JSON.parse(options.body), comparisonInput);
  assert.equal(options.headers.get('Authorization'), 'Bearer ' + syntheticToken);
  assert.equal(options.headers.get('X-Carmazium-Workspace'), 'personal');
  assert.equal(options.headers.get('Content-Type'), 'application/json');
  assert.equal(Object.hasOwn(options, 'timeoutMs'), false);
  assert.ok(options.signal instanceof AbortSignal);
  assert.equal(h.bridges[0][3], options.signal);
  assert.equal(h.timers.size, 0); assert.equal(h.cleared.length, 3); assert.equal(h.redirects.length, 0);
});

test('comparison survives the25s server deadline and aborts at30s with the existing timeout error', async () => {
  const h = clientHarness();
  h.serve(async (_url, options) => new Promise((_resolve, reject) => options.signal.addEventListener('abort',
    () => reject(Object.assign(Error('Synthetic abort'), { name: 'AbortError' })), { once: true })));
  const request = h.contract.compareProviders(comparisonInput), rejected = assert.rejects(request, /REQUEST_TIMEOUT/);
  await flush(); assert.equal(h.calls.length, 1);
  h.advance(25000); await flush(); assert.equal(h.calls[0].options.signal.aborted, false);
  h.advance(4999); assert.equal(h.calls[0].options.signal.aborted, false);
  h.advance(1); await rejected;
  assert.equal(h.calls[0].options.signal.aborted, true); assert.equal(h.redirects.length, 0);
});

test('long comparison still rejects a response after a workspace switch', async () => {
  const h = clientHarness(); let finish;
  h.serve(() => new Promise(resolve => { finish = resolve; }));
  const request = h.contract.compareProviders(comparisonInput), rejected = assert.rejects(request, /WORKSPACE_CHANGED/);
  await flush(); h.changeWorkspace(); finish(ok({ data: {} })); await rejected;
  assert.equal(h.timers.size, 0); assert.equal(h.redirects.length, 0);
});

test('long endpoint options do not bypass missing-session or read-only installer guards', async () => {
  for (const options of [{ token: null }, { readOnly: true }]) {
    const h = clientHarness(options);
    await assert.rejects(h.contract.compareProviders(comparisonInput), options.readOnly ? /QA_READ_ONLY/ : /NO_SESSION/);
    assert.equal(h.calls.length, 0); assert.equal(h.scheduled.length, 0);
  }
});

for (const kind of ['radius', 'base-legs']) test(kind + ' provider accepts full addresses in its first saved quotation with30s timeout', async t => {
  const h = await quoteHarness(t, { kind, reservationAvailable: true });
  assert.ok(h.field('Full collection address')); assert.ok(h.field('Full destination address'));
  assert.equal(h.calls.length, 0); assert.equal(h.button('Calculate price').props.disabled, true);
  await h.fill('Full collection address', '10 Synthetic Road');
  assert.equal(h.button('Calculate price').props.disabled, true); assert.equal(h.calls.length, 0);
  await h.fill('Full destination address', '20 Synthetic Road');
  await h.press('Calculate price');
  assert.equal(h.calls.length, 1); assert.deepEqual(h.scheduled, [30000]);
  const body = JSON.parse(h.calls[0].options.body);
  assert.equal(body.collectionAddress, '10 Synthetic Road, B19 1ES');
  assert.equal(body.destinationAddress, '20 Synthetic Road, B20 3AA');
  assert.equal(Object.hasOwn(body, 'distanceMillimetres'), false); assert.equal(Object.hasOwn(body, 'grossPence'), false);
  assert.match(h.text(), /Address-specific total/);
  assert.ok(h.button('Check availability'), 'First address quote can proceed directly to capacity without a postcode quote');
});

test('inspection radius accepts one full location in its first request and never sends destination details', async t => {
  const h = await quoteHarness(t, { kind: 'radius', category: 'inspection' });
  assert.ok(h.field('Full vehicle location address')); assert.equal(h.field('Full destination address'), undefined);
  await h.fill('Full vehicle location address', '10 Synthetic Road'); await h.press('Calculate price');
  const body = JSON.parse(h.calls[0].options.body);
  assert.equal(body.collectionAddress, '10 Synthetic Road, B19 1ES'); assert.equal(body.packageId, 'full');
  for (const key of ['destinationAddress', 'destinationPostcode', 'vehicleCondition']) assert.equal(Object.hasOwn(body, key), false);
  assert.deepEqual(h.scheduled, [30000]);
});

test('ordinary rules retain postcode preview and can also use full addresses on the first request', async t => {
  const preview = await quoteHarness(t); await preview.press('Calculate price');
  assert.equal(JSON.parse(preview.calls[0].options.body).collectionAddress, undefined);
  assert.match(preview.text(), /Estimated total/); assert.deepEqual(preview.scheduled, [30000]);
  const full = await quoteHarness(t);
  await full.fill('Full collection address', '10 Synthetic Road'); await full.fill('Full destination address', '20 Synthetic Road');
  await full.press('Calculate price');
  assert.equal(full.calls.length, 1); assert.match(full.text(), /Address-specific total/);
});

test('editing a required address removes the old price and full-address recalculation needs no postcode quote', async t => {
  const h = await quoteHarness(t, { kind: 'base-legs' });
  await h.fill('Full collection address', '10 Synthetic Road'); await h.fill('Full destination address', '20 Synthetic Road');
  await h.press('Calculate price'); assert.match(h.text(), /Address-specific total/);
  await h.fill('Full collection address', '30 Updated Road'); assert.doesNotMatch(h.text(), /Address-specific total/);
  await h.press('Calculate price');
  assert.equal(h.calls.length, 2); assert.equal(JSON.parse(h.calls[1].options.body).collectionAddress, '30 Updated Road, B19 1ES');
  assert.deepEqual(h.scheduled, [30000, 30000]);
});

test('premium quotation distinguishes expiry and labels the UK-time deadline', async t => {
  const h = await quoteHarness(t);
  await h.press('Calculate price');
  assert.match(h.text(), /Estimated total/);
  assert.match(h.text(), /#111c31/);
  assert.match(h.text(), /Review the itemised price before checking availability/);
  assert.match(h.text(), /Valid until/);
  assert.match(h.text(), /UK time/);
  assert.match(h.text(), /No payment has been requested/);
  h.serve(async () => ok({data: {id:'quote-expired', expiresAt:new Date(Date.now()-1000).toISOString(),
    precision:'POSTCODE_ESTIMATE',reservationAvailable:false,price,routeMiles:50,attribution:'Synthetic routing',message:'Synthetic quote'}}));
  await h.press('Calculate price');
  assert.match(h.text(), /Estimate expired/);
  assert.match(h.text(), /Previous price breakdown for reference only/);
  assert.equal(h.button('Recalculate for these addresses'), undefined);
});
