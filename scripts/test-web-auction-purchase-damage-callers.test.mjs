import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const nodeRequire = createRequire(import.meta.url);
const realReact = nodeRequire('react');
const read = file => readFileSync(resolve(root, file), 'utf8');
const compile = source => ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
    jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
}).outputText;

function moduleLoader(overrides = {}, browser) {
  const cache = new Map();
  const mocks = {
    'next/dynamic': () => 'TestVehicleViewer',
    'next/image': 'TestImage',
    'lucide-react': new Proxy({}, { get: (_, name) => String(name) }),
    '@/components/features/ImageLightbox': { ImageLightbox: 'TestLightbox' },
    '@/components/listing/ThreeDErrorBoundary': { ThreeDErrorBoundary: 'TestErrorBoundary' },
    ...overrides,
  };
  function load(file) {
    file = resolve(root, file);
    if (cache.has(file)) return cache.get(file);
    const loadedModule = { exports: {} };
    cache.set(file, loadedModule.exports);
    new Function('require', 'module', 'exports', 'fetch', 'window', compile(readFileSync(file, 'utf8')))(name => {
      if (Object.hasOwn(mocks, name)) return mocks[name];
      if (name.startsWith('.') || name.startsWith('@/')) {
        assert.doesNotMatch(name, /(?:damageApi|listingApi|apiClient|auctionApi)$/, 'Purchase presentation must not read a live listing');
        const base = name.startsWith('@/') ? resolve(root, 'src', name.slice(2)) : resolve(dirname(file), name);
        for (const extension of ['.ts', '.tsx']) {
          try { return load(base + extension); } catch (error) { if (error.code !== 'ENOENT') throw error; }
        }
        throw Error('Missing local module: ' + name);
      }
      if (name === 'react' || name === 'react/jsx-runtime') return nodeRequire(name);
      throw Error('Unexpected live/platform dependency: ' + name);
    }, loadedModule, loadedModule.exports, () => { throw Error('No network reads are allowed in a purchase record'); }, browser);
    return loadedModule.exports;
  }
  return load;
}

const load = moduleLoader();
const { presentBuyerDamage } = load('src/lib/buyerDamagePresentation.ts');
const { damageSchemaKind, parseDamageReport } = load('src/lib/damageModelContract.ts');
const { getDamageModelById } = load('src/lib/damageModelRegistry.ts');
const BIKE = { damageSchemaVersion: 2, damageModelId: 'motorcycle-v1' };
const SEDAN = { damageSchemaVersion: 2, damageModelId: 'sedan-v1' };

function frozen(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(frozen);
    Object.freeze(value);
  }
  return value;
}

function wireRecord(modelId = 'motorcycle-v1', overrides = {}) {
  const panel = getDamageModelById(modelId).panels[0];
  return {
    id: '7a12a8f0-a032-4ee2-978b-3d6c53a6ea74', part: panel.id,
    type: 'SCRATCH - Retained seller description', size: 'SMALL',
    imageUrl: 'https://images.example.invalid/saved-damage.jpg',
    coords: { x: 33, y: 44, view: panel.view, surfacePoint: { ...panel.point },
      referenceSchemaVersion: 2, referenceModelId: modelId, customMetadata: 'retained' },
    ...overrides,
  };
}

function hooks() {
  const cells = [];
  const effects = [];
  const cleanups = [];
  const writes = [];
  let cursor = 0;
  let effectCursor = 0;
  let pending = [];
  function scheduleEffect(callback, dependencies) {
    const index = effectCursor++;
    if (!effects[index] || dependencies.some((value, i) => !Object.is(value, effects[index][i]))) pending.push(() => {
      cleanups[index]?.();
      cleanups[index] = callback();
    });
    effects[index] = dependencies;
  }
  return {
    writes,
    begin() { cursor = 0; effectCursor = 0; },
    flush() { const callbacks = pending; pending = []; callbacks.forEach(callback => callback()); },
    react: {
      ...realReact,
      useState(initial) {
        const index = cursor++;
        if (!(index in cells)) cells[index] = typeof initial === 'function' ? initial() : initial;
        return [cells[index], value => {
          cells[index] = typeof value === 'function' ? value(cells[index]) : value;
          writes.push({ index, value: cells[index] });
        }];
      },
      useRef(initial) {
        const index = cursor++;
        if (!(index in cells)) cells[index] = { current: initial };
        return cells[index];
      },
      useMemo: callback => callback(),
      useCallback: callback => callback,
      use: value => value,
      useEffect: scheduleEffect,
      useLayoutEffect: scheduleEffect,
    },
  };
}

