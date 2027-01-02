import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const native = resolve(root, 'carmazium app/carmazium app/src');
const nodeRequire = createRequire(import.meta.url);
const realReact = nodeRequire('react');
const read = path => readFileSync(resolve(native, path), 'utf8');
const compile = source => ts.transpileModule(source, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
} }).outputText;
const colors = new Proxy({}, { get: (_, name) => String(name) });
const ui = { View: 'View', Text: 'Text', TouchableOpacity: 'TouchableOpacity',
  ActivityIndicator: 'ActivityIndicator', Ionicons: 'Icon', Colors: colors,
  styles: new Proxy({}, { get: (_, name) => String(name) }),
  s: new Proxy({}, { get: (_, name) => String(name) }), FontSize: { sm: 14, xs: 12 } };

function hooks() {
  const cells = [];
  let cursor = 0;
  let layout = [];
  let passive = [];
  const writes = [];
  const equal = (a, b) => Array.isArray(a) && Array.isArray(b)
    && a.length === b.length && a.every((value, i) => Object.is(value, b[i]));
  const memo = (callback, deps) => {
    const i = cursor++;
    if (!cells[i] || !equal(cells[i].deps, deps)) cells[i] = { deps, value: callback() };
    return cells[i].value;
  };
  const effect = (kind, callback, deps) => {
    const i = cursor++;
    const old = cells[i];
    if (!old || !equal(old.deps, deps)) {
      const cell = { deps, kind, cleanup: old?.cleanup };
      cells[i] = cell;
      (kind === 'layout' ? layout : passive).push(() => {
        cell.cleanup?.();
        cell.cleanup = callback();
      });
    }
  };
  return {
    writes,
    begin() { cursor = 0; },
    flushLayout() { const work = layout; layout = []; work.forEach(run => run()); },
    flush() { this.flushLayout(); const work = passive; passive = []; work.forEach(run => run()); },
    unmount() {
      for (const kind of ['layout', 'passive']) for (const cell of cells) {
        if (cell?.kind === kind) { cell.cleanup?.(); cell.cleanup = undefined; }
      }
      layout = []; passive = [];
    },
    react: {
      ...realReact,
      useState(initial) {
        const i = cursor++;
        if (!(i in cells)) cells[i] = { value: typeof initial === 'function' ? initial() : initial };
        return [cells[i].value, update => {
          cells[i].value = typeof update === 'function' ? update(cells[i].value) : update;
          writes.push({ i, value: cells[i].value });
        }];
      },
      useRef(initial) {
        const i = cursor++;
        if (!(i in cells)) cells[i] = { ref: { current: initial } };
        return cells[i].ref;
      },
      useMemo: memo,
      useCallback: (callback, deps) => memo(() => callback, deps),
      useLayoutEffect: (callback, deps) => effect('layout', callback, deps),
      useEffect: (callback, deps) => effect('passive', callback, deps),
    },
  };
}

function stores() {
  const auth = { user: { id: 'owner-a' }, isLoading: false };
  const workspace = { userId: 'owner-a', generation: 1, selected: { id: 'personal', kind: 'personal' } };
  const useAuthStore = Object.assign(selector => selector(auth), { getState: () => auth });
  const useWorkspaceStore = Object.assign(selector => selector(workspace), { getState: () => workspace });
  return { auth, workspace, useAuthStore, useWorkspaceStore };
}

