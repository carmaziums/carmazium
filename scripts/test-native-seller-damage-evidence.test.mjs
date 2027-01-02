import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const native = resolve(root, 'carmazium app/carmazium app/src');
const cache = new Map();
function load(file) {
  file = resolve(native, file);
  if (cache.has(file)) return cache.get(file);
  const loadedModule = { exports: {} };
  cache.set(file, loadedModule.exports);
  const code = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  new Function('require', 'module', 'exports', code)(name => {
    assert.ok(name.startsWith('.'), 'Native evidence must use only local pure helpers: ' + name);
    const base = resolve(dirname(file), name);
    for (const extension of ['.ts', '.tsx']) if (existsSync(base + extension)) return load(base + extension);
    throw Error('Missing local helper: ' + name);
  }, loadedModule, loadedModule.exports);
  return loadedModule.exports;
}
const evidence = load('lib/nativeDamageEvidence.ts');
const registry = load('lib/damageModelRegistry.ts');
const wrapper = load('lib/nativeDamageRecords.ts');
const ID = 'a04d9429-5244-490f-a360-e2955c663b89';
const SECOND_ID = 'ae18761f-0784-4ab6-9193-e75c059f96c6';
const BIKE = { damageSchemaVersion: 2, damageModelId: 'motorcycle-v1' };
const SEDAN = { damageSchemaVersion: 2, damageModelId: 'sedan-v1' };
const MANUAL = { damageSchemaVersion: 2, damageModelId: null };
const LEGACY = { damageSchemaVersion: 1, damageModelId: null };
function freeze(value) {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}
function wire(modelId = 'motorcycle-v1', patch = {}) {
  const panel = registry.getDamageModelById(modelId).panels[0];
  return {
    id: ID, part: panel.id, type: 'dEnT -   Original seller note  ', size: 'SMALL',
    imageUrl: 'https://images.example.invalid/original.jpg', customInspection: { untouched: ['a', 7, null] },
    coords: { x: 17, y: 29, view: panel.view, referenceSchemaVersion: 2, referenceModelId: modelId,
      surfacePoint: { ...panel.point, extraOriginalAxisMetadata: 'preserved' }, customAnchor: { keep: true } }, ...patch,
  };
}
function values(entry, patch = {}) {
  return { id: entry.id, zone: entry.zone, type: entry.type, description: entry.description,
    surfacePoint: entry.surfacePoint, imageUrl: entry.imageUrl, ...patch };
}
function saved(entries, binding = BIKE, target = binding) {
  return evidence.prepareNativeDamageSave(entries, binding, target);
}
const restore = value => evidence.restoreNativeDamageDraft(value);
const jsonRestore = value => restore(JSON.parse(JSON.stringify(evidence.nativeDamageDraftFields(value))));

test('existing adapter entry point re-exports the actual native evidence helpers', () => {
  for (const name of ['damageRecordToEntry', 'damageEntryToRecord', 'editNativeDamageEntry', 'prepareNativeDamageSave']) {
    assert.strictEqual(wrapper[name], evidence[name]);
  }
});

test('valid UUID legacy and v2 records survive no-op editing byte-for-field, including whitespace and extensions', () => {
  const historic = { ...wire(), part: 'front-bumper', coords: { x: 17, y: 29, view: 'FRONT',
    surfacePoint: { fx: 0.3, fy: 0.4, fz: 0.95, unknown: 'old detail' }, customAnchor: { keep: true } } };
  for (const [raw, binding] of [[historic, LEGACY], [wire(), BIKE]]) {
    freeze(raw);
    const entry = evidence.damageRecordToEntry(raw, 'SEDAN');
    assert.equal(evidence.getNativeDamageEntryIssue(entry), null);
    const edited = evidence.editNativeDamageEntry(entry, values(entry), { ...binding, bodyType: 'SEDAN' });
    assert.deepEqual(saved([edited], binding).detections, [raw]);
    assert.deepEqual(evidence.damageEntryToRecord(edited), raw);
    assert.equal(edited.description, '  Original seller note  ');
    assert.deepEqual(raw, binding === LEGACY ? historic : wire());
  }
});

test('description/photo-only edits retain exact coordinates, source identity, unknown fields and untouched raw type', () => {
  const raw = freeze(wire());
  const entry = evidence.damageRecordToEntry(raw);
  const description = evidence.editNativeDamageEntry(entry, values(entry, { description: 'Reviewed note' }), BIKE);
  const output = saved([description]).detections[0];
  assert.equal(output.type, 'dEnT - Reviewed note');
  assert.deepEqual(output.coords, raw.coords);
  assert.deepEqual(output.customInspection, raw.customInspection);
  assert.equal(output.id, raw.id); assert.equal(output.imageUrl, raw.imageUrl);
  const photo = evidence.editNativeDamageEntry(entry, values(entry, { imageUrl: 'https://images.example.invalid/replacement.jpg' }), BIKE);
  assert.deepEqual(saved([photo]).detections[0], { ...raw, imageUrl: 'https://images.example.invalid/replacement.jpg' });
});