function elements(tree) {
  if (tree == null || typeof tree === 'boolean') return [];
  if (Array.isArray(tree)) return tree.flatMap(elements);
  if (typeof tree !== 'object') return [];
  if (typeof tree.type === 'function') return elements(tree.type(tree.props));
  return [tree, ...elements(tree.props?.children)];
}
function text(tree) {
  if (tree == null || typeof tree === 'boolean') return '';
  if (Array.isArray(tree)) return tree.map(text).join(' ');
  if (typeof tree !== 'object') return String(tree);
  if (typeof tree.type === 'function') return text(tree.type(tree.props));
  return text(tree.props?.children);
}
const find = (tree, predicate) => elements(tree).find(predicate);
const modelNode = tree => find(tree, node => node.type === 'TestVehicleViewer');
const turn = () => new Promise(setImmediate);

// Extract the actual auction request effect, state and condition section. The
// real presentation helper runs; only transport and platform rendering are mocked.
const auctionText = read('src/app/auctions/live/[id]/page.tsx');
const auctionSource = ts.createSourceFile('Auction.tsx', auctionText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const auctionWrapper = auctionSource.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'LiveAuctionPage');
const auctionComponent = auctionSource.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'LiveAuctionContent');
assert.ok(auctionComponent?.body);
function auctionDeclaration(name) {
  for (const statement of auctionComponent.body.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    const declaration = statement.declarationList.declarations.find(item => ts.isIdentifier(item.name)
      ? item.name.text === name : ts.isArrayBindingPattern(item.name)
        && item.name.elements.some(element => ts.isBindingElement(element) && element.name.getText(auctionSource) === name));
    if (declaration) return 'const ' + declaration.getText(auctionSource) + ';';
  }
  throw Error('Missing auction declaration: ' + name);
}
let damageEffect;
let damageSection;
function findAuctionNodes(node) {
  if (ts.isCallExpression(node) && node.expression.getText(auctionSource) === 'React.useEffect'
    && node.arguments[0]?.getText(auctionSource).includes('getAuctionDamageReport(auctionId)')) damageEffect = node.arguments[0];
  if (ts.isJsxExpression(node) && node.expression?.getText(auctionSource).startsWith("(!['CARAVAN', 'CAMPERVAN']")
    && node.expression.getText(auctionSource).includes('damagePresentation.canGrade')) damageSection = node.expression;
  ts.forEachChild(node, findAuctionNodes);
}
findAuctionNodes(auctionComponent);
assert.ok(damageEffect && damageSection, 'The actual auction report request and condition section must be testable');
const auctionDeclarations = [
  'auctionDamage', 'damageRetryCount', 'currentDamageAuctionRef', 'currentDamageListingRef', 'damageRequestRef', 'selectedDamageId',
  'damageLightboxOpen', 'damageLightboxIndex', 'currentAuctionDamage', 'damagePresentation',
  'damageRecords', 'damageImages', 'buyerDamagePins',
].map(auctionDeclaration).join('\n');
const currentRouteAssignment = auctionComponent.body.statements.find(statement => ts.isExpressionStatement(statement)
  && statement.expression.getText(auctionSource) === 'currentDamageAuctionRef.current = params.id');
assert.ok(currentRouteAssignment);
const currentListingAssignment = auctionComponent.body.statements.find(statement => ts.isExpressionStatement(statement)
  && statement.expression.getText(auctionSource) === 'currentDamageListingRef.current = auction?.listing');
