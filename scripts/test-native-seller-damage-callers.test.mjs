import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const native = resolve(root, 'carmazium app/carmazium app/src');
const nodeRequire = createRequire(import.meta.url);
const React = nodeRequire('react');
const screenPath = resolve(native, 'screens/sell/SellCarFlowScreen.tsx');
const screenText = readFileSync(screenPath, 'utf8');
const screenAst = ts.createSourceFile(screenPath, screenText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const declarations = statements => statements.filter(ts.isVariableStatement).flatMap(statement => [...statement.declarationList.declarations]);
const inner = declarations(screenAst.statements).find(item => item.name.getText(screenAst) === 'SellCarFlowContent');
assert.ok(inner && ts.isArrowFunction(inner.initializer) && ts.isBlock(inner.initializer.body));
const body = inner.initializer.body;
const states = declarations(body.statements).filter(item => ts.isArrayBindingPattern(item.name)
  && ts.isCallExpression(item.initializer) && item.initializer.expression.getText(screenAst) === 'useState')
  .map(item => item.name.elements.map(element => element.name.getText(screenAst)));
const actions = body.statements.filter(ts.isFunctionDeclaration).map(item => item.name.text);
const finalReturn = body.statements.filter(ts.isReturnStatement).at(-1);
assert.ok(finalReturn, 'The actual content component must have its render return');
// Only replace the final render output with observable state/callbacks. Every
// actual hook, effect, validation, asynchronous handler and helper remains intact.
const observedReturn = `return { state: { ${states.map(pair => pair[0]).join(', ')} },
  setters: { ${states.map(([value, setter]) => `${value}: ${setter}`).join(', ')} },
  actions: { ${actions.join(', ')} }, snapshot: captureSellerDraft(),
  refs: { damageBoundListingIdRef, publishingInFlightRef, hpiUnlockingRef, savedAuctionCreatedRef } };`;
const instrumentedScreen = screenText.slice(0, finalReturn.getStart(screenAst)) + observedReturn + screenText.slice(finalReturn.end);
const compiled = new Map();
function compile(path, source = readFileSync(path, 'utf8')) {
  if (!compiled.has(path)) compiled.set(path, ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
  } }).outputText);
  return compiled.get(path);
}
const storePath = resolve(native, 'lib/sellWizardStore.ts');
const storeText = readFileSync(storePath, 'utf8');
const storeAst = ts.createSourceFile(storePath, storeText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
const emptyDeclaration = declarations(storeAst.statements).find(item => item.name.getText(storeAst) === 'EMPTY_SELL_DRAFT');
const draftPredicate = storeAst.statements.find(item => ts.isFunctionDeclaration(item) && item.name?.text === 'hasNativeSellerDraft');
const storeHelpers = { exports: {} };
new Function('exports', ts.transpileModule('export const ' + emptyDeclaration.getText(storeAst) + ';\n' + draftPredicate.getText(storeAst), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText)(storeHelpers.exports);

function hooks() {
  const cells = []; let cursor = 0; let pending = []; let dirty = false;
  const same = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, i) => Object.is(value, b[i]));
  const memo = (callback, deps) => {
    const i = cursor++;
    if (!cells[i] || !same(cells[i].deps, deps)) cells[i] = { deps, value: callback() };
    return cells[i].value;
  };
  const effect = (callback, deps) => {
    const i = cursor++; const old = cells[i];
    if (!old || !same(old.deps, deps)) {
      const cell = { deps, cleanup: old?.cleanup }; cells[i] = cell;
      pending.push(() => { cell.cleanup?.(); cell.cleanup = callback(); });
    }
  };
  return {
    begin() { cursor = 0; dirty = false; },
    flush() { const queue = pending; pending = []; queue.forEach(callback => callback()); },
    unmount() { cells.forEach(cell => cell?.cleanup?.()); pending = []; },
    get dirty() { return dirty; },
    react: {
      useState(initial) {
        const i = cursor++;
        if (!(i in cells)) cells[i] = { value: typeof initial === 'function' ? initial() : initial };
        return [cells[i].value, value => {
          const next = typeof value === 'function' ? value(cells[i].value) : value;
          if (!Object.is(next, cells[i].value)) { cells[i].value = next; dirty = true; }
        }];
      },
      useRef(initial) { const i = cursor++; if (!(i in cells)) cells[i] = { ref: { current: initial } }; return cells[i].ref; },
      useMemo: memo, useCallback: (callback, deps) => memo(() => callback, deps),
      useEffect: effect, useLayoutEffect: effect,
    },
  };
}
const BIKE = { damageSchemaVersion: 2, damageModelId: 'motorcycle-v1' };
const LEGACY = { damageSchemaVersion: null, damageModelId: null };
const CAPS = { activeSchemaVersion: 2, supportedSchemaVersions: [1, 2], models: [
  { id: 'motorcycle-v1', vehicleType: 'MOTORCYCLE', bodyTypes: [] },
  { id: 'sedan-v1', vehicleType: 'CAR', bodyTypes: ['SEDAN'] },
  { id: 'caravan-v1', vehicleType: 'CAR', bodyTypes: ['CARAVAN'] },
] };
const images = Array.from({ length: 10 }, (_, i) => `https://example.invalid/vehicle-${i}.jpg`);
const BASE = { vrm: 'AB12CDE', vin: '12345678901234567', vehicleType: 'MOTORCYCLE', bodyType: '',
  make: 'Synthetic', model: 'Reference', year: '2020', mileage: '10000', title: 'Synthetic motorcycle',
  fuelType: 'PETROL', transmission: 'MANUAL', location: 'Synthetic town', description: 'QA vehicle description',
  condition: 'Used', owners: '1', serviceHistory: 'Full', numberOfKeys: '2',
  mechanicalIssues: 'No known faults', electricalIssues: 'No known faults',
  writeOffCat: 'NONE', stolenRecovered: false, outstandingFinance: false, isLegalKeeper: true,
  declAcknowledged: true, price: '12000', priceAsking: '12000', priceMin: '', listingType: 'CLASSIFIED',
  exteriorImages: images, reservePrice: '10000', startingBid: '1000', minIncrement: '100' };
