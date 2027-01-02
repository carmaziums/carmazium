import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = fileURLToPath(new URL('..', import.meta.url));
const wizardText = readFileSync(resolve(root, 'src/components/listing/ListingWizard.tsx'), 'utf8');
const wizard = ts.createSourceFile('ListingWizard.tsx', wizardText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const component = wizard.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'ListingWizard');
assert.ok(component?.body, 'The actual ListingWizard component must be available');

function declaration(name, statements = component.body.statements) {
  for (const statement of statements) {
    if (!ts.isVariableStatement(statement)) continue;
    const item = statement.declarationList.declarations.find(node => ts.isIdentifier(node.name) && node.name.text === name);
    if (item) return item;
  }
  throw Error('Missing actual Wizard declaration: ' + name);
}

function compile(source) {
  const result = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
    reportDiagnostics: true,
  });
  assert.equal(result.diagnostics?.filter(item => item.category === ts.DiagnosticCategory.Error).length, 0);
  return result.outputText;
}

function load(file, cache = new Map(), browser) {
  file = resolve(root, file);
  if (cache.has(file)) return cache.get(file);
  const module = { exports: {} };
  cache.set(file, module.exports);
  new Function('require', 'module', 'exports', 'window', compile(readFileSync(file, 'utf8')))(name => {
    if (name.startsWith('.')) return load(resolve(dirname(file), name + '.ts'), cache, browser);
    throw Error('Unexpected helper dependency: ' + name);
  }, module, module.exports, browser);
  return module.exports;
}

const evidence = load('src/lib/sellerDamageEvidence.ts');
const contract = load('src/lib/damageModelContract.ts');
const specs = load('src/lib/sellerVehicleSpecs.ts');
const draftIsolation = load('src/lib/sellerDraftIsolation.ts');
const motHistory = load('src/lib/listingMotHistory.ts');
const auctionDraft = load('src/lib/sellerAuctionDraft.ts');
const draftIdentity = load('src/lib/sellerDraftVehicleIdentity.ts');
const handoff = load('src/lib/pendingSellerHandoff.ts');
const registrationChange = load('src/lib/listingRegistrationChange.ts');
const initial = new Function(compile('const ' + declaration('INITIAL_FORM', wizard.statements).getText(wizard))
  + '\nreturn INITIAL_FORM;')();

