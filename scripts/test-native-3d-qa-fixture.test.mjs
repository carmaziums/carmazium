import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import ts from 'typescript';
import yaml from 'js-yaml';
import { prepareAndroidQa } from './ci/prepare-android-qa.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const native = resolve(root, 'carmazium app/carmazium app');
const read = file => readFileSync(resolve(native, file), 'utf8');
const cache = new Map();
function pure(file) {
  file = resolve(native, file);
  if (cache.has(file)) return cache.get(file);
  const loaded = { exports: {} }; cache.set(file, loaded.exports);
  const code = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  new Function('require', 'module', 'exports', code)(name => {
    assert.ok(name.startsWith('.'), 'Unexpected pure fixture dependency: ' + name);
    const next = resolve(dirname(file), name);
    return pure(next + (existsSync(next + '.ts') ? '.ts' : '.tsx'));
  }, loaded, loaded.exports);
  return loaded.exports;
}
const gate = pure('src/lib/nativeDamageQaGate.ts');
const fixture = pure('src/qa/native3dQaFixtures.ts');
const contract = pure('src/lib/damageModelContract.ts');
const presentation = pure('src/lib/buyerDamagePresentation.ts');
const evidence = pure('src/lib/nativeDamageEvidence.ts');
const sourceSha = '6bfe0676b2c307bc8ac03a24bd0387d7e5aa83ef';
const nodeList = value => Array.isArray(value) ? value.flatMap(nodeList)
  : value && typeof value === 'object' ? [value, ...nodeList(value.props?.children)] : [];

test('triple gate keeps baseline unchanged and fails closed for every requested invalid configuration', () => {
  const valid = { fixtureFlag: '1', readOnlyFlag: '1', platform: 'android', packageName: 'uk.carmazium.qa' };
  assert.equal(gate.nativeDamageQaMode(valid), 'fixture');
  for (const value of [undefined, '', '0']) assert.equal(gate.nativeDamageQaMode({ ...valid, fixtureFlag: value }), 'baseline');
  for (const [key, values] of Object.entries({
    fixtureFlag: [null, true, 1, 'true', 'yes'], readOnlyFlag: [undefined, null, true, '0'],
    platform: [undefined, 'ios', 'web'], packageName: [undefined, null, 'uk.carmazium.app', 'uk.carmazium.qa.other'],
  })) for (const value of values) assert.equal(gate.nativeDamageQaMode({ ...valid, [key]: value }), 'blocked', `${key}:${value}`);
});

