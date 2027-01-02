import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const native = resolve(root, 'carmazium app/carmazium app/src');
const cache = new Map();
function pure(file) {
  file = resolve(native, file);
  if (cache.has(file)) return cache.get(file);
  const loadedModule = { exports: {} }; cache.set(file, loadedModule.exports);
  const code = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
  } }).outputText;
  new Function('require', 'module', 'exports', code)(name => {
    assert.ok(name.startsWith('.'), `Unexpected dependency ${name}`);
    const target = resolve(dirname(file), name);
    return pure(target + (existsSync(target + '.ts') ? '.ts' : '.tsx'));
  }, loadedModule, loadedModule.exports);
  return loadedModule.exports;
}
const evidence = pure('lib/nativeDamageEvidence.ts');
const registry = pure('lib/damageModelRegistry.ts');
const motorcycle = registry.getDamageModelById('motorcycle-v1');
const binding = { damageSchemaVersion: 2, damageModelId: motorcycle.id };
const legacy = { damageSchemaVersion: 1, damageModelId: null };
const id = '8bd1e24d-7b4c-4e5f-bd31-634d44a03b25';
const tapFor = zoneId => {
  const panel = motorcycle.panels.find(panel => panel.id === zoneId);
  assert.ok(panel, zoneId);
  return { zoneId, point: { ...panel.point }, view: panel.view, referenceSchemaVersion: 2, referenceModelId: motorcycle.id };
};
const tankTap = tapFor('tank');
const secondTap = tapFor(motorcycle.panels.find(panel => panel.id !== 'tank' && panel.view === 'SIDE').id);
const exactRaw = (patch = {}) => ({
  id, part: 'tank', type: 'DENT - Existing description  ', size: 'MINOR', imageUrl: 'https://photos.example/damage.jpg',
  coords: { x: 50, y: 12, view: tankTap.view, surfacePoint: { ...tankTap.point },
    referenceSchemaVersion: 2, referenceModelId: motorcycle.id, referenceBodyType: 'Original body', historical: { keep: true } },
  extension: { keep: ['all', 'original', 'data'] }, ...patch,
});
const treeNodes = value => Array.isArray(value) ? value.flatMap(treeNodes)
  : value && typeof value === 'object' ? [value, ...treeNodes(value.props?.children)] : [];
const treeText = value => Array.isArray(value) ? value.map(treeText).join(' ')
  : value && typeof value === 'object' ? treeText(value.props?.children)
    : typeof value === 'string' || typeof value === 'number' ? String(value) : '';
const flush = async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); };