const wireRow = (patch = {}) => ({ id: '0192aed7-2634-7dc3-87af-a0f5b0afe981', part: 'fuel-tank',
  type: 'SCRATCH - Original note  ', size: 'MODERATE', imageUrl: 'https://example.invalid/damage.jpg',
  coords: { x: 50, y: 50, view: 'SIDE', referenceSchemaVersion: 2, referenceModelId: 'motorcycle-v1',
    surfacePoint: { fx: .4, fy: .6, fz: .7 }, unknown: ['retained'] }, ...patch });
const deferred = () => { let resolvePromise, rejectPromise; const promise = new Promise((yes, no) => { resolvePromise = yes; rejectPromise = no; });
  return { promise, resolve: resolvePromise, reject: rejectPromise }; };

/** Actual screen + real pure helpers. Only platform, transport and persistence are mocked. */
function harness(options = {}) {
  let hookState = hooks(); let mountedKey; let result; let timerId = 0;
  const timers = new Map(); const calls = []; const alerts = [];
  const auth = { isAuthenticated: true, isLoading: false, user: { id: options.ownerId ?? 'owner-a' } };
  const workspace = { userId: auth.user.id, generation: 1,
    selected: { id: options.workspaceId ?? 'personal', kind: options.workspaceId ? 'dealer' : 'personal' } };
  const storage = options.storage ?? new Map();
  let store = { ...structuredClone(storeHelpers.exports.EMPTY_SELL_DRAFT), ...structuredClone(options.store ?? {}) };
  const listings = new Map(); const reports = new Map();
  const recordCall = (kind, extra = {}) => { const call = { kind, ...extra }; calls.push(call); return call; };
  const baseListing = { ...BASE, id: 'listing-a', price: 12000, images, ...BIKE, ...options.listing };
  listings.set(options.editId ?? 'listing-a', { ...baseListing, id: options.editId ?? 'listing-a' });
  reports.set(options.editId ?? 'listing-a', { ...BIKE, records: [], ...options.report });
  const captureWorkspace = () => ({ userId: workspace.userId, generation: workspace.generation, id: workspace.selected.id, header: workspace.selected.id });
  const workspaceIsCurrent = value => value.userId === workspace.userId && value.generation === workspace.generation && value.id === workspace.selected.id;
  const assertWorkspace = value => { if (!workspaceIsCurrent(value)) throw Error('WORKSPACE_CHANGED'); };
  const useAuthStore = Object.assign(selector => selector(auth), { getState: () => auth });
  const useWorkspaceStore = Object.assign(selector => selector(workspace), { getState: () => workspace });
  const useSellWizardStore = Object.assign(selector => selector ? selector(store) : store, { getState: () => store });
  const empty = structuredClone(storeHelpers.exports.EMPTY_SELL_DRAFT);
  const updateDraft = patch => { recordCall('draft-write', { snapshot: structuredClone(patch) }); store = { ...store, ...structuredClone(patch) }; };
  const clearDraft = () => { recordCall('clear-draft'); store = structuredClone(empty); };
  const apiClient = async (endpoint, config = {}) => {
    const method = config.method ?? 'GET'; const payload = config.body ? JSON.parse(config.body) : undefined;
    recordCall('api', { endpoint, method, payload });
    if (endpoint === '/legal/terms/status') return { data: { accountNotice: { accepted: true } } };
    if (endpoint === '/listings' && method === 'POST') {
      if (options.createGate) await options.createGate.promise;
      const id = options.createdId ?? 'listing-a';
      const binding = options.createBinding ?? { ...BIKE };
      listings.set(id, { ...baseListing, ...payload, id, ...binding });
      reports.set(id, { ...binding, records: structuredClone(options.createdRecords ?? []) });
      return { success: options.createSuccess ?? true, data: { ...listings.get(id),
        ...(Object.hasOwn(options, 'createFlag') ? options.createFlag === undefined ? {} : { reusedExistingDraft: options.createFlag }
          : { reusedExistingDraft: false }) } };
    }
    if (endpoint.endsWith('/save')) {
      if (options.failSave) throw Error('Synthetic damage save failed');
      const id = endpoint.split('/')[2];
      reports.set(id, { damageSchemaVersion: payload.schemaVersion ?? listings.get(id)?.damageSchemaVersion,
        damageModelId: payload.modelId === undefined ? listings.get(id)?.damageModelId : payload.modelId,
        records: structuredClone(payload.detections) });
      return { success: true };
    }
    if (endpoint.endsWith('/publish')) {
      if (options.failPublish) throw Error('Synthetic publish failure');
      return options.publishResult ?? { success: true, data: { pendingReview: true } };
    }
    if (method === 'PATCH') {
      if (options.failPatch) throw Error('Synthetic patch failure');
      const id = endpoint.split('/')[2]; listings.set(id, { ...listings.get(id), ...payload });
      return { success: true, data: listings.get(id) };
    }
    if (endpoint.startsWith('/hpi/listing/')) return { success: true, data: { isClear: true } };
    if (endpoint === '/auctions') return { success: true, data: { id: 'auction-a' } };
    throw Error('Unexpected seller transport: ' + method + ' ' + endpoint);
  };
  const getRawListingById = async id => {
    recordCall('listing', { id });
    if (options.listingGate) await options.listingGate.promise;
    return structuredClone(listings.get(id) ?? null);
  };
  const getDamageReport = async id => {
    recordCall('report', { id });
    if (options.reportGate) await options.reportGate.promise;
    if (options.reportFailure) throw Error('Synthetic report failure');
    return structuredClone(reports.get(id));
  };
  const getDamageCapabilities = async () => {
    recordCall('capabilities');
    if (options.capabilityGate) await options.capabilityGate.promise;
    if (options.capabilityFailure) throw Error('Synthetic capability failure');
    return options.capabilities ?? CAPS;
  };
  const alert = (title, message, buttons = []) => {
    alerts.push({ title, message, buttons }); recordCall('alert', { title, message });
    let chosen;
    if (title === 'Resume draft?') chosen = options.startFresh ? 'Start fresh' : 'Resume';
    if (title === 'Resume saved edit?') chosen = options.skipEditResume ? 'Use current saved listing' : 'Resume edit';
    if (title === 'Switch existing Auction to Retail?') chosen = options.keepBoth ? 'Keep Both' : 'Switch to Retail';
    const button = buttons.find(item => item.text === chosen);
    if (button) Promise.resolve().then(() => button.onPress?.());
  };
  const values = new Proxy({}, { get: (_, name) => String(name) });
  const numbers = new Proxy({}, { get: () => 14 });
  const files = {
    'lib/apiClient.ts': { apiClient },
    'lib/sellWizardStore.ts': {
      useSellWizardStore, EMPTY_SELL_DRAFT: storeHelpers.exports.EMPTY_SELL_DRAFT,
      hasNativeSellerDraft: storeHelpers.exports.hasNativeSellerDraft,
      loadSellWizardDraftForUser: async () => { recordCall('draft-load'); return true; },
      recoverPreviousSellerDraftForUser: async () => false,
      bindSellWizardDraftToWorkspace: scope => ({ updateDraft: patch => { assertWorkspace(scope); updateDraft(patch); },
        clearDraft: () => { assertWorkspace(scope); clearDraft(); } }),
    },
    'store/authStore.ts': { useAuthStore },
    'store/workspaceStore.ts': { useWorkspaceStore, captureWorkspace, workspaceIsCurrent, workspaceChangedError: () => Error('WORKSPACE_CHANGED') },
    'lib/damageApi.ts': { getDamageCapabilities, getDamageReport },
    'lib/listingsApi.ts': { getRawListingById,
      getRetailConversionCandidate: async vrm => { recordCall('candidate', { vrm }); return { candidate: options.conversion ?? null }; },
      convertAuctionToRetail: async (id, payload) => { recordCall('convert', { id, payload });
        listings.set(id, { ...listings.get(id), ...payload }); return { listingId: id }; },
    },
    'lib/paymentsApi.ts': { createPaymentSheet: async input => {
      recordCall('payment-sheet', { input }); return { customerId: 'qa-customer', ephemeralKey: 'qa-ephemeral', clientSecret: 'qa-fixture' };
    } },
    'lib/storageHelper.ts': { convertAndCompress() {}, uploadToStorage() {}, deletePublicStorageObject() {} },
    'lib/haptics.ts': { haptics: { success() {}, light() {}, error() {}, medium() {} } },
    'lib/scrollLock.ts': { useScrollLocked: () => false },
    'lib/partnerDisclosure.ts': { PARTNER_DISCLOSURE: { version: 'qa' }, PARTNER_DISCLOSURE_SHA256: 'qa' },
    'lib/valuationApi.ts': { getVehicleValuation: async () => { throw Error('Unexpected valuation request'); } },
    'constants/colors.ts': { Colors: values, themeStatusBarStyle: 'light-content' },
    'constants/typography.ts': { FontFamily: values, FontSize: numbers },
    'constants/spacing.ts': { Elevation: numbers, Radius: numbers },
    'constants/layout.ts': { Layout: numbers },
    'constants/bodyTypes.ts': { BODY_TYPE_ICONS: ['SEDAN', 'CARAVAN', 'CAMPERVAN', 'MOTORHOME'].map(value => ({ value, label: value, icon: 'icon' })) },
    'data/vehicleFeatures.ts': { VEHICLE_FEATURE_GROUPS: [] },
    'data/carData.ts': { CAR_MAKES: [], getModelsForMake: () => [] },
    'components/IconButton.tsx': { IconButton: 'IconButton' },
    'components/KeyboardStickyView.tsx': { KeyboardStickyView: 'KeyboardStickyView' },
    'components/BottomSheet.tsx': { BottomSheet: 'BottomSheet' },
    'components/damage/SellerDamageEditor.tsx': { SellerDamageEditor: 'SellerDamageEditor' },
  };
  const stripe = { initPaymentSheet: async value => { recordCall('init-payment', { value }); return {}; },
    presentPaymentSheet: async () => { recordCall('present-payment'); return options.paymentResult ?? { error: { code: 'Canceled' } }; } };
  const mocks = {
    react: { ...React, ...Object.fromEntries(Object.keys(hookState.react).map(name => [name, (...args) => hookState.react[name](...args)])) },
    'react/jsx-runtime': nodeRequire('react/jsx-runtime'),
    'react-native': { View: 'View', Text: 'Text', TouchableOpacity: 'TouchableOpacity', ScrollView: 'ScrollView',
      StatusBar: 'StatusBar', TextInput: 'TextInput', ActivityIndicator: 'ActivityIndicator', Switch: 'Switch',
      Alert: { alert }, StyleSheet: { create: value => value, absoluteFillObject: {}, hairlineWidth: 1 },
      Dimensions: { get: () => ({ width: 390, height: 844 }) }, Platform: { OS: 'ios' },
      BackHandler: { addEventListener: () => ({ remove() {} }) }, Linking: { openURL: async () => {} } },
    'expo-image': { Image: 'Image' }, 'expo-image-picker': {}, 'expo-location': {},
    '@/components/BrandIcon': { Ionicons: 'Icon', MaterialCommunityIcons: 'Icon' },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) },
    '@react-navigation/native': { useFocusEffect: callback => hookState.react.useEffect(callback, [callback]) },
    'expo-linear-gradient': { LinearGradient: 'LinearGradient' },
    '@stripe/stripe-react-native': { useStripe: () => stripe },
    '@react-native-async-storage/async-storage': {
      getItem: async key => { recordCall('storage-get', { key }); return storage.get(key) ?? null; },
      setItem: async (key, value) => { recordCall('storage-set', { key, value }); storage.set(key, value); },
      removeItem: async key => { recordCall('storage-remove', { key }); storage.delete(key); },
    },
  };
  const cache = new Map();
  function load(file) {
    file = resolve(native, file); const relative = file.slice(native.length + 1);
    if (Object.hasOwn(files, relative)) return files[relative];
    if (cache.has(file)) return cache.get(file);
    const loaded = { exports: {} }; cache.set(file, loaded.exports);
    new Function('require', 'module', 'exports', 'setTimeout', 'clearTimeout', 'console',
      compile(file, file === screenPath ? instrumentedScreen : readFileSync(file, 'utf8')))(name => {
      if (Object.hasOwn(mocks, name)) return mocks[name];
      if (name.startsWith('.')) {
        const base = resolve(dirname(file), name);
        for (const extension of ['.ts', '.tsx']) if (existsSync(base + extension)) return load(base + extension);
      }
      throw Error('Unexpected platform/transport import: ' + name);
    }, loaded, loaded.exports, callback => { const id = ++timerId; timers.set(id, callback); return id; },
    id => timers.delete(id), { ...console, error: (...args) => recordCall('console-error', { message: args.map(String).join(' ') }) });
    return loaded.exports;
  }
  const evidence = load('lib/nativeDamageEvidence.ts');
  const wrapper = load('screens/sell/SellCarFlowScreen.tsx').SellCarFlowScreen;
  const navigation = Object.fromEntries(['navigate', 'replace', 'goBack'].map(name => [name, (...args) => recordCall('navigation', { name, args })]));
  const props = { navigation, route: { key: 'seller-route-a', params: options.editId ? { listingId: options.editId } : {} } };
  const h = {
    calls, alerts, auth, workspace, props, listings, reports, evidence, timers, storage,
    get store() { return store; }, get result() { return result; }, get key() { return mountedKey; },
    render() {
      const element = wrapper(props);
      if (typeof element.type !== 'function') {
        if (mountedKey !== undefined) hookState.unmount(); mountedKey = undefined; result = null; return result;
      }
      if (element.key !== mountedKey) { hookState.unmount(); hookState = hooks(); mountedKey = element.key; }
      hookState.begin(); result = element.type(element.props); hookState.flush(); return result;
    },
    async settle() {
      for (let i = 0; i < 32; i++) { await Promise.resolve(); if (hookState.dirty) h.render(); }
      return result;
    },
    async mount() { h.render(); await h.settle(); return h; },
    async set(values) {
      for (const [name, value] of Object.entries(values)) {
        assert.ok(result.setters[name], 'Actual state setter must exist: ' + name); result.setters[name](value);
      }
      h.render(); return h.settle();
    },
    async fill(values = {}) {
      const fields = { ...BASE, ...values }; delete fields.price;
      return h.set(fields);
    },
    async damage(records = [], binding = BIKE) {
      const state = evidence.restoreNativeDamageDraft({ ...binding, damageRecords: records, bodyType: '' });
      return h.set({ damageDraft: state, damageRecords: state.records });
    },
    async act(name, ...args) { await result.actions[name](...args); await h.settle(); },
    unmount() { hookState.unmount(); mountedKey = undefined; result = null; },
  };
  return h;
}
const apiCalls = h => h.calls.filter(call => call.kind === 'api');
const saves = h => apiCalls(h).filter(call => call.endpoint.endsWith('/save'));
const writes = h => apiCalls(h).filter(call => ['POST', 'PATCH', 'DELETE'].includes(call.method));