async function runEntry({ fixtureFlag, readOnlyFlag, packageName = 'uk.carmazium.qa', platform = 'android', missingNative = false }) {
  const imports = [], effects = [];
  let Root;
  const react = { createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
    useState: initial => [initial, () => {}], useEffect: effect => effects.push(effect) };
  const mocks = {
    react: { ...react, default: react },
    expo: { registerRootComponent: component => { Root = component; } },
    'expo-splash-screen': { preventAutoHideAsync: async () => {}, hideAsync: async () => {} },
    './src/lib/themePreference': { initThemeFromPreference: async () => {} },
    'react-native': { Platform: { OS: platform }, View: 'View', Text: 'Text' },
    'expo-modules-core': { requireOptionalNativeModule: () => {
      if (missingNative) throw new Error('module missing');
      return packageName === null ? null : { packageName };
    } },
    './src/lib/nativeDamageQaGate': gate,
    './App': { default: 'NormalApp' }, './src/qa/Native3dQaRoot': { default: 'IsolatedFixture' },
  };
  const code = ts.transpileModule(read('index.js'), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  new Function('require', 'module', 'exports', 'process', code)(name => {
    imports.push(name); assert.ok(Object.hasOwn(mocks, name), 'Unexpected entry dependency: ' + name); return mocks[name];
  }, { exports: {} }, {}, { env: { EXPO_PUBLIC_QA_3D_REFERENCE_FIXTURE: fixtureFlag, EXPO_PUBLIC_QA_READ_ONLY: readOnlyFlag } });
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  const tree = Root(); for (const effect of effects) effect();
  return { imports, tree };
}

test('actual index chooses the isolated entry before App and cannot fall through on missing or production native identity', async () => {
  const baseline = await runEntry({});
  assert.equal(baseline.tree.type, 'NormalApp');
  assert.equal(baseline.imports.includes('./src/qa/Native3dQaRoot'), false);
  const enabled = await runEntry({ fixtureFlag: '1', readOnlyFlag: '1' });
  assert.equal(enabled.tree.type, 'IsolatedFixture');
  assert.equal(enabled.imports.includes('./App'), false);
  for (const patch of [{ readOnlyFlag: '0' }, { packageName: 'uk.carmazium.app' }, { packageName: null }, { missingNative: true }, { platform: 'ios' }, { fixtureFlag: 'yes' }]) {
    const rejected = await runEntry({ fixtureFlag: '1', readOnlyFlag: '1', ...patch });
    assert.ok(nodeList(rejected.tree).some(node => node.props?.accessibilityLabel === 'QA fixture configuration blocked'));
    assert.equal(rejected.imports.includes('./App'), false);
    assert.equal(rejected.imports.includes('./src/qa/Native3dQaRoot'), false);
  }
});

test('all twenty fixtures use actual immutable registry identities and evidence; the dense transporter preserves all100 IDs', () => {
  let modelId = contract.DAMAGE_MODEL_IDS[0];
  const seen = [];
  for (let index = 0; index < 20; index++) {
    const value = fixture.createNative3dQaFixture(modelId);
    seen.push(modelId);
    assert.equal(value.model.id, modelId);
    assert.equal(value.binding.damageSchemaVersion, 2);
    assert.equal(value.records.length, 3);
    assert.ok(value.records.every(record => record.imageUrl === null));
    const shown = presentation.presentBuyerDamage({ source: 'listing', snapshot: value.snapshot });
    assert.equal(shown.availability, 'ready'); assert.equal(shown.pins.length, 3);
    const saved = evidence.prepareNativeDamageSave(value.entries, value.binding, value.binding);
    assert.deepEqual(saved.detections, value.records);
    modelId = fixture.nextNative3dQaModel(modelId, 1);
  }
  assert.deepEqual(seen, [...contract.DAMAGE_MODEL_IDS]); assert.equal(modelId, seen[0]);
  const dense = fixture.createNative3dQaFixture('hgv-transporter-v1', true);
  const shown = presentation.presentBuyerDamage({ source: 'listing', snapshot: dense.snapshot });
  assert.equal(shown.pins.length, 100); assert.equal(new Set(shown.pins.map(pin => pin.id)).size, 100);
  assert.equal(new Set(shown.pins.map(pin => JSON.stringify(pin.point))).size, 1);
  assert.throws(() => fixture.createNative3dQaFixture('unknown-v1'), /catalogue/);
});

function screen(selection = fixture.INITIAL_NATIVE_3D_QA_SELECTION) {
  const slots = []; let cursor = 0, tree;
  const changes = [];
  const hooks = {
    useState(initial) {
      const index = cursor++;
      if (!slots[index]) slots[index] = { value: typeof initial === 'function' ? initial() : initial };
      return [slots[index].value, next => { slots[index].value = typeof next === 'function' ? next(slots[index].value) : next; }];
    },
    useMemo(make) { cursor++; return make(); }, useEffect() {},
  };
  const jsx = (type, props, key) => ({ type, props: props ?? {}, key });
  const host = {
    react: { ...hooks, default: hooks }, 'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { ScrollView: 'Scroll', StyleSheet: { create: value => value }, Text: 'Text', TouchableOpacity: 'Button', View: 'View' },
    'react-native-gesture-handler': { GestureHandlerRootView: 'GestureRoot' },
    'react-native-safe-area-context': { SafeAreaProvider: 'SafeArea', SafeAreaView: 'SafeAreaView' },
    'expo-font': { useFonts: () => [true, null] }, 'expo-splash-screen': { hideAsync: async () => {} },
    '../constants/colors': { Colors: new Proxy({}, { get: (_, key) => key }) },
    '../constants/typography': { FontFamily: {}, FontSize: {} },
    '../components/damage/ThreeDVehicleViewer': { ThreeDVehicleViewer: 'ActualViewer' },
    '../components/damage/SellerDamageEditor': { SellerDamageEditor: 'ActualEditor' },
    '../lib/scrollLock': { useScrollLockStore: select => select({ locked: false }) },
  };
  const file = resolve(native, 'src/qa/Native3dQaRoot.tsx');
  const code = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText;
  const loaded = { exports: {} };
  new Function('require', 'module', 'exports', code)(name => {
    if (Object.hasOwn(host, name)) return host[name];
    assert.ok(name.startsWith('.'), 'Unexpected fixture host dependency: ' + name);
    return pure(resolve(dirname(file), name) + '.ts');
  }, loaded, loaded.exports);
  const render = () => { cursor = 0; tree = loaded.exports.Native3dQaScreen({ selection, onSelection: next => changes.push(next) }); return tree; };
  render();
  return { render, changes, find: label => nodeList(tree).find(node => node.props?.accessibilityLabel === label),
    get viewer() { return nodeList(tree).find(node => node.type === 'ActualViewer'); },
    get editor() { return nodeList(tree).find(node => node.type === 'ActualEditor'); } };
}

test('actual fixture host defaults to read-only buyer pins and local dense selection without a transport', () => {
  const h = screen();
  assert.equal(h.viewer.props.damageSchemaVersion, 2); assert.equal(h.viewer.props.damageModelId, 'sedan-v1');
  assert.equal(h.viewer.props.onReferenceSurfaceTap, undefined);
  h.viewer.props.onDamagePinPress(h.viewer.props.pins[2].id); h.render();
  assert.ok(h.find('QA selected damage 3'));
  h.viewer.props.onDamagePinPress('unrelated-record'); h.render(); assert.ok(h.find('QA selected damage 3'));
  h.find('QA 100 coincident transporter records').props.onPress();
  assert.deepEqual(h.changes[0], { modelId: 'hgv-transporter-v1', mode: 'buyer', dense: true });
  const dense = screen(h.changes[0]);
  assert.equal(dense.viewer.props.pins.length, 100);
  for (const number of [1, 50, 100]) {
    dense.viewer.props.onDamagePinPress(dense.viewer.props.pins[number - 1].id); dense.render();
    assert.ok(dense.find(`QA selected damage ${number}`));
  }
});

test('actual fixture host receives semantic taps and performs seller add/edit/remove only in its local state', () => {
  const value = fixture.createNative3dQaFixture('sedan-v1');
  const surface = screen({ ...fixture.INITIAL_NATIVE_3D_QA_SELECTION, mode: 'surface' });
  const panel = value.model.panels[0];
  const tap = { zoneId: panel.id, view: panel.view, point: panel.point, referenceSchemaVersion: 2, referenceModelId: value.model.id };
  surface.viewer.props.onReferenceSurfaceTap({ ...tap, referenceModelId: 'motorcycle-v1' }); surface.render();
  assert.ok(surface.find('QA surface taps 0'));
  surface.viewer.props.onReferenceSurfaceTap(tap); surface.render(); assert.ok(surface.find('QA surface taps 1'));
  const seller = screen({ ...fixture.INITIAL_NATIVE_3D_QA_SELECTION, mode: 'seller' });
  assert.equal(seller.editor.props.records.length, 3);
  const existing = seller.editor.props.records[0];
  seller.editor.props.onAdd({ ...existing, description: 'Local changed description' }); seller.render();
  assert.equal(seller.editor.props.records.length, 3); assert.equal(seller.editor.props.records[0].description, 'Local changed description');
  seller.editor.props.onAdd({ ...existing, id: 'ca3d0000-0000-4000-8000-999999999999' }); seller.render();
  assert.ok(seller.find('QA record count 4'));
  seller.editor.props.onRemove(existing.id); seller.render(); assert.ok(seller.find('QA record count 3'));
  seller.editor.props.onPendingChange(true); seller.render(); assert.ok(seller.find('QA pending damage true'));
  const full = screen({ modelId: 'hgv-transporter-v1', dense: true, mode: 'seller' });
  assert.throws(() => full.editor.props.onAdd({ ...full.editor.props.records[0], id: 'ca3d0000-0000-4000-8000-999999999999' }), /100 damage records/);
  assert.equal(full.editor.props.records.length, 100);
});

test('fixture transitive project imports cannot initialize auth, API, navigation or persisted seller state', () => {
  const visited = new Set();
  function visit(file) {
    if (visited.has(file)) return; visited.add(file);
    const relative = file.slice(native.length + 1).replaceAll('\\', '/');
    assert.ok(!/^App\.|^src\/(api|navigation|screens|store)\//.test(relative)
      && !/^src\/lib\/(apiClient|supabase|network|storageHelper|nativeWorkspaceScope)\./.test(relative), 'Forbidden fixture import: ' + relative);
    const code = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
    } }).outputText;
    const ast = ts.createSourceFile(file + '.js', code, ts.ScriptTarget.ES2022, true, ts.ScriptKind.JS);
    function imports(node) {
      if (ts.isCallExpression(node) && node.expression.getText(ast) === 'require' && ts.isStringLiteral(node.arguments[0])) {
        const specifier = node.arguments[0].text;
        const local = specifier.startsWith('.') ? resolve(dirname(file), specifier)
          : specifier.startsWith('@/') ? resolve(native, 'src', specifier.slice(2)) : null;
        if (local && !/\.(glb|html|txt|ttf|json)$/.test(local)) {
          const target = ['', '.ts', '.tsx', '.js', '/index.ts', '/index.tsx'].map(ext => local + ext).find(existsSync);
          assert.ok(target, 'Missing transitive fixture import: ' + specifier); visit(target);
        }
      }
      ts.forEachChild(node, imports);
    }
    imports(ast);
  }
  visit(resolve(native, 'src/qa/Native3dQaRoot.tsx'));
  assert.ok(visited.has(resolve(native, 'src/components/damage/ReferenceVehicleViewer.tsx')));
  assert.ok(visited.has(resolve(native, 'src/components/damage/SellerDamageEditor.tsx')));
});

