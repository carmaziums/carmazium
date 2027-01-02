import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import ts from 'typescript'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const nativeRequire = createRequire(import.meta.url)
const paths = {
  retail: 'src/app/buy-cars/[slug]/VehicleDetailsPageClient.tsx',
  embedded: 'src/app/vehicle/[id]/VehicleDetailPageClient.tsx',
}
const sources = Object.fromEntries(Object.entries(paths).map(([name, path]) => [name,
  ts.createSourceFile(path, readFileSync(resolve(root, path), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)]))
const loaded = new Map()
function load(relative) {
  const file = resolve(root, relative)
  if (loaded.has(file)) return loaded.get(file)
  const module = { exports: {} }; loaded.set(file, module.exports)
  const compiled = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText
  const require = name => {
    if (!name.startsWith('.')) return nativeRequire(name)
    const base = resolve(dirname(file), name)
    return load(base + (existsSync(base + '.ts') ? '.ts' : '.tsx'))
  }
  new Function('module', 'exports', 'require', compiled)(module, module.exports, require)
  return module.exports
}
const { presentBuyerDamage } = load('src/lib/buyerDamagePresentation.ts')
const { damageSchemaKind, parseDamageReport } = load('src/lib/damageModelContract.ts')
const registry = load('src/lib/damageModelRegistry.ts')
const bike = { damageSchemaVersion: 2, damageModelId: 'motorcycle-v1' }
const tank = registry.findDamageModelPanel(bike.damageModelId, 'tank')
const row = { id: '10000000-0000-4000-8000-000000000001', part: 'tank', type: 'DENT - Saved photograph and note', size: 'SMALL',
  imageUrl: 'https://example.test/saved.jpg', coords: { x: 30, y: 12, view: tank.view, surfacePoint: { ...tank.point }, referenceSchemaVersion: 2, referenceModelId: bike.damageModelId } }

function matching(source, predicate) {
  const found = []
  function walk(node) { if (predicate(node)) found.push(node); ts.forEachChild(node, walk) }
  walk(source); return found
}
function evaluate(source, scope) {
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText
  const module = { exports: {} }
  new Function('module', 'exports', 'require', ...Object.keys(scope), compiled)(module, module.exports, nativeRequire, ...Object.values(scope))
  return module.exports
}
const declaration = (source, name) => matching(source, node => ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name)[0]

/** Execute the callers' actual condition-section JSX, including callbacks. */
function renderSection(name, snapshot, report) {
  const source = sources[name]
  const section = matching(source, node => ts.isJsxExpression(node) && node.expression && ts.isBinaryExpression(node.expression)
    && node.expression.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
    && node.expression.left.getText(source).includes('damageSchemaKind'))[0]
  assert.ok(section, `${name} damage section not found`)
  const presentation = presentBuyerDamage({ source: 'listing', snapshot, ...(report ? { report } : {}) })
  const interactions = { photo: null, selection: null, retries: 0 }
  const setSelection = action => { interactions.selection = typeof action === 'function' ? action(interactions.selection) : action }
  const tree = evaluate(`module.exports = (${section.expression.getText(source)});`, {
    listing: snapshot, damagePresentation: presentation, damageRecords: presentation.records,
    buyerDamagePins: presentation.pins, damageSchemaKind, selectedDamageId: null,
    damageRequest: { report: report ?? { status: 'success' }, retry: () => interactions.retries++ },
    setSelectedDamageId: setSelection, setDamagePhotoUrl: value => { interactions.photo = value },
    ThreeDErrorBoundary: 'Boundary', ThreeDVehicleViewer: 'Viewer', Image: 'Photo',
    AlertTriangle: 'Alert', Wrench: 'Wrench', ZoomIn: 'ZoomIn',
  })
  const nodes = []
  function walk(value) { if (Array.isArray(value)) return value.forEach(walk); if (value?.props) { nodes.push(value); walk(value.props.children) } }
  walk(tree)
  const text = value => Array.isArray(value) ? value.map(text).join('') : value && typeof value === 'object' ? text(value.props?.children) : typeof value === 'boolean' ? '' : String(value ?? '')
  return { tree, presentation, nodes, text: text(tree), interactions }
}

function deferred() { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no }); return { promise, resolve, reject } }