test('fresh capability failure blocks all seller mutations while stored legacy remains usable', async () => {
  const fresh = await harness({ capabilityFailure: true }).mount();
  assert.equal(fresh.result.state.damageReady, false);
  assert.match(fresh.result.state.damageSetupError, /capability failure/);
  await fresh.fill(); await fresh.act('handlePublish');
  assert.deepEqual(writes(fresh), []);
  const restored = await harness({ capabilityFailure: true, store: { ...BASE, damageSchemaVersion: 1, damageModelId: null } }).mount();
  assert.equal(restored.result.state.damageReady, true);
  assert.equal(restored.result.state.damageDraft.damageSchemaVersion, 1);
  assert.equal(restored.result.state.damageSetupError, null);
});

test('restored unversioned draft remains legacy after an active schema2 capability read', async () => {
  const h = await harness({ store: { ...BASE, damageRecords: [] } }).mount();
  assert.equal(h.result.state.damageReady, true);
  assert.equal(h.result.state.damageDraft.damageSchemaVersion, 1);
  assert.equal(h.result.state.damageDraft.damageModelId, null);
  assert.equal(h.calls.filter(call => call.kind === 'capabilities').length, 1);
});

for (const records of [[], [wireRow()]]) test(`actual native publish saves full schema2 ${records.length ? 'nonempty' : 'empty'} envelope before publication`, async () => {
  const h = await harness().mount(); await h.fill(); await h.damage(records);
  await h.act('handlePublish');
  assert.equal(saves(h).length, 1, JSON.stringify(h.alerts));
  assert.deepEqual(saves(h)[0].payload, { detections: records, schemaVersion: 2, modelId: 'motorcycle-v1' });
  const create = apiCalls(h).find(call => call.endpoint === '/listings');
  assert.equal(create.payload.damageModelIntent, 'V2_FRESH');
  assert.equal(create.payload.vehicleType, 'MOTORCYCLE');
  assert.ok(h.calls.indexOf(saves(h)[0]) < h.calls.findIndex(call => call.kind === 'api' && call.endpoint.endsWith('/publish')));
  assert.ok(h.alerts.some(alert => alert.title === 'Submitted for review'));
});

