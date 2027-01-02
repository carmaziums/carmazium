import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = fileURLToPath(new URL('..', import.meta.url));
const native = 'carmazium app/carmazium app/src/';
const nativeRequire = createRequire(new URL('../carmazium app/carmazium app/package.json', import.meta.url));

function load(path, overrides = {}, cache = new Map()) {
  const absolute = resolve(root, path);
  if (cache.has(absolute)) return cache.get(absolute);
  const module = { exports: {} };
  cache.set(absolute, module.exports);
  const code = ts.transpileModule(readFileSync(absolute, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  new Function('require', 'module', 'exports', code)(name => {
    if (name in overrides) return overrides[name];
    if (name.startsWith('.')) return load(resolve(dirname(absolute), name + '.ts'), overrides, cache);
    throw Error('Unexpected dependency: ' + name);
  }, module, module.exports);
  return module.exports;
}

const capabilities = {
  activeSchemaVersion: 2, supportedSchemaVersions: [1, 2],
  models: [
    { id: 'sedan-v1', vehicleType: 'CAR', bodyTypes: ['SEDAN'] },
    { id: 'motorcycle-v1', vehicleType: 'MOTORCYCLE', bodyTypes: [] },
    { id: 'motorhome-v1', vehicleType: 'CAR', bodyTypes: ['MOTORHOME'] },
  ],
};
const savedRecord = {
  id: 'damage-a', part: 'fuel-tank', type: 'SCRATCH - Left side', size: 'MODERATE',
  imageUrl: 'https://example.invalid/damage-a.jpg',
  coords: { x: 50, y: 50, view: 'FRONT', surfacePoint: { fx: .2, fy: .7, fz: .6 },
    referenceSchemaVersion: 2, referenceModelId: 'motorcycle-v1' },
};

for (const prefix of ['src/', native]) {
  const contract = load(prefix + 'lib/damageModelContract.ts');
  const platform = prefix === 'src/' ? 'web' : 'native';

  test(platform + ': explicit schema selection never coerces unknown versions into legacy', () => {
    for (const version of [undefined, null, 1]) assert.equal(contract.damageSchemaKind(version), 'legacy');
    assert.equal(contract.damageSchemaKind(2), 'v2');
    for (const version of [0, 3, -1, NaN, '2', {}, false]) assert.equal(contract.damageSchemaKind(version), 'unsupported');
    assert.deepEqual(contract.getDamageModelAvailability({ damageSchemaVersion: 2, damageModelId: 'motorcycle-v1' }),
      { status: 'supported', schemaVersion: 2, modelId: 'motorcycle-v1' });
  });

  test(platform + ': unavailable models retain every record and never choose a legacy shape', () => {
    const records = [savedRecord, { id: 'interior', part: 'Custom interior', type: 'UNKNOWN_FUTURE_TYPE' }];
    for (const identity of [
      { damageSchemaVersion: 2, damageModelId: null },
      { damageSchemaVersion: 2 },
      { damageSchemaVersion: 2, damageModelId: 'future-model-v9' },
      { damageSchemaVersion: 8, damageModelId: 'motorcycle-v1' },
    ]) {
      const state = contract.getDamageDisplayState(records, identity);
      assert.equal(state.status, 'unavailable');
      assert.strictEqual(state.records, records);
      assert.equal(state.modelId, identity.damageModelId);
    }
  });

  test(platform + ': old drafts override a new default before hydration, preserving their evidence', () => {
    const defaults = { damageSchemaVersion: 2, damageModelId: 'sedan-v1', damageRecords: [] };
    const raw = { make: 'Saved car', damageRecords: [savedRecord] };
    const restored = contract.restoreDamageDraft(defaults, raw);
    assert.equal(restored.damageSchemaVersion, 1);
    assert.equal(restored.damageModelId, null);
    assert.strictEqual(restored.damageRecords, raw.damageRecords);
    assert.equal(defaults.damageSchemaVersion, 2);
    assert.equal('damageSchemaVersion' in raw, false);
  });

  test(platform + ': invalid numeric versions remain unsupported after JSON persistence', () => {
    for (const damageSchemaVersion of [NaN, Infinity, -Infinity, 1.5, 2.5]) {
      const draft = contract.readDamageDraftProvenance({ damageSchemaVersion, damageModelId: 'motorcycle-v1' });
      const restored = contract.readDamageDraftProvenance(JSON.parse(JSON.stringify(draft)));
      assert.equal(restored.damageSchemaVersion, 0);
      assert.equal(contract.getDamageModelAvailability(restored).status, 'unavailable');
      const report = contract.parseDamageReport({ success: true, data: [savedRecord], damageSchemaVersion,
        damageModelId: 'motorcycle-v1' });
      assert.equal(report.damageSchemaVersion, 0);
      assert.deepEqual(JSON.parse(JSON.stringify(report)).records, [savedRecord]);
    }
  });

  test(platform + ': only confirmed fresh activation selects schema 2; persisted/server versions dominate', () => {
    for (const cap of [undefined, null, { ...capabilities, activeSchemaVersion: 1 }]) {
      assert.deepEqual(contract.resolveDamageDraftProvenance({ kind: 'fresh', capabilities: cap, vehicleType: 'MOTORCYCLE' }),
        { damageSchemaVersion: 1, damageModelId: null });
    }
    const fresh = contract.resolveDamageDraftProvenance({ kind: 'fresh', capabilities, vehicleType: 'MOTORCYCLE' });
    assert.deepEqual(fresh, { damageSchemaVersion: 2, damageModelId: 'motorcycle-v1' });
    assert.deepEqual(contract.resolveDamageDraftProvenance({ kind: 'restored', value: fresh, capabilities: null }), fresh);
    assert.deepEqual(contract.resolveDamageDraftProvenance({
      kind: 'server', value: { damageSchemaVersion: null, damageModelId: null }, draft: fresh, capabilities,
    }), { damageSchemaVersion: 1, damageModelId: null });
    assert.deepEqual(contract.resolveDamageDraftProvenance({
      kind: 'server', value: { damageSchemaVersion: 7, damageModelId: 'future-v1' }, capabilities,
    }), { damageSchemaVersion: 7, damageModelId: 'future-v1' });
    assert.equal(contract.getDamageModelAvailability(contract.readDamageDraftProvenance({ damageSchemaVersion: '2' })).status, 'unavailable');
  });

  test(platform + ': missing body types stay manual-only and motorhome resolves explicitly', () => {
    assert.deepEqual(contract.resolveDamageDraftProvenance({ kind: 'fresh', capabilities, vehicleType: 'CAR' }),
      { damageSchemaVersion: 2, damageModelId: null });
    assert.equal(contract.resolveDamageDraftProvenance({ kind: 'fresh', capabilities, vehicleType: 'CAR', bodyType: 'MOTORHOME' }).damageModelId, 'motorhome-v1');
    assert.equal(contract.resolveDamageDraftProvenance({ kind: 'fresh', capabilities, vehicleType: 'UNKNOWN', bodyType: 'SEDAN' }).damageModelId, null);
  });

  test(platform + ': create intent is explicit and removable from updates without changing input', () => {
    assert.equal(contract.damageCreateIntent({}), 'LEGACY');
    assert.equal(contract.damageCreateIntent({ damageSchemaVersion: 2 }), 'V2_FRESH');
    assert.throws(() => contract.damageCreateIntent({ damageSchemaVersion: 3 }));
    const input = { title: 'Updated title', damageModelIntent: 'V2_FRESH', images: ['saved-photo'] };
    assert.deepEqual(contract.withoutDamageCreateIntent(input), { title: 'Updated title', images: ['saved-photo'] });
    assert.equal(input.damageModelIntent, 'V2_FRESH');
  });

  test(platform + ': legacy saves keep their wire format; schema 2 requires explicit model identity', () => {
    const records = [savedRecord];
    assert.deepEqual(contract.buildDamageSavePayload(records), { detections: records });
    assert.deepEqual(contract.buildDamageSavePayload(records, { schemaVersion: 1 }), { detections: records });
    assert.deepEqual(contract.buildDamageSavePayload(records, { schemaVersion: 2, modelId: 'motorcycle-v1' }),
      { detections: records, schemaVersion: 2, modelId: 'motorcycle-v1' });
    assert.deepEqual(contract.buildDamageSavePayload([], { schemaVersion: 2, modelId: null }),
      { detections: [], schemaVersion: 2, modelId: null });
    for (const context of [{ schemaVersion: 3 }, { schemaVersion: 2 }, { schemaVersion: 2, modelId: 'future-model' }]) {
      assert.throws(() => contract.buildDamageSavePayload(records, context));
    }
    assert.equal(records[0].coords.referenceModelId, 'motorcycle-v1');
  });

  test(platform + ': report reads retain version identity with zero damage and reject fetch failures', () => {
    const empty = contract.parseDamageReport({ success: true, data: [], damageSchemaVersion: 2, damageModelId: 'motorhome-v1' });
    assert.deepEqual(empty, { records: [], damageSchemaVersion: 2, damageModelId: 'motorhome-v1' });
    const records = [savedRecord];
    const unknown = contract.parseDamageReport({ success: true, data: records, damageSchemaVersion: 9, damageModelId: 'future-model' });
    assert.strictEqual(unknown.records, records);
    assert.equal(unknown.damageSchemaVersion, 9);
    for (const invalid of [null, {}, { success: false, data: [] }, { success: true, data: null }]) {
      assert.throws(() => contract.parseDamageReport(invalid));
    }
    assert.equal(contract.parseDamageCapabilities({ success: true, data: capabilities }), capabilities);
    for (const invalid of [null, {}, { success: true, data: { ...capabilities, activeSchemaVersion: 3 } }]) {
      assert.throws(() => contract.parseDamageCapabilities(invalid));
    }
  });

  test(platform + ': capability headers cover reads and only bound-listing mutation responses', () => {
    for (const endpoint of ['/listings', '/listings/id?full=1', '/auctions/id/damage', '/damage/capabilities',
      '/watchlist', '/dealers/purchases/id', '/sellers/owner/listings']) {
      assert.deepEqual(contract.damageSchemaReadHeaders(endpoint), { 'X-CarMazium-Damage-Schema': '2' });
      assert.deepEqual(contract.damageSchemaReadHeaders(endpoint, 'HEAD'), { 'X-CarMazium-Damage-Schema': '2' });
    }
    assert.deepEqual(contract.damageSchemaReadHeaders('/users/me'), {});
    for (const endpoint of ['/listings', '/listings/import-from-url', '/listings/id/convert-to-retail',
      '/listings/id/also-list-retail', '/listings/id/also-auction', '/listings/id/complete-purchase', '/watchlist/id']) {
      assert.deepEqual(contract.damageSchemaReadHeaders(endpoint, 'POST'), { 'X-CarMazium-Damage-Schema': '2' });
    }
    for (const endpoint of ['/listings/id', '/listings/id/status', '/listings/id/sold?confirm=1']) {
      assert.deepEqual(contract.damageSchemaReadHeaders(endpoint, 'patch'), { 'X-CarMazium-Damage-Schema': '2' });
    }
    for (const [endpoint, method] of [['/damage/id/save', 'POST'], ['/payments/listing-checkout', 'POST'],
      ['/auctions/id/accept-bid', 'POST'], ['/auctions', 'POST'], ['/listings/preview-import', 'POST'],
      ['/listings/id/publish', 'POST'], ['/listings/id', 'DELETE'], ['/watchlist/id', 'DELETE'],
      ['/dealers/purchases/id/inspection-notes', 'POST'], ['/users/me', 'PATCH'], ['/listings', 'PATCH']]) {
      assert.deepEqual(contract.damageSchemaReadHeaders(endpoint, method), {});
    }
  });

  test(platform + ': damage API wrappers retain metadata and write the agreed envelopes', async () => {
    const calls = [];
    const api = load(prefix + 'lib/damageApi.ts', {
      './apiClient': { apiClient: async (endpoint, options) => {
        calls.push({ endpoint, options });
        return endpoint === '/damage/capabilities' ? { success: true, data: capabilities }
          : { success: true, data: [savedRecord], damageSchemaVersion: 2, damageModelId: 'motorcycle-v1' };
      } },
    });
    assert.deepEqual(await api.getDamageCapabilities(), capabilities);
    assert.equal((await api.getDamageReport('listing-a')).damageModelId, 'motorcycle-v1');
    assert.equal((await api.getAuctionDamageReport('auction-a')).records[0].id, 'damage-a');
    await api.saveDamageReport('listing-a', [savedRecord], { schemaVersion: 2, modelId: 'motorcycle-v1' });
    assert.deepEqual(JSON.parse(calls.at(-1).options.body),
      { detections: [savedRecord], schemaVersion: 2, modelId: 'motorcycle-v1' });
    await api.saveDamageReport('listing-a', []);
    assert.deepEqual(JSON.parse(calls.at(-1).options.body), { detections: [] });
  });
}

test('native listing and auction adapters retain vehicle and model provenance, including future IDs', () => {
  const modules = { './apiClient': {}, './transmission': { formatTransmission: value => value ?? 'Not specified' } };
  const listings = load(native + 'lib/listingsApi.ts', modules);
  const auctions = load(native + 'lib/auctionApi.ts', { ...modules, './listingsApi': listings });
  for (const identity of [
    { vehicleType: 'MOTORCYCLE', damageSchemaVersion: 2, damageModelId: 'motorcycle-v1' },
    { vehicleType: 'HGV', damageSchemaVersion: 9, damageModelId: 'future-model-v1' },
    { vehicleType: 'CAR', damageSchemaVersion: null, damageModelId: null },
  ]) {
    const raw = { id: 'listing-a', title: 'Vehicle', images: [], price: 1000, ...identity };
    const listing = listings.mapApiListingToCarListing(raw);
    const auction = auctions.auctionToListingParam({ id: 'auction-a', listing: raw });
    for (const result of [listing, auction]) for (const key of Object.keys(identity)) assert.equal(result[key], identity[key]);
  }
  assert.equal(listings.mapCategory('MOTORHOME'), 'Motorhome');
});

test('native damage conversion preserves legacy output, schema-2 identity and unknown evidence', () => {
  const records = load(native + 'lib/nativeDamageRecords.ts');
  const entry = { id: 'old', zone: 'Front Bumper', type: 'SCRATCH', description: 'Scuff',
    imageUrl: 'https://example.invalid/old.jpg', surfacePoint: { fx: .3, fy: .2, fz: .95 } };
  const old = records.damageEntryToRecord(entry);
  assert.deepEqual(old, { id: 'old', part: 'front-bumper', type: 'SCRATCH - Scuff', size: 'MODERATE',
    coords: { x: 50, y: 12, view: 'FRONT', surfacePoint: entry.surfacePoint }, imageUrl: entry.imageUrl });
  assert.deepEqual(records.damageEntryToRecord(records.damageRecordToEntry(old)), old);
  const unknown = { ...savedRecord, type: 'FUTURE_DEFECT - Evidence', coords: {
    ...savedRecord.coords, referenceSchemaVersion: 9, referenceModelId: 'future-model', futureCoordinates: { u: .5 },
  } };
  for (const record of [savedRecord, unknown]) {
    assert.deepEqual(records.damageEntryToRecord(records.damageRecordToEntry(record)), record);
  }
  const edited = records.damageRecordToEntry(savedRecord);
  edited.surfacePoint = undefined;
  assert.equal('surfacePoint' in records.damageEntryToRecord(edited).coords, false);
  assert.deepEqual(savedRecord.coords.surfacePoint, { fx: .2, fy: .7, fz: .6 });
});

test('native durable draft persistence keeps schema and evidence while unversioned recovery stays legacy', async () => {
  const { create } = nativeRequire('zustand');
  const { persist, createJSONStorage } = nativeRequire('zustand/middleware');
  const key = 'czm-sell-wizard-v3:owner:personal';
  const values = new Map([[key, JSON.stringify({ state: { make: 'Old draft', damageRecords: [savedRecord] }, version: 0 })]]);
  const snapshot = { userId: 'owner', id: 'personal' };
  const storage = {
    getItem: async key => values.get(key) ?? null,
    setItem: async (key, value) => { values.set(key, value); },
    removeItem: async key => { values.delete(key); },
  };
  const makeStore = () => load(native + 'lib/sellWizardStore.ts', {
    zustand: { create }, 'zustand/middleware': { persist, createJSONStorage },
    '@react-native-async-storage/async-storage': storage,
    '../store/workspaceStore': {
      captureWorkspace: () => snapshot, workspaceIsCurrent: value => value === snapshot,
      useWorkspaceStore: { getState: () => ({ selected: { label: 'Personal' } }) },
      workspaceChangedError: () => Error('workspace changed'),
    },
    './apiClient': {}, './dealerAccessApi': {},
  });
  const first = makeStore();
  assert.equal(first.EMPTY_SELL_DRAFT.damageSchemaVersion, 1);
  await first.loadSellWizardDraftForUser('owner');
  assert.equal(first.useSellWizardStore.getState().damageSchemaVersion, 1);
  first.useSellWizardStore.getState().updateDraft({
    damageSchemaVersion: 2, damageModelId: 'motorcycle-v1', damageRecords: [savedRecord],
  });
  await new Promise(setImmediate);
  const second = makeStore();
  await second.loadSellWizardDraftForUser('owner');
  const restored = second.useSellWizardStore.getState();
  assert.equal(restored.damageSchemaVersion, 2);
  assert.equal(restored.damageModelId, 'motorcycle-v1');
  assert.deepEqual(restored.damageRecords, [savedRecord]);
  for (const invalid of [NaN, Infinity, -Infinity]) {
    second.useSellWizardStore.getState().updateDraft({ damageSchemaVersion: invalid });
    await new Promise(setImmediate);
    const durable = JSON.parse(values.get(key)).state;
    assert.equal(durable.damageSchemaVersion, 0);
    assert.deepEqual(durable.damageRecords, [savedRecord]);
  }
});

test('web listing API keeps old save callers and strips create intent from PATCH requests', async () => {
  const calls = [];
  const api = load('src/lib/listingApi.ts', {
    './apiClient': { apiClient: async (endpoint, options) => { calls.push({ endpoint, options }); return { success: true, data: {} }; } },
    './approvedAuctionAttribution': {}, './listingMotHistory': { normalizeMotHistorySnapshot: value => value },
  });
  await api.saveDamageRecords('listing-a', []);
  assert.deepEqual(JSON.parse(calls.at(-1).options.body), { detections: [] });
  await api.saveDamageRecords('listing-a', [savedRecord], { schemaVersion: 2, modelId: 'motorcycle-v1' });
  assert.equal(JSON.parse(calls.at(-1).options.body).schemaVersion, 2);
  await api.updateListing('listing-a', { title: 'Updated', damageModelIntent: 'V2_FRESH' });
  assert.deepEqual(JSON.parse(calls.at(-1).options.body), { title: 'Updated' });
});

for (const [platform, path] of [
  ['web', 'src/lib/listingApi.ts'],
  ['native', native + 'lib/listingsApi.ts'],
]) {
  test(platform + ': conversion sends no fresh-create intent and preserves the source request', async () => {
    const calls = [];
    const result = { listingId: 'existing-auction', slug: 'saved-vehicle', auctionCancelled: true, bidderCount: 0 };
    const api = load(path, {
      './apiClient': { apiClient: async (endpoint, options) => {
        calls.push({ endpoint, options });
        return { success: true, data: result };
      } },
      './approvedAuctionAttribution': {},
    });
    for (const damageModelIntent of ['V2_FRESH', 'LEGACY']) {
      const fields = {
        title: 'Saved motorcycle', listingType: 'CLASSIFIED', price: 12000,
        vrm: 'AB12CDE', images: ['https://example.invalid/saved.jpg'],
        vehicleType: 'MOTORCYCLE', bodyType: null, confirmAuctionCancellation: true,
        motHistory: [{ completedDate: '2026-01-01', testResult: 'PASSED' }],
      };
      const input = Object.freeze({ ...fields, damageModelIntent });
      const before = JSON.parse(JSON.stringify(input));
      assert.strictEqual(await api.convertAuctionToRetail('existing-auction', input), result);
      const { endpoint, options } = calls.at(-1);
      assert.equal(endpoint, '/listings/existing-auction/convert-to-retail');
      assert.equal(options.method, 'POST');
      assert.deepEqual(JSON.parse(options.body), fields);
      assert.deepEqual(input, before);
    }
  });
}

test('server-rendered listing reads advertise schema support and preserve fetch configuration', async () => {
  const calls = [];
  const api = load('src/lib/serverBackendFetch.ts', {
    './fetchWithRetry': { fetchWithRetry: async (url, options, config) => {
      calls.push({ url, options, config });
      return { ok: true };
    } },
  });
  const options = { headers: { 'X-Existing': 'retained' }, next: { revalidate: 60 } };
  await api.serverBackendFetch('/listings/vehicle-a', options);
  assert.equal(calls.at(-1).options.headers.get('X-CarMazium-Damage-Schema'), '2');
  assert.equal(calls.at(-1).options.headers.get('X-Existing'), 'retained');
  assert.equal(calls.at(-1).options.next.revalidate, 60);
  assert.deepEqual(options.headers, { 'X-Existing': 'retained' });
  await api.serverBackendFetch('/listings/vehicle-a', { method: 'PATCH' });
  assert.equal(calls.at(-1).options.headers.get('X-CarMazium-Damage-Schema'), '2');
  await api.serverBackendFetch('/blog', { next: { revalidate: 300 } });
  assert.equal(calls.at(-1).options.headers, undefined);
  assert.deepEqual(calls.at(-1).options.next.tags, ['public-blog']);
});
