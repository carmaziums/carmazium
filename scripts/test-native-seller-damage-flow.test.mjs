import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = fileURLToPath(new URL('..', import.meta.url));
const native = 'carmazium app/carmazium app/src/lib/';
const cache = new Map();
function load(path) {
  const absolute = resolve(root, path);
  if (cache.has(absolute)) return cache.get(absolute);
  const loaded = { exports: {} };
  cache.set(absolute, loaded.exports);
  const source = ts.transpileModule(readFileSync(absolute, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  new Function('require', 'module', 'exports', source)(name => {
    if (name.startsWith('.')) return load(resolve(dirname(absolute), name + '.ts'));
    throw Error('Unexpected runtime dependency: ' + name);
  }, loaded, loaded.exports);
  return loaded.exports;
}
const flow = load(native + 'nativeSellerDamageFlow.ts');
const evidence = load(native + 'nativeDamageEvidence.ts');
const contract = load(native + 'damageModelContract.ts');
const {
  validateNativeSellerCanonicalDamage: canonical,
  inspectNativeSellerCreateResponse: inspect,
  resolveNativeSellerCreatedDamage: created,
  buildNativeSellerSavedDraft: saved,
} = flow;
const BIKE = { damageSchemaVersion: 2, damageModelId: 'motorcycle-v1' };
const LEGACY = { damageSchemaVersion: null, damageModelId: null };
const MANUAL = { damageSchemaVersion: 2, damageModelId: null };
const listingId = 'listing-one';
const snapshot = { vrm: 'AB12 CDE', vin: 'frame123', bodyType: 'MOTORCYCLE', vehicleType: 'MOTORCYCLE' };
const listing = { id: listingId, vrm: 'ab12cde', vin: 'FRAME123', bodyType: 'MOTORCYCLE', vehicleType: 'MOTORCYCLE', ...BIKE };
const ID = '0192aed7-2634-7dc3-87af-a0f5b0afe981';
function row(overrides = {}) {
  return {
    id: ID, listingId, part: 'fuel-tank', type: 'SCRATCH - Small mark  ', size: 'MODERATE',
    imageUrl: 'https://example.invalid/original.jpg',
    coords: { x: 50, y: 50, view: 'SIDE', referenceBodyType: 'MOTORCYCLE',
      referenceSchemaVersion: 2, referenceModelId: 'motorcycle-v1',
      surfacePoint: { fx: .4, fy: .6, fz: .7 }, unknown: { original: true } },
    futureMetadata: ['retained', 1], ...overrides,
  };
}
function report(records = [], binding = BIKE) {
  return contract.parseDamageReport({ success: true, data: records, ...binding });
}
function draft(records = [], binding = BIKE) {
  return evidence.restoreNativeDamageDraft({ ...binding, damageRecords: records, bodyType: 'MOTORCYCLE' });
}
function canonicalInput(overrides = {}) {
  return { listingId, snapshot, listing, report: report(), assertCurrent() {}, ...overrides };
}
function createInput(overrides = {}) {
  return {
    receipt: inspect({ success: true, data: { id: listingId, reusedExistingDraft: false } }),
    snapshot, listing, report: report(), sourceState: draft(), assertCurrent() {}, ...overrides,
  };
}
function frozen(value) {
  if (value && typeof value === 'object') { Object.values(value).forEach(frozen); Object.freeze(value); }
  return value;
}

test('only explicit false proves fresh creation; missing or true requires review', () => {
  for (const [flag, fresh] of [[false, true], [true, false], [undefined, false]]) {
    const value = inspect({ success: true, data: { id: listingId, reusedExistingDraft: flag } });
    assert.equal(value.fresh, fresh);
    assert.equal(value.reusedExistingDraft, flag);
    assert.equal(value.listingId, listingId);
  }
});

test('failed, missing, malformed IDs and malformed reuse flags never grant a receipt', () => {
  for (const value of [null, {}, { success: false, data: { id: listingId } },
    { success: true, data: { id: '' } }, { success: true, data: { id: 'bad id' } },
    { success: true, data: { id: listingId, reusedExistingDraft: null } },
    { success: true, data: { id: listingId, reusedExistingDraft: 'false' } }]) {
    assert.throws(() => inspect(value));
  }
});

test('canonical empty schema2 report keeps its complete writable envelope', () => {
  const state = canonical(canonicalInput());
  assert.deepEqual(evidence.prepareNativeDamageSave(state.records, state, state), {
    detections: [], schemaVersion: 2, modelId: 'motorcycle-v1',
  });
});

test('canonical manual null is valid, but absent and malformed schema2 model IDs are unsupported', () => {
  const state = canonical(canonicalInput({ listing: { ...listing, ...MANUAL }, report: report([], MANUAL) }));
  assert.equal(state.damageModelId, null);
  for (const identity of [{ damageSchemaVersion: 2 }, { damageSchemaVersion: 2, damageModelId: false }]) {
    assert.throws(() => canonical(canonicalInput({ report: report([], identity) })));
    assert.throws(() => canonical(canonicalInput({ listing: { id: listingId, ...snapshot, ...identity } })));
  }
});

test('canonical reports require an actual array and reject list-only or raw wire envelopes', () => {
  for (const value of [null, [], {}, { ...BIKE }, { records: null, ...BIKE },
    { records: {}, ...BIKE }, { success: true, data: [], ...BIKE }]) {
    assert.throws(() => canonical(canonicalInput({ report: value })), /complete/);
  }
});

test('unknown schema/model and listing-report disagreement fail even with empty evidence', () => {
  for (const binding of [LEGACY, { damageSchemaVersion: 3, damageModelId: 'motorcycle-v1' },
    { damageSchemaVersion: 2, damageModelId: 'future-v1' }, { damageSchemaVersion: 2, damageModelId: 'sedan-v1' }]) {
    assert.throws(() => canonical(canonicalInput({ report: report([], binding) })));
  }
});

test('canonical vehicle checks reject wrong ID, VRM, VIN and caravan classification', () => {
  for (const mutation of [{ id: 'other-listing' }, { vrm: 'ZZ99ZZZ' }, { vin: 'OTHERFRAME' }, { bodyType: 'CARAVAN' }]) {
    assert.throws(() => canonical(canonicalInput({ listing: { ...listing, ...mutation } })));
  }
});

test('undefined Zustand bound ID is ignored, explicit null/malformed and stale saved IDs are rejected', () => {
  assert.doesNotThrow(() => canonical(canonicalInput({ snapshot: { ...snapshot, damageBoundListingId: undefined } })));
  for (const mutation of [{ damageBoundListingId: null }, { damageBoundListingId: '' },
    { damageBoundListingId: 12 }, { damageBoundListingId: 'different' },
    { savedListingId: null }, { savedListingId: 'different' }]) {
    assert.throws(() => canonical(canonicalInput({ snapshot: { ...snapshot, ...mutation } })));
  }
});

test('scope is checked before processing and again before returning a canonical result', () => {
  let calls = 0;
  assert.throws(() => canonical(canonicalInput({ assertCurrent() { if (++calls === 2) throw Error('Workspace changed'); } })), /Workspace changed/);
  assert.equal(calls, 2);
  calls = 0;
  assert.throws(() => canonical(canonicalInput({ assertCurrent() { calls++; throw Error('Workspace changed'); } })), /Workspace changed/);
  assert.equal(calls, 1);
});

test('canonical raw source evidence is retained exactly, including whitespace and unknown fields', () => {
  const raw = frozen(row());
  const state = canonical(canonicalInput({ report: report([raw]) }));
  assert.deepEqual(evidence.prepareNativeDamageSave(state.records, state, state).detections, [raw]);
  assert.notEqual(state.records[0].evidence.sourceRecord, raw);
});

test('canonical evidence from another listing, malformed rows and duplicate UUID IDs are rejected', () => {
  for (const records of [[row({ listingId: 'other' })], [row({ id: 'invalid' })], [null],
    [row(), row({ id: ID.toUpperCase() })]]) {
    assert.throws(() => canonical(canonicalInput({ report: report(records) })));
  }
});

test('source binding and exact-point provenance are checked before an ordinary listing mutation', () => {
  const calls = [];
  function patch(sourceState) {
    canonical(canonicalInput({ sourceState }));
    calls.push('PATCH');
  }
  assert.throws(() => patch(draft([], LEGACY)));
  assert.throws(() => patch(draft([row({ coords: { ...row().coords, referenceModelId: 'sedan-v1' } })])));
  assert.deepEqual(calls, []);
  patch(draft([row()]));
  assert.deepEqual(calls, ['PATCH']);
});

test('confirmed fresh creation returns local evidence with the canonical binding and complete envelope', () => {
  const raw = row();
  const result = created(createInput({ sourceState: draft([raw]) }));
  assert.equal(result.kind, 'fresh');
  assert.equal(result.requiresReview, false);
  assert.deepEqual(result.savePayload, { detections: [raw], schemaVersion: 2, modelId: 'motorcycle-v1' });
  assert.equal(result.state.damageModelId, 'motorcycle-v1');
});

test('fresh valid empty local evidence can adopt an empty canonical binding after gate change', () => {
  const result = created(createInput({ listing: { ...listing, ...LEGACY }, report: report([], LEGACY) }));
  assert.equal(result.kind, 'fresh');
  assert.equal(result.state.damageSchemaVersion, 1);
  assert.deepEqual(result.savePayload, { detections: [] });
});

test('fresh nonempty local evidence cannot adopt a different canonical binding', () => {
  assert.throws(() => created(createInput({
    sourceState: draft([row()]), listing: { ...listing, ...LEGACY }, report: report([], LEGACY),
  })), /different/);
});

test('fresh empty unsupported local evidence cannot be silently reset by a canonical response', () => {
  assert.throws(() => created(createInput({ sourceState: draft([], { damageSchemaVersion: 99, damageModelId: null }) })));
  assert.throws(() => created(createInput({ sourceState: { ...draft(), rawDamageRecords: { malformed: true } } })));
});

test('reused and unconfirmed create responses keep inherited evidence and retain local data for review', () => {
  const raw = row();
  const local = draft([], LEGACY);
  for (const flag of [true, undefined]) {
    const result = created(createInput({
      receipt: inspect({ success: true, data: { id: listingId, reusedExistingDraft: flag } }),
      report: report([raw]), sourceState: local,
    }));
    assert.equal(result.kind, 'review');
    assert.equal(result.requiresReview, true);
    assert.equal(result.reason, flag ? 'reused-draft' : 'unconfirmed-create');
    assert.equal('savePayload' in result, false);
    assert.deepEqual(result.localState, local);
    assert.notEqual(result.localState, local);
    assert.deepEqual(evidence.prepareNativeDamageSave(result.state.records, result.state, result.state).detections, [raw]);
  }
});

test('nonempty canonical evidence after explicit fresh response requires review and cannot be overwritten', () => {
  const result = created(createInput({ report: report([row()]) }));
  assert.equal(result.kind, 'review');
  assert.equal(result.reason, 'existing-evidence');
  assert.equal('savePayload' in result, false);
});

test('inconsistent fresh receipt cannot upgrade reused or unconfirmed drafts', () => {
  for (const receipt of [
    { listingId, fresh: true, reusedExistingDraft: true },
    { listingId, fresh: true, reusedExistingDraft: undefined },
    { listingId, fresh: false, reusedExistingDraft: false },
  ]) assert.throws(() => created(createInput({ receipt })), /inconsistent/);
});

test('a confirmed fresh unregistered caravan gains identity only in that request snapshot', () => {
  const caravan = { vrm: '', vin: '', bodyType: 'CARAVAN', vehicleType: 'CAR' };
  const binding = { damageSchemaVersion: 2, damageModelId: 'caravan-v1' };
  const result = created(createInput({ snapshot: caravan, listing: { ...caravan, id: listingId, ...binding },
    report: report([], binding), sourceState: draft([], binding) }));
  assert.equal(result.kind, 'fresh');
  assert.equal('damageBoundListingId' in caravan, false);
  assert.throws(() => created(createInput({ snapshot: caravan, listing: { ...caravan, id: listingId, ...binding },
    receipt: inspect({ success: true, data: { id: listingId, reusedExistingDraft: true } }),
    report: report([], binding), sourceState: draft([], binding) })), /no vehicle identifier/);
});

test('HPI saved draft attaches both IDs to a complete detached form/evidence snapshot', () => {
  const form = frozen({ ...snapshot, title: 'Captured before payment', images: ['https://example.invalid/photo.jpg'],
    sellerAnswers: { legalKeeper: true }, savedListingId: undefined, damageBoundListingId: undefined });
  const state = draft([row()]);
  const result = saved(form, listingId, state, { savedAuctionCreated: false });
  assert.equal(result.savedListingId, listingId);
  assert.equal(result.damageBoundListingId, listingId);
  assert.equal(result.savedAuctionCreated, false);
  assert.deepEqual(result.sellerAnswers, form.sellerAnswers);
  assert.notEqual(result.sellerAnswers, form.sellerAnswers);
  assert.notEqual(result.damageRecords, state.records);
  const restored = evidence.restoreNativeDamageDraft(JSON.parse(JSON.stringify(result)));
  assert.deepEqual(evidence.prepareNativeDamageSave(restored.records, restored, restored).detections, [row()]);
  result.images.push('local change');
  assert.equal(form.images.length, 1);
});

test('saved snapshots reject stale IDs but retain unsupported raw evidence for readonly recovery', () => {
  for (const mutation of [{ savedListingId: 'other' }, { damageBoundListingId: 'other' },
    { damageBoundListingId: null }, { damageBoundListingId: 0 }]) {
    assert.throws(() => saved({ ...snapshot, ...mutation }, listingId, draft()));
  }
  const unsupported = draft([], { damageSchemaVersion: 99, damageModelId: 'future-v1' });
  const result = saved(snapshot, listingId, unsupported);
  assert.equal(result.damageSchemaVersion, 99);
  assert.equal(result.damageModelId, 'future-v1');
  assert.ok(result.damageReadOnlyReason);
  assert.throws(() => evidence.prepareNativeDamageSave(result.damageRecords, unsupported, unsupported));
});

test('conversion inheritance keeps canonical evidence instead of serializing the unrelated local draft', () => {
  const legacyRow = row({ part: 'Old custom panel', type: 'Stone chips  ', coords: { x: 20, y: 25, view: 'SIDE', legacy: true } });
  const sourceListing = { ...listing, ...LEGACY };
  const inherited = canonical(canonicalInput({ listing: sourceListing, report: report([legacyRow], LEGACY) }));
  const captured = saved({ ...snapshot, listingType: 'CLASSIFIED' }, listingId, inherited);
  assert.deepEqual(evidence.prepareNativeDamageSave(captured.damageRecords, inherited, inherited).detections, [legacyRow]);
  assert.throws(() => canonical(canonicalInput({ listing: sourceListing, report: report([legacyRow], LEGACY), sourceState: draft() })));
});