/** Executes the actual component. Only React scheduling and native host APIs are substitutes. */
function editor(options = {}) {
  let slots = [], cursor = 0, effects = [], tree, key, sequence = 0;
  const adds = [], removes = [], notices = [], pending = [], uploads = [];
  const hooks = {
    useState(initial) {
      const index = cursor++;
      if (!slots[index]) slots[index] = { value: typeof initial === 'function' ? initial() : initial };
      return [slots[index].value, value => { slots[index].value = typeof value === 'function' ? value(slots[index].value) : value; }];
    },
    useRef(initial) { const index = cursor++; if (!slots[index]) slots[index] = { current: initial }; return slots[index]; },
    useMemo(make, deps) {
      const index = cursor++, previous = slots[index];
      if (!previous || deps.some((value, index) => !Object.is(value, previous.deps[index]))) slots[index] = { value: make(), deps };
      return slots[index].value;
    },
    useLayoutEffect(effect, deps) {
      const index = cursor++, previous = slots[index];
      if (!previous || deps.some((value, index) => !Object.is(value, previous.deps[index]))) {
        effects.push(() => { previous?.cleanup?.(); slots[index] = { deps, cleanup: effect() }; });
      }
    },
  };
  const jsx = (type, props, key) => ({ type, props: props ?? {}, key });
  const props = { records: [], binding, bodyTypeLabel: 'MOTORCYCLE',
    onAdd: entry => adds.push(entry), onRemove: value => removes.push(value), onPendingChange: value => pending.push(value),
    onPhoto: async uri => { uploads.push(uri); return 'https://photos.example/new.jpg'; }, ...options };
  const host = {
    react: { ...hooks, default: hooks }, 'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { ActivityIndicator: 'Spinner', Alert: { alert: (...args) => notices.push(args) },
      ScrollView: 'Scroll', StyleSheet: { create: value => value }, Text: 'Text', TextInput: 'Input', TouchableOpacity: 'Button', View: 'View' },
    'expo-image': { Image: 'Image' },
    'expo-image-picker': { MediaTypeOptions: { Images: 'images' }, launchImageLibraryAsync: async () => ({ canceled: false, assets: [{ uri: 'file://picked-photo.jpg' }] }) },
    'expo-crypto': { randomUUID: () => `dc48c7a2-92b9-4f7a-b940-${String(++sequence).padStart(12, '0')}` },
    '@/components/BrandIcon': { Ionicons: 'Icon' },
    '../../constants/colors': { Colors: new Proxy({}, { get: (_, key) => String(key) }) },
    '../../constants/typography': { FontFamily: new Proxy({}, { get: (_, key) => String(key) }), FontSize: { xs: 12, sm: 14 } },
    '../ImageLightbox': { ImageLightbox: 'Lightbox' }, './DamageViewerErrorBoundary': { DamageViewerErrorBoundary: 'Boundary' },
    './ThreeDVehicleViewer': { ThreeDVehicleViewer: 'Viewer' },
  };
  const file = resolve(native, 'components/damage/SellerDamageEditor.tsx');
  const code = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText;
  const loadedModule = { exports: {} };
  new Function('require', 'module', 'exports', code)(name => {
    if (Object.prototype.hasOwnProperty.call(host, name)) return host[name];
    const target = resolve(dirname(file), name); return pure(target + '.ts');
  }, loadedModule, loadedModule.exports);
  const cleanup = () => { for (const slot of slots) slot?.cleanup?.(); };
  function render() {
    const instance = loadedModule.exports.SellerDamageEditor(props);
    if (key !== undefined && key !== instance.key) { cleanup(); slots = []; }
    key = instance.key; cursor = 0; effects = [];
    tree = instance.type(instance.props); for (const effect of effects) effect(); return tree;
  }
  const find = label => treeNodes(tree).find(node => node.props?.accessibilityLabel === label);
  function press(label) { const button = find(label); assert.ok(button, `Missing control: ${label}`); assert.notEqual(button.props.disabled, true, `Disabled control: ${label}`); return button.props.onPress(); }
  render();
  return { props, adds, removes, notices, pending, uploads, host, render, find, press, unmount: cleanup,
    get tree() { return tree; }, get text() { return treeText(tree); },
    get viewer() { return treeNodes(tree).find(node => node.type === 'Viewer'); },
    nodes: () => treeNodes(tree), input(label, value) { const input = find(label); assert.ok(input, label); input.props.onChangeText(value); },
  };
}

function saved(entry, savedBinding = binding) {
  return evidence.prepareNativeDamageSave([entry], savedBinding, savedBinding).detections[0];
}

test('actual editor routes only persisted schema2 to rich semantic taps and creates exact evidence', () => {
  const h = editor({ bodyTypeLabel: 'SUV' });
  assert.equal(h.viewer.props.damageModelId, 'motorcycle-v1');
  assert.equal(h.viewer.props.onSurfaceTap, undefined);
  h.viewer.props.onReferenceSurfaceTap(tankTap); h.render();
  h.input('Damage description', 'New tank scratch'); h.render(); h.press('Add damage report');
  assert.equal(h.adds.length, 1);
  const wire = saved(h.adds[0]);
  assert.equal(wire.part, 'tank'); assert.equal(wire.coords.view, tankTap.view);
  assert.deepEqual(wire.coords.surfacePoint, tankTap.point);
  assert.equal(wire.coords.referenceSchemaVersion, 2); assert.equal(wire.coords.referenceModelId, motorcycle.id);
  assert.match(wire.id, /^[0-9a-f-]{36}$/); assert.deepEqual(h.pending, [true, false]);
});

test('no-op edit saves preserve original whitespace, custom part, IDs, photo, raw coordinates and extensions', () => {
  for (const raw of [exactRaw(), exactRaw({ part: ' Custom location  ', coords: { x: 47, y: 19, view: 'INTERIOR', custom: ['retained'] } })]) {
    const entry = evidence.damageRecordToEntry(raw, 'Original body');
    const h = editor({ records: [entry] });
    h.viewer.props.onDamagePinPress(id); h.render(); h.press('Save damage changes');
    assert.equal(h.adds.length, 1); assert.deepEqual(saved(h.adds[0]), raw);
  }
});