const app = JSON.parse(read('app.json'));
const publicEnv = { EXPO_PUBLIC_API_URL: 'https://preview.example', EXPO_PUBLIC_SUPABASE_URL: 'https://auth.example',
  EXPO_PUBLIC_SUPABASE_ANON_KEY: 'synthetic-key', EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY: 'synthetic-publishable-key' };
const eas = { build: { preview: { env: publicEnv }, production: { env: { EXPO_PUBLIC_BUSINESS_DASHBOARD_ENABLED: 'true' } } } };
const preparation = { app, eas, sourceSha, reviewedSha: sourceSha, eventName: 'workflow_dispatch', readOnlyFlag: '1' };

test('actual QA manifest preparation preserves baseline configuration and isolates manual fixture without mutating production inputs', () => {
  const before = JSON.stringify(app);
  const baseline = prepareAndroidQa({ ...preparation, mode: 'baseline', eventName: 'push', reviewedSha: undefined });
  assert.equal(baseline.app.expo.android.package, 'uk.carmazium.qa');
  assert.equal(baseline.app.expo.version, '1.0.1'); assert.equal(baseline.app.expo.android.versionCode, 2);
  assert.equal(baseline.app.expo.updates.enabled, false); assert.equal(baseline.app.expo.updates.url, undefined);
  assert.deepEqual(baseline.app.expo.android.intentFilters, []);
  assert.equal(baseline.env.EXPO_PUBLIC_API_URL, publicEnv.EXPO_PUBLIC_API_URL);
  assert.equal(baseline.env.EXPO_PUBLIC_QA_3D_REFERENCE_FIXTURE, '0');
  assert.deepEqual(baseline.app.expo.android.blockedPermissions, app.expo.android.blockedPermissions);
  const isolated = prepareAndroidQa({ ...preparation, eas: {}, mode: '3d-reference' });
  assert.equal(isolated.env.EXPO_PUBLIC_QA_3D_REFERENCE_FIXTURE, '1');
  assert.ok(isolated.app.expo.android.blockedPermissions.includes('android.permission.INTERNET'));
  for (const key of Object.keys(publicEnv)) assert.equal(isolated.env[key], '');
  assert.equal(isolated.app.expo.android.package, 'uk.carmazium.qa');
  assert.equal(isolated.metadata.runtimeVerified, false); assert.equal(isolated.metadata.internetPermissionExpected, false);
  assert.equal(JSON.stringify(app), before);
});