assert.ok(currentListingAssignment);
const auctionCode = compile(auctionDeclarations + '\n' + currentRouteAssignment.getText(auctionSource)
  + '\n' + currentListingAssignment.getText(auctionSource)
  + '\nconst loadDamage = ' + damageEffect.getText(auctionSource) + ';'
  + '\nconst section = ' + damageSection.getText(auctionSource) + ';')
  + '\nreturn { loadDamage, section, auctionDamage, damagePresentation, currentAuctionDamage };';

function auctionScopeHarness() {
  const state = hooks();
  const saved = new Map();
  const browser = { location: { pathname: '/auctions/live/auction-a' },
    sessionStorage: { getItem: key => saved.get(key) ?? null } };
  const { getSellerDraftWorkspace } = moduleLoader({}, browser)('src/lib/sellerDraftWorkspace.ts');
  let ownerId = 'owner-a';
  let loading = false;
  const context = { React: state.react, require: nodeRequire, exports: {},
    useAuth: () => ({ user: ownerId ? { id: ownerId } : null, loading }),
    getAuctionViewerWorkspace: getSellerDraftWorkspace, LiveAuctionContent: 'TestAuctionContent' };
  const renderPage = new Function(...Object.keys(context),
    compile(auctionWrapper.getText(auctionSource).replace(/^export default /, '')) + '\nreturn LiveAuctionPage;')(...Object.values(context));
  return {
    selectWorkspace(workspace, userId = ownerId) {
      saved.set('carmazium-workspace-v1', JSON.stringify({ userId, id: workspace }));
    },
    render(routeId, nextOwner, pending) {
      ownerId = nextOwner; loading = pending;
      browser.location.pathname = '/auctions/live/' + routeId;
      state.begin();
      const page = renderPage({ params: { id: routeId } });
      state.flush(); // Commit layout effects before paint or queued transport continuations.
      return page;
    },
  };
}

function auctionHarness(options = {}) {
  let state = hooks();
  const scope = auctionScopeHarness();
  const states = [];
  let contentKey;
  const requests = [];
  let routeId = options.routeId ?? 'auction-a';
  let ownerId = options.ownerId ?? 'owner-a';
  let authLoading = false;
  if (options.workspace) scope.selectWorkspace(options.workspace, ownerId);
  let auction = { id: routeId, status: 'ACTIVE', listing: { ...BIKE, bodyType: '', vehicleType: 'MOTORCYCLE', exteriorGrade: 2, ...options.listing } };
  const render = (changes = {}) => {
    routeId = changes.routeId ?? routeId;
    auction = changes.auction ?? auction;
    ownerId = changes.ownerId ?? ownerId;
    authLoading = changes.authLoading ?? authLoading;
    if (changes.workspace) scope.selectWorkspace(changes.workspace, ownerId);
    const page = scope.render(routeId, ownerId, authLoading);
    if (page.type !== 'TestAuctionContent') return { page, section: null };
    if (contentKey !== page.key) {
      contentKey = page.key;
      state = hooks();
      states.push(state);
    }
    state.begin();
    const context = {
      React: state.react, params: { id: routeId }, auction, presentBuyerDamage, damageSchemaKind,
      viewerScope: page.props.viewerScope, isScopeCurrent: page.props.isScopeCurrent,
      require: nodeRequire, exports: {}, ThreeDErrorBoundary: 'TestErrorBoundary', ThreeDVehicleViewer: 'TestVehicleViewer',
      TriangleAlert: 'TestAlert', Image: 'TestImage',
      getAuctionDamageReport: id => new Promise((resolve, reject) => requests.push({ id, resolve, reject })),
    };
    return { ...new Function(...Object.keys(context), auctionCode)(...Object.values(context)), page };
  };
  return { render, requests, states, selectWorkspace: scope.selectWorkspace, get auction() { return auction; } };
}

