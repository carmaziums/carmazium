import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = fileURLToPath(new URL('..', import.meta.url));
const native = 'carmazium app/carmazium app/src/';
function load(path, overrides = {}, cache = new Map()) {
  const absolute = resolve(root, path);
  if (cache.has(absolute)) return cache.get(absolute);
  const loaded = { exports: {} }; cache.set(absolute, loaded.exports);
  const code = ts.transpileModule(readFileSync(absolute, 'utf8'), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
  } }).outputText;
  new Function('require', 'module', 'exports', code)(name => {
    if (name in overrides) return overrides[name];
    if (name.startsWith('.')) return load(resolve(dirname(absolute), name + '.ts'), overrides, cache);
    throw Error('Unexpected import-test dependency: ' + name);
  }, loaded, loaded.exports);
  return loaded.exports;
}
const helper = load('src/lib/importDamageDraft.ts');
const backendSource = ts.createSourceFile('catalogue.ts', readFileSync(resolve(root, 'backend/src/damage/damage-model-version.ts'), 'utf8'), ts.ScriptTarget.Latest, true);
let catalogueNode;
function findCatalogue(node) {
  if (ts.isVariableDeclaration(node) && node.name.getText(backendSource) === 'DAMAGE_MODEL_CATALOGUE') catalogueNode = node.initializer;
  ts.forEachChild(node, findCatalogue);
}
findCatalogue(backendSource);
const catalogue = new Function(ts.transpileModule('return ' + catalogueNode.getText(backendSource), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText)();
const CAPABILITIES = { activeSchemaVersion: 2, supportedSchemaVersions: [1, 2], models: catalogue };
const LEGACY = { ...CAPABILITIES, activeSchemaVersion: 1 };
const files = {
  webUrl: 'src/components/features/ImportListingModal.tsx',
  webBulk: 'src/components/dealer/BulkImportModal.tsx',
  nativeUrl: native + 'components/ImportListingModal.tsx',
  nativeBulk: native + 'components/BulkImportModal.tsx',
};
const trees = Object.fromEntries(Object.entries(files).map(([key, path]) => [key,
  ts.createSourceFile(path, readFileSync(resolve(root, path), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)]));
function nodes(tree, predicate) {
  const matches = [];
  function visit(node) { if (predicate(node)) matches.push(node); ts.forEachChild(node, visit); }
  visit(tree); return matches;
}
function compileNode(node, tree, scope) {
  assert.ok(node, 'Actual caller node must exist');
  const expression = ts.isFunctionDeclaration(node) ? node.getText(tree).replace(/^export\s+/, '') : node.getText(tree);
  const code = ts.transpileModule('const extracted = ' + expression, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React },
  }).outputText;
  return new Function('scope', 'with (scope) { ' + code + '; return extracted; }')(scope);
}
function handler(key, name, scope) {
  const tree = trees[key];
  const node = nodes(tree, node => ts.isVariableDeclaration(node) && node.name.getText(tree) === name)[0];
  return compileNode(node?.initializer, tree, scope);
}
function capabilityEffect(key, scope) {
  const tree = trees[key];
  const node = nodes(tree, node => ts.isCallExpression(node) && /^(React\.)?useEffect$/.test(node.expression.getText(tree))
    && /getDamageCapabilities\(|loadCapabilities\(/.test(node.arguments[0]?.getText(tree) ?? ''))[0];
  return compileNode(node?.arguments[0], tree, scope);
}
const deferred = () => { let resolveValue, reject; const promise = new Promise((resolvePromise, rejectPromise) => { resolveValue = resolvePromise; reject = rejectPromise; }); return { promise, resolve: resolveValue, reject }; };
const flush = () => new Promise(setImmediate);
const sample = { vrm: 'AB12 CDE', price: '18000', mileage: '12000', images: ['https://owned.example.invalid/front.jpg'], vehicleType: 'CAR', bodyType: 'MOTORHOME' };

test('web and native use identical import rules, backed by every current server catalogue classification', () => {
  assert.equal(readFileSync(resolve(root, 'src/lib/importDamageDraft.ts'), 'utf8'), readFileSync(resolve(root, native + 'lib/importDamageDraft.ts'), 'utf8'));
  for (const model of catalogue) {
    for (const body of model.bodyTypes.length ? model.bodyTypes : ['']) {
      if (body === 'CARAVAN') continue;
      const fields = helper.importDamageCreateFields(CAPABILITIES, model.vehicleType, body);
      assert.equal(fields.damageModelIntent, 'V2_FRESH'); assert.equal(fields.vehicleType, model.vehicleType);
      assert.equal(fields.bodyType, body || undefined);
    }
  }
});

test('the first capability choice is immutable through retries; absent capability never becomes legacy', () => {
  const first = helper.retainImportDamageOrigin(null, LEGACY);
  assert.notStrictEqual(first, LEGACY); assert.notStrictEqual(first.models, LEGACY.models);
  assert.strictEqual(helper.retainImportDamageOrigin(first, CAPABILITIES), first);
  assert.deepEqual(helper.importDamageCreateFields(first, '', ''), { damageModelIntent: 'LEGACY' });
  assert.throws(() => helper.importDamageCreateFields(null, 'CAR', 'SEDAN'), /not been checked/);
  assert.throws(() => helper.retainImportDamageOrigin(null, { ...CAPABILITIES, activeSchemaVersion: 9 }));
});

test('fresh imports reject missing/mismatched classifications and direct caravans to the VIN/CRiS form', () => {
  for (const [vehicle, body] of [['', 'SEDAN'], ['CAR', ''], ['HGV', 'SEDAN'], ['CAR', 'HGV_BOX'], ['CAR', 'OTHER'], ['MOTORCYCLE', 'SEDAN']]) {
    assert.throws(() => helper.importDamageCreateFields(CAPABILITIES, vehicle, body));
  }
  for (const origin of [CAPABILITIES, LEGACY]) assert.throws(() => helper.importDamageCreateFields(origin, 'CAR', 'CARAVAN'), /VIN\/CRiS/);
  for (const vehicle of ['CAR', 'HGV']) assert.throws(() => helper.importDamageCreateFields(LEGACY, vehicle, ''), /body_type/);
  for (const [vehicle, body] of [[{}, 'SEDAN'], ['CAR', {}], ['MOTORCYCLE', null]]) assert.throws(() => helper.importDamageCreateFields(CAPABILITIES, vehicle, body), /unreadable/);
  assert.equal(helper.importDamageCreateFields(CAPABILITIES, 'CAR', 'camper van').bodyType, 'CAMPERVAN');
});

for (const key of Object.keys(files)) {
  test(key + ': actual wrapper remounts private form state across owners/workspaces and hides pending authentication', () => {
    const tree = trees[key]; const name = key.endsWith('Url') ? 'ImportListingModal' : 'BulkImportModal';
    const declaration = nodes(tree, node => (ts.isFunctionDeclaration(node) && node.name?.text === name)
      || (ts.isVariableDeclaration(node) && node.name.getText(tree) === name))[0];
    let auth = { user: { id: 'owner' }, loading: false, isLoading: false, isAuthenticated: true };
    let workspace = 'personal'; let generation = 1;
    const scope = { useAuth: () => auth, useAuthStore: selector => selector(auth),
      useWorkspaceStore: selector => selector({ generation }), getSellerDraftWorkspace: () => workspace,
      ImportListingModalContent: 'url-content', BulkImportModalContent: 'bulk-content',
      React: { createElement: (type, props) => ({ type, props, key: props.key }) } };
    const wrapper = compileNode(ts.isFunctionDeclaration(declaration) ? declaration : declaration.initializer, tree, scope);
    const first = wrapper({ isOpen: true }); assert.ok(first);
    auth = { ...auth, user: { id: 'another-owner' } }; assert.notEqual(wrapper({ isOpen: true }).key, first.key);
    const otherOwner = wrapper({ isOpen: true }); workspace = 'dealer:another'; generation++;
    assert.notEqual(wrapper({ isOpen: true }).key, otherOwner.key);
    auth = { ...auth, loading: true, isLoading: true }; assert.equal(wrapper({ isOpen: true }), null);
    auth = { ...auth, loading: false, isLoading: false };
    if (key.endsWith('Bulk')) assert.equal(wrapper({ isOpen: false }), null, 'closing fully ends the input and origin session');
  });

  test(key + ': the actual current-scope predicate rejects account, workspace and lifetime changes', () => {
    const tree = trees[key];
    const declaration = nodes(tree, node => ts.isVariableDeclaration(node) && node.name.getText(tree) === 'isCurrent')[0];
    const scope = { currentOwnerRef: { current: 'owner' }, session: { ownerId: 'owner', workspace: 'personal' },
      mounted: { current: true }, getSellerDraftWorkspace: () => 'personal',
      workspaceScope: { snapshot: { userId: 'owner' }, isCurrent: () => true },
      useAuthStore: { getState: () => ({ user: { id: 'owner' }, isAuthenticated: true, isLoading: false }) } };
    const current = compileNode(declaration.initializer.arguments[0], tree, scope);
    assert.equal(current(), true);
    if (key.startsWith('web')) {
      scope.getSellerDraftWorkspace = () => 'dealer:another'; assert.equal(current(), false);
      scope.getSellerDraftWorkspace = () => 'personal'; scope.currentOwnerRef.current = 'another-owner'; assert.equal(current(), false);
      scope.currentOwnerRef.current = null; assert.equal(current(), false);
    } else {
      scope.workspaceScope.isCurrent = () => false; assert.equal(current(), false);
      scope.workspaceScope.isCurrent = () => true; scope.useAuthStore.getState = () => ({ user: { id: 'another-owner' }, isAuthenticated: true, isLoading: false }); assert.equal(current(), false);
      scope.useAuthStore.getState = () => ({ user: { id: 'owner' }, isAuthenticated: true, isLoading: true }); assert.equal(current(), false);
      scope.useAuthStore.getState = () => ({ user: { id: 'owner' }, isAuthenticated: true, isLoading: false }); scope.mounted.current = false; assert.equal(current(), false);
    }
  });

  test(key + ': actual capability effect preserves the first origin and blocks stale or failed replies', async () => {
    let current = true; let loads = 0; const pending = deferred();
    const loadCapabilities = () => { loads++; return pending.promise; };
    const scope = { damageOrigin: null, isOpen: true, isCurrent: () => current,
      getDamageCapabilities: loadCapabilities, loadCapabilities, operations: { getDamageCapabilities: loadCapabilities },
      retainImportDamageOrigin: helper.retainImportDamageOrigin,
      setCapabilityError: value => { scope.error = value; },
      setDamageOrigin: update => { scope.damageOrigin = update(scope.damageOrigin); } };
    const effect = capabilityEffect(key, scope); const cleanup = effect();
    assert.equal(loads, 1); pending.resolve(LEGACY); await flush();
    assert.equal(scope.damageOrigin.activeSchemaVersion, 1);
    assert.equal(effect(), undefined); assert.equal(loads, 1, 'a resumed session must not fetch a new origin');
    cleanup(); scope.damageOrigin = null;
    const late = deferred(); scope.getDamageCapabilities = scope.loadCapabilities = () => late.promise;
    scope.operations.getDamageCapabilities = scope.loadCapabilities;
    const cancel = effect(); cancel(); late.resolve(CAPABILITIES); await flush();
    assert.equal(scope.damageOrigin, null);
    const failed = deferred(); scope.getDamageCapabilities = scope.loadCapabilities = () => failed.promise;
    scope.operations.getDamageCapabilities = scope.loadCapabilities;
    effect(); failed.reject(Error('offline')); await flush();
    assert.equal(scope.damageOrigin, null); assert.match(scope.error, /Retry/);
    current = false; assert.equal(effect(), undefined);
  });

  test(key + ': malformed capabilities fail inside the request continuation before a React updater is queued', async () => {
    const pending = deferred(); const queued = [];
    const scope = { damageOrigin: null, isOpen: true, isCurrent: () => true,
      getDamageCapabilities: () => pending.promise, loadCapabilities: () => pending.promise,
      operations: { getDamageCapabilities: () => pending.promise }, retainImportDamageOrigin: helper.retainImportDamageOrigin,
      setCapabilityError: value => { scope.error = value; }, setDamageOrigin: update => queued.push(update) };
    capabilityEffect(key, scope)(); pending.resolve({ activeSchemaVersion: 2, models: null }); await flush();
    assert.equal(queued.length, 0); assert.match(scope.error, /Retry/);
  });
}

function urlHarness(key, patch = {}) {
  const calls = []; const changes = [];
  const record = { id: 'saved-one', slug: 'saved-one', damageSchemaVersion: 2, damageModelId: 'motorhome-v1', reusedExistingDraft: false };
  const scope = {
    isCurrent: () => true, workspaceScope: { isCurrent: () => true },
    session: { ownerId: 'owner', workspace: 'dealer:one' },
    preview: { originalUrl: 'https://source.example.invalid/advert' }, url: 'https://source.example.invalid/advert',
    price: '18000', editPrice: '18000', vrm: 'AB12 CDE', editVrm: 'AB12 CDE', title: 'Motorhome', editTitle: 'Motorhome',
    vehicleType: 'CAR', bodyType: 'MOTORHOME', damageOrigin: CAPABILITIES,
    importDamageCreateFields: helper.importDamageCreateFields,
    importFromUrl: async input => { calls.push(input); return record; },
    haptics: { success: () => changes.push(['success']) },
    onImported: id => changes.push(['imported', id]),
    ...patch,
  };
  for (const setter of ['setLoading', 'setSaving', 'setError', 'setSaveError', 'setImportedListingId', 'setImportedId', 'setStep', 'setReusedDraft']) {
    scope[setter] = value => changes.push([setter, value]);
  }
  scope.operations = { importFromUrl: scope.importFromUrl };
  return { calls, changes, scope, record, run: handler(key, key === 'webUrl' ? 'handleImport' : 'handleSave', scope) };
}

for (const key of ['webUrl', 'nativeUrl']) {
  test(key + ': actual save sends confirmed shape and origin, retains source URL and advert fields', async () => {
    const h = urlHarness(key); await h.run();
    assert.deepEqual(h.calls, [{ url: 'https://source.example.invalid/advert', price: 18000, vrm: 'AB12 CDE', title: 'Motorhome',
      damageModelIntent: 'V2_FRESH', vehicleType: 'CAR', bodyType: 'MOTORHOME' }]);
    assert.ok(h.changes.some(([name, value]) => name === 'imported' && value === 'saved-one'));
    const motorcycle = urlHarness(key, { vehicleType: 'MOTORCYCLE', bodyType: '' }); await motorcycle.run();
    assert.equal(motorcycle.calls[0].vehicleType, 'MOTORCYCLE');
    assert.equal(JSON.parse(JSON.stringify(motorcycle.calls[0])).bodyType, undefined);
    const old = urlHarness(key, { damageOrigin: LEGACY }); await old.run();
    assert.equal(old.calls[0].damageModelIntent, 'LEGACY');
  });

  test(key + ': missing capability, missing shape and touring caravan cannot create a draft', async () => {
    for (const patch of [{ damageOrigin: null }, { vehicleType: '' }, { bodyType: '' }, { bodyType: 'CARAVAN' }, { vehicleType: 'HGV', bodyType: 'SEDAN' }]) {
      const h = urlHarness(key, patch); await h.run();
      assert.equal(h.calls.length, 0); assert.ok(h.changes.some(([name, value]) => /set(Error|SaveError)/.test(name) && typeof value === 'string'));
    }
  });

  test(key + ': reuse returns the existing draft without any damage or classification replacement', async () => {
    const h = urlHarness(key); h.record.reusedExistingDraft = true; h.record.damageSchemaVersion = 1; h.record.damageModelId = null;
    await h.run(); assert.equal(h.calls.length, 1);
    assert.ok(h.changes.some(([name, value]) => name === 'setReusedDraft' && value === true));
    assert.deepEqual(h.record, { id: 'saved-one', slug: 'saved-one', damageSchemaVersion: 1, damageModelId: null, reusedExistingDraft: true });
  });

  test(key + ': a late create receipt cannot notify or update another owner or an unmounted modal', async () => {
    const pending = deferred(); let current = true;
    const h = urlHarness(key, { isCurrent: () => current, importFromUrl: () => pending.promise });
    const run = h.run(); const before = h.changes.slice(); current = false;
    pending.resolve(h.record); await run; assert.deepEqual(h.changes, before);
  });
}

function bulkHarness(key, patch = {}) {
  const calls = []; const changes = [];
  const lookup = { make: 'Reference', model: 'Imported', year: 2020, bodyType: 'SUV', fuelType: 'DIESEL', motHistoryStatus: 'NO_TESTS' };
  const scope = { damageOrigin: CAPABILITIES, isCurrent: () => true,
    session: { ownerId: 'owner', workspace: 'dealer:one' },
    importDamageCreateFields: helper.importDamageCreateFields, importedOfficialFacts: value => ({ officialVehicleData: value.officialVehicleData }),
    dvlaLookup: async vrm => { calls.push(['lookup', vrm]); return lookup; },
    createListing: async value => { calls.push(['create', value]); return { success: true, data: { id: 'saved-one', reusedExistingDraft: false } }; },
    apiClient: async (path, options) => { const value = JSON.parse(options.body); calls.push([path, value]); return path === '/dvla/lookup' ? lookup : { data: { id: 'saved-one', reusedExistingDraft: false } }; },
    ...patch };
  for (const name of ['setCurrent', 'setProgress', 'setImportedCount', 'setMotPendingCount', 'setErrorRows', 'setStatus']) scope[name] = value => changes.push([name, value]);
  return { calls, changes, scope, run: handler(key, key === 'webBulk' ? 'processImports' : 'runImport', scope) };
}

for (const key of ['webBulk', 'nativeBulk']) {
  test(key + ': actual loop saves confirmed classification even when lookup suggests another shape', async () => {
    const h = bulkHarness(key); await h.run([{ ...sample, vehicleType: 'HGV', bodyType: 'HGV_BOX' }]);
    const payload = h.calls.find(([path]) => path === 'create' || path === '/listings')[1];
    assert.equal(payload.damageModelIntent, 'V2_FRESH'); assert.equal(payload.vehicleType, 'HGV'); assert.equal(payload.bodyType, 'HGV_BOX');
    assert.deepEqual(payload.images, sample.images); assert.equal(payload.vrm, sample.vrm);
    assert.ok(h.changes.some(([name, value]) => name === 'setImportedCount' && value === 1));
  });

  test(key + ': incomplete, mismatched or caravan rows retain actionable errors without lookup or creation', async () => {
    const h = bulkHarness(key); await h.run([{ ...sample, vehicleType: '', bodyType: '' },
      { ...sample, vehicleType: 'HGV', bodyType: 'SEDAN' }, { ...sample, bodyType: 'CARAVAN' }]);
    assert.deepEqual(h.calls, []);
    const errors = h.changes.find(([name]) => name === 'setErrorRows')[1];
    assert.equal(errors.length, 3); assert.ok(errors.every(row => row.vrm === sample.vrm));
    assert.match(errors[0].error, /vehicle_type/); assert.match(errors[1].error, /body_type/); assert.match(errors[2].error, /VIN\/CRiS/);
  });

  test(key + ': legacy-session CSVs remain legacy and capability failure cannot write', async () => {
    const old = bulkHarness(key, { damageOrigin: LEGACY }); await old.run([{ ...sample, vehicleType: '', bodyType: '' }]);
    assert.equal(old.calls.find(([path]) => path === 'create' || path === '/listings')[1].damageModelIntent, 'LEGACY');
    const failed = bulkHarness(key, { damageOrigin: null }); await failed.run([sample]); assert.deepEqual(failed.calls, []);
  });

  test(key + ': an owner/workspace change after enrichment stops before create', async () => {
    const pending = deferred(); let current = true;
    const h = bulkHarness(key, { isCurrent: () => current, dvlaLookup: () => pending.promise,
      apiClient: () => pending.promise });
    const run = h.run([sample]); const before = h.changes.slice(); current = false;
    pending.resolve({ make: 'Prior owner', model: 'Vehicle' }); await run;
    assert.deepEqual(h.calls, []); assert.deepEqual(h.changes, before);
  });
}

test('actual CSV parsers preserve classification columns, including reordered native headers and empty motorcycle body', async () => {
  const nativeTree = trees.nativeBulk;
  const functions = ['parseCsv', 'parseRows'].map(name => nodes(nativeTree, node => ts.isFunctionDeclaration(node) && node.name?.text === name)[0].getText(nativeTree)).join('\n');
  const code = ts.transpileModule(functions + '\nmodule.exports = parseRows;', { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const parsed = { exports: null }; new Function('module', code)(parsed);
  assert.deepEqual(parsed.exports('body_type,images,mileage,vehicle_type,price,vrm\nHGV_BOX,https://owned.example.invalid/a.jpg,12000,HGV,18000,AB12CDE\n,,1000,MOTORCYCLE,4500,MC12ABC'), [
    { bodyType: 'HGV_BOX', vehicleType: 'HGV', images: ['https://owned.example.invalid/a.jpg'], mileage: 12000, price: 18000, vrm: 'AB12CDE' },
    { bodyType: '', vehicleType: 'MOTORCYCLE', images: [], mileage: 1000, price: 4500, vrm: 'MC12ABC' },
  ]);
  let parsing; let result;
  const scope = { damageOrigin: CAPABILITIES, isCurrent: () => true, setStatus() {}, setProgress() {}, alert: value => assert.fail(value),
    processImports: async rows => { result = rows; },
    FileReader: class { readAsText(file) { parsing = this.onload({ target: { result: file.contents } }); } },
  };
  scope.parseCsvLine = handler('webBulk', 'parseCsvLine', scope);
  handler('webBulk', 'handleFileUpload', scope)({ target: { files: [{ contents: 'vrm,price,mileage,image_urls,vehicle_type,body_type\nAB12CDE,18000,12000,https://owned.example.invalid/a.jpg,HGV,HGV_BOX\nMC12ABC,4500,1000,,MOTORCYCLE,' }] } });
  await parsing;
  assert.equal(result[0].vehicleType, 'HGV'); assert.equal(result[0].bodyType, 'HGV_BOX');
  assert.equal(result[1].vehicleType, 'MOTORCYCLE'); assert.equal(result[1].bodyType, '');
});

test('both real API wrappers transmit classification/intent and preserve the complete reuse receipt', async () => {
  for (const path of ['src/lib/listingApi.ts', native + 'lib/listingsApi.ts']) {
    const calls = []; const receipt = { id: 'old-draft', slug: 'old-draft', damageSchemaVersion: null, damageModelId: null, reusedExistingDraft: true };
    const api = load(path, { './apiClient': { apiClient: async (endpoint, options) => { calls.push({ endpoint, body: JSON.parse(options.body) }); return { success: true, data: receipt }; } },
      './approvedAuctionAttribution': {}, './listingMotHistory': { normalizeMotHistorySnapshot: value => value } });
    const fields = helper.importDamageCreateFields(CAPABILITIES, 'MOTORCYCLE', '');
    const input = { url: 'https://source.example.invalid/advert', price: 4500, vrm: 'MC12ABC', ...fields };
    assert.deepEqual(await api.importFromUrl(input), receipt);
    assert.deepEqual(calls, [{ endpoint: '/listings/import-from-url', body: input }]);
    assert.equal('bodyType' in calls[0].body, false);
  }
});

const tokenFor = (ownerId, revision = 'original') => 'header.'
  + Buffer.from(JSON.stringify({ sub: ownerId, revision })).toString('base64url') + '.synthetic';

// Execute the actual apiClient, workspace probe, token-identity helper and retry
// loop. All fetches stay inside this fixture; no service or real token is used.
function webTransport(options = {}) {
  const state = { current: true, requests: [], probes: [], tokenReads: 0, refreshes: 0, signOuts: 0, attributions: [] };
  let selection = { userId: 'owner', id: 'dealer:one' };
  const window = {
    location: { pathname: '/dashboard/dealer/inventory', search: '', hash: '', href: '' },
    sessionStorage: { getItem: () => JSON.stringify(selection) },
  };
  const receipt = { id: 'scoped-draft', damageSchemaVersion: 2, damageModelId: 'motorhome-v1', reusedExistingDraft: false };
  const fetch = async (url, init) => {
    const request = { url, headers: new Headers(init.headers), method: init.method ?? 'GET',
      body: init.body ? JSON.parse(init.body) : undefined };
    if (new URL(url, 'https://web.example.invalid').pathname === '/dealers/workspace-context') {
      state.probes.push(request);
      return options.probe ? options.probe(request, state) : Response.json({ data: {
        version: 1, workspace: request.headers.get('X-Carmazium-Workspace'),
      } });
    }
    state.requests.push(request);
    return options.respond ? options.respond(request, state) : Response.json({ success: true, data: receipt });
  };
  const modules = new Map();
  function browserModule(relative) {
    const absolute = resolve(root, relative);
    if (modules.has(absolute)) return modules.get(absolute);
    const loaded = { exports: {} }; modules.set(absolute, loaded.exports);
    const code = ts.transpileModule(readFileSync(absolute, 'utf8'), { compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
    } }).outputText;
    new Function('require', 'module', 'exports', 'window', 'fetch', 'process', code)(name => {
      if (name === './supabase') return {
        getAccessToken: async () => { state.tokenReads++; return options.token ? options.token() : tokenFor('owner'); },
        refreshAccessToken: async () => { state.refreshes++; return options.refresh ? options.refresh() : tokenFor('owner', 'refreshed'); },
        supabase: { auth: { signOut: async () => { state.signOuts++; } } },
      };
      if (name.startsWith('.')) return browserModule(resolve(dirname(absolute), name + '.ts'));
      throw Error('Unexpected scoped transport dependency: ' + name);
    }, loaded, loaded.exports, window, fetch, { env: { NEXT_PUBLIC_API_URL: 'https://api.example.invalid' } });
    return loaded.exports;
  }
  const transport = browserModule('src/lib/apiClient.ts');
  const api = load('src/lib/listingApi.ts', { './apiClient': transport, './approvedAuctionAttribution': {
    captureApprovedAuctionAttribution: async (listingId, scope) => { state.attributions.push({ listingId, scope }); },
  },
    './listingMotHistory': { normalizeMotHistorySnapshot: value => value } });
  const paymentApi = load('src/lib/paymentApi.ts', { './apiClient': transport });
  const damageApi = load('src/lib/damageApi.ts', { './apiClient': transport });
  return { state, window, api, paymentApi, damageApi, apiClient: transport.apiClient,
    setSelection: value => { selection = value; },
    scope: { ownerId: 'owner', workspace: 'dealer:one', isCurrent: () => state.current },
  };
}

for (const key of ['webUrl', 'webBulk']) {
  function startTransportImport(transport, current = () => true) {
    const patch = { session: { ownerId: 'owner', workspace: 'dealer:one' }, isCurrent: current,
      importFromUrl: transport.api.importFromUrl, createListing: transport.api.createListing };
    const h = key === 'webUrl' ? urlHarness(key, patch) : bulkHarness(key, patch);
    return { ...h, pending: key === 'webUrl' ? h.run() : h.run([sample]) };
  }

  test(key + ': actual handler and transport reject a delayed next-owner token before any probe or POST, even before React updates', async () => {
    const token = deferred(); const transport = webTransport({ token: () => token.promise });
    const h = startTransportImport(transport); await flush();
    assert.equal(transport.state.tokenReads, 1);
    token.resolve(tokenFor('next-owner')); await h.pending;
    assert.equal(transport.state.requests.length, 0); assert.equal(transport.state.probes.length, 0);
    assert.equal(h.changes.some(([name]) => name === 'imported'), false);
    assert.match(JSON.stringify(h.changes), /account or workspace changed/);
  });

  test(key + ': actual handler and transport reject a changed workspace after the awaited compatibility probe', async () => {
    const probe = deferred(); const transport = webTransport({ probe: () => probe.promise });
    const h = startTransportImport(transport); await flush();
    assert.equal(transport.state.probes.length, 1);
    transport.setSelection({ userId: 'owner', id: 'dealer:two' });
    probe.resolve(Response.json({ data: { version: 1, workspace: 'dealer:one' } })); await h.pending;
    assert.equal(transport.state.requests.length, 0);
    assert.match(JSON.stringify(h.changes), /account or workspace changed/);
  });

  test(key + ': closing or changing the owner while token acquisition waits cannot submit or change the abandoned form', async () => {
    const token = deferred(); const transport = webTransport({ token: () => token.promise });
    const h = startTransportImport(transport, transport.scope.isCurrent); await flush();
    const before = h.changes.slice(); transport.state.current = false;
    token.resolve(tokenFor('owner')); await h.pending;
    assert.equal(transport.state.requests.length, 0); assert.equal(transport.state.probes.length, 0);
    assert.deepEqual(h.changes, before);
  });

  test(key + ': the matching captured owner and workspace still submit exactly once with unchanged draft fields', async () => {
    const transport = webTransport(); const h = startTransportImport(transport); await h.pending;
    assert.equal(transport.state.requests.length, 1); assert.equal(transport.state.probes.length, 1);
    const request = transport.state.requests[0];
    assert.equal(request.method, 'POST'); assert.equal(request.headers.get('Authorization'), 'Bearer ' + tokenFor('owner'));
    assert.equal(request.headers.get('X-Carmazium-Workspace'), 'dealer:one');
    assert.equal(request.body.damageModelIntent, 'V2_FRESH'); assert.equal(request.body.bodyType, 'MOTORHOME');
    assert.equal(request.body.vrm, sample.vrm); assert.equal('ownerId' in request.body, false); assert.equal('isCurrent' in request.body, false);
  });
}

test('the URL modal preview and checkout also pass their original scope through the actual wrappers', async () => {
  for (const action of ['handleFetchPreview', 'handleActivate']) {
    const token = deferred(); const transport = webTransport({ token: () => token.promise });
    const h = urlHarness('webUrl', { previewImport: transport.api.previewImport,
      createListingCheckout: transport.api.createListingCheckout, importedListingId: 'scoped-draft', selectedTier: 'BASIC',
      window: transport.window, setCheckoutLoading: () => {}, setPreview: () => {}, setTitle: () => {},
      setPrice: () => {}, setVrm: () => {}, setVehicleType: () => {}, setBodyType: () => {},
      normalizeImportBodySuggestion: helper.normalizeImportBodySuggestion });
    const pending = handler('webUrl', action, h.scope)(); await flush();
    token.resolve(tokenFor('next-owner')); await pending;
    assert.equal(transport.state.requests.length, 0); assert.equal(transport.window.location.href, '');
    assert.match(JSON.stringify(h.changes), /account or workspace changed/);
  }
});

test('scoped first attempts reject missing/malformed identity and any overridden bearer or workspace header', async () => {
  for (const token of [null, 'unreadable.token']) {
    const transport = webTransport({ token: async () => token });
    await assert.rejects(transport.apiClient('/listings', { method: 'POST', body: '{}' }, transport.scope), /account or workspace changed/);
    assert.equal(transport.state.requests.length, 0); assert.equal(transport.state.probes.length, 0);
  }
  for (const headers of [{ Authorization: 'Bearer ' + tokenFor('next-owner') }, { 'X-Carmazium-Workspace': 'dealer:two' }]) {
    const transport = webTransport();
    await assert.rejects(transport.apiClient('/listings', { method: 'POST', body: '{}', headers }, transport.scope), /account or workspace changed/);
    assert.equal(transport.state.requests.length, 0); assert.equal(transport.state.probes.length, 0);
  }
});

test('a scope guard is terminal before a network/status retry and does not retry the guard rejection', async () => {
  for (const kind of ['socket', '503']) {
    const transport = webTransport({ respond: (_request, state) => {
      state.current = false;
      if (kind === 'socket') throw Error('Synthetic socket reset');
      return Response.json({ message: 'Try later' }, { status: 503 });
    } });
    await assert.rejects(transport.apiClient('/listings?read=1', { method: 'GET' }, transport.scope), /account or workspace changed/);
    assert.equal(transport.state.requests.length, 1); assert.equal(transport.state.refreshes, 0);
  }
});

test('a scope change during a delayed 401 refresh blocks the retry for a changed token owner or workspace', async () => {
  for (const change of ['owner', 'workspace', 'unmounted', 'missing-token']) {
    const refreshed = deferred();
    const transport = webTransport({ refresh: () => refreshed.promise,
      respond: () => Response.json({ message: 'Expired' }, { status: 401 }) });
    const pending = transport.apiClient('/listings?read=1', { method: 'GET' }, transport.scope);
    await flush(); assert.equal(transport.state.requests.length, 1); assert.equal(transport.state.refreshes, 1);
    if (change === 'workspace') transport.setSelection({ userId: 'owner', id: 'dealer:two' });
    if (change === 'unmounted') transport.state.current = false;
    refreshed.resolve(change === 'missing-token' ? null : tokenFor(change === 'owner' ? 'next-owner' : 'owner', 'refreshed'));
    await assert.rejects(pending, /account or workspace changed/);
    assert.equal(transport.state.requests.length, 1); assert.equal(transport.state.signOuts, 0);
    assert.equal(transport.window.location.href, '');
  }
});

test('unchanged scopes retain safe read retries and same-owner refresh; import POSTs stay single-attempt', async () => {
  for (const scoped of [true, false]) {
    const retry = webTransport({ respond: (_request, state) => state.requests.length === 1
      ? Response.json({}, { status: 503 }) : Response.json({ ok: true }) });
    assert.deepEqual(await retry.apiClient('/listings?read=1', { method: 'GET' }, scoped ? retry.scope : undefined), { ok: true });
    assert.equal(retry.state.requests.length, 2);
    const refresh = webTransport({ respond: (_request, state) => state.requests.length === 1
      ? Response.json({}, { status: 401 }) : Response.json({ ok: true }) });
    assert.deepEqual(await refresh.apiClient('/listings?read=1', { method: 'GET' }, scoped ? refresh.scope : undefined), { ok: true });
    assert.equal(refresh.state.requests.length, 2); assert.equal(refresh.state.refreshes, 1);
    assert.equal(refresh.state.requests[1].headers.get('Authorization'), 'Bearer ' + tokenFor('owner', 'refreshed'));
  }
  const mutation = webTransport({ respond: () => { throw Error('Synthetic ambiguous connection'); } });
  await assert.rejects(mutation.api.importFromUrl({ url: 'https://source.example.invalid/advert', price: 1000, vrm: 'ZZ01SYN' }, mutation.scope), /Synthetic ambiguous connection/);
  assert.equal(mutation.state.requests.length, 1); assert.equal(mutation.state.refreshes, 0);
});

const sellerScopedWrappers = [
  { path: '/payments/hpi-checkout', method: 'POST', body: { vrm: 'ZZ01SYN', listingId: 'saved-one' },
    run: (h, scope) => h.api.createHpiCheckoutSession('ZZ01SYN', 'saved-one', scope) },
  { path: '/payments/listing-checkout', method: 'POST', body: { listingId: 'saved-one', badgeTier: 'BASIC' },
    run: (h, scope) => h.api.createListingCheckoutSession('saved-one', 'BASIC', scope) },
  { path: '/listings/saved-one/publish', method: 'POST', body: undefined,
    run: (h, scope) => h.api.publishListing('saved-one', scope) },
  { path: '/listings/retail-conversion-candidate?vrm=ZZ01%20SYN', method: 'GET', body: undefined,
    run: (h, scope) => h.api.getRetailConversionCandidate('ZZ01 SYN', scope) },
  { path: '/listings/saved-one/convert-to-retail', method: 'POST', body: { title: 'Saved vehicle', price: 1200, confirmAuctionCancellation: true },
    run: (h, scope) => h.api.convertAuctionToRetail('saved-one', { title: 'Saved vehicle', price: 1200,
      confirmAuctionCancellation: true, damageModelIntent: 'V2_FRESH' }, scope) },
  { path: '/listings/saved-one/also-list-retail', method: 'POST', body: { price: 1200, badgeTier: 'STANDARD' },
    run: (h, scope) => h.api.alsoListRetail('saved-one', 1200, 'STANDARD', scope) },
  { path: '/payments/session-status/synthetic-session', method: 'GET', body: undefined,
    run: (h, scope) => h.paymentApi.getSessionStatus('synthetic-session', scope) },
  { path: '/payments/apply-hpi-fee', method: 'POST', body: { sessionId: 'synthetic-session' },
    run: (h, scope) => h.paymentApi.applyHpiFee('synthetic-session', scope) },
  { path: '/damage/saved-one', method: 'GET', body: undefined,
    run: (h, scope) => h.damageApi.getDamageReport('saved-one', scope) },
];

test('seller payment, conversion, publish and report wrappers forward the optional scope through delayed token acquisition', async () => {
  let token;
  const h = webTransport({ token: () => token.promise });
  for (const operation of sellerScopedWrappers) {
    token = deferred();
    const pending = operation.run(h, h.scope); await flush();
    token.resolve(tokenFor('next-owner'));
    await assert.rejects(pending, /account or workspace changed/, operation.path);
  }
  assert.equal(h.state.requests.length, 0); assert.equal(h.state.probes.length, 0);
  assert.equal(h.state.attributions.length, 1);
  assert.strictEqual(h.state.attributions[0].scope, h.scope, 'publish must also scope its optional attribution step');
});

test('seller wrapper scopes stay out of exact wire payloads; unscoped callers and conversion intent stripping remain compatible', async () => {
  for (const scoped of [true, false]) {
    const h = webTransport({ respond: request => new URL(request.url).pathname === '/damage/saved-one'
      ? Response.json({ success: true, data: [], damageSchemaVersion: 2, damageModelId: 'motorhome-v1' })
      : Response.json({ success: true, data: { id: 'saved-one', applied: true, url: 'https://checkout.example.invalid', candidate: null } }) });
    for (const operation of sellerScopedWrappers) await operation.run(h, scoped ? h.scope : undefined);
    assert.deepEqual(h.state.requests.map(request => ({ path: new URL(request.url).pathname + new URL(request.url).search,
      method: request.method, body: request.body })), sellerScopedWrappers.map(({ path, method, body }) => ({ path, method, body })));
    assert.equal(h.state.attributions.length, 1);
    assert.strictEqual(h.state.attributions[0].scope, scoped ? h.scope : undefined);
  }
});