const iconText = readFileSync(resolve(root, 'src/components/icons/BodyTypeIcons.tsx'), 'utf8');
const iconSource = ts.createSourceFile('BodyTypeIcons.tsx', iconText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const bodyArrays = ['BODY_TYPE_KEYS', 'HGV_BODY_TYPE_KEYS'].map(name =>
  'const ' + declaration(name, iconSource.statements).getText(iconSource) + ';').join('\n');
const bodyKeysFunction = wizard.statements.find(node => ts.isFunctionDeclaration(node)
  && node.name?.text === 'getBodyTypeKeysForVehicleType');
assert.ok(bodyKeysFunction);
const getBodyTypeKeysForVehicleType = new Function(compile(bodyArrays + '\n' + bodyKeysFunction.getText(wizard))
  + '\nreturn getBodyTypeKeysForVehicleType;')();

const handlerNames = [
  'captureDamageJourney', 'resetDamageJourney', 'canChangeDamageClassification', 'checkedDamagePayload', 'acceptCreatedDamageDraft', 'clearCompletedSellerDraft',
  'ensureAuctionScheduled', 'handleSubmit', 'confirmLinkedRetail', 'confirmRetailConversion',
];
const handlerSource = handlerNames.map(name => 'const ' + declaration(name).getText(wizard) + ';').join('\n');
const hpiModal = declaration('HpiPaymentModal');
let hpiCallback;
function findHpi(node) {
  if (ts.isJsxAttribute(node) && node.name.getText(wizard) === 'onClick'
    && node.initializer && ts.isJsxExpression(node.initializer)
    && node.initializer.expression && ts.isArrowFunction(node.initializer.expression)
    && node.initializer.expression.getText(wizard).includes('createHpiCheckoutSession')) {
    assert.equal(hpiCallback, undefined, 'Exactly one HPI checkout handler is expected');
    hpiCallback = node.initializer.expression;
  }
  ts.forEachChild(node, findHpi);
}
findHpi(hpiModal);
assert.ok(hpiCallback, 'The real HPI checkout callback must be available');
function inputExpression(id, attribute) {
  const matches = [];
  function visit(node) {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const properties = node.attributes.properties;
      const inputId = properties.find(item => ts.isJsxAttribute(item) && item.name.getText(wizard) === 'id');
      if (inputId?.initializer && ts.isStringLiteral(inputId.initializer) && inputId.initializer.text === id) {
        const property = properties.find(item => ts.isJsxAttribute(item) && item.name.getText(wizard) === attribute);
        if (property?.initializer && ts.isJsxExpression(property.initializer)) matches.push(property.initializer.expression);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(component);
  assert.equal(matches.length, 1, 'Exactly one real input expression is required: ' + id + '.' + attribute);
  return matches[0].getText(wizard);
}
const inputSource = '\nconst changeRegistration = ' + inputExpression('listing-required-registration', 'onChange')
  + ';\nconst isVinDisabled = () => (' + inputExpression('listing-required-vin', 'disabled') + ');';
const effectCallbacks = component.body.statements.filter(ts.isExpressionStatement)
  .map(statement => statement.expression)
  .filter(expression => ts.isCallExpression(expression) && expression.expression.getText(wizard) === 'React.useEffect')
  .map(expression => expression.arguments[0]);
const effectNames = {
  restoreBrowserDraft: source => source.includes('draftRestoreAttemptedRef.current = true') && source.includes('const saved = localStorage.getItem(draftKeys.draft)'),
  restoreHpiReturn: source => source.includes('const verifiedDraft = parsed'),
  restoreServerDraft: source => source.includes('getDamageReport(draftListingId)'),
  persistBrowserDraft: source => source.includes('!damageSubmissionCompleteRef.current') && source.includes('localStorage.setItem(draftKeys.draft'),
};
const effectSource = Object.entries(effectNames).map(([name, predicate]) => {
  const matches = effectCallbacks.filter(callback => predicate(callback.getText(wizard)));
  assert.equal(matches.length, 1, 'Exactly one actual effect must match ' + name);
  return 'const ' + name + ' = ' + matches[0].getText(wizard) + ';';
}).join('\n');
const allCallbacks = handlerSource + '\nconst handleHpi = ' + hpiCallback.getText(wizard) + ';\n' + effectSource + inputSource;
const executable = compile(allCallbacks)
  + '\nreturn { handleSubmit, handleHpi, confirmLinkedRetail, confirmRetailConversion, changeRegistration, canChangeDamageClassification, isVinDisabled, '
  + Object.keys(effectNames).join(', ') + ' };';

const OWNER = 'owner-a';
const BIKE = { damageSchemaVersion: 2, damageModelId: 'motorcycle-v1' };
const SEDAN = { damageSchemaVersion: 2, damageModelId: 'sedan-v1' };

function storage() {
  const values = new Map();
  return {
    values,
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, String(value)); },
    removeItem: key => { values.delete(key); },
  };
}

function deferred() {
  let resolvePromise;
  const promise = new Promise(resolve => { resolvePromise = resolve; });
  return { promise, resolve: resolvePromise };
}

/** Run actual extracted async handlers with real evidence helpers; transport alone is mocked. */
function harness(options = {}) {
  const binding = options.binding ?? BIKE;
  const formData = {
    ...structuredClone(initial), ...binding,
    vehicleType: 'MOTORCYCLE', bodyType: '', vrm: 'AB12CDE',
    make: 'Synthetic', model: 'Reference', title: 'Synthetic motorcycle',
    priceAsking: '12000', priceMin: '11000', mileage: '10000', year: '2020',
    mechanicalIssues: 'No known faults', electricalIssues: 'No known faults',
    listingType: 'CLASSIFIED', badgeTier: 'BASIC', status: 'ACTIVE',
    ...options.form,
  };
  const records = options.records ?? [];
  const calls = [];
  const stateChanges = [];
  const state = { formData, damageRecords: records, damageEditorKey: 0,
    draftListingId: options.draftListingId ?? null, resumeDamageDraftId: null,
    damageOrigin: 'fresh', damageRawProvenance: {}, submitError: null,
    hpiReturnEditId: null, damageEditLoaded: options.damageEditLoaded ?? true,
    damageServerBinding: options.serverBinding ?? null };
  const localStorage = options.localStorage ?? storage();
  const sessionStorage = options.sessionStorage ?? storage();
  const canonical = { id: 'new-listing', slug: 'synthetic-reference', vrm: formData.vrm,
    bodyType: formData.bodyType, vehicleType: formData.vehicleType, ...binding,
    reusedExistingDraft: false, ...options.createResponse };
  const recordCall = (kind, data) => { const call = { kind, ...data }; calls.push(call); return call; };
  const browser = {
    location: { pathname: options.pathname ?? '/sell', href: '', assign: value => { recordCall('navigate', { value }); } },
    requestAnimationFrame: callback => callback(),
    localStorage, sessionStorage,
  };
  if (options.workspace) sessionStorage.setItem('carmazium-workspace-v1', JSON.stringify({ userId: OWNER, id: options.workspace }));
  const workspace = load('src/lib/sellerDraftWorkspace.ts', new Map(), browser);
  const damageWorkspace = workspace.getSellerDraftWorkspace(OWNER);
  const context = {
    ...evidence, ...contract, ...specs, ...draftIsolation, ...motHistory, ...auctionDraft,
    ...draftIdentity, ...handoff, ...workspace, ...registrationChange, getBodyTypeKeysForVehicleType,
    formData, damageRecords: records,
    damageState: { ...binding, records, rawProvenance: options.rawProvenance ?? {} },
    damageServerBinding: options.serverBinding ?? null,
    damageVersionChosen: true, damageOrigin: options.origin ?? 'fresh',
    damageReadOnlyReason: options.readOnlyReason, damageClassificationIssue: null,
    editId: options.editId ?? null, editSlug: options.editSlug ?? null, draftListingId: options.draftListingId ?? null,
    damageEditLoaded: options.damageEditLoaded ?? true, damageEntryPending: options.damageEntryPending ?? false,
    isAuthenticated: true, isEmailVerified: true, user: { id: OWNER }, authLoading: false,
    currentDamageOwnerRef: { current: OWNER }, activeDraftOwnerRef: { current: OWNER },
    currentDamageWorkspaceRef: { current: damageWorkspace }, activeDraftWorkspaceRef: { current: damageWorkspace },
    damageJourneyGenerationRef: { current: 1 }, lookupRequestRef: { current: 0 },
    hasLocalDamageEvidenceRef: { current: Boolean(options.localEvidence) },
    damageBoundListingIdRef: { current: options.boundListingId ?? null },
    damageSubmissionCompleteRef: { current: false }, draftRestoreAttemptedRef: { current: false },
    damageWorkspace, readyDraftOwner: OWNER, readyDraftWorkspace: damageWorkspace,
    isDashboard: false, sellingMethod: 'list', searchParams: new URLSearchParams(options.search ?? ''),
    currentStep: 4, bodyTypeKeys: getBodyTypeKeysForVehicleType(formData.vehicleType),
    isCaravan: formData.bodyType === 'CARAVAN', accountNoticeRoute: true,
    draftKeys: workspace.sellerWorkspaceDraftKeys(OWNER, damageWorkspace), localStorage, sessionStorage,
    INITIAL_FORM: structuredClone(initial), AUCTION_SUBMITTED_URL: '/sell/auction-submitted',
    PARTNER_DISCLOSURE: { version: 'test-version' }, PARTNER_DISCLOSURE_SHA256: 'test-receipt',
    existingAuctionStatus: options.existingAuctionStatus ?? null,
    auctionSchedule: { startTime: 'NOW', reservePrice: '11000', startingBid: '1000', minIncrement: '100', buyItNowPrice: '' },
    retailConversion: options.retailConversion ?? null,
    isCreatingLinkedRetail: false, isConvertingToRetail: false,
    getStepValidationError: () => null, firstInvalidField: () => null, focusMissingField: () => {},
    listingTypeLabel: value => value, trackListingSubmitted: () => {}, trackEvent: () => {},
    console: { error: () => {} }, alert: value => { recordCall('alert', { value }); },
    router: { push: value => { recordCall('navigate', { value }); } },
    window: browser,
    createListing: async payload => {
      recordCall('create', { payload });
      if (options.createGate) await options.createGate.promise;
      return { success: true, data: canonical };
    },
    apiClient: async (endpoint, config = {}) => {
      recordCall('api', { endpoint, method: config.method ?? 'GET', body: config.body ? JSON.parse(config.body) : undefined });
      if (options.failDamageSave && endpoint.endsWith('/save')) throw Error('Synthetic save failure');
      return { success: true, data: { ...canonical, id: endpoint.split('/')[2] ?? canonical.id, ...options.serverListing } };
    },
    getDamageReport: async id => {
      recordCall('report', { id });
      return { records: options.reportRecords ?? [], ...(options.reportBinding ?? binding) };
    },
    getRetailConversionCandidate: async vrm => { recordCall('candidate', { vrm }); return { candidate: null }; },
    publishListing: async id => { recordCall('publish', { id }); return options.publishResult ?? { pendingReview: true }; },
    createHpiCheckoutSession: async (vrm, id) => { recordCall('hpi-checkout', { vrm, id }); return { url: 'https://checkout.invalid/hpi' }; },
    createListingCheckoutSession: async (id, tier) => { recordCall('listing-checkout', { id, tier }); return { url: 'https://checkout.invalid/listing' }; },
    getSessionStatus: async id => { recordCall('payment-status', { id }); return options.paymentStatus ?? {
      paymentStatus: 'paid', metadata: { listingId: options.editId ?? options.draftListingId ?? 'existing-bike', vrm: formData.vrm },
    }; },
    applyHpiFee: async id => { recordCall('apply-hpi', { id }); return { applied: true }; },
    convertAuctionToRetail: async (id, payload) => { recordCall('convert', { id, payload }); return { listingId: id }; },
    alsoListRetail: async id => { recordCall('link', { id }); return { linkedListingId: 'linked-retail' }; },
  };
  for (const name of new Set(allCallbacks.match(/\bset[A-Z]\w+/g))) {
    const key = name[3].toLowerCase() + name.slice(4);
    context[name] = value => {
      state[key] = typeof value === 'function' ? value(state[key]) : value;
      stateChanges.push({ key, value: state[key] });
    };
  }
  const handlers = new Function(...Object.keys(context), executable)(...Object.values(context));
  return { handlers, calls, state, stateChanges, context, canonical, localStorage, sessionStorage };
}

for (const listingType of ['CLASSIFIED', 'AUCTION']) {
  test('fresh ' + listingType + ' submits an explicit empty schema-2 envelope before publication', async () => {
    const h = harness({ form: { listingType, badgeTier: listingType === 'AUCTION' ? 'FREE' : 'BASIC' } });
    await h.handlers.handleSubmit();
    assert.equal(h.state.submitError, null);
    const created = h.calls.find(call => call.kind === 'create');
    assert.ok(created, 'A fresh row should be created');
    assert.equal(created.payload.damageModelIntent, 'V2_FRESH');
    assert.equal(created.payload.vehicleType, 'MOTORCYCLE');
    assert.equal('damageSchemaVersion' in created.payload, false);
    assert.equal('damageModelId' in created.payload, false);
    const damageIndex = h.calls.findIndex(call => call.endpoint === '/damage/new-listing/save');
    assert.ok(damageIndex >= 0, 'Even an empty new report must be explicitly saved');
    assert.deepEqual(h.calls[damageIndex].body, { detections: [], schemaVersion: 2, modelId: 'motorcycle-v1' });
    assert.ok(h.calls.findIndex(call => call.kind === 'publish') > damageIndex);
  });
}

for (const reusedExistingDraft of [true, undefined]) {
  test('fresh create response reuse=' + reusedExistingDraft + ' preserves local evidence and stops before replacement', async () => {
    const h = harness({ createResponse: { reusedExistingDraft } });
    await h.handlers.handleSubmit();
    assert.equal(h.state.resumeDamageDraftId, 'new-listing');
    assert.equal(h.state.draftListingId, null);
    assert.match(h.state.submitError, /existing draft.*current form has been kept/i);
    assert.equal(h.calls.some(call => call.endpoint?.endsWith('/save') || call.kind === 'publish' || call.kind.includes('checkout')), false);
    assert.equal(h.localStorage.getItem(h.context.draftKeys.hpiDraftId), null);
  });
}

test('a mismatched saved binding stops an existing edit before listing PATCH', async () => {
  const h = harness({ editId: 'existing-bike', serverBinding: SEDAN, origin: 'server' });
  await h.handlers.handleSubmit();
  assert.match(h.state.submitError, /different saved vehicle model or schema/);
  assert.equal(h.calls.some(call => call.kind === 'api' || call.kind === 'publish'), false);
});

test('HPI for an existing edit uses its listing ID without creating or overwriting damage', async () => {
  const h = harness({ editId: 'existing-bike', serverBinding: BIKE, origin: 'server' });
  await h.handlers.handleHpi();
  assert.equal(h.calls.some(call => call.kind === 'create' || call.endpoint?.endsWith('/save')), false);
  assert.deepEqual(h.calls.find(call => call.kind === 'hpi-checkout'), { kind: 'hpi-checkout', vrm: 'AB12CDE', id: 'existing-bike' });
});

test('HPI cannot snapshot an empty placeholder while an existing condition report is still loading', async () => {
  const h = harness({ editId: 'existing-bike', serverBinding: BIKE, origin: 'server', damageEditLoaded: false });
  await h.handlers.handleHpi();
  assert.equal(h.calls.some(call => call.kind === 'create' || call.kind === 'hpi-checkout'), false);
  assert.equal(h.sessionStorage.values.size, 0);
});

test('bound listing identity and shape cannot change while canonical damage is still loading', () => {
  for (const existing of [{ editId: 'existing-bike' }, { draftListingId: 'existing-bike' }]) {
    const h = harness({ ...existing, origin: 'server', damageEditLoaded: false });
    assert.equal(h.context.damageServerBinding, null, 'The canonical response has not arrived yet');
    h.handlers.changeRegistration({ target: { value: 'ZZ99ZZZ' } });
    assert.equal(h.state.formData.vrm, 'AB12CDE');
    assert.equal(h.context.lookupRequestRef.current, 0);
    assert.equal(h.handlers.canChangeDamageClassification('CAR', 'SEDAN'), false);
    assert.equal(h.handlers.isVinDisabled(), true);
  }
});

test('a new HPI draft includes the selected body shape and explicit create intent', async () => {
  const h = harness({ binding: { damageSchemaVersion: 2, damageModelId: 'motorhome-v1' },
    form: { vehicleType: 'CAR', bodyType: 'MOTORHOME' } });
  await h.handlers.handleHpi();
  const created = h.calls.find(call => call.kind === 'create');
  assert.ok(created);
  assert.equal(created.payload.bodyType, 'MOTORHOME');
  assert.equal(created.payload.vehicleType, 'CAR');
  assert.equal(created.payload.damageModelIntent, 'V2_FRESH');
  assert.equal(h.calls.find(call => call.kind === 'hpi-checkout')?.id, 'new-listing');
});

for (const handler of ['handleSubmit', 'handleHpi']) {
  test(handler + ' cannot attach a delayed create response or checkout after the account changes', async () => {
    const gate = deferred();
    const h = harness({ createGate: gate });
    const running = h.handlers[handler]();
    for (let attempt = 0; attempt < 20 && !h.calls.some(call => call.kind === 'create'); attempt++) {
      await new Promise(setImmediate);
    }
    assert.ok(h.calls.some(call => call.kind === 'create'), 'The handler must reach the delayed create operation');
    h.context.currentDamageOwnerRef.current = 'owner-b';
    h.context.activeDraftOwnerRef.current = 'owner-b';
    h.context.damageJourneyGenerationRef.current++;
    gate.resolve();
    await running;
    assert.equal(h.state.draftListingId, null);
    assert.equal(h.calls.some(call => call.kind.includes('checkout') || call.endpoint?.endsWith('/save') || call.kind === 'publish'), false);
    assert.equal(h.localStorage.values.size, 0);
    assert.equal(h.sessionStorage.values.size, 0);
  });
}

test('damage save failure retains the already-created draft and prevents publication or payment', async () => {
  const h = harness({ failDamageSave: true });
  await h.handlers.handleSubmit();
  assert.equal(h.state.draftListingId, 'new-listing');
  assert.equal(h.localStorage.getItem(h.context.draftKeys.hpiDraftId), 'new-listing');
  assert.match(h.state.submitError, /damage details were not saved/i);
  assert.equal(h.calls.some(call => call.kind === 'publish' || call.kind.includes('checkout')), false);
});

test('a completed fresh listing removes the interrupted-submit ID before another vehicle can be restored', async () => {
  const h = harness();
  await h.handlers.handleSubmit();
  assert.equal(h.localStorage.getItem(h.context.draftKeys.hpiDraftId), null);
  assert.equal(h.context.damageSubmissionCompleteRef.current, true);
  h.handlers.persistBrowserDraft();
  assert.equal(h.localStorage.getItem(h.context.draftKeys.draft), null, 'The completed form must not autosave itself again');
  assert.equal(typeof h.state.pendingReview?.onContinue, 'function');
  h.state.pendingReview.onContinue();
  assert.equal(h.localStorage.getItem(h.context.draftKeys.hpiDraftId), null);
});

for (const handler of ['handleSubmit', 'handleHpi']) {
  test(handler + ' checks the live effective workspace before accepting a delayed create response', async () => {
    const gate = deferred();
    const h = harness({ workspace: 'dealer:business-a', createGate: gate });
    const running = h.handlers[handler]();
    for (let attempt = 0; attempt < 20 && !h.calls.some(call => call.kind === 'create'); attempt++) {
      await new Promise(setImmediate);
    }
    assert.ok(h.calls.some(call => call.kind === 'create'));
    // The request header changes before the navigation/re-render updates React refs.
    h.sessionStorage.setItem('carmazium-workspace-v1', JSON.stringify({ userId: OWNER, id: 'dealer:business-b' }));
    gate.resolve();
    await running;
    assert.equal(h.state.draftListingId, null);
    assert.equal(h.calls.some(call => call.kind.includes('checkout') || call.endpoint?.endsWith('/save') || call.kind === 'publish'), false);
    assert.equal(h.localStorage.values.size, 0);
    assert.deepEqual([...h.sessionStorage.values.keys()], ['carmazium-workspace-v1']);
  });
}

const RAW_BIKE_DAMAGE = {
  id: '7a12a8f0-a032-4ee2-978b-3d6c53a6ea74', listingId: 'existing-bike', part: 'engine',
  type: 'SCRATCH - Existing mark', imageUrl: 'https://images.example.invalid/retained.jpg', size: 'SMALL',
  coords: { x: 41.25, y: 57.75, view: 'SIDE', referenceBodyType: 'MOTORCYCLE',
    referenceSchemaVersion: 2, referenceModelId: 'motorcycle-v1',
    surfacePoint: { fx: .5, fy: .45, fz: .4 }, retainedCoordinateMetadata: 'original' },
  retainedWireMetadata: { revision: 7 },
};

async function settleEffect() {
  // All transports are immediate promises; a turn flushes their nested continuations.
  await new Promise(setImmediate);
}

test('ordinary unversioned browser drafts remain legacy when the current fresh form would use schema 2', () => {
  const h = harness();
  const saved = { ...h.context.formData };
  delete saved.damageSchemaVersion;
  delete saved.damageModelId;
  h.localStorage.setItem(h.context.draftKeys.draft, JSON.stringify(saved));
  h.handlers.restoreBrowserDraft();
  assert.equal(h.state.formData.damageSchemaVersion, 1);
  assert.equal(h.state.formData.damageModelId, null);
  assert.equal(h.state.damageOrigin, 'restored');
  assert.equal(h.calls.length, 0);
});

test('an old user-only draft stays intact and is never silently attributed to the selected dealer workspace', () => {
  const h = harness({ workspace: 'dealer:business-a' });
  const keys = draftIsolation.sellerDraftKeys(OWNER);
  const stored = JSON.stringify({ vrm: 'OLD123', bodyType: 'SEDAN' });
  h.localStorage.setItem(keys.draft, stored);
  h.localStorage.setItem(keys.hpiDraftId, 'old-draft');
  h.handlers.restoreBrowserDraft();
  assert.equal(h.state.formData.vrm, 'AB12CDE');
  assert.equal(h.state.damageOrigin, 'fresh');
  assert.equal(h.state.draftListingId, null);
  assert.equal(h.localStorage.getItem(keys.draft), stored);
  assert.equal(h.localStorage.getItem(h.context.draftKeys.draft), null);
  assert.match(h.state.submitError, /not been assigned to this workspace/);
});

test('a stale separately stored listing ID cannot attach another vehicle even when the model binding agrees', async () => {
  const h = harness({ draftListingId: 'previous-bike', origin: 'restored', damageEditLoaded: false,
    serverListing: { vrm: 'ZZ99ZZZ' } });
  h.handlers.restoreServerDraft();
  await settleEffect();
  assert.equal(h.state.damageEditLoaded, false);
  assert.equal(h.state.damageServerBinding, null);
  assert.match(h.state.damageReadOnlyReason, /registration belongs to a different vehicle/);
  assert.equal(h.calls.some(call => call.method === 'PATCH' || call.endpoint?.endsWith('/save')), false);
});

test('canonical draft restoration hydrates existing evidence when no local evidence snapshot exists', async () => {
  const h = harness({ draftListingId: 'existing-bike', origin: 'restored', damageEditLoaded: false,
    reportRecords: [RAW_BIKE_DAMAGE] });
  h.handlers.restoreServerDraft();
  await settleEffect();
  assert.equal(h.state.damageEditLoaded, true);
  assert.deepEqual(evidence.serializeSellerDamageRecords(h.state.damageRecords), [RAW_BIKE_DAMAGE]);
  assert.deepEqual(h.state.damageServerBinding, BIKE);
  assert.equal(h.context.damageBoundListingIdRef.current, 'existing-bike');
});

test('an unidentified caravan restores only when its listing identity was saved in the same form snapshot', async () => {
  for (const boundListingId of [undefined, 'existing-caravan']) {
    const h = harness({ binding: { damageSchemaVersion: 2, damageModelId: 'caravan-v1' },
      form: { vehicleType: 'CAR', bodyType: 'CARAVAN', vrm: '', vin: '' },
      draftListingId: 'existing-caravan', boundListingId, origin: 'restored', damageEditLoaded: false });
    h.handlers.restoreServerDraft();
    await settleEffect();
    assert.equal(h.state.damageEditLoaded, Boolean(boundListingId));
    if (!boundListingId) assert.match(h.state.damageReadOnlyReason, /no vehicle identifier or listing identity/);
  }
});

test('edit checkout and its verified return preserve unsaved damage without overwriting an ordinary new-listing draft', async () => {
  const [original] = evidence.hydrateSellerDamageRecords([RAW_BIKE_DAMAGE], 'MOTORCYCLE');
  const edited = { ...original, description: 'Revised description before checkout' };
  const start = harness({ editId: 'existing-bike', editSlug: 'existing-bike-slug', serverBinding: BIKE,
    origin: 'server', records: [edited], form: { transmission: 'MANUAL' } });
  const ordinaryDraft = JSON.stringify({ vrm: 'OTHER12', damageSchemaVersion: 1, damageModelId: null });
  start.localStorage.setItem(start.context.draftKeys.draft, ordinaryDraft);
  await start.handlers.handleHpi();
  assert.ok(start.calls.some(call => call.kind === 'hpi-checkout'));
  assert.equal(start.localStorage.getItem(start.context.draftKeys.draft), ordinaryDraft);
  assert.equal(start.localStorage.getItem(start.context.draftKeys.hpiDraftId), null);
  const snapshotKey = start.context.draftKeys.hpiCheckout + ':edit';
  const editSnapshot = JSON.parse(start.sessionStorage.getItem(snapshotKey));
  assert.equal(editSnapshot.ownerId, OWNER);
  assert.equal(editSnapshot.workspace, 'default');
  assert.equal(editSnapshot.form.damageBoundListingId, 'existing-bike');

  const returned = harness({ localStorage: start.localStorage, sessionStorage: start.sessionStorage,
    search: 'hpi_success=true&vrm=AB12CDE&session_id=paid-session', damageEditLoaded: false });
  returned.handlers.restoreHpiReturn();
  await settleEffect();
  assert.equal(returned.state.hpiVerifyError, null);
  assert.equal(returned.state.hpiReturnEditId, 'existing-bike');
  assert.equal(returned.state.hpiReturnEditSlug, 'existing-bike-slug');
  assert.equal(returned.state.draftListingId, null);
  assert.equal(returned.state.damageEditLoaded, true);
  assert.equal(returned.state.isHpiUnlocked, true);
  assert.equal(returned.state.damageRecords[0].description, edited.description);
  assert.deepEqual(returned.state.damageRecords[0].sourceRecord, RAW_BIKE_DAMAGE);
  assert.deepEqual(returned.state.damageRecords[0].originalEditorSnapshot, original.originalEditorSnapshot);
  assert.equal(returned.localStorage.getItem(start.context.draftKeys.draft), ordinaryDraft);
  assert.ok(returned.sessionStorage.getItem(snapshotKey), 'Refresh must retain the edit snapshot until saving it');
  assert.equal(returned.calls.some(call => call.kind === 'create' || call.endpoint?.endsWith('/save')), false);

  const save = harness({ editId: returned.state.hpiReturnEditId, editSlug: returned.state.hpiReturnEditSlug,
    form: returned.state.formData, records: returned.state.damageRecords, serverBinding: returned.state.damageServerBinding,
    rawProvenance: returned.state.damageRawProvenance, origin: 'server',
    localStorage: returned.localStorage, sessionStorage: returned.sessionStorage });
  await save.handlers.handleSubmit();
  assert.equal(save.state.submitError, null);
  assert.equal(save.calls.some(call => call.kind === 'create'), false);
  assert.ok(save.calls.some(call => call.endpoint === '/listings/existing-bike' && call.method === 'PATCH'));
  assert.equal(save.calls.find(call => call.endpoint === '/damage/existing-bike/save')?.body.detections[0].id, RAW_BIKE_DAMAGE.id);
  assert.equal(save.sessionStorage.getItem(snapshotKey), null);
  assert.equal(save.localStorage.getItem(start.context.draftKeys.draft), ordinaryDraft);
});

for (const failure of ['unpaid', 'different-payment-listing', 'different-payment-vrm', 'different-canonical-vehicle']) {
  test('HPI return refuses ' + failure + ' before restoring an edit or applying payment', async () => {
    const start = harness({ editId: 'existing-bike', serverBinding: BIKE, origin: 'server' });
    await start.handlers.handleHpi();
    const status = { paymentStatus: failure === 'unpaid' ? 'unpaid' : 'paid', metadata: {
      listingId: failure === 'different-payment-listing' ? 'another-bike' : 'existing-bike',
      vrm: failure === 'different-payment-vrm' ? 'ZZ99ZZZ' : 'AB12CDE',
    } };
    const returned = harness({ localStorage: start.localStorage, sessionStorage: start.sessionStorage,
      search: 'hpi_success=true&vrm=AB12CDE&session_id=paid-session', paymentStatus: status,
      serverListing: failure === 'different-canonical-vehicle' ? { vrm: 'ZZ99ZZZ' } : {}, damageEditLoaded: false });
    returned.handlers.restoreHpiReturn();
    await settleEffect();
    assert.match(returned.state.hpiVerifyError, /could not be verified|different vehicle/);
    assert.equal(returned.state.hpiReturnEditId, null);
    assert.equal(returned.state.damageEditLoaded, false);
    assert.equal(returned.calls.some(call => call.kind === 'apply-hpi' || call.method === 'PATCH' || call.endpoint?.endsWith('/save')), false);
    assert.ok(returned.sessionStorage.getItem(returned.context.draftKeys.hpiCheckout + ':edit'));
  });
}