test('auction passes the saved report binding and exact evidence to its viewer', async () => {
  const h = auctionHarness({ listing: { bodyType: 'SEDAN' } });
  h.render().loadDamage();
  const raw = frozen(wireRecord());
  h.requests[0].resolve({ ...BIKE, records: [raw] });
  await turn();
  const result = h.render();
  const model = modelNode(result.section);
  assert.ok(model);
  assert.equal(model.props.damageSchemaVersion, 2);
  assert.equal(model.props.damageModelId, 'motorcycle-v1');
  assert.equal(model.props.damagePins[0].id, raw.id);
  assert.deepEqual(model.props.damagePins[0].point, raw.coords.surfacePoint);
  assert.match(text(result.section), /SCRATCH/);
  assert.match(text(result.section), /Retained seller description/);
  assert.match(text(result.section), /Reported damage grade/);
  assert.match(text(result.section), /count of seller-reported damage entries/);
});

test('same-auction status refresh and failure retain verified evidence with explicit stale status', async () => {
  const h = auctionHarness();
  h.render().loadDamage();
  h.requests[0].resolve({ ...BIKE, records: [wireRecord()] });
  await turn();
  const ready = h.render();
  assert.equal(ready.damagePresentation.canGrade, true);
  h.render({ auction: { ...h.auction, status: 'ENDED' } }).loadDamage();
  const refreshing = h.render();
  assert.equal(refreshing.damagePresentation.records.length, 1);
  assert.equal(refreshing.damagePresentation.pins.length, 1);
  assert.equal(refreshing.damagePresentation.canGrade, false);
  assert.equal(refreshing.damagePresentation.canSayNoDamage, false);
  assert.ok(refreshing.damagePresentation.reason);
  h.requests[1].reject(Error('Synthetic refresh failure'));
  await turn();
  const failed = h.render();
  assert.equal(failed.damagePresentation.records.length, 1);
  assert.equal(failed.damagePresentation.pins.length, 1);
  assert.ok(find(failed.section, node => node.props?.role === 'status'));
  assert.ok(find(failed.section, node => node.type === 'button' && text(node) === 'Retry damage details'));
  assert.doesNotMatch(text(failed.section), /No damage reported|Exterior grade/);
});

test('a previously empty report cannot imply clean condition while refreshing or after failure', async () => {
  const h = auctionHarness({ listing: { exteriorGrade: 1 } });
  h.render().loadDamage();
  h.requests[0].resolve({ ...BIKE, records: [] });
  await turn();
  assert.match(text(h.render().section), /No damage reported by the seller/);
  h.render().loadDamage();
  assert.doesNotMatch(text(h.render().section), /No damage reported|Exterior grade/);
  h.requests[1].reject(Error('Synthetic failure'));
  await turn();
  assert.doesNotMatch(text(h.render().section), /No damage reported|Exterior grade/);
});

test('an unusable refresh cannot replace prior auction evidence with an unverified empty report', async () => {
  for (const invalid of [
    parseDamageReport({ success: true, data: [], damageSchemaVersion: 2 }),
    parseDamageReport({ success: true, data: [], damageSchemaVersion: 3, damageModelId: 'motorcycle-v1' }),
    parseDamageReport({ success: true, data: [], ...SEDAN }),
    { records: {}, ...BIKE },
  ]) {
    const h = auctionHarness();
    h.render().loadDamage();
    const original = frozen({ ...BIKE, records: [wireRecord()] });
    h.requests[0].resolve(original);
    await turn();
    h.render().loadDamage();
    h.requests[1].resolve(invalid);
    await turn();
    const result = h.render();
    assert.equal(result.auctionDamage.value, original);
    assert.equal(result.auctionDamage.status, 'error');
    assert.equal(result.damagePresentation.records.length, 1);
    assert.equal(result.damagePresentation.canGrade, false);
    assert.equal(result.damagePresentation.canSayNoDamage, false);
    assert.match(text(result.section), /Retained seller description/);
    assert.ok(find(result.section, node => node.type === 'TestImage'));

    // A subsequent compatible empty report is authoritative and may replace it.
    h.render().loadDamage();
    h.requests[2].resolve({ ...BIKE, records: [] });
    await turn();
    assert.equal(h.render().damagePresentation.canSayNoDamage, true);
  }
});