/** Actual custom hook; transport and the hook scheduler are the only doubles. */
function requestHarness() {
  const slots = []; let cursor = 0; let effects = []; let layoutEffects = []; let dirty = false; let current; let args
  let activeScope = true
  const isScopeCurrent = () => activeScope
  const requests = []
  function scheduleEffect(effect, deps, queue) {
    const index = cursor++
    if (!slots[index]?.deps?.every((value, i) => Object.is(value, deps[i]))) {
      const previous = slots[index]
      slots[index] = { deps }
      queue.push(() => { previous?.cleanup?.(); slots[index].cleanup = effect() })
    }
  }
  const React = {
    useRef(initial) {
      const index = cursor++
      slots[index] ??= { current: initial }
      return slots[index]
    },
    useState(initial) {
      const index = cursor++
      slots[index] ??= { value: typeof initial === 'function' ? initial() : initial }
      return [slots[index].value, action => { const value = typeof action === 'function' ? action(slots[index].value) : action; if (!Object.is(value, slots[index].value)) { slots[index].value = value; dirty = true } }]
    },
    useLayoutEffect(effect, deps) { scheduleEffect(effect, deps, layoutEffects) },
    useEffect(effect, deps) { scheduleEffect(effect, deps, effects) },
  }
  const hook = matching(sources.retail, node => ts.isFunctionDeclaration(node) && node.name?.text === 'useRetailDamageReport')[0]
  const { useRetailDamageReport } = evaluate(hook.getText(sources.retail), { React, presentBuyerDamage, getDamageReport: listingId => {
    const request = { listingId, ...deferred() }; requests.push(request); return request.promise
  } })
  function render(listingId, routeKey, snapshot = { id: listingId, ...bike }) {
    if (arguments.length) args = [listingId, routeKey, isScopeCurrent, snapshot]
    for (let attempt = 0; attempt < 10; attempt++) {
      cursor = 0; effects = []; layoutEffects = []; dirty = false
      current = useRetailDamageReport(...args)
      for (const effect of layoutEffects) effect()
      for (const effect of effects) effect()
      if (!dirty) return current
    }
    throw new Error('Report hook did not settle')
  }
  return { render, requests, get current() { return current }, invalidateScope() { activeScope = false }, async flush() { await Promise.resolve(); await Promise.resolve(); return render() }, unmount() { slots.forEach(slot => slot.cleanup?.()) } }
}

test('retail report state accepts the complete envelope and suppresses a stale previous-listing response', async () => {
  const harness = requestHarness()
  harness.render('listing-a', 'vehicle-a')
  harness.render('listing-b', 'vehicle-b')
  assert.equal(harness.current.report.value, undefined)
  assert.equal(harness.current.report.status, 'loading')
  const latest = { ...bike, records: [row] }
  harness.requests[1].resolve(latest); await harness.flush()
  assert.equal(harness.current.report.value, latest)
  harness.requests[0].resolve({ damageSchemaVersion: 1, damageModelId: null, records: [{ part: 'boot' }] }); await harness.flush()
  assert.equal(harness.current.report.value, latest)
  assert.equal(harness.current.report.status, 'success')
})