for (const flag of [true, undefined]) test(`reused/unconfirmed creation (${String(flag)}) preserves the form and cannot overwrite or publish`, async () => {
  const h = await harness({ createFlag: flag, createdRecords: [wireRow()] }).mount();
  await h.fill(); await h.damage([]); await h.act('handlePublish');
  assert.equal(saves(h).length, 0);
  assert.equal(apiCalls(h).filter(call => call.endpoint.endsWith('/publish')).length, 0);
  assert.equal(h.result.state.hpiDraftListingId, null);
  assert.equal(h.store.vrm, BASE.vrm);
  assert.ok(h.alerts.some(alert => alert.title === 'Review the saved vehicle'));
});

test('existing canonical binding is checked before any ordinary PATCH and damage replacement', async () => {
  const h = await harness({ editId: 'listing-a' }).mount(); await h.fill();
  h.reports.set('listing-a', { ...LEGACY, records: [] });
  await h.act('handlePublish');
  assert.equal(writes(h).length, 0);
  assert.ok(h.alerts.some(alert => /different|condition report/i.test(alert.message)));
});

test('actual HPI cancellation persists matching form, both IDs and evidence before payment', async () => {
  const h = await harness().mount(); await h.fill(); await h.damage([wireRow()]);
  await h.act('handleUnlockHpi');
  assert.equal(h.store.savedListingId, 'listing-a');
  assert.equal(h.store.damageBoundListingId, 'listing-a');
  assert.equal(h.store.vrm, BASE.vrm);
  assert.equal(h.store.vin, BASE.vin);
  assert.equal(h.store.title, BASE.title);
  assert.equal(h.store.damageModelId, 'motorcycle-v1');
  assert.equal(h.store.damageRecords.length, 1);
  assert.equal(h.result.state.hpiUnlocked, false);
  const payment = h.calls.findIndex(call => call.kind === 'payment-sheet');
  assert.ok(payment > h.calls.findIndex(call => call.kind === 'draft-write' && call.snapshot.savedListingId === 'listing-a'));
  assert.ok(payment > h.calls.indexOf(saves(h)[0]));
  assert.equal(apiCalls(h).filter(call => call.endpoint.endsWith('/publish')).length, 0);
  const resume = await harness({ store: h.store, report: h.reports.get('listing-a') }).mount();
  assert.equal(resume.result.state.damageReady, true);
  assert.equal(resume.result.state.hpiDraftListingId, 'listing-a');
  assert.equal(resume.result.state.damageRecords.length, 1);
});

