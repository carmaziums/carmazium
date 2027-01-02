import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = fileURLToPath(new URL('..', import.meta.url));
const native = resolve(root, 'carmazium app/carmazium app/src');
const nativeRequire = createRequire(new URL('../carmazium app/carmazium app/package.json', import.meta.url));
const { create } = nativeRequire('zustand');
const { persist, createJSONStorage } = nativeRequire('zustand/middleware');

function load(file, overrides, cache = new Map()) {
  file = resolve(native, file);
  if (cache.has(file)) return cache.get(file);
  const loaded = { exports: {} };
  cache.set(file, loaded.exports);
  const source = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
  } }).outputText;
  new Function('require', 'module', 'exports', source)(name => {
    if (name in overrides) return overrides[name];
    assert.ok(name.startsWith('.'), 'Unexpected native store dependency: ' + name);
    return load(resolve(dirname(file), name + '.ts'), overrides, cache);
  }, loaded, loaded.exports);
  return loaded.exports;
}

function harness(initial = []) {
  const values = new Map(initial);
  let snapshot = { userId: 'owner', id: 'personal', generation: 1 };
  const requests = [];
  const overrides = {
    zustand: { create }, 'zustand/middleware': { persist, createJSONStorage },
    '@react-native-async-storage/async-storage': {
      getItem: async key => values.get(key) ?? null,
      setItem: async (key, value) => { values.set(key, value); },
      removeItem: async key => { values.delete(key); },
    },
    '../store/workspaceStore': {
      captureWorkspace: () => snapshot, workspaceIsCurrent: value => value === snapshot,
      useWorkspaceStore: { getState: () => ({ selected: { label: snapshot.id === 'personal' ? 'Personal' : 'Work' } }) },
      workspaceChangedError: () => Error('workspace changed'),
    },
    './apiClient': { apiClient: async path => { requests.push(path); return { data: [], pagination: { total: 0 } }; } },
    './dealerAccessApi': { getDealerAccess: async () => ({ permissions: ['MANAGE_INVENTORY'] }) },
  };
  return {
    values, requests,
    module: () => load('lib/sellWizardStore.ts', overrides),
    helper: file => load('lib/' + file + '.ts', overrides),
    scope: () => snapshot,
    switchScope: (userId, id = 'personal') => { snapshot = { userId, id, generation: snapshot.generation + 1 }; },
  };
}
const flush = () => new Promise(setImmediate);
const KEY = 'czm-sell-wizard-v3:owner:personal';
const OLD_KEY = 'czm-sell-wizard-v2:owner';
const RAW_ROW = {
  id: 'a04d9429-5244-490f-a360-e2955c663b89', part: 'fuel-tank', type: 'SCRATCH - Original note  ', size: 'SMALL',
  imageUrl: 'https://images.example.invalid/mark.jpg', futureEvidence: { keep: ['original', null] },
  coords: { x: 43, y: 29, view: 'SIDE', referenceSchemaVersion: 2, referenceModelId: 'motorcycle-v1',
    surfacePoint: { fx: 0.4, fy: 0.7, fz: 0.6 }, futureCoordinates: true },
};
const BINDING = { damageSchemaVersion: 2, damageModelId: 'motorcycle-v1' };
const FULL_FORM = {
  vrm: 'AB12 CDE', vehicleType: 'MOTORCYCLE', bodyType: 'MOTORCYCLE', make: 'Reference', model: 'Touring',
  variant: 'Tourer', driveType: 'Rear wheel drive', engineSize: '1.25', bhp: '95', zeroTo60: '4.8',
  topSpeed: '123', torque: '112', combinedMpg: '51.2', extraUrbanMpg: '63.4',
  ulezCompliant: true, euroStandard: 'Euro 6', co2Emissions: '104', features: ['Heated seats', 'USB socket', '  Custom feature  '],
  videoUrls: ['https://videos.example.invalid/walkaround.mp4'], isImported: true, markedForExport: false,
  bannerLabel: 'Low mileage', deliveryAvailable: true, deliveryMaxMiles: '150', deliveryPricePerMile: '1.25', badgeTier: 'STANDARD',
  motStatus: 'Valid', motExpiry: '2027-08-14', taxStatus: 'Taxed', taxDue: '2027-07-01',
  firstRegistered: '2019-06-30', firstUsedDate: '2019-06-24', lastV5C: '2026-10-10', wheelplan: '2 WHEEL', typeApproval: 'L3',
  officialVehicleData: { dvla: { rawFuelType: 'PETROL', automatedVehicle: false, preservedProviderField: 'original' },
    mot: { registrationDate: '2019-06-30', dataSource: 'MOT' }, futureProvider: { original: true } },
  motHistory: [{ completedDate: '2026-08-14', testResult: 'PASSED', expiryDate: '2027-08-14',
    defects: [{ text: 'Minor worn tyre', type: 'ADVISORY', dangerous: false, providerCode: 'T1' }], providerReference: 17 }],
  dvlaFetched: true,
};