test('same-listing retry retains known evidence through loading/failure but cannot claim an empty clean report', async () => {
  const harness = requestHarness()
  const snapshot = { id: 'listing-a', bodyType: 'MOTORCYCLE', exteriorGrade: 1, ...bike }
  harness.render(snapshot.id, 'vehicle-a')
  const saved = { ...bike, records: [row] }
  harness.requests[0].resolve(saved); await harness.flush()
  harness.current.retry(); harness.render()
  assert.equal(harness.current.report.value, saved)
  assert.equal(harness.current.report.stale, true)
  for (const stage of ['loading', 'error']) {
    if (stage === 'error') { harness.requests[1].reject(new Error('offline')); await harness.flush() }
    const display = renderSection('retail', snapshot, harness.current.report)
    assert.equal(display.presentation.grade, null)
    assert.equal(display.presentation.canSayNoDamage, false)
    assert.match(display.text, /Saved photograph and note/)
    assert.ok(display.nodes.some(node => node.type === 'Photo' && node.props.src === row.imageUrl))
  }
  const display = renderSection('retail', snapshot, harness.current.report)
  const retry = display.nodes.find(node => node.type === 'button' && node.props.children === 'Retry loading damage')
  assert.ok(retry); retry.props.onClick(); assert.equal(display.interactions.retries, 1)
})

test('invalid empty refreshes retain prior same-listing evidence as failed/stale using the authoritative binding', async () => {
  const snapshot = { id: 'listing-a', exteriorGrade: 1, ...bike }
  for (const binding of [
    { damageSchemaVersion: 9, damageModelId: 'future-v9' },
    { damageSchemaVersion: 2, damageModelId: 'unknown-v1' },
    { damageSchemaVersion: 2 },
    { damageSchemaVersion: 2, damageModelId: 'sedan-v1' },
    {},
  ]) {
    const harness = requestHarness()
    harness.render(snapshot.id, 'same-route', snapshot)
    const verified = parseDamageReport({ success: true, data: [row], ...bike })
    harness.requests[0].resolve(verified); await harness.flush()
    harness.current.retry(); harness.render()
    const invalid = parseDamageReport({ success: true, data: [], ...binding })
    harness.requests[1].resolve(invalid); await harness.flush()
    assert.equal(harness.current.report.value, verified)
    assert.equal(harness.current.report.status, 'error')
    assert.equal(harness.current.report.stale, true)
    const display = renderSection('retail', snapshot, harness.current.report)
    assert.equal(display.presentation.canGrade, false)
    assert.equal(display.presentation.canSayNoDamage, false)
    assert.match(display.text, /Saved photograph and note/)
    assert.ok(display.nodes.some(node => node.type === 'Photo' && node.props.src === row.imageUrl))
    assert.ok(display.nodes.some(node => node.type === 'button' && node.props.children === 'Retry loading damage'))
    // A later compatible empty report is authoritative and may replace rows.
    harness.current.retry(); harness.render()
    const empty = parseDamageReport({ success: true, data: [], ...bike })
    harness.requests[2].resolve(empty); await harness.flush()
    assert.equal(harness.current.report.value, empty)
    assert.equal(harness.current.report.status, 'success')
    assert.equal(harness.current.report.stale, false)
  }
})

test('first invalid reports stay readable and partial new rows are accepted instead of hidden by retry retention', async () => {
  const snapshot = { id: 'listing-a', ...bike }
  const harness = requestHarness()
  harness.render(snapshot.id, 'same-route', snapshot)
  const invalid = parseDamageReport({ success: true, data: [row], damageSchemaVersion: 2, damageModelId: 'unknown-v1' })
  harness.requests[0].resolve(invalid); await harness.flush()
  assert.equal(harness.current.report.value, invalid)
  assert.equal(harness.current.report.status, 'success')
  const fallback = renderSection('retail', snapshot, harness.current.report)
  assert.match(fallback.text, /Saved photograph and note/)
  assert.equal(fallback.nodes.some(node => node.type === 'Viewer'), false)
  harness.current.retry(); harness.render()
  const partial = parseDamageReport({ success: true, data: [row, null], ...bike })
  harness.requests[1].resolve(partial); await harness.flush()
  assert.equal(harness.current.report.value, partial)
  assert.equal(harness.current.report.status, 'success')
  assert.equal(renderSection('retail', snapshot, harness.current.report).presentation.availability, 'partial')
})