test('failed publication keeps the complete retry draft and does not claim success', async () => {
  const h = await harness({ failPublish: true }).mount(); await h.fill(); await h.damage([wireRow()]);
  const clearsBefore = h.calls.filter(call => call.kind === 'clear-draft').length;
  await h.act('handlePublish');
  assert.equal(h.store.savedListingId, 'listing-a');
  assert.equal(h.store.damageBoundListingId, 'listing-a');
  assert.equal(h.store.damageRecords.length, 1);
  assert.equal(h.calls.filter(call => call.kind === 'clear-draft').length, clearsBefore);
  assert.ok(h.alerts.some(alert => alert.title === 'Could not publish'));
  assert.equal(h.alerts.some(alert => alert.title === 'Submitted for review'), false);
});

test('failed damage save stops publication and payment while retaining the retry identity', async () => {
  const h = await harness({ failSave: true }).mount(); await h.fill(); await h.damage([wireRow()]);
  await h.act('handlePublish');
  assert.equal(h.store.savedListingId, 'listing-a');
  assert.equal(h.store.damageBoundListingId, 'listing-a');
  assert.equal(h.store.damageRecords.length, 1);
  assert.equal(apiCalls(h).filter(call => call.endpoint.endsWith('/publish')).length, 0);
  assert.equal(h.calls.some(call => call.kind === 'payment-sheet'), false);
});

test('existing edit checks complete canonical report before PATCH, then saves the bound envelope', async () => {
  const h = await harness({ editId: 'listing-a', report: { ...BIKE, records: [wireRow()] } }).mount();
  await h.fill();
  const start = h.calls.length;
  await h.act('handlePublish');
  const relevant = h.calls.slice(start);
  const patch = relevant.findIndex(call => call.kind === 'api' && call.method === 'PATCH');
  assert.ok(patch > relevant.findIndex(call => call.kind === 'listing'));
  assert.ok(patch > relevant.findIndex(call => call.kind === 'report'));
  assert.deepEqual(saves(h)[0].payload, { detections: [wireRow()], schemaVersion: 2, modelId: 'motorcycle-v1' });
  assert.equal(apiCalls(h).find(call => call.method === 'PATCH').payload.damageModelIntent, undefined);
});

test('resuming a saved bound draft validates vehicle identity and keeps unsaved local evidence', async () => {
  const pending = wireRow({ type: 'DENT - Unsaved local edit' });
  const h = harness({ store: { ...BASE, ...BIKE, savedListingId: 'listing-a', damageBoundListingId: 'listing-a',
    damageRecords: [pending] }, report: { ...BIKE, records: [wireRow()] } });
  await h.mount();
  assert.equal(h.result.state.damageReady, true);
  assert.equal(h.result.state.hpiDraftListingId, 'listing-a');
  assert.deepEqual(h.evidence.prepareNativeDamageSave(h.result.state.damageRecords,
    h.result.state.damageDraft, h.result.state.damageDraft).detections, [pending]);
  assert.equal(writes(h).length, 0);
  const wrong = await harness({ store: { ...BASE, vrm: 'ZZ99ZZZ', ...BIKE, savedListingId: 'listing-a', damageBoundListingId: 'listing-a' } }).mount();
  assert.equal(wrong.result.state.damageReady, false);
  assert.match(wrong.result.state.damageSetupError, /different vehicle/);
  assert.equal(wrong.store.vrm, 'ZZ99ZZZ');
});