test('actual QA preparation rejects automatic fixture builds, unreviewed source, absent readonly gate and unknown mode', () => {
  for (const patch of [{ eventName: 'push' }, { sourceSha: '' }, { reviewedSha: undefined },
    { reviewedSha: 'b'.repeat(40) }, { readOnlyFlag: '0' }, { mode: 'unknown' }]) {
    assert.throws(() => prepareAndroidQa({ ...preparation, mode: '3d-reference', ...patch }));
  }
});

test('actual Android navigation helpers reject clipped targets, verify group opening and recover from overshoot', t => {
  const result = spawnSync('python3', ['-B', resolve(root, 'scripts/test-native-3d-qa-navigation.py')], {
    cwd: root, encoding: 'utf8', timeout: 30000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  const count = result.stderr.match(/Ran (\d+) tests? in /);
  assert.ok(count && Number(count[1]) >= 17, 'The real-helper navigation regressions must execute.');
  assert.match(result.stderr, /\nOK\s*$/, 'Navigation cases must pass without skips or expected failures.');
  t.diagnostic(`${count[1]} Python navigation cases exercised actual extracted runner helpers; no APK or ADB process ran.`);
});

test('actual emulator action input dispatches modes and propagates failures in separate POSIX shells', () => {
  const workflow = yaml.load(readFileSync(resolve(root, '.github/workflows/carmazium-android-offline-qa-apk.yml'), 'utf8'));
  const action = workflow.jobs['emulator-smoke'].steps.find(step => step.uses === 'reactivecircus/android-emulator-runner@v2');
  const input = action.with.script;
  const temporary = mkdtempSync(resolve(tmpdir(), 'carmazium-qa-shell-'));
  const output = resolve(temporary, 'invocations.txt');
  try {
    // Replace only the dispatched runners. Never execute Python, ADB or a device action.
    for (const executable of ['python3', 'bash']) writeFileSync(resolve(temporary, executable),
      `#!/bin/sh\nprintf '%s|%s\\n' '${executable}' "$*" >> "$QA_TEST_OUTPUT"\nexit "\${QA_TEST_EXIT:-0}"\n`, { mode: 0o755 });
    const cases = [
      ['baseline', 'bash|scripts/ci/android-qa-emulator-smoke.sh', 0, 0],
      ['3d-reference', 'python3|scripts/ci/android-qa-3d-fixture-smoke.py', 0, 0],
      [undefined, 'bash|scripts/ci/android-qa-emulator-smoke.sh', 0, 0],
      ['', 'bash|scripts/ci/android-qa-emulator-smoke.sh', 0, 0],
      ['unrecognized', '', 0, 1],
      ['baseline', 'bash|scripts/ci/android-qa-emulator-smoke.sh', 42, 42],
      ['3d-reference', 'python3|scripts/ci/android-qa-3d-fixture-smoke.py', 43, 43],
    ];
    for (const [mode, expected, runnerExit, expectedExit] of cases) {
      writeFileSync(output, '');
      const env = { ...process.env, PATH: `${temporary}:${process.env.PATH}`, QA_TEST_OUTPUT: output,
        QA_TEST_EXIT: String(runnerExit) };
      if (mode === undefined) delete env.CARMAZIUM_QA_MODE;
      else env.CARMAZIUM_QA_MODE = mode;
      for (const line of input.split(/\r?\n/).filter(value => value.trim())) {
        const result = spawnSync('/bin/sh', ['-c', line], { encoding: 'utf8', env });
        assert.equal(result.status, expectedExit, `${mode}: ${result.stderr}`);
      }
      assert.equal(readFileSync(output, 'utf8').trim(), expected);
    }
  } finally { rmSync(temporary, { recursive: true, force: true }); }
});