test('a pending refresh checks the latest committed listing identity rather than its earlier snapshot', async () => {
  const harness = requestHarness()
  const snapshot = { id: 'listing-a', ...bike }
  harness.render(snapshot.id, 'same-route', snapshot)
  const verified = parseDamageReport({ success: true, data: [row], ...bike })
  harness.requests[0].resolve(verified); await harness.flush()
  harness.current.retry(); harness.render()
  // A newer authoritative detail response can expose a conflicting binding
  // while the existing damage request is still in flight.
  const latest = { ...snapshot, damageModelId: 'sedan-v1' }
  harness.render(snapshot.id, 'same-route', latest)
  assert.equal(harness.requests.length, 2)
  harness.requests[1].resolve(parseDamageReport({ success: true, data: [], ...bike }))
  await harness.flush()
  assert.equal(harness.current.report.value, verified)
  assert.equal(harness.current.report.status, 'error')
  harness.current.retry(); harness.render()
  const compatible = parseDamageReport({ success: true, data: [], ...latest })
  harness.requests[2].resolve(compatible); await harness.flush()
  assert.equal(harness.current.report.value, compatible)
  assert.equal(harness.current.report.status, 'success')
})

test('route changes with the same entity ID still clear prior route evidence and cancel pending work', async () => {
  const harness = requestHarness()
  harness.render('listing-a', 'old-alias')
  harness.requests[0].resolve({ ...bike, records: [row] }); await harness.flush()
  harness.render('listing-a', 'new-alias')
  assert.equal(harness.current.report.value, undefined)
  harness.unmount()
  harness.requests[1].resolve({ ...bike, records: [] }); await harness.flush()
  assert.equal(harness.current.report.value, undefined)
})

test('both retail sections pass persisted schema/model and exact pins without any seller editing callback', () => {
  for (const name of Object.keys(paths)) {
    const snapshot = { id: 'listing-a', bodyType: 'SEDAN', exteriorGrade: 2, ...bike, damageRecords: [row] }
    const display = renderSection(name, snapshot, name === 'retail' ? { status: 'success', value: { ...bike, records: [row] } } : undefined)
    const rendered = display.nodes.find(node => node.type === 'Viewer')
    assert.ok(rendered)
    assert.equal(display.nodes.find(node => node.type === 'Boundary')?.key, rendered.key)
    assert.equal(rendered.props.damageSchemaVersion, 2)
    assert.equal(rendered.props.damageModelId, 'motorcycle-v1')
    assert.equal(rendered.props.damagePins.length, 1)
    assert.deepEqual(rendered.props.damagePins[0].point, row.coords.surfacePoint)
    assert.equal(rendered.props.onSurfaceTap, undefined)
    assert.match(display.text, /Saved photograph and note/)
    assert.ok(display.nodes.some(node => node.type === 'Photo' && node.props.src === row.imageUrl))
    const inspect = display.nodes.find(node => node.type === 'button' && node.props['aria-pressed'] === false)
    inspect.props.onClick(); assert.equal(display.interactions.selection, row.id)
    if (name === 'embedded') assert.equal(display.interactions.photo, row.imageUrl)
    else {
      display.nodes.find(node => node.type === 'button' && String(node.props['aria-label']).includes('photo full size')).props.onClick()
      assert.equal(display.interactions.photo, row.imageUrl)
    }
  }
})

test('schema2 caravan/campervan/motorhome render their saved models; legacy empty leisure sections remain hidden', () => {
  for (const name of Object.keys(paths)) for (const [bodyType, damageModelId] of [['CARAVAN', 'caravan-v1'], ['CAMPERVAN', 'campervan-v1'], ['MOTORHOME', 'motorhome-v1']]) {
    const snapshot = { id: 'leisure', bodyType, damageSchemaVersion: 2, damageModelId, damageRecords: [] }
    const report = name === 'retail' ? { status: 'success', value: { ...snapshot, records: [] } } : undefined
    const display = renderSection(name, snapshot, report)
    assert.equal(display.nodes.find(node => node.type === 'Viewer')?.props.damageModelId, damageModelId)
    if (bodyType !== 'MOTORHOME') assert.equal(renderSection(name, { ...snapshot, damageSchemaVersion: 1, damageModelId: null }, name === 'retail' ? { status: 'success', value: { records: [] } } : undefined).tree, false)
  }
})