test('an ordinary area change clears the retained old point and uses the target manual view', () => {
  const binding = { damageSchemaVersion: 2, damageModelId: 'motorhome-v1' };
  const entry = evidence.damageRecordToEntry(freeze(wire(binding.damageModelId)));
  const edited = evidence.editNativeDamageEntry(entry, values(entry, { zone: 'Living area / interior' }), binding);
  const output = saved([edited], binding).detections[0];
  assert.equal(output.part, 'living-area-interior'); assert.equal(output.coords.view, 'INTERIOR');
  assert.equal(output.coords.surfacePoint, undefined); assert.equal(edited.surfacePoint, undefined);
  assert.deepEqual(output.coords.customAnchor, { keep: true });
  assert.equal(entry.surfacePoint !== undefined, true, 'Original entry is immutable');
});

test('an intentional fresh v2 tap retains its exact point when an existing entry moves to another panel', () => {
  const entry = evidence.damageRecordToEntry(freeze(wire()));
  const panel = registry.getDamageModelById('motorcycle-v1').panels[1];
  const tap = freeze({ zoneId: panel.id, point: { ...panel.point }, view: panel.view,
    referenceSchemaVersion: 2, referenceModelId: 'motorcycle-v1' });
  const edited = evidence.editNativeDamageEntry(entry, values(entry, {
    zone: panel.id, surfacePoint: tap.point, freshReferenceTap: tap,
  }), BIKE);
  const output = saved([edited]).detections[0];
  assert.equal(output.part, panel.id); assert.equal(output.coords.view, panel.view);
  for (const axis of ['fx', 'fy', 'fz']) assert.equal(output.coords.surfacePoint[axis], tap.point[axis]);
  assert.equal(output.coords.referenceModelId, 'motorcycle-v1');
  assert.equal(output.coords.referenceSchemaVersion, 2);
  assert.deepEqual(output.customInspection, wire().customInspection);
});

test('fresh taps reject wrong model/schema/panel/view, conflicting or invalid coordinates, and manual-only targets', () => {
  const entry = evidence.damageRecordToEntry(wire());
  const panel = registry.getDamageModelById('motorcycle-v1').panels[1];
  const tap = { zoneId: panel.id, point: { ...panel.point }, view: panel.view,
    referenceSchemaVersion: 2, referenceModelId: 'motorcycle-v1' };
  for (const patch of [{ referenceModelId: 'sedan-v1' }, { referenceSchemaVersion: 1 }, { zoneId: 'other-area' },
    { view: 'INTERIOR' }, { point: { ...tap.point, fx: NaN } }, { point: { ...tap.point, fx: 1.0000001 } }]) {
    assert.throws(() => evidence.editNativeDamageEntry(entry, values(entry, { zone: panel.id, surfacePoint: undefined,
      freshReferenceTap: { ...tap, ...patch } }), BIKE), /surface selection/);
  }
  assert.throws(() => evidence.editNativeDamageEntry(entry, values(entry, { zone: panel.id,
    surfacePoint: { ...tap.point, fx: tap.point.fx === 0 ? 1 : 0 }, freshReferenceTap: tap }), BIKE), /surface selection/);
  assert.throws(() => evidence.editNativeDamageEntry(null, { id: ID, zone: panel.id, type: 'DENT', description: '', freshReferenceTap: tap }, MANUAL), /surface selection/);
});

test('all additional manual areas use their stable IDs, readable labels and views without invented exact points', () => {
  for (const modelId of ['sedan-v1', 'motorcycle-v1', 'campervan-v1', 'motorhome-v1', 'caravan-v1', 'hgv-box-v1']) {
    const binding = { damageSchemaVersion: 2, damageModelId: modelId };
    for (const area of registry.additionalManualDamageAreas(modelId)) {
      assert.equal(evidence.nativeDamageZoneLabel(area.id, modelId), area.label);
      const entry = evidence.editNativeDamageEntry(null, { id: ID, zone: area.label, type: 'OTHER', description: 'Saved manual detail' }, binding);
      const output = saved([entry], binding).detections[0];
      assert.equal(output.part, area.id); assert.equal(output.coords.view, area.view);
      assert.equal(output.coords.surfacePoint, undefined);
    }
  }
  assert.equal(evidence.nativeDamageZoneLabel('living-area-interior', 'caravan-v1'), 'Living area / interior');
});