test('the first unsupported auction response retains its readable rows without a model', async () => {
  const h = auctionHarness();
  h.render().loadDamage();
  h.requests[0].resolve({ damageSchemaVersion: 3, damageModelId: 'motorcycle-v1', records: [wireRecord()] });
  await turn();
  const result = h.render();
  assert.equal(result.damagePresentation.records.length, 1);
  assert.equal(modelNode(result.section), undefined);
  assert.match(text(result.section), /Retained seller description/);
  assert.equal(result.damagePresentation.canSayNoDamage, false);
});

test('a late report from another route cannot attach even before effect cleanup runs', async () => {
  const h = auctionHarness();
  h.render().loadDamage();
  const b = { ...h.auction, id: 'auction-b', listing: { ...h.auction.listing, ...SEDAN } };
  const next = h.render({ routeId: 'auction-b', auction: b });
  assert.equal(next.damagePresentation.records.length, 0);
  next.loadDamage();
  h.requests[0].resolve({ ...BIKE, records: [wireRecord()] });
  await turn();
  assert.equal(h.render().auctionDamage.auctionId, 'auction-b');
  assert.equal(h.render().damagePresentation.records.length, 0);
  h.requests[1].resolve({ ...SEDAN, records: [] });
  await turn();
  assert.equal(h.render().damagePresentation.canSayNoDamage, true);
});

test('an older same-auction response cannot replace the newest verified report', async () => {
  const h = auctionHarness();
  h.render().loadDamage();
  h.render().loadDamage();
  h.requests[1].resolve({ ...BIKE, records: [] });
  await turn();
  h.requests[0].resolve({ ...BIKE, records: [wireRecord()] });
  await turn();
  assert.equal(h.render().damagePresentation.records.length, 0);
  assert.equal(h.render().damagePresentation.canSayNoDamage, true);
});

test('same-route account changes remount private auction state and reject the earlier account response', async () => {
  const h = auctionHarness();
  const first = h.render();
  first.loadDamage();
  h.requests[0].resolve({ ...BIKE, records: [wireRecord()] });
  await turn();
  h.render().loadDamage();
  const previousState = h.states[0];
  const writesBeforeSwitch = previousState.writes.length;
  const second = h.render({ ownerId: 'owner-b' });
  assert.notEqual(second.page.key, first.page.key);
  assert.equal(first.page.props.isScopeCurrent(), false);
  assert.equal(second.damagePresentation.records.length, 0);
  assert.equal(find(second.section, node => node.type === 'TestImage'), undefined);
  h.requests[1].resolve({ ...BIKE, records: [wireRecord('motorcycle-v1', { type: 'OTHER - Earlier private response' })] });
  await turn();
  assert.equal(previousState.writes.length, writesBeforeSwitch, 'The old callback must not even write to its retired scope');
  assert.equal(h.render().damagePresentation.records.length, 0);
});

test('pending authentication hides the content immediately and invalidates pending damage callbacks', async () => {
  const h = auctionHarness();
  const first = h.render();
  first.loadDamage();
  const before = h.states[0].writes.length;
  const pending = h.render({ authLoading: true });
  assert.equal(pending.page.props.role, 'status');
  assert.equal(pending.section, null);
  assert.equal(first.page.props.isScopeCurrent(), false);
  h.requests[0].resolve({ ...BIKE, records: [wireRecord()] });
  await turn();
  assert.equal(h.states[0].writes.length, before);
});

test('a live workspace change invalidates a pending report before navigation or React re-render', async () => {
  const h = auctionHarness({ workspace: 'dealer:business-a' });
  const first = h.render();
  first.loadDamage();
  const oldState = h.states[0];
  const before = oldState.writes.length;
  h.selectWorkspace('dealer:business-b');
  assert.equal(first.page.props.isScopeCurrent(), false);
  h.requests[0].resolve({ ...BIKE, records: [wireRecord()] });
  await turn();
  assert.equal(oldState.writes.length, before);
  const next = h.render();
  assert.notEqual(next.page.key, first.page.key);
  assert.equal(next.damagePresentation.records.length, 0);
});