test('unavailable, unknown or mismatched reports retain readable evidence and never show clean text or a grade', () => {
  for (const name of Object.keys(paths)) for (const patch of [
    { damageSchemaVersion: 99, damageModelId: 'future-v9' },
    { damageSchemaVersion: 2, damageModelId: 'unknown-v1' },
    { damageSchemaVersion: 2, damageModelId: undefined },
  ]) {
    const snapshot = { id: 'listing-a', bodyType: 'SEDAN', exteriorGrade: 1, ...patch, damageRecords: [row] }
    const display = renderSection(name, snapshot, name === 'retail' ? { status: 'success', value: { ...patch, records: [row] } } : undefined)
    assert.equal(display.presentation.grade, null)
    assert.equal(display.nodes.some(node => node.type === 'Viewer'), false)
    assert.match(display.text, /Saved photograph and note/)
    assert.doesNotMatch(display.text, /No damage reported|Exterior grade 1/)
  }
  const mismatch = renderSection('retail', { id: 'listing-a', bodyType: 'SEDAN', exteriorGrade: 1, ...bike }, {
    status: 'success', value: { damageSchemaVersion: 2, damageModelId: 'campervan-v1', records: [row] },
  })
  assert.equal(mismatch.presentation.availability, 'mismatch')
  assert.equal(mismatch.nodes.some(node => node.type === 'Viewer'), false)
  assert.match(mismatch.text, /Saved photograph and note/)
})

test('embedded missing damageRecords is unavailable while an explicit compatible empty array may say none', () => {
  const snapshot = { id: 'listing-a', bodyType: 'SEDAN', exteriorGrade: 1, ...bike }
  for (const damageRecords of [undefined, null, {}, 'unreadable']) {
    const display = renderSection('embedded', { ...snapshot, damageRecords })
    assert.equal(display.presentation.canSayNoDamage, false)
    assert.equal(display.presentation.grade, null)
    assert.doesNotMatch(display.text, /No damage reported|Exterior grade 1/)
  }
  assert.match(renderSection('embedded', { ...snapshot, damageRecords: [] }).text, /No damage reported by the seller/)
})

test('manual-only and malformed rows retain their text/photo fallback without fabricated model pins', () => {
  for (const name of Object.keys(paths)) {
    const records = [null, { part: { unexpected: true }, type: 'Original unreadable row', imageUrl: row.imageUrl },
      { ...row, part: 'Custom area', coords: { view: 'INTERIOR' } }]
    const snapshot = { id: 'manual', bodyType: 'OTHER', damageSchemaVersion: 2, damageModelId: null, damageRecords: records }
    const before = JSON.stringify(records)
    const display = renderSection(name, snapshot, name === 'retail' ? { status: 'success', value: { ...snapshot, records } } : undefined)
    assert.equal(display.nodes.some(node => node.type === 'Viewer'), false)
    assert.match(display.text, /Original unreadable row/)
    assert.match(display.text, /Custom area/)
    assert.equal(JSON.stringify(records), before)
  }
})

test('missing and duplicate damage IDs never appear selected before an entry is inspected', () => {
  for (const name of Object.keys(paths)) {
    const records = [{ ...row, id: undefined }, { ...row }, { ...row }]
    const snapshot = { id: 'listing-a', ...bike, damageRecords: records }
    const display = renderSection(name, snapshot, name === 'retail' ? { status: 'success', value: { ...bike, records } } : undefined)
    const buttons = display.nodes.filter(node => node.type === 'button' && typeof node.props['aria-pressed'] === 'boolean')
    assert.equal(buttons.length, records.length)
    assert.equal(buttons.every(node => node.props['aria-pressed'] === false), true)
  }
})