function loader(react = realReact, state = stores(), extra = {}) {
  const cache = new Map();
  const files = {
    [resolve(native, 'store/authStore.ts')]: { useAuthStore: state.useAuthStore },
    [resolve(native, 'store/workspaceStore.ts')]: {
      useWorkspaceStore: state.useWorkspaceStore,
      captureWorkspace: () => ({ userId: state.workspace.userId, generation: state.workspace.generation,
        id: state.workspace.selected?.id ?? null, header: state.workspace.selected?.id ?? null }),
      workspaceIsCurrent: snapshot => snapshot.userId === state.workspace.userId && snapshot.generation === state.workspace.generation,
      workspaceChangedError: () => Error('WORKSPACE_CHANGED'),
    },
    [resolve(native, 'constants/colors.ts')]: { Colors: colors },
    [resolve(native, 'constants/typography.ts')]: { FontFamily: colors, FontSize: { sm: 14, xs: 12, size12: 12 } },
    [resolve(native, 'components/ListingText.tsx')]: { ListingText: 'Text' },
    [resolve(native, 'components/ImageLightbox.tsx')]: { ImageLightbox: 'Lightbox' },
    [resolve(native, 'components/damage/ThreeDVehicleViewer.tsx')]: { ThreeDVehicleViewer: 'NativeViewer' },
    [resolve(native, 'components/damage/DamageViewerErrorBoundary.tsx')]: { DamageViewerErrorBoundary: 'ViewerBoundary' },
  };
  const mocks = {
    react, 'react/jsx-runtime': nodeRequire('react/jsx-runtime'),
    'react-native': { View: 'View', TouchableOpacity: 'TouchableOpacity', StyleSheet: { create: value => value } },
    'expo-image': { Image: 'Image' }, '@/components/BrandIcon': { Ionicons: 'Icon' }, ...extra,
  };
  function load(file) {
    file = resolve(native, file);
    if (Object.hasOwn(files, file)) return files[file];
    if (cache.has(file)) return cache.get(file);
    const loadedModule = { exports: {} };
    cache.set(file, loadedModule.exports);
    new Function('require', 'module', 'exports', compile(readFileSync(file, 'utf8')))(name => {
      if (Object.hasOwn(mocks, name)) return mocks[name];
      if (name.startsWith('.')) {
        const base = resolve(dirname(file), name);
        for (const extension of ['.ts', '.tsx']) if (existsSync(base + extension)) return load(base + extension);
      }
      throw Error('Unexpected transport/platform dependency in buyer presentation: ' + name);
    }, loadedModule, loadedModule.exports);
    return loadedModule.exports;
  }
  return load;
}
const pure = loader();
const { presentBuyerDamage } = pure('lib/buyerDamagePresentation.ts');
const { parseDamageReport, damageSchemaKind } = pure('lib/damageModelContract.ts');
const { getDamageModelById } = pure('lib/damageModelRegistry.ts');
const BIKE = { damageSchemaVersion: 2, damageModelId: 'motorcycle-v1' };
const SEDAN = { damageSchemaVersion: 2, damageModelId: 'sedan-v1' };
function record(modelId = 'motorcycle-v1', patch = {}) {
  const panel = getDamageModelById(modelId).panels[0];
  return { id: 'a04d9429-5244-490f-a360-e2955c663b89', part: panel.id, type: 'DENT - Saved seller note', size: 'SMALL',
    imageUrl: 'https://photos.example.invalid/saved.jpg', coords: { view: panel.view,
      surfacePoint: { ...panel.point }, referenceSchemaVersion: 2, referenceModelId: modelId }, ...patch };
}
const report = (records = [record()], binding = BIKE) => ({ ...binding, records });
const snapshot = (binding = BIKE) => ({ id: 'listing-a', ...binding, bodyType: 'SEDAN', exteriorGrade: 1 });
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const settle = async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); };
function nodes(value) {
  if (!value || typeof value === 'boolean') return [];
  if (Array.isArray(value)) return value.flatMap(nodes);
  if (typeof value !== 'object') return [];
  return [value, ...nodes(value.props?.children)];
}
function text(value) {
  if (value == null || typeof value === 'boolean') return '';
  if (Array.isArray(value)) return value.map(text).join(' ');
  if (typeof value === 'object') return text(value.props?.children);
  return String(value);
}

function renderBuyer(presentation, identityKey = 'owner-a:listing-a', existing) {
  const state = existing?.state ?? hooks();
  const component = existing?.component ?? loader(state.react)('components/damage/BuyerDamageViewer.tsx').BuyerDamageViewer;
  state.begin();
  const tree = component({ presentation, identityKey });
  state.flush();
  return { state, component, tree, nodes: nodes(tree), text: text(tree) };
}