test('actual durable store retains every optional form field, fetched object and raw evidence across a restart', async () => {
  const h = harness(); const first = h.module();
  assert.equal(await first.loadSellWizardDraftForUser('owner'), true);
  first.useSellWizardStore.getState().updateDraft({ ...FULL_FORM, ...BINDING, damageRecords: [RAW_ROW] });
  await flush();
  const durable = JSON.parse(h.values.get(KEY)).state;
  for (const [field, value] of Object.entries(FULL_FORM)) assert.deepEqual(durable[field], value, field + ' was not persisted');
  assert.deepEqual(durable.damageRecords, [RAW_ROW]);
  const second = h.module();
  assert.equal(await second.loadSellWizardDraftForUser('owner'), true);
  const restored = second.useSellWizardStore.getState();
  for (const [field, value] of Object.entries(FULL_FORM)) assert.deepEqual(restored[field], value, field + ' was not hydrated');
  assert.deepEqual(restored.damageRecords, [RAW_ROW]);
  assert.equal(restored.damageSchemaVersion, 2); assert.equal(restored.damageModelId, 'motorcycle-v1');
  assert.equal(typeof restored.updateDraft, 'function'); assert.equal(typeof restored.clearDraft, 'function');
});

test('the real saved-HPI snapshot helper persists the entire form and both bound identities atomically', async () => {
  const h = harness(); const store = h.module();
  await store.loadSellWizardDraftForUser('owner');
  const evidence = h.helper('nativeDamageEvidence');
  const flow = h.helper('nativeSellerDamageFlow');
  const state = evidence.restoreNativeDamageDraft({ ...BINDING, damageRecords: [RAW_ROW] });
  const captured = { ...FULL_FORM, listingType: 'AUCTION', auctionStartMode: 'SCHEDULED', auctionStartDate: '2027-01-08T10:30:00Z',
    reservePrice: '6000', startingBid: '4000', minIncrement: '100', buyItNowPrice: '7500', lastStep: 4 };
  const saved = flow.buildNativeSellerSavedDraft(captured, 'listing-one', state, { savedAuctionCreated: false });
  store.useSellWizardStore.getState().updateDraft(saved);
  await flush();
  const restarted = h.module(); await restarted.loadSellWizardDraftForUser('owner');
  const restored = restarted.useSellWizardStore.getState();
  for (const [field, value] of Object.entries(captured)) assert.deepEqual(restored[field], value, field);
  assert.equal(restored.savedListingId, 'listing-one'); assert.equal(restored.damageBoundListingId, 'listing-one');
  assert.equal(restored.savedAuctionCreated, false);
  const recovered = evidence.restoreNativeDamageDraft(restored);
  assert.deepEqual(evidence.prepareNativeDamageSave(recovered.records, recovered, recovered).detections, [RAW_ROW]);
});

test('old drafts keep safe missing-field defaults, their legacy binding and no fabricated paid badge', async () => {
  const h = harness([[KEY, JSON.stringify({ state: { make: 'Existing', listingType: 'AUCTION' }, version: 0 })]]);
  const store = h.module(); await store.loadSellWizardDraftForUser('owner');
  const restored = store.useSellWizardStore.getState();
  for (const field of Object.keys(FULL_FORM).filter(field => !['vrm', 'vehicleType', 'bodyType', 'make', 'model'].includes(field))) {
    assert.deepEqual(restored[field], store.EMPTY_SELL_DRAFT[field], field);
  }
  assert.equal(restored.badgeTier, undefined); assert.equal(restored.damageSchemaVersion, 1);
  assert.equal(restored.damageModelId, null); assert.equal(restored.damageDraftWasChosen, true);
  assert.equal(restored.listingType, 'AUCTION'); assert.equal(restored.make, 'Existing');
});