test('existing text edits preserve historical x/y and absent manual provenance', () => {
  const raw = exactRaw({ part: 'Another area', coords: { x: 76, y: 13, view: 'INTERIOR', historical: 'untouched' } });
  const entry = evidence.damageRecordToEntry(raw, 'Original body');
  const h = editor({ records: [entry] }); h.viewer.props.onDamagePinPress(id); h.render();
  h.input('Damage description', 'Changed text  '); h.render(); h.press('Save damage changes');
  const wire = saved(h.adds[0]);
  assert.equal(h.adds[0].description, 'Changed text  ');
  assert.equal(wire.type, 'DENT - Changed text'); assert.deepEqual(wire.coords, raw.coords);
  assert.equal(wire.id, id); assert.equal(wire.imageUrl, raw.imageUrl); assert.deepEqual(wire.extension, raw.extension);
});

test('a manual same-panel selection clears a saved exact point and a fresh tap crosses panels deliberately', () => {
  const entry = evidence.damageRecordToEntry(exactRaw(), 'Original body');
  const manual = editor({ records: [entry] }); manual.viewer.props.onDamagePinPress(id); manual.render();
  manual.press('Change damage area'); manual.render();
  manual.press(`Select ${motorcycle.panels.find(panel => panel.id === 'tank').label}, damage already recorded`);
  manual.render(); manual.press('Save damage changes');
  assert.equal(saved(manual.adds[0]).coords.surfacePoint, undefined);
  const fresh = editor({ records: [entry] }); fresh.viewer.props.onDamagePinPress(id); fresh.render();
  fresh.viewer.props.onReferenceSurfaceTap(secondTap); fresh.render(); fresh.press('Save damage changes');
  const wire = saved(fresh.adds[0]); assert.equal(wire.part, secondTap.zoneId);
  assert.equal(wire.coords.view, secondTap.view); assert.deepEqual(wire.coords.surfacePoint, secondTap.point);
});

test('model-specific panels and manual interior areas retain canonical view without inventing an exact point', () => {
  const carBinding = { damageSchemaVersion: 2, damageModelId: 'campervan-v1' };
  const h = editor({ binding: carBinding }); h.press('Select a damage area manually'); h.render();
  assert.equal(h.find('Select Tank'), undefined);
  h.press('Select Living area / interior'); h.render(); h.press('Add damage report');
  const wire = saved(h.adds[0], carBinding);
  assert.equal(wire.part, 'living-area-interior'); assert.equal(wire.coords.view, 'INTERIOR');
  assert.equal(wire.coords.surfacePoint, undefined); assert.equal(wire.coords.referenceModelId, 'campervan-v1');
});

test('schema2 explicit null stays manual-only and accepts a named interior report without loading any mesh', () => {
  const manualBinding = { damageSchemaVersion: 2, damageModelId: null };
  const h = editor({ binding: manualBinding }); assert.equal(h.viewer, undefined); assert.match(h.text, /Manual damage report/);
  h.press('Select a damage area manually'); h.render(); h.input('Custom damage area', 'Driver seat'); h.render();
  h.press('Custom area view interior'); h.render(); h.press('Use custom damage area'); h.render(); h.press('Add damage report');
  const wire = saved(h.adds[0], manualBinding);
  assert.equal(wire.part, 'Driver seat'); assert.equal(wire.coords.view, 'INTERIOR');
  assert.equal(wire.coords.referenceModelId, null); assert.equal(wire.coords.surfacePoint, undefined);
});

test('legacy callbacks and record saving retain legacy schema instead of inferring a new model', () => {
  const h = editor({ binding: legacy, bodyTypeLabel: 'HATCHBACK' });
  assert.equal(h.viewer.props.onReferenceSurfaceTap, undefined); assert.equal(h.viewer.props.damageSchemaVersion, 1);
  h.viewer.props.onSurfaceTap({ fx: .5, fy: .2, fz: .95 }); h.render(); h.press('Add damage report');
  const payload = evidence.prepareNativeDamageSave(h.adds, legacy, legacy);
  assert.equal(payload.schemaVersion, undefined); assert.equal(payload.modelId, undefined);
  assert.deepEqual(payload.detections[0].coords.surfacePoint, { fx: .5, fy: .2, fz: .95 });
  assert.equal(payload.detections[0].coords.referenceSchemaVersion, undefined);
});