function scopeHarness() {
  const state = hooks();
  const owner = stores();
  const { useNativeBuyerScope: renderScope } = loader(state.react, owner)('components/damage/BuyerDamageViewer.tsx');
  return { state, owner, render(entityId = 'listing:a') {
    state.begin(); const scope = renderScope(entityId); state.flush(); return scope;
  } };
}
function reportHarness(initial = {}) {
  const state = hooks();
  const { useNativeBuyerReport: renderReport } = loader(state.react)('components/damage/BuyerDamageViewer.tsx');
  const calls = [];
  const loadReport = id => { const next = deferred(); calls.push({ id, ...next }); return next.promise; };
  let input = { entityId: 'listing-a', identityKey: 'owner-a:listing-a', snapshot: snapshot(), enabled: true,
    isCurrent: () => true, loadReport, ...initial };
  return { state, calls, render(patch = {}) {
    input = { ...input, ...patch }; state.begin(); const result = renderReport(input); state.flush(); return result;
  } };
}

test('native buyer renders saved model identity, exact point, type, description and photos', () => {
  for (const damageModelId of ['motorcycle-v1', 'campervan-v1', 'motorhome-v1']) {
    const row = record(damageModelId);
    const binding = { damageSchemaVersion: 2, damageModelId };
    const presentation = presentBuyerDamage({ source: 'listing', snapshot: snapshot(binding), report: { status: 'success', value: report([row], binding) } });
    const result = renderBuyer(presentation);
    const viewer = result.nodes.find(node => node.type === 'NativeViewer');
    assert.equal(viewer.props.damageSchemaVersion, 2);
    assert.equal(viewer.props.damageModelId, damageModelId);
    assert.deepEqual(viewer.props.pins[0].point, row.coords.surfacePoint);
    assert.equal(viewer.props.onSurfaceTap, undefined);
    assert.equal(viewer.props.onReferenceSurfaceTap, undefined);
    assert.match(result.text, /DENT/);
    assert.match(result.text, /Saved seller note/);
    assert.match(result.text, /seller-reported damage entries/);
    assert.ok(result.nodes.some(node => node.type === 'Image' && node.props.source.uri === row.imageUrl));
  }
});

test('unsupported, missing and manual evidence stays readable without false clean or a fallback model', () => {
  for (const binding of [{ damageSchemaVersion: 91, damageModelId: 'future-model' },
    { damageSchemaVersion: 2 }, { damageSchemaVersion: 2, damageModelId: null }]) {
    const presentation = presentBuyerDamage({ source: 'purchase', snapshot: { ...binding, bodyType: 'SEDAN', damage: [record()] } });
    const result = renderBuyer(presentation);
    assert.equal(result.nodes.some(node => node.type === 'NativeViewer'), false);
    assert.match(result.text, /Saved seller note/);
    assert.doesNotMatch(result.text, /No damage reported|Excellent|0 damage/);
    assert.equal(presentation.canGrade, false);
  }
  for (const damage of [undefined, null, 'unreadable', {}]) {
    const result = renderBuyer(presentBuyerDamage({ source: 'purchase', snapshot: { ...BIKE, damage } }));
    assert.doesNotMatch(result.text, /No damage reported|Excellent|0 damage/);
    assert.ok(result.text.length > 0);
  }
});

test('native photo and selection cannot survive a different report or owner before effect cleanup', () => {
  const row = record();
  const original = presentBuyerDamage({ source: 'purchase', snapshot: { ...BIKE, damage: [row] } });
  let result = renderBuyer(original);
  result.nodes.find(node => node.type === 'TouchableOpacity' && node.props.accessibilityLabel?.startsWith('View damage:')).props.onPress();
  result = renderBuyer(original, 'owner-a:listing-a', result);
  assert.equal(result.nodes.find(node => node.type === 'Lightbox').props.visible, true);
  const next = renderBuyer(original, 'owner-b:listing-a', result);
  assert.equal(next.nodes.find(node => node.type === 'Lightbox').props.visible, false);
  assert.equal(next.nodes.find(node => node.type === 'NativeViewer').props.selectedDamageId, null);
  const replaced = presentBuyerDamage({ source: 'purchase', snapshot: { ...BIKE, damage: [{ ...row }] } });
  assert.equal(renderBuyer(replaced, 'owner-a:listing-a', result).nodes.find(node => node.type === 'Lightbox').props.visible, false);
});