test('auction binding mismatch retains readable evidence but suppresses model and grade', async () => {
  const h = auctionHarness();
  h.render().loadDamage();
  h.requests[0].resolve({ ...SEDAN, records: [wireRecord()] });
  await turn();
  const result = h.render();
  assert.equal(modelNode(result.section), undefined);
  assert.equal(result.damagePresentation.pins.length, 0);
  assert.match(text(result.section), /Retained seller description/);
  assert.ok(find(result.section, node => node.type === 'TestImage' && node.props.src.endsWith('saved-damage.jpg')));
  assert.doesNotMatch(text(result.section), /No damage reported|Exterior grade/);
});

test('auction damage without a usable ID is retained without being selected by the initial null state', async () => {
  const h = auctionHarness();
  h.render().loadDamage();
  h.requests[0].resolve({ ...BIKE, records: [wireRecord('motorcycle-v1', { id: null })] });
  await turn();
  const tree = h.render().section;
  const row = find(tree, node => node.type === 'div' && /w-full flex items-start gap-3 p-3/.test(node.props.className ?? ''));
  assert.ok(row);
  assert.doesNotMatch(row.props.className, /bg-amber-500\/10 border-amber-500\/30/);
  assert.match(text(row), /Retained seller description/);
});

test('legacy caravan and campervan presentation stays excluded while new leisure models are available', async () => {
  for (const bodyType of ['CARAVAN', 'CAMPERVAN']) {
    for (const damageSchemaVersion of [undefined, null, 1]) {
      const h = auctionHarness({ listing: { bodyType, damageSchemaVersion, damageModelId: null } });
      assert.equal(h.render().section, false);
    }
    const modelId = bodyType.toLowerCase() + '-v1';
    const h = auctionHarness({ listing: { bodyType, vehicleType: 'CAR', damageModelId: modelId } });
    h.render().loadDamage();
    h.requests[0].resolve({ damageSchemaVersion: 2, damageModelId: modelId, records: [wireRecord(modelId)] });
    await turn();
    assert.equal(modelNode(h.render().section).props.damageModelId, modelId);
  }
});

function purchaseRecord(patch = {}) {
  return {
    ...BIKE, vehicleType: 'MOTORCYCLE', source: 'PURCHASE_SNAPSHOT', capturedAt: '2027-01-01T12:00:00Z',
    lastUpdatedAt: null, removedFromSaleAt: null, images: [], description: 'Original advert',
    variant: null, fuelType: null, transmission: null, color: null, doors: null, seats: null,
    engineSize: null, bhp: null, bodyType: '', driveType: null, features: [], vin: null,
    condition: null, firstRegistered: null, motStatus: null, motExpiryDate: null, motHistory: [],
    serviceHistory: null, numberOfKeys: null, owners: null, exteriorGrade: 2, writeOffCategory: null,
    sellerDeclarations: { mechanicalIssues: null, electricalIssues: null, hasOutstandingFinance: null,
      stolenRecovered: null, isLegalRegisteredKeeper: null },
    damage: [wireRecord()], ...patch,
  };
}

function purchaseHarness(record) {
  const state = hooks();
  const { PurchaseVehicleRecord } = moduleLoader({ react: state.react })('src/components/dealer/PurchaseVehicleRecord.tsx');
  let current = record;
  return {
    render(next = current) { current = next; state.begin(); return PurchaseVehicleRecord({ record: current, title: 'Saved vehicle' }); },
    flush: () => state.flush(),
  };
}