test('old native local entry extensions and exact original values survive restore, JSON and save without nesting', () => {
  const old = freeze({ id: ID, zone: 'Front Bumper', type: 'DENT', description: '  Local draft note  ',
    originalType: 'dEnT -   Local draft note  ', referenceBodyType: 'SEDAN', size: 'SMALL',
    imageUrl: 'https://images.example.invalid/old.jpg', surfacePoint: { fx: 0.31, fy: 0.45, fz: 0.91 },
    coords: { x: 17, y: 29, view: 'FRONT', unknownLocation: ['preserve', 2] },
    unknownLocalExtension: { nested: ['original', { extra: true }] } });
  const restored = restore({ damageRecords: [old] });
  assert.equal(restored.damageSchemaVersion, 1); assert.equal(restored.readOnlyReason, undefined);
  assert.deepEqual(restored.records[0].unknownLocalExtension, old.unknownLocalExtension);
  assert.deepEqual(restored.records[0].evidence.nativeOriginalEntry, old);
  const roundTrip = jsonRestore(jsonRestore(restored));
  assert.deepEqual(roundTrip.records[0].evidence.nativeOriginalEntry, old);
  assert.deepEqual(roundTrip.records[0].unknownLocalExtension, old.unknownLocalExtension);
  assert.equal(roundTrip.records[0].description, old.description);
  const output = saved(roundTrip.records, roundTrip).detections[0];
  assert.equal(output.type, old.originalType); assert.deepEqual(output.unknownLocalExtension, old.unknownLocalExtension);
  assert.deepEqual(output.coords.unknownLocation, old.coords.unknownLocation);
  assert.deepEqual(output.coords.surfacePoint, old.surfacePoint);
});

test('legacy draft text without original wire metadata retains its untrimmed editor text across JSON', () => {
  const old = { id: ID, zone: 'Front Bumper', type: 'SCRATCH', description: '  local text  ', size: 'SMALL' };
  const restored = jsonRestore(restore({ damageRecords: [old] }));
  assert.equal(restored.records[0].description, old.description);
  assert.deepEqual(restored.records[0].evidence.nativeOriginalEntry, old);
});

test('malformed and case-insensitively duplicate IDs remain read-only with every source row retained', () => {
  for (const id of [null, 5, '', 'not-a-uuid']) {
    const raw = { ...wire(), id };
    const state = restore({ ...BIKE, damageRecords: [raw] });
    assert.ok(state.readOnlyReason); assert.deepEqual(state.records[0].evidence.sourceRecord, raw);
    assert.throws(() => saved(state.records, state));
  }
  const rows = [wire(), wire('motorcycle-v1', { id: ID.toUpperCase() })];
  const duplicate = jsonRestore(restore({ ...BIKE, damageRecords: rows }));
  assert.match(duplicate.readOnlyReason, /duplicate/i); assert.equal(duplicate.records.length, 2);
  assert.deepEqual(duplicate.records.map(entry => entry.evidence.sourceRecord), rows);
  assert.throws(() => saved(duplicate.records, duplicate), /duplicate/i);
});

test('unknown/malformed coordinate schemas, models, points and native evidence are retained and cannot be saved', () => {
  for (const coords of [{ ...wire().coords, referenceSchemaVersion: 41 }, { ...wire().coords, referenceModelId: 'future-v1' },
    { ...wire().coords, surfacePoint: null }, { ...wire().coords, surfacePoint: { fx: 2, fy: 0.4, fz: 0.5 } }]) {
    const raw = { ...wire(), coords }; const state = jsonRestore(restore({ ...BIKE, damageRecords: [raw] }));
    assert.ok(state.readOnlyReason); assert.deepEqual(state.records[0].evidence.sourceRecord, raw);
    assert.throws(() => saved(state.records, state));
  }
  const badNative = { id: ID, zone: 'Front Bumper', type: 'DENT', description: 'Keep this', evidence: null };
  const state = jsonRestore(restore({ damageRecords: [badNative] }));
  assert.ok(state.readOnlyReason); assert.deepEqual(state.records[0].evidence.nativeOriginalEntry, badNative);
  assert.throws(() => saved(state.records, state));
});

test('malformed native editability metadata is retained as data and blocks writes', () => {
  for (const readOnlyReason of [{ reason: 'future format' }, false, 23]) {
    const old = { id: ID, zone: 'Front Bumper', type: 'DENT', description: 'Saved', readOnlyReason };
    const restored = jsonRestore(restore({ damageRecords: [old] }));
    assert.equal(typeof restored.readOnlyReason, 'string');
    assert.deepEqual(restored.records[0].evidence.rawReadOnlyReason, readOnlyReason);
    assert.throws(() => saved(restored.records, restored));
  }
});