test('missing row IDs are never selected by the default null selection', () => {
  const result = renderBuyer(presentBuyerDamage({ source: 'purchase', snapshot: { ...BIKE, damage: [record('motorcycle-v1', { id: null })] } }));
  const row = result.nodes.find(node => node.type === 'TouchableOpacity' && node.props.accessibilityLabel?.startsWith('View damage:'));
  assert.equal(row.props.style[1], false);
});

test('native report loading and failed refresh retain verified rows/pins with explicit uncertainty', async () => {
  const h = reportHarness();
  h.render(); h.calls[0].resolve(report()); await settle();
  let result = h.render(); assert.equal(result.presentation.canGrade, true);
  result.retry(); result = h.render();
  assert.equal(result.presentation.availability, 'partial');
  assert.equal(result.presentation.pins.length, 1);
  assert.equal(result.presentation.canGrade, false);
  assert.match(renderBuyer(result.presentation).text, /Saved seller note/);
  h.calls[1].reject(Error('offline')); await settle(); result = h.render();
  assert.equal(result.presentation.pins.length, 1);
  assert.equal(result.presentation.canSayNoDamage, false);
  assert.match(result.presentation.reason, /refresh|previous|loaded|latest/i);
});

test('an empty verified report cannot claim no damage during a refresh or error', async () => {
  const h = reportHarness(); h.render(); h.calls[0].resolve(report([])); await settle();
  let result = h.render(); assert.equal(result.presentation.canSayNoDamage, true);
  result.retry(); result = h.render(); assert.equal(result.presentation.canSayNoDamage, false);
  h.calls[1].reject(Error('offline')); await settle();
  assert.equal(h.render().presentation.canSayNoDamage, false);
});

test('unknown, missing, mismatched and malformed empty refreshes retain prior evidence; verified empty replaces it', async () => {
  const bad = [
    parseDamageReport({ success: true, damageSchemaVersion: 2, data: [] }),
    parseDamageReport({ success: true, damageSchemaVersion: 77, damageModelId: 'future', data: [] }),
    report([], SEDAN), { ...BIKE, records: {} },
  ];
  for (const incoming of bad) {
    const h = reportHarness(); h.render(); const saved = report(); h.calls[0].resolve(saved); await settle();
    let result = h.render(); result.retry(); h.render(); h.calls[1].resolve(incoming); await settle();
    result = h.render(); assert.equal(result.presentation.records.length, 1);
    assert.equal(result.presentation.stale, true); assert.equal(result.presentation.canGrade, false);
    result.retry(); h.render(); h.calls[2].resolve(report([])); await settle();
    result = h.render(); assert.equal(result.presentation.records.length, 0);
    assert.equal(result.presentation.canSayNoDamage, true);
  }
});

test('first unsupported and partial native reports keep readable evidence without grade claims', async () => {
  for (const value of [report([record()], { damageSchemaVersion: 80, damageModelId: 'future' }), report([record(), null])]) {
    const h = reportHarness(); h.render(); h.calls[0].resolve(value); await settle();
    const result = h.render(); assert.equal(result.presentation.records.length >= 1, true);
    assert.equal(result.presentation.canGrade, false); assert.match(renderBuyer(result.presentation).text, /Saved seller note/);
  }
});

test('report fetching waits for a canonical detail and uses its identity instead of a preloaded body label', () => {
  const h = reportHarness({ enabled: false, snapshot: { ...snapshot(), bodyType: 'SUV' } });
  const pending = h.render(); assert.equal(h.calls.length, 0);
  assert.equal(pending.presentation.canRenderModel, false);
  h.render({ enabled: true, snapshot: snapshot() }); assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].id, 'listing-a');
});

test('native report promises cannot write after unmount or replace a newer retry', async () => {
  const h = reportHarness(); let result = h.render(); result.retry(); h.render();
  h.calls[1].resolve(report([])); await settle(); h.calls[0].resolve(report()); await settle();
  assert.equal(h.render().presentation.canSayNoDamage, true);
  result = h.render(); result.retry(); h.render();
  h.state.unmount(); const before = h.state.writes.length;
  h.calls[2].resolve(report()); await settle(); assert.equal(h.state.writes.length, before);
});

