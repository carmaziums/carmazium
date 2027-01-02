import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = fileURLToPath(new URL('..', import.meta.url));

function load(path, cache = new Map()) {
  const absolute = resolve(root, path);
  if (cache.has(absolute)) return cache.get(absolute);
  const module = { exports: {} };
  cache.set(absolute, module.exports);
  const code = ts.transpileModule(readFileSync(absolute, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  new Function('require', 'module', 'exports', code)(name => {
    if (name.startsWith('.')) return load(resolve(dirname(absolute), name + '.ts'), cache);
    if (name === '@nestjs/common') return { BadRequestException: class extends Error {}, ConflictException: class extends Error {} };
    throw Error('Unexpected dependency: ' + name);
  }, module, module.exports);
  return module.exports;
}

const evidence = load('src/lib/sellerDamageEvidence.ts');
const {
  hydrateSellerDamageRecords: hydrate,
  serializeSellerDamageRecords: serialize,
  assertSellerDamageBinding: guard,
  prepareSellerDamageSave: prepare,
  restoreSellerDamageDraft: restore,
  buildSellerDamageDraft: buildDraft,
  getSellerDamageCreateFields: createFields,
  getSellerDamageRecordIssue: recordIssue,
  isSellerDamageRecordEditable: editable,
} = evidence;

const ID_A = '7a12a8f0-a032-4ee2-978b-3d6c53a6ea74';
const ID_B = '0192aed7-2634-7dc3-87af-a0f5b0afe981';
const LEGACY = { damageSchemaVersion: null, damageModelId: null };
const BIKE = { damageSchemaVersion: 2, damageModelId: 'motorcycle-v1' };
const MOTORHOME = { damageSchemaVersion: 2, damageModelId: 'motorhome-v1' };
const MANUAL = { damageSchemaVersion: 2, damageModelId: null };

function freeze(value) {
  if (value && typeof value === 'object') {
    for (const item of Object.values(value)) freeze(item);
    Object.freeze(value);
  }
  return value;
}

function rawLegacy(overrides = {}) {
  return {
    id: ID_A, listingId: 'existing-listing', part: 'Nearside rear quarter',
    type: 'Stone chips / historic finish  ', size: 'MODERATE',
    imageUrl: 'http://archive.example.invalid/original-damage-photo.jpg',
    coords: {
      x: 61.25, y: 25.75, view: 'SIDE', referenceBodyType: 'ESTATE',
      surfacePoint: { fx: .2, fy: .3, fz: .4, confidence: .82 },
      legacyMeshPath: 'body/old-quarter', unknown: { values: [1, null, 'kept'] },
    },
    createdAt: '2024-01-02T03:04:05.000Z', futureField: { retained: true },
    ...overrides,
  };
}

function freshRecord(overrides = {}) {
  return {
    id: ID_B, zone: 'fuel-tank', description: 'Small mark', type: 'SCRATCH',
    bodyType: 'MOTORCYCLE', view: 'FRONT', x: 50, y: 50,
    surfacePoint: { fx: .4, fy: .6, fz: .7 },
    referenceSchemaVersion: 2, referenceModelId: 'motorcycle-v1',
    ...overrides,
  };
}

test('untouched legacy evidence survives hydration and serialization exactly', () => {
  const raw = freeze(rawLegacy());
  const records = hydrate(freeze([raw]), 'SEDAN');
  assert.equal(records[0].id, ID_A);
  assert.equal(records[0].type, 'OTHER');
  assert.equal(records[0].description, raw.type);
  assert.equal(records[0].size, 'MODERATE');
  assert.equal(records[0].photoUrl, raw.imageUrl);
  assert.equal(editable(records[0]), true);
  assert.notStrictEqual(records[0].sourceRecord, raw);
  assert.deepEqual(serialize(freeze(records)), [raw]);
  assert.deepEqual(prepare({ records, sourceBinding: LEGACY, targetBinding: { damageSchemaVersion: 1 } }),
    { detections: [raw] });
  assert.equal(raw.coords.surfacePoint.confidence, .82);
});

test('recognized historic case and whitespace are retained until their field is edited', () => {
  const raw = rawLegacy({ type: 'scratch - Original wording  ', imageUrl: null });
  const [record] = hydrate([raw]);
  assert.deepEqual(serialize([record]), [raw]);
  assert.deepEqual(serialize([{ ...record, zone: 'Other quarter' }]), [{ ...raw, part: 'Other quarter' }]);
  assert.deepEqual(serialize([{ ...record, description: 'Revised wording' }]),
    [{ ...raw, type: 'scratch - Revised wording' }]);
  assert.deepEqual(serialize([{ ...record, type: 'DENT' }]), [{ ...raw, type: 'DENT - Original wording' }]);
});

test('editing a fallback description does not silently add an OTHER category prefix', () => {
  const raw = freeze(rawLegacy());
  const [record] = hydrate([raw]);
  const revised = { ...record, description: 'Updated historic description' };
  assert.deepEqual(serialize([revised]), [{ ...raw, type: 'Updated historic description' }]);
  assert.deepEqual(record.sourceRecord, raw);
  assert.equal(record.originalEditorSnapshot.description, raw.type);
});

test('explicit photo edits and removal preserve all other source fields', () => {
  const raw = rawLegacy();
  const [record] = hydrate([raw]);
  const replacement = 'https://uploads.example.invalid/owner/new-photo.jpg';
  assert.deepEqual(serialize([{ ...record, photoUrl: replacement }]), [{ ...raw, imageUrl: replacement }]);
  assert.deepEqual(serialize([{ ...record, photoUrl: undefined }]), [{ ...raw, imageUrl: '' }]);
  assert.throws(() => serialize([{ ...record, photoUrl: 'http://uploads.example.invalid/new.jpg' }]), /HTTPS/);
  assert.equal(serialize([record])[0].imageUrl, raw.imageUrl);
});

test('surface edits preserve unknown coordinate fields; deliberate removal is explicit', () => {
  const raw = freeze(rawLegacy());
  const [record] = hydrate([raw]);
  const moved = { ...record, surfacePoint: { fx: .1, fy: .9, fz: 0 } };
  assert.deepEqual(serialize([moved]), [{ ...raw, coords: {
    ...raw.coords, surfacePoint: { ...raw.coords.surfacePoint, fx: .1, fy: .9, fz: 0 },
  } }]);
  const removedCoords = { ...raw.coords };
  delete removedCoords.surfacePoint;
  assert.deepEqual(serialize([{ ...record, surfacePoint: undefined }]), [{ ...raw, coords: removedCoords }]);
  assert.deepEqual(raw.coords.surfacePoint, { fx: .2, fy: .3, fz: .4, confidence: .82 });
});

test('a display fallback body type never stamps or rewrites untouched historical coordinates', () => {
  const raw = rawLegacy({ coords: { x: 10, y: 20, view: 'REAR', other: 'retained' } });
  const [record] = hydrate([raw], 'ESTATE');
  assert.equal(record.bodyType, 'ESTATE');
  assert.deepEqual(serialize([record]), [raw]);
  guard({ damageSchemaVersion: 1, bodyType: 'ESTATE' }, { ...LEGACY, bodyType: 'SEDAN' }, [record]);
  assert.deepEqual(serialize([{ ...record, bodyType: 'HATCHBACK' }]),
    [{ ...raw, coords: { ...raw.coords, referenceBodyType: 'HATCHBACK' } }]);
});

test('all five canonical views survive the legacy wire roundtrip', () => {
  for (const view of ['FRONT', 'SIDE', 'REAR', 'TOP', 'INTERIOR']) {
    const raw = rawLegacy({ coords: { x: 12, y: 30, view } });
    assert.deepEqual(serialize(hydrate([raw])), [raw]);
  }
});

test('new exact evidence has the agreed wire fields and stable binding', () => {
  const record = freeze(freshRecord());
  const result = prepare({ records: [record], sourceBinding: BIKE, targetBinding: BIKE });
  assert.deepEqual(result, {
    schemaVersion: 2, modelId: 'motorcycle-v1', detections: [{
      id: ID_B, part: 'fuel-tank', type: 'SCRATCH - Small mark', size: 'MEDIUM', imageUrl: '',
      coords: { x: 50, y: 50, view: 'FRONT', referenceBodyType: 'MOTORCYCLE',
        surfacePoint: { fx: .4, fy: .6, fz: .7 },
        referenceModelId: 'motorcycle-v1', referenceSchemaVersion: 2 },
    }],
  });
  assert.equal('sourceRecord' in record, false);
});

test('empty schema-2 saves keep the complete paired envelope, including manual-only null', () => {
  for (const binding of [BIKE, MANUAL]) {
    assert.deepEqual(prepare({ records: [], sourceBinding: binding, targetBinding: binding }),
      { detections: [], schemaVersion: 2, modelId: binding.damageModelId });
  }
  assert.deepEqual(prepare({ records: [], sourceBinding: {}, targetBinding: LEGACY }), { detections: [] });
});

test('cross-schema and cross-model mutations are rejected even with no damage rows', () => {
  for (const [sourceBinding, targetBinding] of [
    [LEGACY, BIKE], [BIKE, LEGACY], [BIKE, MOTORHOME], [BIKE, MANUAL], [MANUAL, BIKE],
  ]) {
    assert.throws(() => guard(sourceBinding, targetBinding, []), /different saved vehicle model or schema/);
    assert.throws(() => prepare({ records: [], sourceBinding, targetBinding }));
  }
  assert.doesNotThrow(() => guard({}, { damageSchemaVersion: 1, damageModelId: null }, []));
});

test('the guard rejects stale model/schema references before a replacement can be prepared', () => {
  const badRecords = [
    freshRecord({ referenceModelId: 'motorhome-v1' }),
    freshRecord({ referenceSchemaVersion: 1 }),
    freshRecord({ referenceSchemaVersion: undefined }),
    freshRecord({ referenceModelId: undefined }),
    freshRecord({ surfacePoint: { fx: -1e-7, fy: .4, fz: .6 } }),
    freshRecord({ surfacePoint: { fx: .1, fy: NaN, fz: .6 } }),
  ];
  for (const record of badRecords) {
    assert.throws(() => guard(BIKE, BIKE, [record]));
    assert.throws(() => prepare({ records: [record], sourceBinding: BIKE, targetBinding: BIKE }));
  }
  assert.throws(() => guard(LEGACY, LEGACY, [freshRecord()]), /legacy/);
  assert.throws(() => guard(BIKE, BIKE, hydrate([rawLegacy()])), /original schema and reference model/);
});

test('manual-only schema2 permits manual evidence but never an exact surface point', () => {
  const manual = freshRecord({ surfacePoint: undefined, referenceModelId: undefined, referenceSchemaVersion: undefined,
    zone: 'Custom interior location', view: 'INTERIOR' });
  assert.equal(prepare({ records: [manual], sourceBinding: MANUAL, targetBinding: MANUAL }).modelId, null);
  assert.throws(() => guard(MANUAL, MANUAL, [freshRecord({ referenceModelId: null })]), /exact surface point/);
  assert.throws(() => guard(MANUAL, MANUAL, [freshRecord({ surfacePoint: undefined })]), /different reference model/);
});

test('unknown models, unsupported versions and missing schema2 model identity never become legacy writes', () => {
  for (const binding of [
    { damageSchemaVersion: 2 },
    { damageSchemaVersion: 2, damageModelId: '' },
    { damageSchemaVersion: 2, damageModelId: 'future-model-v8' },
    { damageSchemaVersion: 7, damageModelId: 'motorcycle-v1' },
    { damageSchemaVersion: '2', damageModelId: 'motorcycle-v1' },
    { damageSchemaVersion: NaN, damageModelId: 'motorcycle-v1' },
    { damageSchemaVersion: 2, damageModelId: 4 },
  ]) {
    assert.throws(() => guard(binding, binding, []));
    assert.throws(() => prepare({ records: [], sourceBinding: binding, targetBinding: binding }));
  }
});

test('existing IDs are immutable, missing IDs are retained read-only, and duplicate IDs fail', () => {
  const raw = rawLegacy();
  const [record] = hydrate([raw]);
  assert.throws(() => serialize([{ ...record, id: ID_B }]), /ID cannot be changed/);
  assert.throws(() => serialize([record, { ...record }]), /duplicate/);
  const caseVariant = hydrate([{ ...raw, id: ID_A.toUpperCase() }])[0];
  assert.throws(() => serialize([record, caseVariant]), /duplicate/);
  assert.match(restore({ ...LEGACY, damageRecords: [raw, { ...raw, id: ID_A.toUpperCase() }] }).readOnlyReason, /duplicate/);
  for (const id of [undefined, '', 'old-broken-id', 12, null]) {
    const malformed = { ...raw, id };
    const [retained] = hydrate([malformed]);
    assert.deepEqual(retained.sourceRecord, malformed);
    assert.equal(retained.id, typeof id === 'string' ? id : '');
    assert.equal(editable(retained), false);
    assert.throws(() => serialize([retained]), /valid existing ID/);
  }
});

test('missing and inconsistent editor baselines fail without reconstructing the original record', () => {
  const [record] = hydrate([rawLegacy()]);
  assert.throws(() => serialize([{ ...record, originalEditorSnapshot: undefined }]), /baseline/);
  assert.throws(() => serialize([{ ...record,
    originalEditorSnapshot: { ...record.originalEditorSnapshot, description: 'different' } }]), /baseline/);
  const detached = { ...record };
  delete detached.sourceRecord;
  assert.throws(() => serialize([detached]), /lost its original/);
});

test('unversioned flat drafts stay legacy and override later schema2 form defaults', () => {
  const local = freshRecord({ surfacePoint: undefined, referenceSchemaVersion: undefined, referenceModelId: undefined });
  const raw = freeze({ title: 'Older local draft', ownerId: 'owner-a', bodyType: 'MOTORHOME',
    damageModelIntent: 'V2_FRESH', damageRecords: [local] });
  const state = restore(raw);
  assert.equal(state.damageSchemaVersion, 1);
  assert.equal(state.damageModelId, null);
  assert.equal(state.readOnlyReason, undefined);
  assert.deepEqual(state.records, [local]);
  const draft = buildDraft({ ...raw, damageSchemaVersion: 2, damageModelId: 'motorhome-v1' }, state);
  assert.equal(draft.damageSchemaVersion, 1);
  assert.equal(draft.damageModelId, null);
  assert.equal(draft.ownerId, 'owner-a');
  assert.equal(createFields(state, { vehicleType: 'CAR', bodyType: 'MOTORHOME' }).damageModelIntent, 'LEGACY');
  assert.equal('damageSchemaVersion' in raw, false);
});

test('flat draft JSON roundtrips keep editor changes, source snapshots, evidence and owner fields', () => {
  const raw = rawLegacy();
  const state = restore({ ...LEGACY, bodyType: 'ESTATE', damageRecords: [raw] });
  state.records = [{ ...state.records[0], description: 'Revised saved wording', photoUrl: undefined }];
  const form = freeze({ title: 'Saved listing', ownerId: 'owner-a', draftListingId: 'server-listing-a',
    unknownFormField: { keep: true } });
  const saved = buildDraft(form, state);
  assert.equal('form' in saved, false);
  assert.equal(saved.title, 'Saved listing');
  assert.equal(saved.ownerId, 'owner-a');
  assert.equal(saved.draftListingId, 'server-listing-a');
  const restored = restore(JSON.parse(JSON.stringify(saved)));
  assert.equal(restored.readOnlyReason, undefined);
  assert.deepEqual(restored.records[0].sourceRecord, raw);
  assert.equal(restored.records[0].originalEditorSnapshot.description, raw.type);
  assert.equal(restored.records[0].description, 'Revised saved wording');
  assert.deepEqual(serialize(restored.records), [{ ...raw, type: 'Revised saved wording', imageUrl: '' }]);
  assert.deepEqual(form.unknownFormField, { keep: true });
});

test('schema2 saved reports and flat drafts retain binding even when there are no rows', () => {
  for (const binding of [BIKE, MANUAL]) {
    const fromReport = restore({ ...binding, records: [] });
    const saved = buildDraft({ title: 'Empty draft' }, fromReport);
    const roundtrip = restore(JSON.parse(JSON.stringify(saved)));
    assert.equal(roundtrip.damageSchemaVersion, 2);
    assert.equal(roundtrip.damageModelId, binding.damageModelId);
    assert.equal(roundtrip.readOnlyReason, undefined);
    assert.deepEqual(prepare({ records: roundtrip.records, sourceBinding: roundtrip, targetBinding: binding }),
      { detections: [], schemaVersion: 2, modelId: binding.damageModelId });
  }
});

test('future and malformed schema values remain unsupported through draft JSON persistence', () => {
  for (const version of [7, -1, '2', {}, false, NaN, Infinity, -Infinity, 1.5]) {
    const state = restore({ damageSchemaVersion: version, damageModelId: 'motorcycle-v1', damageRecords: [rawLegacy()] });
    assert.ok(state.readOnlyReason);
    assert.deepEqual(state.rawProvenance.damageSchemaVersion, version);
    assert.equal(state.records.length, 1);
    assert.deepEqual(state.records[0].sourceRecord, rawLegacy());
    assert.throws(() => prepare({ records: [], sourceBinding: state, targetBinding: state }));
    const roundtrip = restore(JSON.parse(JSON.stringify(buildDraft({ ownerId: 'owner-a' }, state))));
    assert.ok(roundtrip.readOnlyReason);
    assert.notEqual(roundtrip.damageSchemaVersion, 1);
    assert.throws(() => createFields(roundtrip, { vehicleType: 'MOTORCYCLE' }));
    assert.throws(() => guard(roundtrip, roundtrip, []));
    assert.deepEqual(roundtrip.records[0].sourceRecord, rawLegacy());
  }
});

test('missing/malformed schema2 models stay read-only; only explicit null is manual-only', () => {
  const inputs = [
    { damageSchemaVersion: 2 },
    { damageSchemaVersion: 2, damageModelId: undefined },
    { damageSchemaVersion: 2, damageModelId: '' },
    { damageSchemaVersion: 2, damageModelId: 42 },
    { damageSchemaVersion: 2, damageModelId: { future: 'model' } },
    { damageSchemaVersion: 2, damageModelId: 'future-model-v99' },
  ];
  for (const input of inputs) {
    const state = restore({ ...input, damageRecords: [] });
    assert.ok(state.readOnlyReason);
    assert.deepEqual(state.rawProvenance, input);
    assert.throws(() => guard(state, state, []));
    const restored = restore(JSON.parse(JSON.stringify(buildDraft({}, state))));
    assert.ok(restored.readOnlyReason);
    assert.throws(() => guard(restored, restored, []));
  }
  assert.equal(restore({ ...MANUAL, damageRecords: [] }).readOnlyReason, undefined);
});

test('raw provenance prevents a canonical-field overwrite from laundering older or unknown bindings', () => {
  for (const source of [
    { damageSchemaVersion: 1, damageModelId: null },
    { damageSchemaVersion: 8, damageModelId: 'future-model' },
    { damageSchemaVersion: 2, damageModelId: 'motorhome-v1' },
    { damageSchemaVersion: 2, damageModelId: { invalid: true } },
  ]) {
    const state = restore({ ...source, damageRecords: [] });
    const overwritten = { ...state, ...BIKE, readOnlyReason: undefined };
    assert.throws(() => guard(overwritten, BIKE, []));
    assert.deepEqual(state.rawProvenance, source);
  }
});

test('malformed record containers and unsupported rows are retained instead of becoming an empty save', () => {
  for (const malformed of [null, { future: ['raw record'] }, 'not-an-array']) {
    const state = restore({ ...LEGACY, damageRecords: malformed });
    assert.ok(state.readOnlyReason);
    assert.deepEqual(state.rawDamageRecords, malformed);
    assert.throws(() => prepare({ records: [], sourceBinding: state, targetBinding: LEGACY }));
    const saved = buildDraft({}, state);
    assert.deepEqual(saved.damageRawRecords, malformed);
    const restored = restore(JSON.parse(JSON.stringify(saved)));
    assert.deepEqual(restored.rawDamageRecords, malformed);
    assert.throws(() => guard(restored, LEGACY, []));
  }
  const rows = [null, { futureData: [1, 2] }, rawLegacy({ id: 'not-a-uuid' })];
  const state = restore({ ...LEGACY, damageRecords: rows });
  assert.equal(state.records.length, rows.length);
  assert.deepEqual(state.records.map(record => record.sourceRecord), rows);
  assert.ok(state.readOnlyReason);
  assert.throws(() => guard(state, LEGACY, []));
  let restored = state;
  for (let i = 0; i < 3; i++) {
    restored = restore(JSON.parse(JSON.stringify(buildDraft({}, restored))));
    assert.equal(restored.records.length, rows.length);
    assert.deepEqual(restored.records.map(record => record.sourceRecord), rows);
    assert.ok(restored.readOnlyReason);
    assert.throws(() => guard(restored, LEGACY, []));
  }
});

test('invalid exact coordinates remain available as raw evidence and cannot be silently omitted', () => {
  for (const coords of [
    null,
    { x: 50, y: 50, view: 'FRONT', surfacePoint: null },
    { x: 50, y: 50, view: 'FRONT', surfacePoint: { fx: .5, fy: .5, fz: 1.0000001 } },
    { x: 50, y: 50, view: 'FUTURE_VIEW' },
    { x: 50, y: 50, view: 'FRONT', referenceSchemaVersion: 4 },
  ]) {
    const raw = rawLegacy({ coords });
    const [record] = hydrate([raw]);
    assert.equal(editable(record), false);
    assert.deepEqual(record.sourceRecord, raw);
    assert.throws(() => serialize([record]));
    const state = restore({ ...LEGACY, damageRecords: [raw] });
    assert.equal(state.records.length, 1);
    assert.ok(state.readOnlyReason);
  }
});

test('malformed record editability metadata has a safe string reason and retains its raw value', () => {
  for (const malformed of [{ future: 'reason' }, null, 0, false, ['future']]) {
    const record = { ...freshRecord(), readOnlyReason: malformed };
    assert.equal(typeof recordIssue(record), 'string');
    assert.equal(editable(record), false);
    const state = restore({ ...BIKE, damageRecords: [record] });
    assert.equal(typeof state.readOnlyReason, 'string');
    assert.equal(typeof state.records[0].readOnlyReason, 'string');
    assert.deepEqual(state.records[0].rawReadOnlyReason, malformed);
    assert.throws(() => guard(state, BIKE, []));
    const restored = restore(JSON.parse(JSON.stringify(buildDraft({}, state))));
    assert.deepEqual(restored.records[0].rawReadOnlyReason, malformed);
    assert.equal(typeof restored.records[0].readOnlyReason, 'string');
  }
});

test('malformed draft editability metadata cannot silently grant write access', () => {
  for (const malformed of [{ future: 'reason' }, null, false, 0]) {
    const state = restore({ ...BIKE, damageRecords: [], damageReadOnlyReason: malformed });
    assert.equal(typeof state.readOnlyReason, 'string');
    assert.deepEqual(state.rawProvenance.unrecognisedReadOnlyReason, malformed);
    assert.throws(() => guard(state, BIKE, []));
    const restored = restore(JSON.parse(JSON.stringify(buildDraft({}, state))));
    assert.deepEqual(restored.rawProvenance.unrecognisedReadOnlyReason, malformed);
    assert.equal(typeof restored.readOnlyReason, 'string');
    assert.throws(() => guard(restored, BIKE, []));
  }
});

test('create/HPI fields carry classification and intent without server-owned binding fields', () => {
  assert.deepEqual(createFields(BIKE, { vehicleType: ' motorcycle ' }),
    { vehicleType: 'MOTORCYCLE', damageModelIntent: 'V2_FRESH' });
  assert.deepEqual(createFields(MOTORHOME, { vehicleType: ' car ', bodyType: ' motorhome ' }),
    { vehicleType: 'CAR', bodyType: 'MOTORHOME', damageModelIntent: 'V2_FRESH' });
  assert.deepEqual(createFields(LEGACY, { vehicleType: 'CAR', bodyType: 'CAMPERVAN' }),
    { vehicleType: 'CAR', bodyType: 'CAMPERVAN', damageModelIntent: 'LEGACY' });
  assert.throws(() => createFields(BIKE, { vehicleType: 'CAR', bodyType: 'SEDAN' }), /classification/);
  assert.throws(() => createFields(MANUAL, { vehicleType: 'CAR', bodyType: 'SEDAN' }), /classification/);
  assert.throws(() => createFields(MOTORHOME, { vehicleType: 'CAR' }), /body type/);
  assert.throws(() => createFields(MANUAL, { vehicleType: 'HGV' }), /body type/);
  assert.throws(() => createFields(LEGACY, { vehicleType: 'UNKNOWN' }), /classification/);
  assert.throws(() => createFields(LEGACY, { vehicleType: 'CAR', bodyType: 12 }), /body type/);
  assert.deepEqual(createFields(MANUAL, { vehicleType: 'CAR', bodyType: 'OTHER' }),
    { vehicleType: 'CAR', bodyType: 'OTHER', damageModelIntent: 'V2_FRESH' });
});

test('pre-create classification checks match every actual backend catalogue entry and alias', () => {
  const backend = load('backend/src/damage/damage-model-version.ts');
  assert.equal(backend.DAMAGE_MODEL_CATALOGUE.length, 20);
  for (const model of backend.DAMAGE_MODEL_CATALOGUE) {
    for (const bodyType of model.bodyTypes.length ? model.bodyTypes : [undefined]) {
      const binding = { damageSchemaVersion: 2, damageModelId: model.id };
      const fields = createFields(binding, { vehicleType: model.vehicleType, bodyType });
      assert.equal(backend.resolveDamageModelId(fields.vehicleType, fields.bodyType), model.id);
      assert.equal(fields.damageModelIntent, 'V2_FRESH');
      assert.equal('damageSchemaVersion' in fields, false);
      assert.equal('damageModelId' in fields, false);
    }
  }
});

test('a reused server draft stays authoritative instead of inheriting local fresh provenance', () => {
  const local = restore({ ...BIKE, damageRecords: [] });
  const reusedLegacy = restore({ ...LEGACY, damageRecords: [] });
  assert.throws(() => guard(local, reusedLegacy, []), /different saved vehicle model or schema/);
  assert.deepEqual(prepare({ records: reusedLegacy.records, sourceBinding: reusedLegacy, targetBinding: LEGACY }),
    { detections: [] });
  assert.equal(local.damageSchemaVersion, 2);
  assert.equal(reusedLegacy.damageSchemaVersion, 1);
});