test('conversion inherits source classification, legacy evidence and review without a damage overwrite', async () => {
  const inheritedRow = wireRow({ part: 'Unrecognised original panel', type: 'Stone chips  ', size: 'LARGE',
    coords: { x: 25, y: 60, view: 'SIDE', referenceBodyType: 'SEDAN', unknown: { historic: true } } });
  const h = await harness({ conversion: { listingId: 'listing-a', canConvert: true, auctionStatus: 'ENDED' },
    listing: { vehicleType: 'CAR', bodyType: 'SEDAN', ...LEGACY }, report: { ...LEGACY, records: [inheritedRow] } }).mount();
  await h.fill(); await h.damage([]); await h.act('handlePublish');
  const conversion = h.calls.find(call => call.kind === 'convert');
  assert.ok(conversion, JSON.stringify(h.alerts));
  assert.equal(conversion.payload.vehicleType, 'CAR');
  assert.equal(conversion.payload.bodyType, 'SEDAN');
  assert.equal(conversion.payload.damageModelIntent, undefined);
  assert.equal(saves(h).length, 0);
  assert.equal(apiCalls(h).some(call => call.endpoint.endsWith('/publish')), false);
  assert.equal(h.store.damageSchemaVersion, 1);
  assert.equal(h.store.bodyType, 'SEDAN');
  assert.equal(h.store.damageBoundListingId, 'listing-a');
  const restored = h.evidence.restoreNativeDamageDraft(h.store);
  assert.deepEqual(h.evidence.prepareNativeDamageSave(restored.records, restored, restored).detections, [inheritedRow]);
  assert.equal(h.result.state.step, 2);
  assert.ok(h.alerts.some(alert => alert.title === 'Retail draft ready for review'));
});

test('conversion with separate local damage requires review before any conversion mutation', async () => {
  const h = await harness({ conversion: { listingId: 'listing-a', canConvert: true, auctionStatus: 'ENDED' } }).mount();
  await h.fill(); await h.damage([wireRow()]); await h.act('handlePublish');
  assert.equal(h.calls.some(call => call.kind === 'convert'), false);
  assert.equal(writes(h).length, 0);
  assert.equal(h.store.damageRecords.length, 1);
  assert.ok(h.alerts.some(alert => alert.title === 'Review the existing auction report'));
});

test('route changes remount the seller content and late creation cannot update the new listing', async () => {
  const gate = deferred();
  const h = await harness({ createGate: gate }).mount(); await h.fill(); await h.damage([]);
  const pending = h.result.actions.handlePublish(); await h.settle();
  assert.ok(apiCalls(h).some(call => call.endpoint === '/listings'));
  const previousKey = h.key;
  h.listings.set('listing-b', { ...BASE, id: 'listing-b', vrm: 'ZZ99ZZZ', price: 14000, images, ...BIKE });
  h.reports.set('listing-b', { ...BIKE, records: [] });
  h.props.route = { key: 'seller-route-b', params: { listingId: 'listing-b' } };
  h.render(); await h.settle();
  assert.notEqual(h.key, previousKey);
  assert.equal(h.result.state.vrm, 'ZZ99ZZZ');
  const afterSwitch = h.calls.length;
  gate.resolve(); await pending; await h.settle();
  assert.equal(h.result.state.vrm, 'ZZ99ZZZ');
  assert.equal(h.result.refs.damageBoundListingIdRef.current, 'listing-b');
  assert.equal(h.calls.slice(afterSwitch).some(call => call.kind === 'draft-write' || call.kind === 'navigation'
    || call.kind === 'clear-draft' || call.kind === 'payment-sheet'), false);
  assert.equal(h.calls.slice(afterSwitch).some(call => call.kind === 'api' && call.endpoint.endsWith('/save')), false);
  assert.equal(h.calls.slice(afterSwitch).some(call => call.kind === 'alert'), false,
    'A closed form must not show its late failure notice over the next vehicle');
});

test('account/workspace changes suppress late response side effects and unauthenticated content', async () => {
  const gate = deferred();
  const h = await harness({ createGate: gate }).mount(); await h.fill();
  const pending = h.result.actions.handlePublish(); await h.settle();
  const previousKey = h.key;
  h.auth.user = { id: 'owner-b' }; h.workspace.userId = 'owner-b'; h.workspace.generation++;
  h.props.route = { key: 'owner-b-edit', params: { listingId: 'listing-b' } };
  h.listings.set('listing-b', { ...BASE, id: 'listing-b', ...BIKE }); h.reports.set('listing-b', { ...BIKE, records: [] });
  h.render(); await h.settle();
  assert.notEqual(h.key, previousKey);
  const switched = h.calls.length;
  gate.resolve(); await pending; await h.settle();
  assert.equal(h.calls.slice(switched).some(call => ['draft-write', 'clear-draft', 'alert', 'navigation', 'payment-sheet'].includes(call.kind)), false);
  h.auth.isAuthenticated = false; h.render();
  assert.equal(h.result, null);
});

test('HPI cancellation retains optional features and video URLs through the actual capture and resume', async () => {
  const h = await harness().mount(); await h.fill();
  const features = ['Heated seats', 'Parking sensors']; const videoUrls = ['https://example.invalid/walkaround.mp4'];
  await h.set({ features, videoUrls });
  await h.act('handleUnlockHpi');
  assert.deepEqual(h.store.features, features);
  assert.deepEqual(h.store.videoUrls, videoUrls);
  const resumed = await harness({ store: h.store, report: h.reports.get('listing-a') }).mount();
  assert.deepEqual(resumed.result.state.features, features);
  assert.deepEqual(resumed.result.state.videoUrls, videoUrls);
});