test('native scope invalidates account/workspace changes immediately and pending auth at layout commit', () => {
  const h = scopeHarness(); const first = h.render(); assert.equal(first.isCurrent(), true);
  h.owner.auth.user = { id: 'owner-b' }; assert.equal(first.isCurrent(), false);
  assert.equal(h.render().pending, true, 'Do not bind another account to a prior workspace');
  h.owner.workspace.userId = 'owner-b'; h.owner.workspace.generation++;
  const second = h.render(); assert.notEqual(second.identityKey, first.identityKey); assert.equal(second.isCurrent(), true);
  h.owner.workspace.generation++; assert.equal(second.isCurrent(), false);
  const third = h.render(); h.owner.auth.isLoading = true;
  assert.equal(third.isCurrent(), false); assert.equal(h.render().pending, true);
  h.owner.auth.isLoading = false; const final = h.render(); h.state.unmount(); assert.equal(final.isCurrent(), false);
});

test('same-route late report responses cannot write into a changed native account or workspace', async () => {
  for (const mutate of [h => { h.owner.auth.user = { id: 'owner-b' }; }, h => { h.owner.workspace.generation++; }]) {
    const scope = scopeHarness(); const current = scope.render();
    const h = reportHarness({ identityKey: current.identityKey, isCurrent: current.isCurrent });
    h.render(); const before = h.state.writes.length; mutate(scope);
    h.calls[0].resolve(report()); await settle(); assert.equal(h.state.writes.length, before);
  }
});

// Execute the actual caller AST, keeping transport/platform dependencies mocked.
const sourceFiles = new Map();
function sourceFile(file) {
  if (!sourceFiles.has(file)) sourceFiles.set(file, ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX));
  return sourceFiles.get(file);
}
function declaration(file, name) {
  const source = sourceFile(file); let found;
  function visit(node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === name) found = node;
    if (!found) ts.forEachChild(node, visit);
  }
  visit(source); assert.ok(found, 'Actual declaration must exist: ' + name); return found;
}
function execute(source, context) {
  const loadedModule = { exports: {} };
  new Function(...Object.keys(context), 'require', 'module', 'exports', compile(source))(
    ...Object.values(context), name => { if (name === 'react/jsx-runtime') return nodeRequire(name); throw Error('Unexpected import ' + name); }, loadedModule, loadedModule.exports);
  return loadedModule.exports;
}
const RETAIL = 'screens/vehicle/VehicleDetailScreen.tsx';
const AUCTION = 'screens/vehicle/AuctionDetailScreen.tsx';
const PURCHASE = 'screens/main/DealerPurchaseDetailScreen.tsx';