test('a saved draft containing only optional answers is recognized and never treated as fresh', async () => {
  for (const partial of [{ features: ['Heated seats'] }, { variant: 'Tourer' }, { officialVehicleData: { dvla: {} } },
    { motHistory: [{ completedDate: '2026-08-14', testResult: 'PASSED' }] }, { markedForExport: false }, { badgeTier: 'FREE' }]) {
    const h = harness([[KEY, JSON.stringify({ state: partial, version: 0 })]]);
    const store = h.module(); await store.loadSellWizardDraftForUser('owner');
    const restored = store.useSellWizardStore.getState();
    assert.equal(store.hasNativeSellerDraft(restored), true);
    assert.equal(restored.damageDraftWasChosen, true); assert.equal(restored.damageSchemaVersion, 1);
    for (const [field, value] of Object.entries(partial)) assert.deepEqual(restored[field], value);
  }
});

test('explicit old-draft recovery preserves features, MOT objects and official metadata using their own array kinds', async () => {
  const original = { ...FULL_FORM, ...BINDING,
    features: ['Heated seats', 19, '  Custom feature  ', null],
    videoUrls: ['https://videos.example.invalid/one', 'http://videos.example.invalid/two', 'file:///temporary.mov', 'javascript:bad', 7],
    exteriorImages: ['https://images.example.invalid/one.jpg', 'file:///temporary.jpg', 'data:image/png;base64,AAAA', 7],
    interiorImages: ['https://images.example.invalid/interior.jpg'],
    damageImages: ['https://images.example.invalid/damage.jpg'], photoOrder: ['https://images.example.invalid/one.jpg'],
    motHistory: [...FULL_FORM.motHistory, null, 'not-a-test', [], { unknownProviderTest: { retain: true } }],
    damageRecords: [RAW_ROW, null, { unknownEvidence: ['retain', 4] }],
    damageRawRecords: { futureContainer: [null, 'original'] }, declAcknowledged: true, clearDraft: 'stored method is not executable',
  };
  const raw = JSON.stringify({ state: original, version: 0 });
  const h = harness([[OLD_KEY, raw]]); const store = h.module(); await store.loadSellWizardDraftForUser('owner');
  let confirmations = 0;
  assert.equal(await store.recoverPreviousSellerDraftForUser('owner', async details => {
    confirmations++; assert.equal(details.workspaceLabel, 'Personal'); return true;
  }), true);
  assert.equal(confirmations, 1); const result = store.useSellWizardStore.getState();
  assert.deepEqual(result.features, ['Heated seats', '  Custom feature  ']);
  assert.deepEqual(result.videoUrls, ['https://videos.example.invalid/one', 'http://videos.example.invalid/two']);
  assert.deepEqual(result.exteriorImages, ['https://images.example.invalid/one.jpg']);
  assert.deepEqual(result.motHistory, [...FULL_FORM.motHistory, { unknownProviderTest: { retain: true } }]);
  assert.deepEqual(result.officialVehicleData, FULL_FORM.officialVehicleData);
  assert.deepEqual(result.damageRecords, original.damageRecords); assert.deepEqual(result.damageRawRecords, original.damageRawRecords);
  assert.equal(result.badgeTier, 'STANDARD'); assert.equal(result.declAcknowledged, false);
  assert.equal(typeof result.clearDraft, 'function'); assert.ok(result.damageReadOnlyReason);
  assert.equal(h.values.get(OLD_KEY), raw); assert.equal(h.values.get('czm-sell-wizard-v2-recovered:owner'), 'personal');
  const restarted = h.module(); await restarted.loadSellWizardDraftForUser('owner');
  assert.deepEqual(restarted.useSellWizardStore.getState().damageRecords, original.damageRecords);
  assert.deepEqual(restarted.useSellWizardStore.getState().motHistory, result.motHistory);
});