test('an unbound stored caravan cannot manufacture verified identity from a separate saved ID', async () => {
  const binding = { damageSchemaVersion: 2, damageModelId: 'caravan-v1' };
  const h = await harness({
    store: { ...BASE, ...binding, vrm: '', vin: '', vehicleType: 'CAR', bodyType: 'CARAVAN',
      savedListingId: 'listing-a', damageBoundListingId: undefined },
    listing: { ...binding, vrm: '', vin: '', vehicleType: 'CAR', bodyType: 'CARAVAN' },
    report: { ...binding, records: [] },
  }).mount();
  assert.equal(h.result.state.damageReady, false);
  assert.equal(writes(h).length, 0);
  assert.equal(h.store.damageBoundListingId, undefined);
});

test('fresh empty native creation adopts an activation-gate change without a stale schema2 save', async () => {
  const h = await harness({ createBinding: LEGACY, failPublish: true }).mount(); await h.fill();
  await h.act('handlePublish');
  assert.deepEqual(saves(h)[0].payload, { detections: [] });
  assert.equal(h.store.damageSchemaVersion, 1);
  assert.equal(h.store.damageModelId, null);
  assert.equal(h.store.savedListingId, 'listing-a');
});

test('HPI reused creation cannot save over inherited evidence or open a payment sheet', async () => {
  const h = await harness({ createFlag: true, createdRecords: [wireRow()] }).mount(); await h.fill();
  await h.act('handleUnlockHpi');
  assert.equal(saves(h).length, 0);
  assert.equal(h.calls.some(call => call.kind === 'payment-sheet'), false);
  assert.equal(h.result.state.hpiDraftListingId, null);
  assert.equal(h.store.title, BASE.title);
  assert.ok(h.alerts.some(alert => alert.title === 'Review the saved vehicle'));
});

test('duplicate publish taps share the in-flight guard and cannot create duplicate listings', async () => {
  const gate = deferred();
  const h = await harness({ createGate: gate }).mount(); await h.fill();
  const first = h.result.actions.handlePublish();
  const second = h.result.actions.handlePublish();
  await h.settle();
  assert.equal(apiCalls(h).filter(call => call.endpoint === '/listings').length, 1);
  gate.resolve(); await Promise.all([first, second]); await h.settle();
  assert.equal(saves(h).length, 1);
  assert.equal(apiCalls(h).filter(call => call.endpoint.endsWith('/publish')).length, 1);
});

const editKey = (owner = 'owner-a', workspace = 'personal', id = 'listing-a') =>
  `czm-seller-edit-checkout-v1:${encodeURIComponent(owner)}:${encodeURIComponent(workspace)}:${encodeURIComponent(id)}`;
const editSnapshot = (patch = {}) => ({ ...structuredClone(storeHelpers.exports.EMPTY_SELL_DRAFT), ...BASE, ...BIKE,
  title: 'Unfinished saved edit', features: ['Heated seats'], videoUrls: ['https://example.invalid/unfinished.mp4'],
  savedListingId: 'listing-a', damageBoundListingId: 'listing-a', damageRecords: [wireRow()], ...patch });

test('edit HPI cancellation uses an isolated whole-form slot without replacing an unrelated fresh draft', async () => {
  const freshDraft = { ...BASE, vrm: 'ZZ99ZZZ', title: 'Unrelated new vehicle', damageSchemaVersion: 1, damageModelId: null };
  const h = await harness({ editId: 'listing-a', store: freshDraft }).mount();
  await h.fill({ title: 'Pending edit before HPI' });
  await h.set({ features: ['Heated seats'], videoUrls: ['https://example.invalid/edit.mp4'], variant: 'Optional saved variant' });
  await h.damage([wireRow()]);
  const originalFresh = structuredClone(h.store);
  await h.act('handleUnlockHpi');
  assert.deepEqual(h.store, originalFresh);
  const stored = JSON.parse(h.storage.get(editKey()));
  assert.equal(stored.savedListingId, 'listing-a');
  assert.equal(stored.damageBoundListingId, 'listing-a');
  assert.equal(stored.vrm, BASE.vrm);
  assert.equal(stored.title, 'Pending edit before HPI');
  assert.deepEqual(stored.features, ['Heated seats']);
  assert.deepEqual(stored.videoUrls, ['https://example.invalid/edit.mp4']);
  assert.equal(stored.variant, 'Optional saved variant');
  assert.equal(stored.damageRecords.length, 1);
  const preserve = h.calls.findIndex(call => call.kind === 'storage-set' && call.key === editKey());
  assert.ok(preserve >= 0 && preserve < h.calls.findIndex(call => call.kind === 'payment-sheet'));
  assert.equal(h.calls.some(call => call.kind === 'storage-remove'), false);
});

test('same-owner saved HPI edit resumes canonical evidence and successful edit clears only its own slot', async () => {
  const storage = new Map([[editKey(), JSON.stringify(editSnapshot())], [editKey('owner-a', 'personal', 'other-listing'), 'other snapshot']]);
  const h = await harness({ editId: 'listing-a', storage }).mount();
  assert.equal(h.result.state.damageReady, true);
  assert.equal(h.result.state.title, 'Unfinished saved edit');
  assert.deepEqual(h.result.state.features, ['Heated seats']);
  assert.equal(h.result.state.damageRecords.length, 1);
  assert.ok(h.alerts.some(alert => alert.title === 'Resume saved edit?'));
  await h.set({ declAcknowledged: true });
  const storeBefore = structuredClone(h.store);
  await h.act('handlePublish');
  assert.ok(h.alerts.some(alert => alert.title === 'Updated!'), JSON.stringify(h.alerts));
  assert.equal(storage.has(editKey()), false);
  assert.equal(storage.get(editKey('owner-a', 'personal', 'other-listing')), 'other snapshot');
  assert.deepEqual(h.store, storeBefore);
  const removal = h.calls.findIndex(call => call.kind === 'storage-remove');
  assert.ok(removal > h.calls.indexOf(saves(h)[0]));
});