function canonicalRetailHarness(scope = () => true) {
  const state = hooks(); const source = sourceFile(RETAIL);
  const body = declaration(RETAIL, 'VehicleDetailContent').initializer.body;
  const pieces = body.statements.filter(statement => /const \[(?:fullVehicleFacts|vehicleFactsState|vehicleFactsAttempt),/.test(statement.getText(source))
    || ts.isExpressionStatement(statement) && statement.getText(source).includes('getRawListingById(listing.id)'));
  const guard = body.statements.find(statement => ts.isIfStatement(statement) && statement.expression.getText(source).includes("vehicleFactsState !== 'loaded'"));
  assert.ok(guard); assert.equal(pieces.length, 4);
  const calls = [];
  const render = execute(`exports.render = function(listing) { ${pieces.map(s => s.getText(source)).join('\n')}
    ${guard.getText(source)} return { verified: fullVehicleFacts }; };`, {
    ...ui, ...state.react, isCurrent: scope, navigation: { goBack() {} },
    getRawListingById: id => { const next = deferred(); calls.push({ id, ...next }); return next.promise; },
  }).render;
  return { state, calls, render(listing = snapshot()) { state.begin(); const result = render(listing); state.flush(); return result; } };
}

test('actual retail caller rejects preloaded cards after failed, missing or wrong-ID canonical detail', async () => {
  for (const value of [null, { ...snapshot(), id: 'other-listing' }]) {
    const h = canonicalRetailHarness(); assert.equal(h.render().verified, undefined);
    h.calls[0].resolve(value); await settle(); const blocked = h.render();
    assert.equal(blocked.verified, undefined); assert.match(text(blocked), /Complete vehicle details are unavailable/);
    assert.equal(nodes(blocked).some(node => node.type === 'NativeViewer'), false);
  }
  const h = canonicalRetailHarness(); h.render(); h.calls[0].reject(Error('409: update required')); await settle();
  assert.match(text(h.render()), /update the app/);
});

test('actual retail caller only accepts the requested canonical record and rejects late owner completion', async () => {
  const h = canonicalRetailHarness(); h.render(); const saved = snapshot(); h.calls[0].resolve(saved); await settle();
  assert.strictEqual(h.render().verified, saved);
  const scope = scopeHarness(); const current = scope.render();
  const late = canonicalRetailHarness(current.isCurrent); late.render(); const before = late.state.writes.length;
  scope.owner.auth.user = { id: 'other-owner' }; late.calls[0].resolve(saved); await settle();
  assert.equal(late.state.writes.length, before);
});

function auctionLoadHarness(scope = () => true) {
  const source = sourceFile(AUCTION); const state = hooks(); const calls = []; const writes = [];
  const code = declaration(AUCTION, 'loadAuction').getText(source);
  const setters = [...new Set(code.match(/\bset[A-Z]\w*(?=\()/g))];
  const context = Object.fromEntries(setters.map(name => [name, value => writes.push({ name, value })]));
  const create = execute(`exports.create = function() { const ${declaration(AUCTION, 'auctionLoadRequest').getText(source)};
    const ${code}; return loadAuction; };`, { ...state.react, ...context,
    isCurrent: scope, auctionId: 'auction-a', businessUserId: 'owner-a',
    getAuction: id => { const next = deferred(); calls.push({ id, ...next }); return next.promise; },
  }).create;
  state.begin(); const load = create(); state.flush(); return { calls, writes, load };
}
const auction = patch => ({ id: 'auction-a', ...patch, status: 'ACTIVE', endTime: '2027-01-10T10:00:00Z', startTime: '2027-01-01T10:00:00Z',
  listing: { ...snapshot(), bids: [] }, reservePrice: 1000 });

test('actual auction loader rejects wrong auction identity and returns actionable detail failures', async () => {
  const h = auctionLoadHarness(); const pending = h.load();
  h.calls[0].resolve(auction({ id: 'wrong-auction' })); await pending;
  assert.equal(h.writes.some(write => write.name === 'setAuction'), false);
  assert.match(h.writes.find(write => write.name === 'setLoadError' && write.value)?.value, /do not match/);
  const failed = auctionLoadHarness(); const failure = failed.load(); failed.calls[0].reject(Error('Update this app to view the vehicle model.')); await failure;
  assert.match(failed.writes.find(write => write.name === 'setLoadError' && write.value)?.value, /Update this app/);
});

test('actual auction loader ignores older retry and same-URL previous-account responses', async () => {
  const h = auctionLoadHarness(); const first = h.load(); const second = h.load();
  const latest = auction(); h.calls[1].resolve(latest); await second; const before = h.writes.length;
  h.calls[0].resolve(auction()); await first; assert.equal(h.writes.length, before);
  const scope = scopeHarness(); const current = scope.render('auction:a'); const late = auctionLoadHarness(current.isCurrent);
  const pending = late.load(); const count = late.writes.length;
  scope.owner.auth.user = { id: 'owner-b' }; late.calls[0].resolve(auction()); await pending;
  assert.equal(late.writes.length, count);
});

test('actual native condition JSX gates grades and preserves legacy leisure exclusion', () => {
  for (const file of [RETAIL, AUCTION]) {
    const source = sourceFile(file); let grade, viewer;
    function visit(node) {
      if (ts.isJsxExpression(node) && node.expression) {
        const value = node.expression.getText(source);
        if (value.startsWith('damagePresentation.canGrade &&')) grade = value;
        if (value.includes('damageSchemaKind(') && value.includes('<BuyerDamageViewer')) viewer = value;
      }
      ts.forEachChild(node, visit);
    }
    visit(source); assert.ok(grade); assert.ok(viewer);
    for (const bodyType of ['CARAVAN', 'CAMPERVAN']) for (const version of [null, 1, 2]) {
      const binding = version === 2 ? { damageSchemaVersion: 2, damageModelId: bodyType === 'CARAVAN' ? 'caravan-v1' : 'campervan-v1' } : { damageSchemaVersion: version };
      const saved = { ...snapshot(binding), bodyType, damageRecords: [] };
      const damagePresentation = presentBuyerDamage({ source: 'listing', snapshot: saved });
      const result = execute(`exports.tree = [${grade}, ${viewer}];`, {
        ...ui, View: 'View', GradeChip: 'GradeChip', BuyerDamageViewer: 'BuyerDamageViewer', damageSchemaKind,
        fullVehicleFacts: saved, listing: { bodyTypeRaw: bodyType }, auction: { listing: saved },
        damagePresentation, identityKey: 'scope', fetchDamageRecords() {},
      }).tree;
      assert.equal(nodes(result).some(node => node.type === 'BuyerDamageViewer'), version === 2);
      const unavailable = execute(`exports.tree = ${grade};`, { ...ui, View: 'View', GradeChip: 'GradeChip',
        damagePresentation: { ...damagePresentation, canGrade: false } }).tree;
      assert.equal(nodes(unavailable).some(node => node.type === 'GradeChip'), false);
    }
  }
});

test('actual purchase caller presents its own raw snapshot and does not request live damage', () => {
  const source = sourceFile(PURCHASE);
  const d = declaration(PURCHASE, 'damagePresentation');
  assert.equal(d.initializer.getText(source), "presentBuyerDamage({ source: 'purchase', snapshot: detail?.listingRecord })");
  for (const origin of ['CURRENT_LISTING', 'PURCHASE_SNAPSHOT']) {
    const own = { ...BIKE, source: origin, damage: [record()] };
    const value = execute(`const ${d.getText(source)}; exports.value = damagePresentation;`, {
      presentBuyerDamage, detail: { listingRecord: own, listing: { ...SEDAN, damageRecords: [] } },
    }).value;
    assert.equal(value.snapshotSource, origin); assert.equal(value.viewerProvenance.damageModelId, 'motorcycle-v1');
    assert.strictEqual(value.rawRecordValue, own.damage);
  }
  assert.doesNotMatch(read(PURCHASE), /getDamageReport|getAuctionDamageReport|getRawListingById/);
});

test('actual native screen wrappers remount owner/route state and hide it while authentication is pending', () => {
  for (const [file, name, child] of [[RETAIL, 'VehicleDetailScreen', 'VehicleDetailContent'],
    [AUCTION, 'AuctionDetailScreen', 'AuctionDetailContent'], [PURCHASE, 'DealerPurchaseDetailScreen', 'RecordedPurchaseDetailScreen']]) {
    const state = hooks(); const owner = stores();
    const { useNativeBuyerScope } = loader(state.react, owner)('components/damage/BuyerDamageViewer.tsx');
    let saleId = 'sale-a';
    const wrapper = execute(`const ${declaration(file, name).getText(sourceFile(file))}; exports.render = ${name};`, {
      ...ui, useNativeBuyerScope, [child]: child, AuctionDetailSkeleton: 'AuctionDetailSkeleton',
      ReconciledPurchaseScreen: 'ReconciledPurchaseScreen', useRoute: () => ({ params: { saleId } }),
    }).render;
    const render = (id = 'listing-a') => {
      state.begin(); const result = wrapper({ route: { params: { listing: { id, auctionId: 'auction-' + id } } }, navigation: {} });
      state.flush(); return result;
    };
    const first = render(); assert.equal(first.type, child); assert.equal(first.props.isCurrent(), true);
    owner.auth.isLoading = true; const pending = render();
    assert.notEqual(pending.type, child); assert.equal(first.props.isCurrent(), false);
    owner.auth.isLoading = false; owner.auth.user = { id: 'owner-b' };
    owner.workspace.userId = 'owner-b'; owner.workspace.generation++;
    const next = render(); assert.notEqual(next.key, first.key); assert.equal(next.props.isCurrent(), true);
    saleId = 'sale-b'; const routed = render('listing-b'); assert.notEqual(routed.key, next.key);
    assert.equal(next.props.isCurrent(), false); state.unmount(); assert.equal(routed.props.isCurrent(), false);
  }
});

function purchaseLoadHarness(scope = () => true) {
  const source = sourceFile(PURCHASE); const state = hooks(); const calls = []; const writes = [];
  const code = declaration(PURCHASE, 'load').getText(source);
  const setters = [...new Set(code.match(/\bset[A-Z]\w*(?=\()/g))];
  const context = Object.fromEntries(setters.map(name => [name, value => writes.push({ name, value })]));
  const create = execute(`exports.create = function() { const ${declaration(PURCHASE, 'purchaseRequest').getText(source)};
    const ${code}; return load; };`, { ...state.react, ...context, isCurrent: scope, saleId: 'sale-a',
    apiClient: path => { const next = deferred(); calls.push({ path, ...next }); return next.promise; },
  }).create;
  state.begin(); const load = create(); state.flush(); return { calls, writes, load };
}

test('actual purchase transport reads only its fee-gated endpoints and rejects another sale identity', async () => {
  const h = purchaseLoadHarness(); const pending = h.load();
  assert.deepEqual(h.calls.map(call => call.path), ['/dealers/purchases/sale-a', '/dealers/purchases/sale-a/seller']);
  h.calls[0].resolve({ data: { id: 'other-sale', listingRecord: { ...BIKE, damage: [record()] } } });
  h.calls[1].resolve({ data: { sellerPhone: 'private-other-contact' } }); await pending;
  assert.equal(h.writes.find(write => write.name === 'setDetail')?.value, null);
  assert.equal(h.writes.find(write => write.name === 'setSeller')?.value, null);
  assert.ok(h.writes.some(write => write.name === 'setError' && write.value));
});

test('actual purchase transport cannot install prior-account data or an older refresh', async () => {
  const scope = scopeHarness(); const current = scope.render('purchase:sale-a'); const h = purchaseLoadHarness(current.isCurrent);
  const pending = h.load(); const before = h.writes.length;
  scope.owner.workspace.generation++;
  h.calls[0].resolve({ data: { id: 'sale-a' } }); h.calls[1].resolve({ data: { sellerPhone: 'private-old-contact' } });
  await pending; assert.equal(h.writes.length, before);
  const retry = purchaseLoadHarness(); const old = retry.load(); const latest = retry.load();
  retry.calls[2].resolve({ data: { id: 'sale-a', revision: 'latest' } }); retry.calls[3].resolve({ data: { sellerPhone: 'latest' } });
  await latest; const writes = retry.writes.length;
  retry.calls[0].resolve({ data: { id: 'sale-a', revision: 'old' } }); retry.calls[1].resolve({ data: { sellerPhone: 'old' } });
  await old; assert.equal(retry.writes.length, writes);
});

test('actual purchase provenance copy keeps captured and current sources visibly distinct', () => {
  const source = sourceFile(PURCHASE); let disclosure;
  function visit(node) {
    if (ts.isJsxElement(node) && node.getText(source).startsWith('<Text style={r.source')
      && node.getText(source).includes('Current listing')) disclosure = node.getText(source);
    ts.forEachChild(node, visit);
  }
  visit(source); assert.ok(disclosure);
  for (const origin of ['CURRENT_LISTING', 'PURCHASE_SNAPSHOT']) {
    const tree = execute(`exports.tree = ${disclosure};`, { ...ui,
      r: { source: origin, capturedAt: '2027-01-01', lastUpdatedAt: '2027-01-02' },
      detail: { purchasedAt: '2027-01-01' }, date: value => value, dateTime: value => value,
    }).tree;
    assert.match(text(tree), origin === 'CURRENT_LISTING' ? /Current listing.*seller may have changed it/ : /Saved when you bought.*Later changes by the seller don't affect it/);
  }
});