test('legacy ordinary-car envelopes still render the legacy viewer and approximate panel mapping', () => {
  for (const name of Object.keys(paths)) {
    const record = { id: row.id, part: 'boot', type: 'OTHER - Original legacy note', size: 'MEDIUM', imageUrl: row.imageUrl, coords: { x: 10, y: 20, view: 'REAR' } }
    const snapshot = { id: 'legacy', bodyType: 'ESTATE', damageRecords: [record] }
    const display = renderSection(name, snapshot, name === 'retail' ? { status: 'success', value: { records: [record] } } : undefined)
    const rendered = display.nodes.find(node => node.type === 'Viewer')
    assert.ok(rendered)
    assert.equal(damageSchemaKind(rendered.props.damageSchemaVersion), 'legacy')
    assert.equal(rendered.props.damagePins[0].approximate, true)
    assert.ok(rendered.props.damagePins[0].point.fz < .4)
    assert.match(display.text, /Original legacy note/)
  }
})

test('photo selections and embedded snapshot input are guarded by both entity and route ownership', () => {
  for (const name of Object.keys(paths)) {
    const source = sources[name]
    const photo = declaration(source, 'damagePhotoUrl').initializer.getText(source)
    const snapshot = { id: 'listing-a' }
    const photoScope = { listing: snapshot, slug: 'route-a', id: 'route-a', damagePhoto: { listingId: 'listing-a', routeKey: 'route-a', url: row.imageUrl } }
    assert.equal(evaluate(`module.exports = ${photo}`, photoScope), row.imageUrl)
    assert.equal(evaluate(`module.exports = ${photo}`, { ...photoScope, listing: { id: 'listing-b' } }), null)
    assert.equal(evaluate(`module.exports = ${photo}`, { ...photoScope, slug: 'route-b', id: 'route-b' }), null)
  }
  const presentation = declaration(sources.embedded, 'damagePresentation').initializer.getText(sources.embedded)
  const result = evaluate(`module.exports = ${presentation}`, { presentBuyerDamage,
    listingRouteKey: 'old-route', id: 'new-route', listing: { id: 'old', ...bike, damageRecords: [row] } })
  assert.equal(result.records.length, 0)
  assert.equal(result.canSayNoDamage, false)
})

test('actual listing fetch callbacks ignore old-route responses in both retail pages and authenticated refresh', async () => {
  for (const name of Object.keys(paths)) {
    const source = sources[name]
    const calls = matching(source, node => ts.isCallExpression(node) && node.expression.getText(source) === 'React.useEffect'
      && node.arguments[0]?.getText(source).includes('getListingBySlug'))
    assert.ok(calls.length)
    for (const call of calls) {
      const pending = []; let listing = null; let route = null
      const common = { hasInitialListing: false, initialListing: null, user: { id: 'user-a' }, authLoading: false,
        isScopeCurrent: () => true,
        isFirstFetchRef: { current: false }, refetchedForUserId: { current: null },
        setLoading() {}, setError() {}, setLatestOffer() {}, console,
        setListing: action => { listing = typeof action === 'function' ? action(listing) : action },
        setListingRouteKey: value => { route = value },
        getListingBySlug: requested => { const request = { requested, ...deferred() }; pending.push(request); return request.promise },
      }
      const callback = `module.exports = (${call.arguments[0].getText(source)})();`
      const cleanup = evaluate(callback, { ...common, slug: 'old', id: 'old' })
      assert.equal(typeof cleanup, 'function'); cleanup()
      evaluate(callback, { ...common, slug: 'new', id: 'new' })
      assert.equal(pending.length, 2)
      pending[1].resolve({ id: 'new-listing', offers: [] }); await Promise.resolve(); await Promise.resolve()
      pending[0].resolve({ id: 'old-listing', offers: [] }); await Promise.resolve(); await Promise.resolve()
      assert.equal(listing.id, 'new-listing')
      assert.equal(route, 'new')
    }
  }
})