test('unsupported, mismatched and duplicate evidence stays readable with photos and without editing or a false grade', () => {
  const entry = evidence.damageRecordToEntry(exactRaw(), 'Original body');
  for (const options of [
    { binding: { damageSchemaVersion: 9, damageModelId: 'future-v1' }, records: [entry] },
    { binding: { damageSchemaVersion: 2, damageModelId: 'sedan-v1' }, records: [entry] },
    { records: [entry, { ...entry }] },
    { records: [], readOnlyReason: 'The saved report could not be loaded.' },
    { binding: { damageSchemaVersion: 2 }, records: [] },
  ]) {
    const h = editor(options);
    assert.match(h.text, /Damage grade unavailable/); assert.doesNotMatch(h.text, /Excellent|Calculated from 0|No damage/);
    assert.equal(h.find('Select a damage area manually'), undefined);
    assert.equal(h.viewer?.props.onReferenceSurfaceTap, undefined); assert.equal(h.viewer?.props.onDamagePinPress, undefined);
    assert.equal(h.nodes().some(node => /^Edit damage report|^Remove damage record/.test(node.props?.accessibilityLabel ?? '')), false);
    if (options.records?.length) {
      const photo = h.nodes().find(node => node.props?.accessibilityLabel?.startsWith('Open damage photo'));
      assert.ok(photo); photo.props.onPress(); h.render(); assert.ok(h.nodes().some(node => node.type === 'Lightbox'));
    }
  }
});

test('failed photo upload blocks save until explicit continue and preserves the prior photo', async () => {
  const raw = exactRaw(), entry = evidence.damageRecordToEntry(raw, 'Original body');
  const h = editor({ records: [entry], onPhoto: async () => { throw new Error('offline'); } });
  h.viewer.props.onDamagePinPress(id); h.render(); h.press('Replace damage photo'); await flush(); h.render();
  assert.match(h.text, /not uploaded/); h.press('Save damage changes'); assert.equal(h.adds.length, 0);
  assert.equal(h.notices.at(-1)[0], 'Photo upload incomplete');
  h.press('Keep the existing damage photo'); h.render(); h.press('Save damage changes');
  assert.deepEqual(saved(h.adds[0]), raw);
});

test('successful photo edits keep exact point and raw coordinates while replacing only the photo URL', async () => {
  const raw = exactRaw(), entry = evidence.damageRecordToEntry(raw, 'Original body');
  const h = editor({ records: [entry] }); h.viewer.props.onDamagePinPress(id); h.render();
  h.press('Replace damage photo'); await flush(); h.render(); h.press('Save damage changes');
  assert.deepEqual(saved(h.adds[0]), { ...raw, imageUrl: 'https://photos.example/new.jpg' });
  assert.deepEqual(h.uploads, ['file://picked-photo.jpg']);
});

test('late photo completion cannot update a remounted model or leave the parent blocked after unmount', async () => {
  let resolvePhoto;
  const h = editor({ onPhoto: () => new Promise(resolve => { resolvePhoto = resolve; }) });
  h.viewer.props.onReferenceSurfaceTap(tankTap); h.render(); h.press('Attach damage photo'); await flush();
  h.props.binding = { damageSchemaVersion: 2, damageModelId: 'sedan-v1' }; h.render();
  resolvePhoto('https://photos.example/old-session.jpg'); await flush(); h.render();
  assert.equal(h.find('Damage description'), undefined); assert.equal(h.adds.length, 0);
  assert.equal(h.pending.at(-1), false); assert.equal(h.viewer.props.damageModelId, 'sedan-v1');
  h.unmount(); assert.equal(h.pending.at(-1), false);
});

test('a same-ID refreshed row cannot be overwritten by a stale editor snapshot', () => {
  const raw = exactRaw(), entry = evidence.damageRecordToEntry(raw, 'Original body');
  const h = editor({ records: [entry] }); h.viewer.props.onDamagePinPress(id); h.render();
  h.props.records = [evidence.damageRecordToEntry({ ...raw, type: 'DENT - Updated elsewhere' }, 'Original body')]; h.render();
  h.press('Save damage changes'); assert.equal(h.adds.length, 0); assert.equal(h.notices.at(-1)[0], 'This damage record changed');
});