test('oversized damage arrays remain intact and read-only; malformed optional kinds cannot become trusted defaults', async () => {
  const rows = Array.from({ length: 101 }, (_, index) => ({ ...RAW_ROW,
    id: '00000000-0000-4000-8000-' + String(index).padStart(12, '0') }));
  const original = { make: 'Retained', ...BINDING, damageRecords: rows,
    features: 'not-an-array', motHistory: 'not-an-array', officialVehicleData: [], badgeTier: ['FREE'] };
  const h = harness([[OLD_KEY, JSON.stringify({ state: original, version: 0 })]]);
  const store = h.module(); await store.loadSellWizardDraftForUser('owner');
  assert.equal(await store.recoverPreviousSellerDraftForUser('owner', async () => true), true);
  const result = store.useSellWizardStore.getState();
  assert.deepEqual(result.damageRecords, rows); assert.match(result.damageReadOnlyReason, /100 entries/);
  assert.deepEqual(result.features, []); assert.deepEqual(result.motHistory, []);
  assert.equal(result.officialVehicleData, undefined); assert.equal(result.badgeTier, undefined);
  assert.deepEqual(JSON.parse(h.values.get(KEY)).state.damageRecords, rows);
});

test('new field persistence preserves owner/workspace isolation, stale callback guards and the unowned quarantine', async () => {
  const unowned = JSON.stringify({ state: { features: ['Unowned evidence'], make: 'Unknown owner' } });
  const h = harness([['czm-sell-wizard-draft', unowned]]); const store = h.module();
  await store.loadSellWizardDraftForUser('owner');
  assert.deepEqual(store.useSellWizardStore.getState().features, []);
  const oldCallbacks = store.bindSellWizardDraftToWorkspace(h.scope());
  oldCallbacks.updateDraft({ features: ['Personal feature'], variant: 'Personal variant' }); await flush();
  h.switchScope('owner', 'dealer:dealer-one'); await store.loadSellWizardDraftForUser('owner');
  assert.deepEqual(store.useSellWizardStore.getState().features, []);
  store.bindSellWizardDraftToWorkspace(h.scope()).updateDraft({ features: ['Business feature'] }); await flush();
  oldCallbacks.updateDraft({ features: ['Stale overwrite'] }); oldCallbacks.clearDraft();
  assert.deepEqual(store.useSellWizardStore.getState().features, ['Business feature']);
  h.switchScope('different-owner'); await store.loadSellWizardDraftForUser('different-owner');
  assert.deepEqual(store.useSellWizardStore.getState().features, []);
  h.switchScope('owner'); await store.loadSellWizardDraftForUser('owner');
  assert.deepEqual(store.useSellWizardStore.getState().features, ['Personal feature']);
  assert.equal(store.useSellWizardStore.getState().variant, 'Personal variant');
  await store.detachSellWizardDraft();
  assert.deepEqual(store.useSellWizardStore.getState().features, []);
  assert.equal(h.values.get('czm-sell-wizard-draft'), unowned);
  assert.deepEqual(JSON.parse(h.values.get(KEY)).state.features, ['Personal feature']);
  assert.deepEqual(JSON.parse(h.values.get('czm-sell-wizard-v3:owner:dealer:dealer-one')).state.features, ['Business feature']);
});

test('a workspace switch during recovery confirmation cannot attribute or overwrite the old draft', async () => {
  const raw = JSON.stringify({ state: { features: ['Saved by owner'], make: 'Original' } });
  const h = harness([[OLD_KEY, raw]]); const store = h.module(); await store.loadSellWizardDraftForUser('owner');
  let confirm; const decision = new Promise(resolveDecision => { confirm = resolveDecision; });
  let reached; const prompted = new Promise(resolvePrompt => { reached = resolvePrompt; });
  const recovery = store.recoverPreviousSellerDraftForUser('owner', async () => { reached(); return decision; });
  const rejected = assert.rejects(recovery, /workspace changed/);
  await prompted; h.switchScope('owner', 'dealer:dealer-one'); await store.loadSellWizardDraftForUser('owner');
  confirm(true); await rejected;
  assert.deepEqual(store.useSellWizardStore.getState().features, []);
  assert.equal(h.values.get(OLD_KEY), raw); assert.equal(h.values.has('czm-sell-wizard-v2-recovered:owner'), false);
});