test('saved binding and raw provenance mismatches stop replacement, including empty reports', () => {
  for (const [source, target] of [[BIKE, SEDAN], [BIKE, LEGACY], [LEGACY, BIKE], [BIKE, MANUAL]]) {
    assert.throws(() => saved([], source, target), /different/i);
  }
  const state = restore({ ...BIKE, damageRawProvenance: { ...SEDAN }, damageRecords: [] });
  assert.throws(() => saved([], state, BIKE), /identity|reference|model|provenance/i);
  const entry = evidence.damageRecordToEntry(wire());
  assert.throws(() => saved([entry], SEDAN), /different reference model/i);
  assert.throws(() => saved([entry], LEGACY), /legacy/i);
  assert.throws(() => saved([{ ...entry, id: SECOND_ID }]), /ID cannot be changed/i);
});

test('empty schema2 asset/manual saves keep an explicit envelope; missing model is never repaired to manual', () => {
  assert.deepEqual(saved([], BIKE), { detections: [], schemaVersion: 2, modelId: 'motorcycle-v1' });
  assert.deepEqual(saved([], MANUAL), { detections: [], schemaVersion: 2, modelId: null });
  assert.deepEqual(saved([], LEGACY), { detections: [] });
  const missing = restore({ damageSchemaVersion: 2, damageRecords: [] });
  assert.ok(missing.readOnlyReason); assert.throws(() => saved([], missing, MANUAL));
  assert.throws(() => saved([], { damageSchemaVersion: 2 }, MANUAL));
});

test('malformed containers and unknown report schemas remain unsupported after JSON restoration', () => {
  for (const damageRecords of [null, {}, 'future container']) {
    const state = jsonRestore(restore({ ...BIKE, damageRecords }));
    assert.deepEqual(state.rawDamageRecords, damageRecords); assert.ok(state.readOnlyReason);
    assert.throws(() => saved(state.records, state));
  }
  for (const damageSchemaVersion of [50, NaN, Infinity, -Infinity, 2.5]) {
    const state = jsonRestore(restore({ damageSchemaVersion, damageModelId: 'motorcycle-v1', damageRecords: [] }));
    assert.equal(state.damageSchemaVersion, Number.isInteger(damageSchemaVersion) ? damageSchemaVersion : 0);
    assert.throws(() => saved([], state));
  }
});

test('create classification must match the selected stable asset or explicit manual state', () => {
  const cases = [
    ['CAR', 'SEDAN', 'sedan-v1'], ['CAR', 'HATCHBACK', 'hatchback-v1'], ['CAR', 'SUV', 'suv-v1'],
    ['CAR', 'ESTATE', 'estate-v1'], ['CAR', 'COUPE', 'coupe-v1'], ['CAR', 'CONVERTIBLE', 'convertible-v1'],
    ['CAR', 'MPV', 'mpv-v1'], ['CAR', 'VAN', 'van-v1'], ['CAR', 'PICKUP_TRUCK', 'pickup-v1'],
    ['MOTORCYCLE', 'MOTORCYCLE', 'motorcycle-v1'], ['CAR', 'CAMPERVAN', 'campervan-v1'],
    ['CAR', 'MOTORHOME', 'motorhome-v1'], ['CAR', 'CARAVAN', 'caravan-v1'],
    ['HGV', 'HGV_TRACTOR_UNIT', 'hgv-tractor-v1'], ['HGV', 'HGV_BOX', 'hgv-box-v1'],
    ['HGV', 'HGV_CURTAIN_SIDER', 'hgv-curtain-v1'], ['HGV', 'HGV_FLATBED', 'hgv-flatbed-v1'],
    ['HGV', 'HGV_TIPPER', 'hgv-tipper-v1'], ['HGV', 'HGV_TANKER', 'hgv-tanker-v1'], ['HGV', 'HGV_CAR_TRANSPORTER', 'hgv-transporter-v1'],
    ['CAR', 'OTHER', null],
  ];
  for (const [vehicleType, bodyType, damageModelId] of cases) {
    const state = restore({ damageSchemaVersion: 2, damageModelId, damageRecords: [] });
    assert.deepEqual(evidence.getNativeDamageCreateFields(state, { vehicleType, bodyType }), {
      vehicleType, bodyType, damageModelIntent: 'V2_FRESH',
    });
    const wrong = damageModelId === 'sedan-v1' ? BIKE : SEDAN;
    assert.throws(() => evidence.getNativeDamageCreateFields({ ...state, ...wrong, rawProvenance: wrong }, { vehicleType, bodyType }), /classification/i);
  }
  assert.throws(() => evidence.getNativeDamageCreateFields(restore({ ...SEDAN, damageRecords: [] }), { vehicleType: 'CAR' }), /body type/i);
  assert.equal(evidence.getNativeDamageCreateFields(restore({ damageRecords: [] }), { vehicleType: 'CAR', bodyType: 'SEDAN' }).damageModelIntent, 'LEGACY');
});
