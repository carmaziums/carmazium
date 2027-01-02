import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = fileURLToPath(new URL('..', import.meta.url));
const cache = new Map();
function load(path) {
  const absolute = resolve(root, path);
  if (cache.has(absolute)) return cache.get(absolute);
  const module = { exports: {} }; cache.set(absolute, module.exports);
  const code = ts.transpileModule(readFileSync(absolute, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  new Function('require', 'module', 'exports', code)(name => {
    if (name.startsWith('.')) return load(resolve(dirname(absolute), name + '.ts'));
    throw Error('Unexpected dependency: ' + name);
  }, module, module.exports);
  return module.exports;
}

const { presentBuyerDamage: present } = load('src/lib/buyerDamagePresentation.ts');
const { buildBuyerDamagePins } = load('src/lib/damageMarkers.ts');
const { getDamageModelById } = load('src/lib/damageModelRegistry.ts');
const { DAMAGE_MODEL_IDS } = load('src/lib/damageModelContract.ts');
const BIKE = { damageSchemaVersion: 2, damageModelId: 'motorcycle-v1' };
const MOTORHOME = { damageSchemaVersion: 2, damageModelId: 'motorhome-v1' };
const MANUAL = { damageSchemaVersion: 2, damageModelId: null };
const ID_A = '7a12a8f0-a032-4ee2-978b-3d6c53a6ea74';
const ID_B = '0192aed7-2634-7dc3-87af-a0f5b0afe981';
const PHOTO = 'https://images.example.invalid/damage.jpg?preserved=1';
const tank = getDamageModelById('motorcycle-v1').panels.find(panel => panel.id === 'tank');

function freeze(value) {
  if (value && typeof value === 'object') {
    for (const item of Object.values(value)) freeze(item);
    Object.freeze(value);
  }
  return value;
}

function exact(overrides = {}) {
  return { id: ID_A, part: 'tank', type: 'SCRATCH - Left side', size: 'MODERATE', imageUrl: PHOTO,
    coords: { x: 45, y: 50, view: tank.view, surfacePoint: { ...tank.point },
      referenceSchemaVersion: 2, referenceModelId: 'motorcycle-v1', extra: { kept: true } }, ...overrides };
}
function legacy(overrides = {}) {
  return { id: ID_A, part: 'front-left-door', type: 'Historic paint mark', size: 'SMALL', imageUrl: PHOTO,
    coords: { x: 10, y: 20, view: 'SIDE', referenceBodyType: 'SEDAN', surfacePoint: { fx: .07, fy: .5, fz: .58 } }, ...overrides };
}
function snapshot(records, binding = BIKE, extra = {}) {
  return { ...binding, bodyType: 'MOTORCYCLE', exteriorGrade: 1, damageRecords: records, ...extra };
}
function parsed(records, binding = BIKE) { return { ...binding, records }; }

test('a successful compatible embedded empty report is distinct from unavailable data', () => {
  for (const damageSchemaVersion of [undefined, null, 1]) {
    const result = present({ source: 'listing', snapshot: { damageSchemaVersion, damageRecords: [], bodyType: 'SEDAN' } });
    assert.equal(result.availability, 'ready');
    assert.equal(result.canSayNoDamage, true);
    assert.equal(result.grade, null);
    assert.equal(result.canGrade, false);
    assert.equal(result.viewerProvenance.damageSchemaVersion, 1);
  }
  const result = present({ source: 'listing', snapshot: snapshot([]) });
  assert.equal(result.availability, 'ready');
  assert.equal(result.canSayNoDamage, true);
  assert.equal(result.grade, 1);
  assert.deepEqual(result.pins, []);
});

test('missing, null and malformed record containers never mean no damage or grade1', () => {
  const missing = present({ source: 'listing', snapshot: { ...BIKE, exteriorGrade: 1 } });
  assert.equal(missing.availability, 'unavailable');
  for (const records of [undefined, null, {}, 'not a record array', 3]) {
    const result = present({ source: 'listing', snapshot: snapshot(records) });
    assert.notEqual(result.availability, 'ready');
    assert.equal(result.canSayNoDamage, false);
    assert.equal(result.canGrade, false);
    assert.equal(result.grade, null);
    assert.equal(result.canRenderModel, false);
    assert.deepEqual(result.rawRecordValue, records);
  }
});

test('whole parsed and wire envelopes both require matching saved identity', () => {
  for (const value of [parsed([exact()]), { success: true, ...BIKE, data: [exact()] }]) {
    const result = present({ source: 'listing', snapshot: { ...BIKE, exteriorGrade: 1 }, report: { status: 'success', value } });
    assert.equal(result.availability, 'ready');
    assert.equal(result.recordSource, 'report');
    assert.equal(result.pins.length, 1);
    assert.equal(result.canGrade, true);
    assert.strictEqual(result.rawReport, value);
  }
});

test('same-model exact coordinates and IDs are kept verbatim and use the actual marker helper', () => {
  const raw = freeze(exact());
  const source = freeze(snapshot([raw]));
  const result = present({ source: 'listing', snapshot: source });
  assert.deepEqual(result.pins, buildBuyerDamagePins([raw], { ...BIKE, bodyType: 'MOTORCYCLE' }));
  assert.deepEqual(result.pins[0].point, raw.coords.surfacePoint);
  assert.equal(result.pins[0].id, ID_A);
  assert.equal(result.pins[0].approximate, false);
  assert.equal(result.pins[0].referenceModelId, 'motorcycle-v1');
  assert.equal(result.records[0].part, tank.label);
  assert.equal(result.records[0].rawPart, 'tank');
  assert.equal(result.records[0].type, 'SCRATCH');
  assert.equal(result.records[0].description, 'Left side');
  assert.equal(result.records[0].size, 'MODERATE');
  assert.equal(result.records[0].view, tank.view);
  assert.strictEqual(result.records[0].raw, raw);
  assert.strictEqual(result.rawRecords, source.damageRecords);
});

test('all20 original models are selected by saved ID, never inferred from body classification', () => {
  for (const modelId of DAMAGE_MODEL_IDS) {
    const result = present({ source: 'listing', snapshot: snapshot([], { damageSchemaVersion: 2, damageModelId: modelId },
      { bodyType: 'SEDAN', vehicleType: 'CAR' }) });
    assert.equal(result.availability, 'ready');
    assert.equal(result.canRenderModel, true);
    assert.equal(result.viewerProvenance.damageModelId, modelId);
  }
  const legacyBike = present({ source: 'listing', snapshot: { vehicleType: 'MOTORCYCLE', bodyType: 'SEDAN', damageRecords: [legacy()] } });
  assert.equal(legacyBike.viewerProvenance.damageSchemaVersion, 1);
  assert.equal(legacyBike.viewerProvenance.damageModelId, null);
  assert.deepEqual(legacyBike.pins, buildBuyerDamagePins([legacy()], 'SEDAN'));
});

test('manual named panels use explicitly approximate model anchors and custom areas remain text-only', () => {
  const manual = exact({ coords: { view: tank.view } });
  const interior = exact({ id: ID_B, part: 'Custom living area', coords: { view: 'INTERIOR' } });
  const result = present({ source: 'listing', snapshot: snapshot([manual, interior], BIKE, { exteriorGrade: 2 }) });
  assert.equal(result.availability, 'ready');
  assert.equal(result.records.length, 2);
  assert.equal(result.pins.length, 1);
  assert.equal(result.pins[0].approximate, true);
  assert.deepEqual(result.pins[0].point, tank.point);
  assert.equal(result.records[1].view, 'INTERIOR');
});

test('incompatible or malformed exact points never become approximate replacement coordinates', () => {
  const badCoords = [
    { ...exact().coords, referenceModelId: 'motorhome-v1' },
    { ...exact().coords, referenceSchemaVersion: 1 },
    { ...exact().coords, referenceModelId: undefined },
    { ...exact().coords, referenceSchemaVersion: undefined },
    { ...exact().coords, surfacePoint: null },
    { ...exact().coords, surfacePoint: { fx: 1.0000001, fy: .3, fz: .4 } },
    { ...exact().coords, surfacePoint: { fx: .1, fy: NaN, fz: .4 } },
  ];
  for (const coords of badCoords) {
    const raw = exact({ coords });
    const result = present({ source: 'listing', snapshot: snapshot([raw]) });
    assert.equal(result.availability, 'partial');
    assert.equal(result.pins.length, 0);
    assert.equal(result.grade, null);
    assert.equal(result.canSayNoDamage, false);
    assert.equal(result.records[0].imageUrl, PHOTO);
    assert.strictEqual(result.records[0].raw, raw);
  }
  const result = present({ source: 'listing', snapshot: { bodyType: 'SEDAN', damageRecords: [legacy({ coords: { view: 'SIDE', surfacePoint: null } })] } });
  assert.equal(result.pins.length, 0);
  assert.equal(result.availability, 'partial');
});

test('legacy schema cannot accept a version2 point and v2 cannot inherit an unbound legacy point', () => {
  const legacyResult = present({ source: 'listing', snapshot: { bodyType: 'SEDAN', damageRecords: [exact({ part: 'front-left-door' })] } });
  assert.equal(legacyResult.availability, 'partial');
  assert.equal(legacyResult.pins.length, 0);
  const v2Result = present({ source: 'listing', snapshot: snapshot([legacy()], { damageSchemaVersion: 2, damageModelId: 'sedan-v1' }) });
  assert.equal(v2Result.availability, 'partial');
  assert.equal(v2Result.pins.length, 0);
  assert.deepEqual(v2Result.photoUrls, [PHOTO]);
});

test('explicit schema2 null is manual-only, with no fallback shape or exact pin', () => {
  const empty = present({ source: 'listing', snapshot: snapshot([], MANUAL, { bodyType: 'OTHER' }) });
  assert.equal(empty.availability, 'ready');
  assert.equal(empty.canSayNoDamage, true);
  assert.equal(empty.canRenderModel, false);
  assert.deepEqual(empty.pins, []);
  const manual = present({ source: 'listing', snapshot: snapshot([legacy({ coords: { view: 'INTERIOR' } })], MANUAL) });
  assert.equal(manual.availability, 'ready');
  assert.equal(manual.records.length, 1);
  assert.equal(manual.canRenderModel, false);
  const invalid = present({ source: 'listing', snapshot: snapshot([exact({ coords: { ...exact().coords, referenceModelId: null } })], MANUAL) });
  assert.equal(invalid.availability, 'partial');
  assert.equal(invalid.pins.length, 0);
});

test('unsupported schema/model identity retains readable text/photos without geometry, clean claims or grade', () => {
  for (const binding of [
    { damageSchemaVersion: 2 }, { damageSchemaVersion: 2, damageModelId: '' },
    { damageSchemaVersion: 2, damageModelId: 4 }, { damageSchemaVersion: 2, damageModelId: { future: true } },
    { damageSchemaVersion: 2, damageModelId: 'future-model-v99' },
    { damageSchemaVersion: 99, damageModelId: 'motorcycle-v1' },
    { damageSchemaVersion: '2', damageModelId: 'motorcycle-v1' },
    { damageSchemaVersion: NaN, damageModelId: 'motorcycle-v1' },
  ]) {
    const raw = exact({ type: 'UNRECOGNIZED_FINISH', description: 'Readable original description' });
    const result = present({ source: 'listing', snapshot: snapshot([raw], binding) });
    assert.equal(result.availability, 'unsupported');
    assert.equal(result.canRenderModel, false);
    assert.equal(result.canSayNoDamage, false);
    assert.equal(result.grade, null);
    assert.equal(result.canGrade, false);
    assert.equal(result.pins.length, 0);
    assert.equal(result.records[0].type, 'UNRECOGNIZED_FINISH');
    assert.equal(result.records[0].description, 'Readable original description');
    assert.deepEqual(result.photoUrls, [PHOTO]);
    assert.strictEqual(result.records[0].raw, raw);
  }
});

test('dedicated report identity mismatch retains its text/photos and suppresses all projection and grade', () => {
  for (const [source, binding] of [[BIKE, MOTORHOME], [BIKE, MANUAL], [BIKE, {}], [{}, BIKE]]) {
    const raw = exact();
    const result = present({ source: 'listing', snapshot: { ...source, exteriorGrade: 1 },
      report: { status: 'success', value: parsed([raw], binding) } });
    assert.equal(result.availability, 'mismatch');
    assert.equal(result.pins.length, 0);
    assert.equal(result.canRenderModel, false);
    assert.equal(result.grade, null);
    assert.equal(result.canSayNoDamage, false);
    assert.equal(result.records[0].imageUrl, PHOTO);
    assert.strictEqual(result.records[0].raw, raw);
  }
});

test('unusable empty/malformed reports cannot erase nonempty embedded text and photos', () => {
  const raw = freeze(exact());
  const source = freeze(snapshot([raw]));
  for (const value of [parsed([], MOTORHOME), parsed([], { damageSchemaVersion: 2 }),
    { success: false, ...BIKE, data: [] }, { success: true, ...BIKE, data: null }, null]) {
    const result = present({ source: 'listing', snapshot: source, report: { status: 'success', value } });
    assert.notEqual(result.availability, 'ready');
    assert.equal(result.recordSource, 'snapshot');
    assert.strictEqual(result.records[0].raw, raw);
    assert.deepEqual(result.photoUrls, [PHOTO]);
    assert.equal(result.pins.length, 0);
    assert.equal(result.canRenderModel, false);
    assert.equal(result.canGrade, false);
    assert.equal(result.canSayNoDamage, false);
    assert.strictEqual(result.rawReport, value);
  }
});

test('loading/error refresh retains only compatible last-known pins and suppresses current grade/clean claims', () => {
  for (const status of ['loading', 'error']) {
    for (const rows of [[], [exact()]]) {
      const result = present({ source: 'listing', snapshot: { ...BIKE, exteriorGrade: 1 },
        report: { status, stale: true, value: parsed(rows) } });
      assert.equal(result.availability, 'partial');
      assert.equal(result.stale, true);
      assert.equal(result.records.length, rows.length);
      assert.equal(result.pins.length, rows.length);
      assert.equal(result.grade, null);
      assert.equal(result.canGrade, false);
      assert.equal(result.canSayNoDamage, false);
      assert.match(result.reason, /Previously loaded/);
    }
    const mismatch = present({ source: 'listing', snapshot: { ...MOTORHOME, exteriorGrade: 1 },
      report: { status, stale: true, value: parsed([exact()]) } });
    assert.equal(mismatch.availability, 'mismatch');
    assert.equal(mismatch.pins.length, 0);
  }
});

test('initial loading/error and explicitly stale success never acquire clean or grade inference', () => {
  for (const status of ['loading', 'error']) {
    const result = present({ source: 'listing', snapshot: { ...BIKE, exteriorGrade: 1 }, report: { status } });
    assert.equal(result.availability, status === 'loading' ? 'loading' : 'unavailable');
    assert.equal(result.grade, null);
    assert.equal(result.canSayNoDamage, false);
    assert.equal(result.canRenderModel, false);
  }
  const stale = present({ source: 'listing', snapshot: { ...BIKE, exteriorGrade: 1 },
    report: { status: 'success', stale: true, value: parsed([]) } });
  assert.equal(stale.availability, 'partial');
  assert.equal(stale.grade, null);
  assert.equal(stale.canSayNoDamage, false);
});

test('only valid stored grades are exposed; missing values never become automatically excellent', () => {
  for (const exteriorGrade of [undefined, null, 0, 6, -1, '1', NaN, Infinity, 1.5, {}]) {
    const result = present({ source: 'listing', snapshot: snapshot([], BIKE, { exteriorGrade }) });
    assert.equal(result.grade, null);
    assert.equal(result.canGrade, false);
    assert.equal(result.canSayNoDamage, true);
  }
  for (const exteriorGrade of [1, 2, 3, 4, 5]) {
    const result = present({ source: 'listing', snapshot: snapshot([exact()], BIKE, { exteriorGrade }) });
    assert.equal(result.grade, exteriorGrade);
    assert.equal(result.canGrade, true);
  }
});

test('legacy mapping stays unchanged and legacy leisure cannot fall through to a generic car', () => {
  for (const bodyType of ['SEDAN', 'HATCHBACK', 'SUV']) {
    const source = { bodyType, damageRecords: [legacy()] };
    const result = present({ source: 'listing', snapshot: source });
    assert.deepEqual(result.pins, buildBuyerDamagePins(source.damageRecords, bodyType));
    assert.equal(result.canRenderModel, true);
  }
  for (const bodyType of ['CARAVAN', 'CAMPERVAN', 'MOTORHOME']) {
    for (const damageSchemaVersion of [undefined, null, 1]) {
      const result = present({ source: 'listing', snapshot: { damageSchemaVersion, bodyType, damageRecords: [legacy()] } });
      assert.equal(result.canRenderModel, false);
      assert.equal(result.pins.length, 0);
      assert.equal(result.records.length, 1);
      assert.deepEqual(result.photoUrls, [PHOTO]);
    }
    const modelId = { CARAVAN: 'caravan-v1', CAMPERVAN: 'campervan-v1', MOTORHOME: 'motorhome-v1' }[bodyType];
    assert.equal(present({ source: 'listing', snapshot: snapshot([], { damageSchemaVersion: 2, damageModelId: modelId }, { bodyType }) }).canRenderModel, true);
  }
});

test('malformed rows retain safe readable fields and originals without inventing pins or IDs', () => {
  const malformed = freeze({ id: ID_A, part: { unknown: true }, type: { future: 'kind' }, description: '<em>Readable text</em>',
    size: 3, coords: { view: { future: 'VIEW' } }, imageUrl: PHOTO });
  const rows = freeze([malformed, null, 'Legacy raw text remains readable', { part: 'fuel-tank', type: 'SCRATCH', imageUrl: PHOTO }]);
  const result = present({ source: 'listing', snapshot: snapshot(rows) });
  assert.equal(result.availability, 'partial');
  assert.equal(result.records.length, rows.length);
  assert.equal(result.pins.length, 0);
  assert.equal(result.grade, null);
  assert.equal(result.records[0].description, '<em>Readable text</em>');
  assert.equal(result.records[2].description, 'Legacy raw text remains readable');
  assert.equal(result.records[3].id, null);
  for (const row of result.records) {
    for (const key of ['key', 'part', 'type', 'description', 'size']) assert.equal(typeof row[key], 'string');
    assert.ok(row.issue === null || typeof row.issue === 'string');
    assert.ok(row.view === null || typeof row.view === 'string');
  }
  assert.strictEqual(result.records[0].raw, malformed);
});

test('duplicate UUID IDs differing only by case remain display-only and later valid pin numbering is stable', () => {
  const rows = [exact(), exact({ id: ID_A.toUpperCase() }), exact({ id: ID_B })];
  const result = present({ source: 'listing', snapshot: snapshot(rows) });
  assert.equal(result.availability, 'partial');
  assert.equal(result.records[0].id, null);
  assert.equal(result.records[1].id, null);
  assert.equal(result.records[0].raw.id, ID_A);
  assert.equal(result.records[1].raw.id, ID_A.toUpperCase());
  assert.equal(new Set(result.records.map(row => row.key)).size, 3);
  assert.equal(result.pins.length, 1);
  assert.equal(result.pins[0].id, ID_B);
  assert.equal(result.pins[0].number, 3);
  assert.equal(result.canGrade, false);
});

test('only safe absolute HTTP(S) photo URLs enter public image/lightbox lists', () => {
  for (const imageUrl of ['javascript:alert(1)', 'data:image/svg+xml,<svg/>', 'blob:expired', 'file:///tmp/private',
    '//images.example.invalid/image.jpg', 'https://user:secret@example.invalid/image.jpg', {}, false]) {
    const result = present({ source: 'listing', snapshot: snapshot([exact({ imageUrl })]) });
    assert.equal(result.records[0].imageUrl, null);
    assert.deepEqual(result.photoUrls, []);
    assert.deepEqual(result.records[0].raw.imageUrl, imageUrl);
  }
  for (const imageUrl of [PHOTO, 'http://archive.example.invalid/original.jpg']) {
    const result = present({ source: 'listing', snapshot: snapshot([exact({ imageUrl })]) });
    assert.equal(result.records[0].imageUrl, imageUrl);
    assert.deepEqual(result.photoUrls, [imageUrl]);
  }
});

test('purchase snapshots and supplied CURRENT_LISTING records use their own evidence and ignore external reports', () => {
  for (const source of ['PURCHASE_SNAPSHOT', 'CURRENT_LISTING']) {
    const captured = freeze({ ...BIKE, source, bodyType: 'MOTORCYCLE', exteriorGrade: 1, damage: [exact()],
      damageRecords: [], listing: { ...MOTORHOME, damageRecords: [] } });
    const result = present({ source: 'purchase', snapshot: captured,
      report: { status: 'success', value: parsed([], MOTORHOME) } });
    assert.equal(result.availability, 'ready');
    assert.equal(result.snapshotSource, source);
    assert.equal(result.recordSource, 'snapshot');
    assert.equal(result.viewerProvenance.damageModelId, 'motorcycle-v1');
    assert.equal(result.records.length, 1);
    assert.equal(result.pins.length, 1);
    assert.equal(result.rawReport, undefined);
    assert.equal(result.stale, false);
    assert.strictEqual(result.rawRecords, captured.damage);
  }
});

test('missing purchase evidence is never repaired from nested/current or separately fetched listing damage', () => {
  const captured = { ...BIKE, source: 'PURCHASE_SNAPSHOT', exteriorGrade: 1,
    damageRecords: [exact()], listing: snapshot([exact()]) };
  const result = present({ source: 'purchase', snapshot: captured,
    report: { status: 'success', value: parsed([exact()]) } });
  assert.equal(result.availability, 'unavailable');
  assert.equal(result.records.length, 0);
  assert.equal(result.pins.length, 0);
  assert.equal(result.canSayNoDamage, false);
  assert.equal(result.grade, null);
});

test('bare arrays and invalid success envelopes cannot masquerade as verified dedicated reports', () => {
  for (const value of [[], [exact()], { data: [] }, { success: false, ...BIKE, data: [exact()] },
    { success: true, ...BIKE, records: [], data: [] }, { ...BIKE, records: null }]) {
    const result = present({ source: 'listing', snapshot: { ...BIKE, exteriorGrade: 1 }, report: { status: 'success', value } });
    assert.equal(result.availability, 'malformed');
    assert.equal(result.canGrade, false);
    assert.equal(result.canSayNoDamage, false);
    assert.equal(result.pins.length, 0);
  }
});

test('real web/native parsers keep explicit manual null distinct from absent or malformed model identity', () => {
  const contracts = ['src/lib/damageModelContract.ts', 'carmazium app/carmazium app/src/lib/damageModelContract.ts'].map(load);
  for (const damageModelId of [undefined, 3, false, {}, [], NaN]) {
    const raw = { success: true, damageSchemaVersion: 2, damageModelId, data: [exact()] };
    const values = contracts.map(contract => contract.parseDamageReport(raw));
    assert.deepEqual(values[0], values[1]);
    assert.equal(values[0].damageModelId, '');
    assert.equal(contracts[0].getDamageModelAvailability(values[0]).status, 'unavailable');
    assert.strictEqual(values[0].records, raw.data);
    const result = present({ source: 'listing', snapshot: snapshot([], MANUAL), report: { status: 'success', value: values[0] } });
    assert.equal(result.availability, 'unsupported');
    assert.equal(result.canSayNoDamage, false);
    assert.equal(result.canGrade, false);
    assert.deepEqual(result.photoUrls, [PHOTO]);
  }
  for (const contract of contracts) {
    const raw = { success: true, damageSchemaVersion: 2, data: [] };
    assert.equal(contract.parseDamageReport(raw).damageModelId, '');
    const manual = contract.parseDamageReport({ ...raw, damageModelId: null });
    assert.equal(manual.damageModelId, null);
    const result = present({ source: 'listing', snapshot: snapshot([], MANUAL), report: { status: 'success', value: manual } });
    assert.equal(result.availability, 'ready');
    assert.equal(result.canSayNoDamage, true);
    assert.equal(result.canRenderModel, false);
    assert.equal(contract.parseDamageReport({ success: true, data: [] }).damageModelId, null);
    assert.equal(contract.parseDamageReport({ ...raw, damageModelId: 'future-model-v9' }).damageModelId, 'future-model-v9');
  }
});
