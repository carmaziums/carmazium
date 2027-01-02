#!/usr/bin/env node
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const readMobile = path => readFileSync(resolve(root, 'carmazium app/carmazium app', path), 'utf8');
const readBackend = path => readFileSync(resolve(root, 'backend', path), 'utf8');

function publisherProgram() {
  const source = readMobile('src/screens/sell/SellCarFlowScreen.tsx');
  const ast = ts.createSourceFile('SellCarFlowScreen.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const declarations = new Map();
  function visit(node) {
    if (ts.isFunctionDeclaration(node) && node.name) declarations.set(node.name.text, node);
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) declarations.set(node.name.text, node);
    ts.forEachChild(node, visit);
  }
  visit(ast);
  const publish = declarations.get('handlePublish');
  const ready = declarations.get('requireDamageReady');
  assert.ok(publish && ready, 'Use the actual publishing and readiness methods');
  const transaction = publish.body.statements.find(statement => ts.isTryStatement(statement) && statement.finallyBlock);
  assert.ok(transaction, 'The real publishing method must retain its cleanup block');
  const callback = name => {
    const declaration = declarations.get(name);
    assert.ok(declaration && ts.isCallExpression(declaration.initializer), name);
    return `const ${name} = ${declaration.initializer.arguments[0].getText(ast)};`;
  };
  const actual = publish.getText(ast);
  // Stub only the persistence/payment body. The actual preflight, synchronous
  // locks, error handler, and finally block execute without alteration.
  const guarded = actual.slice(0, transaction.tryBlock.getStart(ast) - publish.getStart(ast))
    + '{ await performPublish(); }'
    + actual.slice(transaction.tryBlock.end - publish.getStart(ast));
  return ts.transpileModule([
    callback('sellerIsCurrent'), callback('assertSellerCurrent'), ready.getText(ast), guarded,
    'exports.publish = handlePublish;',
  ].join('\n'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
}
const actualPublisher = publisherProgram();

function publishingHarness(options = {}) {
  const state = { owner: 'owner-a', workspaceCurrent: true, mounted: true, authenticated: true,
    authLoading: false, perform: async () => {}, ...options };
  const effects = { operations: 0, readinessChecks: 0, publishing: [], alerts: [] };
  const publishingInFlightRef = { current: !!options.publishing };
  const hpiUnlockingRef = { current: !!options.hpi };
  const context = {
    exports: {}, Error, publishingInFlightRef, hpiUnlockingRef,
    sellerMountedRef: { get current() { return state.mounted; } },
    workspaceScope: { snapshot: { userId: 'owner-a' }, isCurrent: () => state.workspaceCurrent,
      assertCurrent() { if (!state.workspaceCurrent) throw new Error('Workspace changed'); } },
    useAuthStore: { getState: () => ({ user: { id: state.owner }, isAuthenticated: state.authenticated, isLoading: state.authLoading }) },
    damageReady: true, damageLoadFailed: false, editLoading: false, damageSetupError: '',
    damageEditorPending: false, uploadingPhoto: false, damageRecords: [], currentDamageState: {},
    prepareNativeDamageSave: () => { effects.readinessChecks++; },
    getNativeDamageCreateFields: () => ({}), vehicleType: 'CAR', bodyType: 'SEDAN',
    validateStep: () => true, setStep: () => {}, isAuction: false,
    isCaravan: !!options.caravan, MIN_PHOTOS: 10,
    allImages: Array.from({ length: options.photos ?? 10 }, (_, index) => `synthetic-${index}.jpg`),
    setIsPublishing: value => effects.publishing.push(value),
    Alert: { alert: (...args) => effects.alerts.push(args) },
    performPublish: async () => { effects.operations++; await state.perform(); },
  };
  runInNewContext(actualPublisher, context);
  return { state, effects, publishingInFlightRef, publish: context.exports.publish };
}

test('auction bidders must enter a monetary amount and explicitly confirm', () => {
  const auction = readMobile('src/screens/vehicle/AuctionDetailScreen.tsx');
  assert.ok(auction.includes('Confirm your auction bid'));
  assert.ok(auction.includes('Confirm Bid'));
  assert.ok(auction.includes('Review Amount'));
  assert.ok(auction.includes('£125 platform fee'));
  assert.ok(auction.includes('bidConfirmPendingRef.current = true'));
  assert.ok(auction.includes('bidSubmissionInFlightRef.current = true'));
  assert.ok(auction.includes('bidSubmissionInFlightRef.current = false'));
  assert.ok(auction.includes('handleBid(bidAmount)'));
  assert.ok(auction.includes('onSubmitEditing={() => Keyboard.dismiss()}'));
  assert.ok(auction.includes('auction.status !== \'ACTIVE\''));
  assert.ok(auction.includes('auction.listing.sellerId === businessUserId'));
  assert.ok(auction.includes('setBidError(\'Enter a valid bid amount in pounds'));
  assert.ok(auction.includes(String.raw`/^\d+(?:\.\d{1,2})?$/`));
  assert.doesNotMatch(auction, /Number\(bidAmount\) \|\| minimumAllowedBid/);
  assert.ok(auction.includes('await placeBid(auction.listingId, parsed)'));
  assert.ok(auction.includes('loadAuctionRef.current({ silent: true })'));
});

test('backend remains final authority on verified dealers, minimum bids and own-auction blocks', () => {
  const bids = readBackend('src/bids/bids.service.ts');
  const controller = readBackend('src/auctions/auctions.controller.ts');
  assert.ok(bids.includes('Only verified dealers can place bids'));
  assert.ok(bids.includes('OWN_AUCTION'));
  assert.ok(bids.includes('BID_TOO_LOW'));
  assert.ok(controller.includes('VerifiedDealerGuard'));
});

test('actual publishing preflight blocks duplicate publication and concurrent HPI checkout', async () => {
  for (const busy of [{ publishing: true }, { hpi: true }]) {
    const h = publishingHarness(busy);
    await h.publish();
    assert.equal(h.effects.operations, 0);
    assert.equal(h.effects.readinessChecks, 0, 'The synchronous lock precedes all validation');
    assert.deepEqual(h.effects.publishing, []);
  }
  let finish;
  const gate = new Promise(resolve => { finish = resolve; });
  const h = publishingHarness({ perform: () => gate });
  const first = h.publish();
  await h.publish();
  assert.equal(h.effects.operations, 1);
  assert.equal(h.effects.readinessChecks, 1);
  assert.equal(h.publishingInFlightRef.current, true);
  assert.deepEqual(h.effects.publishing, [true]);
  finish(); await first;
  assert.equal(h.publishingInFlightRef.current, false);
  assert.deepEqual(h.effects.publishing, [true, false]);
});

test('actual publishing readiness rejects stale owner, workspace and mounted/auth state before any operation', async () => {
  for (const stale of [{ owner: 'owner-b' }, { workspaceCurrent: false }, { mounted: false },
    { authenticated: false }, { authLoading: true }]) {
    const h = publishingHarness(stale);
    await h.publish();
    assert.equal(h.effects.operations, 0, JSON.stringify(stale));
    assert.equal(h.effects.readinessChecks, 0, 'Identity is checked before condition evidence');
    assert.equal(h.publishingInFlightRef.current, false);
    assert.deepEqual(h.effects.publishing, []);
  }
});

test('actual publishing cleanup releases a rejected operation so a deliberate retry can proceed', async () => {
  const h = publishingHarness({ perform: async () => { throw new Error('Synthetic checkout failure'); } });
  await h.publish();
  assert.equal(h.effects.operations, 1);
  assert.equal(h.publishingInFlightRef.current, false);
  assert.deepEqual(h.effects.publishing, [true, false]);
  assert.equal(h.effects.alerts[0][0], 'Failed');
  h.state.perform = async () => {};
  await h.publish();
  assert.equal(h.effects.operations, 2);
  assert.equal(h.publishingInFlightRef.current, false);
  assert.deepEqual(h.effects.publishing, [true, false, true, false]);
});

test('actual publishing finally does not update a replacement owner or workspace', async () => {
  for (const changed of [{ owner: 'owner-b' }, { workspaceCurrent: false }]) {
    let finish;
    const gate = new Promise(resolve => { finish = resolve; });
    const h = publishingHarness({ perform: () => gate });
    const pending = h.publish();
    Object.assign(h.state, changed);
    finish(); await pending;
    assert.equal(h.publishingInFlightRef.current, false);
    assert.deepEqual(h.effects.publishing, [true], 'Stale completion must not change the next form');
    await h.publish();
    assert.equal(h.effects.operations, 1);
  }
});

test('actual publication preflight requires ten motor-vehicle photos or one touring-caravan photo', async () => {
  for (const [caravan, photos, allowed] of [[false, 9, false], [false, 10, true], [true, 0, false], [true, 1, true]]) {
    const h = publishingHarness({ caravan, photos });
    await h.publish();
    assert.equal(h.effects.operations, allowed ? 1 : 0, JSON.stringify({ caravan, photos }));
    assert.equal(h.publishingInFlightRef.current, false);
    if (!allowed) assert.equal(h.effects.alerts[0][0], 'More Photos Needed');
  }
});

test('seller listing scheduled date retains canonical parsing and publishing ref initialization', () => {
  const sell = readMobile('src/screens/sell/SellCarFlowScreen.tsx');
  assert.ok(sell.includes('const publishingInFlightRef = useRef(false)'));
  assert.ok(sell.includes('parseNativeAuctionLocalStart(auctionStartDate)'));
  assert.ok(sell.includes('nativeScheduledStartIsValid(auctionStartDate)'));
  assert.ok(sell.includes('auctionPayload.startTime = parsedStart.toISOString()'));
  assert.doesNotMatch(sell, /auctionPayload\.startTime = new Date\(auctionStartDate\)\.toISOString\(\)/);
});

test('dealer live auctions handle API errors and load the entire scheduled catalogue', () => {
  const live = readMobile('src/screens/main/LiveScreen.tsx');
  const api = readMobile('src/lib/auctionApi.ts');
  assert.ok(live.includes('getAllScheduledAuctions()'));
  assert.ok(live.includes("listingType: 'AUCTION'"));
  assert.ok(live.includes('auction: { id: a.id, status: a.status, endTime: a.endTime }'));
  assert.ok(live.includes('auction: { id: auc.id, status: auc.status, endTime: auc.endTime }'));
  assert.doesNotMatch(live, /LOT \{String\(idx \+ 6\)/);
  assert.ok(live.includes('Promise.all(['));
  assert.ok(live.includes('useFocusEffect(useCallback(() => {'));
  assert.ok(live.includes('void fetchData();'));
  assert.ok(api.includes("throw new Error('Could not load live auctions.')"));
  assert.ok(live.includes('auctionLoadError'));
  assert.ok(live.includes('<ErrorBanner message={auctionLoadError}'));
  assert.ok(live.includes('filteredActive.length === 0 && !auctionLoadError'));
  assert.doesNotMatch(live, /getScheduledAuctions\(1, 20\)/);
  assert.ok(api.includes('export async function getAllScheduledAuctions()'));
  assert.ok(api.includes('getScheduledAuctions(page, pageSize)'));
  assert.ok(api.includes('expectedTotal !== total'));
  assert.ok(api.includes('found.size === total'));
  assert.ok(api.includes('maxPages = 40'));
});