test('all real editor controls and photo targets meet44px and pending edits exclude destructive actions', () => {
  const entry = evidence.damageRecordToEntry(exactRaw(), 'Original body');
  const h = editor({ records: [entry] }); h.press('Select a damage area manually'); h.render();
  for (const node of h.nodes().filter(node => node.type === 'Button')) {
    const style = Object.assign({}, ...[node.props.style].flat(Infinity).filter(Boolean));
    assert.ok((style.minHeight ?? style.height ?? 0) >= 44, node.props.accessibilityLabel);
    assert.ok((style.minWidth ?? style.width ?? 0) >= 44, node.props.accessibilityLabel);
    assert.equal(node.props.accessibilityRole, 'button');
  }
  h.viewer.props.onDamagePinPress(id); h.render();
  assert.equal(h.nodes().find(node => node.props?.accessibilityLabel?.startsWith('Remove damage record')).props.disabled, true);
  h.press('Cancel damage edit'); h.render();
  h.press(`Remove damage record for ${motorcycle.panels.find(panel => panel.id === 'tank').label}`);
  assert.deepEqual(h.removes, [id]);
});

test('reported damage grade counts all valid entries including interior but preserves legacy grade wording', () => {
  const carBinding = { damageSchemaVersion: 2, damageModelId: 'sedan-v1' };
  const entries = [1, 2].map(index => evidence.damageRecordToEntry({ id: `f5c14d6e-8955-4108-9b50-${String(index).padStart(12, '0')}`,
    part: 'cab-interior', type: 'SCUFF', size: 'MODERATE', coords: { x: 50, y: 50, view: 'INTERIOR', referenceSchemaVersion: 2, referenceModelId: 'sedan-v1' } }));
  const h = editor({ binding: carBinding, records: entries }); assert.match(h.text, /Reported damage grade\s+2/); assert.match(h.text, /including interior areas/);
  const old = editor({ binding: legacy, bodyTypeLabel: 'SALOON' }); assert.match(old.text, /Exterior grade\s+1/); assert.doesNotMatch(old.text, /Reported damage grade/);
});

test('missing model identity and explicit manual null are separate edit lifetimes', () => {
  const h = editor({ binding: { damageSchemaVersion: 2, damageModelId: null } });
  h.press('Select a damage area manually'); h.render(); h.press('Select Other area — describe below'); h.render();
  assert.ok(h.find('Damage description')); assert.equal(h.pending.at(-1), true);
  h.props.binding = { damageSchemaVersion: 2 }; h.render();
  assert.equal(h.find('Damage description'), undefined); assert.equal(h.pending.at(-1), false);
  assert.match(h.text, /Damage grade unavailable/);
});

test('a queued duplicate save cannot create another record and a newly incomplete report still permits cancellation', () => {
  const h = editor(); h.viewer.props.onReferenceSurfaceTap(tankTap); h.render();
  const save = h.find('Add damage report').props.onPress; save(); save(); assert.equal(h.adds.length, 1);
  const raw = exactRaw(), entry = evidence.damageRecordToEntry(raw, 'Original body');
  const refreshed = editor({ records: [entry] }); refreshed.viewer.props.onDamagePinPress(id); refreshed.render();
  refreshed.props.records = [entry, { ...entry }]; refreshed.render();
  assert.equal(refreshed.find('Save damage changes'), undefined); refreshed.press('Cancel damage edit');
  assert.equal(refreshed.pending.at(-1), false);
});

test('callbacks from an unmounted editor cannot save, remove or block a replacement form', () => {
  const entry = evidence.damageRecordToEntry(exactRaw(), 'Original body');
  const h = editor({ records: [entry] });
  const tap = h.viewer.props.onReferenceSurfaceTap;
  const remove = h.nodes().find(node => node.props?.accessibilityLabel?.startsWith('Remove damage record')).props.onPress;
  h.viewer.props.onDamagePinPress(id); h.render();
  const save = h.find('Save damage changes').props.onPress;
  h.unmount(); const events = [...h.pending]; tap(secondTap); remove(); save();
  assert.equal(h.adds.length, 0); assert.equal(h.removes.length, 0); assert.deepEqual(h.pending, events);
});