test('authenticated retail refresh restarts after effect cleanup and deduplicates only a completed same-route request', async () => {
  const source = sources.retail
  const call = matching(source, node => ts.isCallExpression(node) && node.expression.getText(source) === 'React.useEffect'
    && node.arguments[0]?.getText(source).includes('refetchedForUserId'))[0]
  assert.ok(call)
  const pending = []; let listing = null
  const scope = {
    user: { id: 'user-a' }, authLoading: false, slug: 'same-route',
    isScopeCurrent: () => true,
    refetchedForUserId: { current: null },
    setListing: action => { listing = typeof action === 'function' ? action(listing) : action },
    setListingRouteKey() {},
    getListingBySlug: () => { const request = deferred(); pending.push(request); return request.promise },
  }
  const callback = `module.exports = (${call.arguments[0].getText(source)})();`
  const firstCleanup = evaluate(callback, scope)
  firstCleanup()
  const finalCleanup = evaluate(callback, scope)
  assert.equal(pending.length, 2)
  pending[0].resolve({ id: 'cancelled-listing' }); await Promise.resolve(); await Promise.resolve()
  assert.equal(listing, null)
  pending[1].resolve({ id: 'current-listing', damageSchemaVersion: 2, damageModelId: 'motorcycle-v1' })
  await Promise.resolve(); await Promise.resolve()
  assert.equal(listing.id, 'current-listing')
  finalCleanup()
  assert.equal(evaluate(callback, scope), undefined)
  assert.equal(pending.length, 2)
})

test('committed account changes replace retained page state and pending authentication invalidates the prior private scope', () => {
  for (const [name, exportName] of [['retail', 'VehicleDetailsPageClient'], ['embedded', 'VehicleDetailPageClient']]) {
    const source = sources[name]
    const wrapper = matching(source, node => ts.isFunctionDeclaration(node) && node.name?.text === exportName)[0]
    assert.ok(wrapper)
    let auth = { loading: false, user: { id: 'account-a' } }
    let workspace = 'personal'
    const activeScopeRef = { current: null }
    let layoutEffects = []; let layoutCleanup
    const exports = evaluate(wrapper.getText(source), {
      useAuth: () => auth, getRetailViewerWorkspace: () => workspace,
      React: { Suspense: 'Suspense', useRef: () => activeScopeRef, useCallback: callback => callback,
        useLayoutEffect: effect => { layoutEffects.push(effect) } }, Loader2: 'Loader',
      VehicleDetailsContent: 'Content', VehicleDetailContent: 'Content',
    })
    function pageChild() {
      layoutEffects = []
      const tree = exports[exportName]({ params: Promise.resolve({ slug: 'same-route', id: 'same-route' }), initialListing: { id: 'listing-a' } })
      for (const effect of layoutEffects) { layoutCleanup?.(); layoutCleanup = effect() }
      return tree.type === 'Suspense' ? tree.props.children : tree
    }
    const first = pageChild(); assert.equal(first.type, 'Content')
    assert.equal(first.props.isScopeCurrent(), true)
    auth = { loading: false, user: { id: 'account-b' } }
    const second = pageChild(); assert.equal(second.type, 'Content')
    assert.notEqual(first.key, second.key)
    assert.equal(first.props.isScopeCurrent(), false)
    workspace = 'dealer:business-b'
    // The live predicate rejects an old header even before cleanup/re-render.
    assert.equal(second.props.isScopeCurrent(), false)
    const otherWorkspace = pageChild()
    assert.notEqual(second.key, otherWorkspace.key)
    assert.equal(otherWorkspace.props.isScopeCurrent(), true)
    auth = { loading: true, user: { id: 'account-a' } }
    assert.notEqual(pageChild().type, 'Content')
    assert.equal(otherWorkspace.props.isScopeCurrent(), false)
    auth = { loading: false, user: null }
    const guest = pageChild(); assert.equal(guest.type, 'Content')
    assert.notEqual(guest.key, first.key)
    assert.notEqual(guest.key, second.key)
    layoutCleanup()
    assert.equal(guest.props.isScopeCurrent(), false)
  }
})