for (const failure of ['failPatch', 'failSave']) test(`failed edit (${failure}) retains the isolated HPI snapshot`, async () => {
  const encoded = JSON.stringify(editSnapshot());
  const storage = new Map([[editKey(), encoded]]);
  const h = await harness({ editId: 'listing-a', storage, [failure]: true }).mount();
  await h.set({ declAcknowledged: true }); await h.act('handlePublish');
  assert.equal(storage.get(editKey()), encoded);
  assert.equal(h.calls.some(call => call.kind === 'storage-remove'), false);
  assert.equal(h.alerts.some(alert => alert.title === 'Updated!'), false);
});

for (const scope of [{ ownerId: 'owner-b' }, { workspaceId: 'dealer:other-business' }, { editId: 'listing-b' }]) {
  test('saved edit never crosses its owner/workspace/listing key: ' + JSON.stringify(scope), async () => {
    const encoded = JSON.stringify(editSnapshot());
    const storage = new Map([[editKey(), encoded]]);
    const h = await harness({ editId: 'listing-a', storage, ...scope }).mount();
    assert.equal(h.result.state.damageReady, true);
    assert.equal(h.result.state.title, BASE.title);
    assert.equal(h.alerts.some(alert => alert.title === 'Resume saved edit?'), false);
    assert.equal(h.calls.some(call => call.kind === 'storage-get' && call.key === editKey()), false);
    assert.equal(storage.get(editKey()), encoded);
    assert.equal(writes(h).length, 0);
  });
}

test('a misplaced or malformed saved HPI edit remains stored and cannot authorize a write', async () => {
  for (const snapshot of [editSnapshot({ vrm: 'ZZ99ZZZ' }), editSnapshot({ savedListingId: 'other-listing' }),
    editSnapshot({ damageSchemaVersion: 99 }), editSnapshot({ damageModelId: undefined })]) {
    const encoded = JSON.stringify(snapshot); const storage = new Map([[editKey(), encoded]]);
    const h = await harness({ editId: 'listing-a', storage }).mount();
    assert.equal(h.result.state.damageLoadFailed, true);
    await h.act('handlePublish');
    assert.equal(writes(h).length, 0);
    assert.equal(storage.get(editKey()), encoded);
  }
});

test('old Alert navigation callbacks become inert after the seller route changes', async () => {
  const h = await harness({ createFlag: true }).mount(); await h.fill(); await h.act('handlePublish');
  const open = h.alerts.find(alert => alert.title === 'Review the saved vehicle').buttons.find(button => button.text === 'Open saved listing');
  h.listings.set('listing-b', { ...BASE, id: 'listing-b', ...BIKE }); h.reports.set('listing-b', { ...BIKE, records: [] });
  h.props.route = { key: 'second-route', params: { listingId: 'listing-b' } }; h.render(); await h.settle();
  open.onPress();
  assert.equal(h.calls.some(call => call.kind === 'navigation'), false);
});

async function assertUnreadableCheckoutField(field, value) {
  const encoded = JSON.stringify(editSnapshot({ [field]: value }));
  const storage = new Map([[editKey(), encoded]]);
  const h = await harness({ editId: 'listing-a', storage }).mount();
  assert.equal(h.result.state.damageLoadFailed, true, field + ' must block the edit');
  assert.match(h.result.state.damageSetupError, /unreadable/);
  assert.notEqual(h.result.state.title, 'Unfinished saved edit', 'No saved form fields may apply after a malformed field');
  assert.equal(h.alerts.some(alert => alert.title === 'Resume saved edit?'), false);
  await h.act('handlePublish');
  assert.equal(writes(h).length, 0);
  assert.equal(storage.get(editKey()), encoded, 'Retain the original bytes for recovery');
  assert.equal(h.calls.some(call => call.kind === 'storage-remove' || call.kind === 'storage-set'), false);
}

for (const field of ['exteriorImages', 'interiorImages', 'damageImages', 'photoOrder', 'features', 'videoUrls']) {
  test('isolated edit rejects non-string ' + field + ' entries before applying the form', async () => {
    for (const value of [[null], [{}], [42], ['valid string', false]]) await assertUnreadableCheckoutField(field, value);
  });
}

test('isolated edit rejects malformed MOT history entries before applying the form', async () => {
  for (const value of [null, {}, [null], [false], [[]], ['unreadable test']]) await assertUnreadableCheckoutField('motHistory', value);
});

test('isolated edit rejects malformed official vehicle containers before applying the form', async () => {
  for (const value of [null, [], false, 42, 'unreadable vehicle']) await assertUnreadableCheckoutField('officialVehicleData', value);
});

for (const field of ['ulezCompliant', 'markedForExport', 'stolenRecovered', 'outstandingFinance', 'isLegalKeeper']) {
  test('isolated edit rejects malformed nullable boolean ' + field, async () => {
    for (const value of ['false', 0, {}]) await assertUnreadableCheckoutField(field, value);
  });
}

test('isolated edit rejects unknown or malformed badge tier before applying the form', async () => {
  for (const value of ['GOLD', '', null, {}, ['BASIC']]) await assertUnreadableCheckoutField('badgeTier', value);
});

test('isolated edit still accepts explicit nullable booleans and valid collection shapes', async () => {
  const value = editSnapshot({ ulezCompliant: null, markedForExport: null,
    stolenRecovered: false, outstandingFinance: false, isLegalKeeper: true,
    motHistory: [{ completedDate: '2025-01-02', testResult: 'PASSED' }], officialVehicleData: { source: 'QA' }, badgeTier: 'BASIC' });
  const encoded = JSON.stringify(value); const storage = new Map([[editKey(), encoded]]);
  const h = await harness({ editId: 'listing-a', storage }).mount();
  assert.equal(h.result.state.damageLoadFailed, false);
  assert.equal(h.result.state.title, 'Unfinished saved edit');
  assert.equal(h.result.state.ulezCompliant, null);
  assert.equal(h.result.state.markedForExport, null);
  assert.deepEqual(h.result.state.motHistory, value.motHistory);
  assert.deepEqual(h.result.state.officialVehicleData, value.officialVehicleData);
  assert.equal(storage.get(editKey()), encoded);
});