test('purchase snapshots render each saved new model with original evidence and no live report reads', () => {
  for (const modelId of ['motorcycle-v1', 'campervan-v1', 'motorhome-v1']) {
    const record = frozen(purchaseRecord({ damageModelId: modelId, bodyType: 'SEDAN', damage: [wireRecord(modelId)] }));
    const before = JSON.stringify(record);
    const h = purchaseHarness(record);
    let tree = h.render(); h.flush(); tree = h.render();
    const toggle = find(tree, node => node.type === 'button' && /Show 1 damage marker/.test(text(node)));
    assert.ok(toggle, modelId);
    toggle.props.onClick();
    tree = h.render();
    assert.equal(modelNode(tree).props.damageSchemaVersion, 2);
    assert.equal(modelNode(tree).props.damageModelId, modelId);
    assert.deepEqual(modelNode(tree).props.damagePins[0].point, record.damage[0].coords.surfacePoint);
    assert.match(text(tree), /SCRATCH/);
    assert.match(text(tree), /Retained seller description/);
    assert.match(text(tree), /Reported damage grade/);
    assert.match(text(tree), /count of seller-reported damage entries/);
    assert.match(text(tree), /Saved when you bought this vehicle/);
    assert.equal(JSON.stringify(record), before);
  }
});

test('missing or malformed purchase damage never becomes a clean report or a live listing fallback', () => {
  for (const damage of [undefined, null, {}, 'missing']) {
    const record = purchaseRecord({ damage, exteriorGrade: 1,
      damageRecords: [wireRecord('sedan-v1', { type: 'OTHER - Live replacement must stay hidden' })] });
    const tree = purchaseHarness(record).render();
    assert.ok(find(tree, node => node.props?.role === 'status'));
    assert.doesNotMatch(text(tree), /No damage was declared|Grade 1|Live replacement must stay hidden|Declared damage \(0\)/);
    assert.equal(modelNode(tree), undefined);
  }
});

test('unsupported and partial snapshots retain readable text/photos without model or grade inference', () => {
  for (const patch of [
    { damageSchemaVersion: 3 },
    { damageModelId: 'future-shape-v9' },
    { damageModelId: undefined },
    { damage: [null, wireRecord()] },
  ]) {
    const record = purchaseRecord({ exteriorGrade: 1, ...patch });
    const tree = purchaseHarness(record).render();
    assert.match(text(tree), /Retained seller description/);
    assert.ok(find(tree, node => node.type === 'TestImage' && node.props.src.endsWith('saved-damage.jpg')));
    assert.doesNotMatch(text(tree), /No damage was declared|Grade 1/);
    assert.ok(find(tree, node => node.props?.role === 'status'));
  }
});

test('purchase rows without IDs are not selected and never become a manufactured 3D identity', () => {
  const record = purchaseRecord({ damage: [wireRecord('motorcycle-v1', { id: null })] });
  const tree = purchaseHarness(record).render();
  const row = find(tree, node => node.type === 'li');
  assert.ok(row);
  assert.doesNotMatch(row.props.className, /border-primary/);
  assert.equal(find(tree, node => node.type === 'button' && /Show .*damage marker/.test(text(node))), undefined);
});

test('the existing CURRENT_LISTING fallback remains usable and visibly discloses its later source', () => {
  const record = purchaseRecord({ source: 'CURRENT_LISTING', lastUpdatedAt: '2027-01-02T12:00:00Z' });
  const h = purchaseHarness(record);
  let tree = h.render(); h.flush(); tree = h.render();
  assert.match(text(tree), /Current listing/);
  assert.match(text(tree), /The seller may have changed it since you bought the vehicle/);
  assert.doesNotMatch(text(tree), /Saved when you bought/);
  find(tree, node => node.type === 'button' && /Show 1 damage marker/.test(text(node))).props.onClick();
  assert.equal(modelNode(h.render()).props.damageModelId, 'motorcycle-v1');
});

test('a purchase photo opened for another snapshot is hidden immediately when the record changes', () => {
  const original = purchaseRecord();
  const h = purchaseHarness(original);
  let tree = h.render(); h.flush(); tree = h.render();
  find(tree, node => node.type === 'button' && node.props['aria-label']?.startsWith('Open damage photo:')).props.onClick();
  assert.ok(find(h.render(), node => node.type === 'TestLightbox'));
  const next = purchaseRecord({ damage: [] });
  const changed = h.render(next); // Before the reset effect has executed.
  assert.equal(find(changed, node => node.type === 'TestLightbox'), undefined);
});
