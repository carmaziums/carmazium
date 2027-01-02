import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import ts from 'typescript';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const native = resolve(root, 'carmazium app/carmazium app/src');
const loaded = new Map();
function load(file) {
  if (loaded.has(file)) return loaded.get(file);
  const module = { exports: {} }; loaded.set(file, module.exports);
  const compiled = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const require = name => {
    if (!name.startsWith('./')) throw Error('Unexpected registry dependency: ' + name);
    return load(resolve(dirname(file), name + '.ts'));
  };
  vm.runInNewContext(compiled, { module, exports: module.exports, require }, { filename: file });
  return module.exports;
}
const contract = load(resolve(root, 'src/lib/damageModelContract.ts'));
const registry = load(resolve(root, 'src/lib/damageModelRegistry.ts'));
const definitions = registry.DAMAGE_MODEL_DEFINITIONS;
const current = { damageSchemaVersion: 2, damageModelId: 'motorcycle-v1' };

// Read the actual server constant without importing Nest or installing backend packages.
function readServerCatalogue() {
  const file = resolve(root, 'backend/src/damage/damage-model-version.ts');
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  let literal;
  function visit(node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === 'DAMAGE_MODEL_CATALOGUE') {
      let value = node.initializer;
      while (ts.isAsExpression(value) || ts.isParenthesizedExpression(value)) value = value.expression;
      assert.ok(ts.isArrayLiteralExpression(value), 'Server catalogue must be a literal array');
      literal = value.getText(source);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  assert.ok(literal, 'Server catalogue declaration is missing');
  return JSON.parse(JSON.stringify(vm.runInNewContext('(' + literal + ')', Object.create(null), { timeout: 1000 })));
}

test('server classifications select exactly the assets delivered by web and native', () => {
  const catalogue = readServerCatalogue();
  assert.equal(catalogue.length, 20);
  assert.deepEqual(catalogue.map(model => model.id).sort(), [...contract.DAMAGE_MODEL_IDS].sort());
  const capabilities = { activeSchemaVersion: 2, supportedSchemaVersions: [1, 2], models: catalogue };
  for (const model of catalogue) {
    for (const bodyType of model.bodyTypes.length ? model.bodyTypes : [undefined, 'SEDAN']) {
      const selected = contract.resolveDamageDraftProvenance({ kind: 'fresh', capabilities, vehicleType: model.vehicleType, bodyType });
      assert.equal(selected.damageSchemaVersion, 2);
      assert.equal(selected.damageModelId, model.id);
      assert.equal(registry.getDamageModelDefinition(selected)?.id, model.id);
    }
  }
  for (const [bodyType, id] of [['MOTORHOME', 'motorhome-v1'], ['CAMPERVAN', 'campervan-v1'], ['CARAVAN', 'caravan-v1']]) {
    assert.equal(contract.resolveDamageDraftProvenance({ kind: 'fresh', capabilities, vehicleType: 'CAR', bodyType }).damageModelId, id);
  }
  for (const entry of [{ vehicleType: 'CAR', bodyType: 'OTHER' }, { vehicleType: 'HGV', bodyType: 'SEDAN' }]) {
    const selected = contract.resolveDamageDraftProvenance({ kind: 'fresh', capabilities, ...entry });
    assert.equal(selected.damageModelId, null);
    assert.equal(registry.getDamageModelDefinition(selected), null);
  }
});

test('the finished catalogue has every agreed model exactly once', () => {
  assert.equal(contract.DAMAGE_MODEL_IDS.length, 20);
  assert.deepEqual(Object.keys(definitions).sort(), [...contract.DAMAGE_MODEL_IDS].sort());
});

test('web and native share the exact same catalogue and panel behavior', () => {
  for (const file of ['damageModelRegistry.ts', 'damageModelRegistry.generated.ts']) {
    assert.deepEqual(readFileSync(resolve(root, 'src/lib', file)), readFileSync(resolve(native, 'lib', file)));
  }
});

test('legacy, unknown and manual-only bindings never select a new or fallback asset', () => {
  for (const version of [undefined, null, 1, 0, 3, NaN, Infinity, '2']) {
    assert.equal(registry.getDamageModelDefinition({ damageSchemaVersion: version, damageModelId: 'motorcycle-v1' }), null);
  }
  for (const id of [undefined, null, '', 'motorcycle-v2', '__proto__', 'constructor']) {
    assert.equal(registry.getDamageModelDefinition({ damageSchemaVersion: 2, damageModelId: id }), null);
    assert.equal(registry.getDamageModelById(id), null);
  }
  assert.equal(registry.getDamageModelDefinition(current).id, 'motorcycle-v1');
});

test('exact evidence requires the saved schema, model and valid point together', () => {
  const point = { fx: .2, fy: .3, fz: .4 };
  const coords = { referenceSchemaVersion: 2, referenceModelId: 'motorcycle-v1', surfacePoint: point };
  assert.equal(registry.isExactPointForDamageModel(current, coords), true);
  for (const patch of [{ referenceSchemaVersion: 1 }, { referenceSchemaVersion: undefined }, { referenceModelId: 'campervan-v1' }, { referenceModelId: undefined }, { surfacePoint: { ...point, fx: -1e-7 } }, { surfacePoint: { ...point, fy: 1.0000001 } }, { surfacePoint: { ...point, fz: NaN } }, { surfacePoint: null }]) {
    assert.equal(registry.isExactPointForDamageModel(current, { ...coords, ...patch }), false);
  }
  assert.equal(registry.isExactPointForDamageModel({ damageSchemaVersion: 1 }, coords), false);
});

test('named manual panels resolve within the saved family only', () => {
  const tank = registry.findDamageModelPanel('motorcycle-v1', 'Fuel tank');
  assert.equal(tank.id, 'tank');
  assert.equal(registry.findDamageModelPanel('motorcycle-v1', 'TANK').id, 'tank');
  assert.equal(registry.findDamageModelPanel('motorcycle-v1', 'front-left-door'), null);
  assert.equal(registry.findDamageModelPanel('campervan-v1', 'tank'), null);
  assert.equal(registry.findDamageModelPanel('unavailable-v1', 'tank'), null);
  assert.equal(registry.findDamageModelPanel('sedan-v1', 'underbody').view, 'SIDE');
  assert.equal(registry.findDamageModelPanel('convertible-v1', 'cabin-interior').view, 'INTERIOR');
});

test('multi-material mesh children resolve the ancestor semantic panel', () => {
  const parent = { userData: { damageZoneId: 'tank', modelId: 'motorcycle-v1', assetRevision: 1 } };
  assert.equal(registry.damageZoneFromMesh('motorcycle-v1', { userData: {}, parent }).id, 'tank');
  assert.equal(registry.damageZoneFromMesh('motorcycle-v1', { userData: { damageZoneId: 'unknown' }, parent }), null);
  assert.equal(registry.damageZoneFromMesh('motorhome-v1', { userData: { damageZoneId: 'front-bumper', modelId: 'campervan-v1', assetRevision: 1 } }), null);
  assert.equal(registry.damageZoneFromMesh('motorcycle-v1', { userData: { ...parent.userData, assetRevision: 2 } }), null);
  assert.equal(registry.damageZoneFromMesh('motorcycle-v1', { userData: { damageZoneId: 'tank' } }), null);
  const cyclic = { userData: {} }; cyclic.parent = cyclic;
  assert.equal(registry.damageZoneFromMesh('motorcycle-v1', cyclic), null);
});

test('marker state cannot mutate a shared catalogue anchor', () => {
  const panel = registry.findDamageModelPanel('motorcycle-v1', 'tank');
  const before = panel.point.fx;
  const point = registry.damagePanelPoint(panel);
  point.fx = before === .5 ? .4 : .5;
  assert.equal(panel.point.fx, before);
});

test('unmodelled manual areas have no invented geometry and bikes have no cabin areas', () => {
  const bike = registry.additionalManualDamageAreas('motorcycle-v1');
  assert.equal(bike.some(area => area.view === 'INTERIOR'), false);
  const home = registry.additionalManualDamageAreas('motorhome-v1');
  assert.equal(home.some(area => area.id === 'living-area-interior'), true);
  const caravan = registry.additionalManualDamageAreas('caravan-v1');
  assert.equal(caravan.some(area => area.id === 'cab-interior'), false);
  assert.equal(caravan.some(area => area.id === 'living-area-interior'), true);
  for (const area of [...bike, ...home, ...registry.additionalManualDamageAreas('unknown')]) assert.equal('point' in area, false);
});

test('every selected asset is self-contained at the v2 path and matches both packaged copies', () => {
  const seen = new Set();
  for (const [id, model] of Object.entries(definitions)) {
    assert.equal(model.id, id);
    assert.equal(model.assetRevision, 1);
    assert.deepEqual([...model.bounds.size], [...model.bounds.max].map((value, axis) => value - model.bounds.min[axis]));
    assert.equal(model.url, '/assets/3D/v2/' + id + '.glb');
    assert.equal(seen.has(model.sha256), false); seen.add(model.sha256);
    const web = readFileSync(resolve(root, 'public' + model.url));
    assert.equal(web.length, model.byteSize);
    assert.equal(createHash('sha256').update(web).digest('hex'), model.sha256);
    assert.deepEqual(web, readFileSync(resolve(native, 'assets/3d/v2', id + '.glb')));
    assert.equal(new Set(model.panels.map(panel => panel.id)).size, model.panels.length);
    for (const panel of model.panels) assert.equal(registry.isValidModelSurfacePoint(panel.point), true);
  }
});

test('native bindings use a literal require for each complete-catalogue asset', () => {
  const source = readFileSync(resolve(native, 'lib/nativeDamageModelAssets.ts'), 'utf8');
  const requires = [...source.matchAll(/require\('\.\.\/assets\/3d\/v2\/([a-z0-9-]+)\.glb'\)/g)].map(match => match[1]);
  assert.deepEqual(requires.sort(), [...contract.DAMAGE_MODEL_IDS].sort());
  assert.equal(source.includes('require(`'), false);
});