test('same-account workspace changes reject pending listing and damage responses before effect cleanup', async () => {
  const hook = requestHarness()
  hook.render('listing-a', 'same-route')
  hook.invalidateScope()
  hook.requests[0].resolve({ ...bike, records: [row] }); await hook.flush()
  assert.equal(hook.current.report.value, undefined)
  for (const name of Object.keys(paths)) {
    const source = sources[name]
    const calls = matching(source, node => ts.isCallExpression(node) && node.expression.getText(source) === 'React.useEffect'
      && node.arguments[0]?.getText(source).includes('getListingBySlug'))
    for (const call of calls) {
      let active = true; let listing = null
      const request = deferred()
      evaluate(`module.exports = (${call.arguments[0].getText(source)})();`, {
        hasInitialListing: false, initialListing: null, user: { id: 'same-account' }, authLoading: false,
        isScopeCurrent: () => active, slug: 'same-route', id: 'same-route',
        isFirstFetchRef: { current: false }, refetchedForUserId: { current: null },
        setLoading() {}, setError() {}, setLatestOffer() {}, console,
        setListing: action => { listing = typeof action === 'function' ? action(listing) : action },
        setListingRouteKey() {}, getListingBySlug: () => request.promise,
      })
      active = false
      request.resolve({ id: 'listing-a', priceMin: 1234, offers: [] })
      await Promise.resolve(); await Promise.resolve()
      assert.equal(listing, null)
    }
  }
})

test('a different listing or saved model remounts the model error boundary', () => {
  for (const name of Object.keys(paths)) {
    const render = snapshot => renderSection(name, snapshot, name === 'retail' ? { status: 'success', value: { ...snapshot, records: [] } } : undefined)
    const original = { id: 'listing-a', ...bike, damageRecords: [] }
    const key = snapshot => render(snapshot).nodes.find(node => node.type === 'Boundary')?.key
    assert.ok(key(original))
    assert.notEqual(key(original), key({ ...original, id: 'listing-b' }))
    assert.notEqual(key(original), key({ ...original, damageModelId: 'sedan-v1' }))
  }
})

test('schema2 grade describes all reported entries including interior while legacy keeps its exterior wording', () => {
  for (const name of Object.keys(paths)) {
    const provenance = { damageSchemaVersion: 2, damageModelId: 'motorhome-v1' }
    const interior = { ...row, part: 'living-area-interior', coords: { view: 'INTERIOR', referenceSchemaVersion: 2, referenceModelId: provenance.damageModelId } }
    const snapshot = { id: 'interior-listing', ...provenance, exteriorGrade: 4, damageRecords: [interior] }
    const display = renderSection(name, snapshot, name === 'retail' ? { status: 'success', value: { ...provenance, records: [interior] } } : undefined)
    assert.match(display.text, /Damage grade 4/)
    assert.match(display.text, /number of damage entries reported by the seller, including any interior entries/)
    assert.doesNotMatch(display.text, /Exterior grade|reflects exterior damage/)
    const historic = { ...row, part: 'boot', coords: { x: 10, y: 20, view: 'REAR' } }
    const legacy = renderSection(name, { id: 'legacy', exteriorGrade: 4, damageRecords: [historic] }, name === 'retail' ? { status: 'success', value: { records: [historic] } } : undefined)
    assert.match(legacy.text, /Exterior grade 4/)
    assert.match(legacy.text, /This grade reflects exterior damage reported by the seller/)
    assert.doesNotMatch(legacy.text, /including any interior entries/)
  }
})
