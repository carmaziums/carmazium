import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const nodeRequire = createRequire(import.meta.url), React = nodeRequire('react'), THREE = nodeRequire('three')
function moduleLoader(overrides = {}, globals = {}) {
  const modules = new Map()
  const mocks = {
    '@react-three/fiber': { Canvas: 'Canvas' }, '@react-three/drei': {},
    'lucide-react': new Proxy({}, { get: (_, name) => String(name) }), ...overrides,
  }
  function load(file) {
    if (modules.has(file)) return modules.get(file)
    const loadedModule = { exports: {} }; modules.set(file, loadedModule.exports)
    const compiled = ts.transpileModule(readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText
    const localRequire = name => {
      if (Object.hasOwn(mocks, name)) return mocks[name]
      if (name.startsWith('.') || name.startsWith('@/')) {
        const base = name.startsWith('@/') ? resolve(root, 'src', name.slice(2)) : resolve(dirname(file), name)
        const extension = ['.ts', '.tsx'].find(value => existsSync(base + value))
        assert.ok(extension, `Missing local dependency ${name}`)
        return load(base + extension)
      }
      return nodeRequire(name)
    }
    new Function('require', 'module', 'exports', ...Object.keys(globals), compiled)(localRequire, loadedModule, loadedModule.exports, ...Object.values(globals))
    return loadedModule.exports
  }
  return file => load(resolve(root, file))
}
const load = moduleLoader()
const { layoutDamageMarkers } = load('src/lib/damageMarkerLayout.ts')
const registry = load('src/lib/damageModelRegistry.ts')
const geometry = load('src/lib/damageViewerGeometry.ts')
const reference = load('src/components/listing/ReferenceVehicleViewer.tsx')
const transporter = registry.getDamageModelById('hgv-transporter-v1')
const recordsFor = (point, zone = transporter.panels[0].id) => Array.from({ length: 100 }, (_, index) => ({
  id: `transporter-${String(index + 1).padStart(3, '0')}`, number: index + 1,
  zone, point: { ...point }, type: 'DENT', hasPhoto: index % 3 === 0,
  approximate: false, referenceSchemaVersion: 2, referenceModelId: transporter.id,
}))
const nodes = tree => {
  const result = []
  function walk(value) {
    if (Array.isArray(value)) return value.forEach(walk)
    if (value?.props) { result.push(value); walk(value.props.children) }
  }
  walk(tree); return result
}

function assertBounded(layout, width, height) {
  for (const group of layout.groups) {
    assert.ok(group.x >= 22 && group.x <= width - 22)
    assert.ok(group.y >= 22 && group.y <= height - 22)
  }
  for (let left = 0; left < layout.groups.length; left++) for (let right = left + 1; right < layout.groups.length; right++) {
    const a = layout.groups[left], b = layout.groups[right]
    assert.ok(Math.abs(a.x - b.x) >= 46 || Math.abs(a.y - b.y) >= 46, 'Separate targets overlap')
  }
}

test('shared layout is byte-identical on web/native and preserves all100 coincident transporter IDs at every phone edge', () => {
  assert.equal(readFileSync(resolve(root, 'src/lib/damageMarkerLayout.ts'), 'utf8'),
    readFileSync(resolve(root, 'carmazium app/carmazium app/src/lib/damageMarkerLayout.ts'), 'utf8'))
  for (const [width, height] of [[320, 280], [320, 500], [44, 44]]) {
    for (const [x, y] of [[0, 0], [width, 0], [0, height], [width, height], [width / 2, height / 2]]) {
      const input = recordsFor(transporter.panels[0].point).map(pin => ({ id: pin.id, x, y, visible: true }))
      const before = JSON.stringify(input), layout = layoutDamageMarkers(input, width, height)
      assert.equal(layout.groups.length, 1); assert.equal(layout.listIds.length, 0)
      assert.deepEqual(layout.groups[0].ids, input.map(pin => pin.id)); assertBounded(layout, width, height)
      assert.ok(layout.groups[0].ids.includes('transporter-100'), 'Selected last record is unreachable')
      assert.equal(JSON.stringify(input), before)
      assert.deepEqual(layoutDamageMarkers([...input].reverse(), width, height), layout)
    }
  }
})

test('shared layout merges moving clusters safely and uses a complete list when44px targets cannot fit', () => {
  const input = Array.from({ length: 100 }, (_, index) => ({ id: `entry-${String(index).padStart(3, '0')}`,
    x: index % 10 * 35, y: Math.floor(index / 10) * 30, visible: true }))
  const layout = layoutDamageMarkers(input, 320, 280)
  assertBounded(layout, 320, 280)
  assert.deepEqual(layout.groups.flatMap(group => group.ids).sort(), input.map(pin => pin.id))
  for (const size of [[43, 280], [320, 43], [NaN, 280], [320, Infinity]]) {
    const fallback = layoutDamageMarkers(input, ...size)
    assert.deepEqual(fallback.groups, []); assert.deepEqual(fallback.listIds, input.map(pin => pin.id))
  }
  assert.deepEqual(layoutDamageMarkers([
    { id: 'hidden', x: 5, y: 5, visible: false }, { id: 'invalid', x: NaN, y: 5, visible: true },
    { id: 'duplicate', x: 50, y: 50, visible: true }, { id: 'duplicate', x: 70, y: 50, visible: true },
  ], 320, 280), { groups: [], listIds: [] })
})

const scenes = new Map()
async function actualScene(model) {
  if (!scenes.has(model.id)) {
    const bytes = readFileSync(resolve(root, 'public', model.url.slice(1)))
    scenes.set(model.id, new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '')
      .then(gltf => { gltf.scene.updateMatrixWorld(true); return gltf.scene }))
  }
  return scenes.get(model.id)
}

test('actual100-record transporter projection uses one geometry occlusion query per distinct saved point', async context => {
  const scene = await actualScene(transporter), bounds = geometry.validateReferenceScene(transporter, scene)
  const fit = geometry.fitReferenceCamera(bounds, 320 / 280, 42, new THREE.Vector3(1, .65, 1.1))
  const camera = new THREE.PerspectiveCamera(42, 320 / 280, .01, 1000)
  camera.position.copy(fit.position); camera.lookAt(fit.target); camera.updateMatrixWorld(true)
  const panel = transporter.panels.find(panel => geometry.referencePointIsVisible(scene, camera, geometry.referencePointToWorld(transporter, panel.point)))
  assert.ok(panel, 'An actual exposed transporter panel is required for this test')
  const pins = recordsFor(panel.point, panel.id), before = JSON.stringify(pins)
  const original = THREE.Raycaster.prototype.intersectObject; let rayCalls = 0
  THREE.Raycaster.prototype.intersectObject = function (...args) { rayCalls++; return original.apply(this, args) }
  const started = performance.now(); let positions
  try { positions = reference.projectReferenceDamagePins(transporter, scene, camera, pins, 320, 280) }
  finally { THREE.Raycaster.prototype.intersectObject = original }
  assert.equal(rayCalls, 1); assert.equal(positions.length, 100); assert.ok(positions.every(position => position.visible))
  const layout = layoutDamageMarkers(positions, 320, 280)
  assertBounded(layout, 320, 280); assert.deepEqual(layout.groups[0].ids, pins.map(pin => pin.id))
  assert.equal(JSON.stringify(pins), before)
  let triangles = 0
  scene.traverse(object => { if (object.isMesh) triangles += (object.geometry.index?.count ?? object.geometry.attributes.position.count) / 3 })
  context.diagnostic(`Node geometry + layout check: 100 saved entries, ${triangles} triangles, one occlusion query, ${(performance.now() - started).toFixed(2)}ms; this is not a device FPS measurement.`)
})

/** Deterministic committed hook harness for actual production callbacks. */
function hookRuntime() {
  const slots = []; let cursor = 0, effects = [], layouts = [], dirty = false
  const same = (a, b) => a && b && a.length === b.length && a.every((value, index) => Object.is(value, b[index]))
  const effect = (callback, deps, queue) => {
    const index = cursor++
    if (!same(slots[index]?.deps, deps)) {
      const previous = slots[index]; slots[index] = { deps }
      queue.push(() => { previous?.cleanup?.(); slots[index].cleanup = callback() })
    }
  }
  const hooks = {
    useState(initial) {
      const index = cursor++; slots[index] ??= { value: typeof initial === 'function' ? initial() : initial }
      return [slots[index].value, action => { const next = typeof action === 'function' ? action(slots[index].value) : action
        if (!Object.is(next, slots[index].value)) { slots[index].value = next; dirty = true } }]
    },
    useRef(initial) { const index = cursor++; return slots[index] ??= { current: initial } },
    useMemo(factory, deps) { const index = cursor++; if (!same(slots[index]?.deps, deps)) slots[index] = { deps, value: factory() }; return slots[index].value },
    useEffect: (callback, deps) => effect(callback, deps, effects), useLayoutEffect: (callback, deps) => effect(callback, deps, layouts),
  }
  hooks.useCallback = (callback, deps) => hooks.useMemo(() => callback, deps)
  return { hooks, render(render, attach = () => {}) {
    for (let attempt = 0; attempt < 12; attempt++) {
      cursor = 0; effects = []; layouts = []; dirty = false
      const tree = render(); attach(tree); layouts.forEach(run => run()); effects.forEach(run => run())
      if (!dirty) return tree
    }
    throw new Error('Viewer hooks did not settle')
  }, unmount() { slots.forEach(slot => slot.cleanup?.()) } }
}

function viewerHarness(initialProps = {}) {
  let active, tree, sceneValue, loadError, now = 0, frame
  const state = hookRuntime(), selected = [], cleared = [], listeners = new Map(), timers = new Map()
  const focus = { first: 0, trigger: 0 }, frameState = { invalidations: 0 }
  const canvas = { addEventListener: (name, callback) => listeners.set(name, callback), removeEventListener: name => listeners.delete(name) }
  const three = { camera: new THREE.PerspectiveCamera(42, 320 / 280, .01, 1000), size: { width: 320, height: 280 },
    gl: { domElement: canvas }, invalidate: () => { frameState.invalidations++ } }
  const hookNames = Object.keys(state.hooks)
  const react = { ...React, ...Object.fromEntries(hookNames.map(name => [name, (...args) => active.hooks[name](...args)])) }
  const useGLTF = () => { if (loadError) throw loadError; return { scene: sceneValue } }
  useGLTF.clear = url => cleared.push(url)
  const local = moduleLoader({ react,
    '@react-three/fiber': { Canvas: 'Canvas', useThree: () => three, useFrame: callback => { frame = callback } },
    '@react-three/drei': { Html: 'Html', OrbitControls: 'OrbitControls', useGLTF },
  }, {
    window: { addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) },
    performance: { now: () => now },
    setTimeout: callback => { const id = Symbol('timer'); timers.set(id, callback); return id }, clearTimeout: id => timers.delete(id),
  })
  const api = local('src/components/listing/ReferenceVehicleViewer.tsx')
  const pins = recordsFor(transporter.panels[0].point)
  let props = { model: transporter, damageSchemaVersion: 2, damageModelId: transporter.id, damagePins: pins,
    selectedDamageId: pins[99].id, onDamagePinPress: id => selected.push(id), ...initialProps }
  const attach = value => {
    for (const node of nodes(value)) {
      if (node.type === 'div' && node.props.ref) node.props.ref.current = { querySelector: () => ({ focus: () => { focus.first++ } }) }
    }
  }
  const render = patch => {
    if (patch) props = { ...props, ...patch }
    active = state; tree = state.render(() => api.ReferenceVehicleViewer(props), attach); return tree
  }
  const find = predicate => { const node = nodes(tree).find(predicate); assert.ok(node, 'Expected actual viewer node absent'); return node }
  const scene = () => find(node => node.type.name === 'ReferenceScene')
  function renderChild(element) {
    const child = hookRuntime(); let childTree
    const render = next => {
      active = child; childTree = child.render(() => next.type(next.props)); active = state
      return childTree
    }
    render(element)
    return { get tree() { return childTree }, render, runtime: child }
  }
  render()
  return { render, find, scene, renderChild, selected, cleared, focus, pins, three, frameState, timers, listeners,
    get tree() { return tree }, get props() { return props }, get api() { return api },
    setScene(value) { sceneValue = value }, setLoadError(value) { loadError = value },
    frame(time) { now = time; frame() }, flushTimers() { const pending = [...timers.values()]; timers.clear(); pending.forEach(run => run()) },
    click(node) { node.props.onClick({ stopPropagation() {}, currentTarget: { focus: () => { focus.trigger++ } } }); render() },
    project(positions, width = 320, height = 280) { const node = scene(); node.props.onProjection({ key: node.props.projectionKey, width, height, positions }); render() },
    unmount() { state.unmount() },
  }
}

test('actual web100-record transporter group keeps the selected target bounded and every original ID keyboard-selectable', () => {
  const app = viewerHarness(), before = JSON.stringify(app.props.damagePins)
  app.project(app.pins.map(pin => ({ id: pin.id, x: 320, y: 280, visible: true })))
  const group = () => app.find(node => node.type === 'button' && node.props['aria-label']?.startsWith('100 overlapping'))
  assert.equal(group().props['aria-pressed'], true); assert.equal(group().props.style.left, 276); assert.equal(group().props.style.top, 236)
  assert.match(group().props.className, /h-11 w-11/)
  for (const pin of app.pins) {
    app.click(group())
    const buttons = nodes(app.tree).filter(node => node.type === 'button' && node.props['aria-label']?.startsWith('Select damage '))
    assert.equal(buttons.length, 100); assert.ok(buttons.every(node => /min-h-11 min-w-11/.test(node.props.className)))
    app.click(buttons.find(node => node.props['aria-label'].startsWith(`Select damage ${pin.number}.`)))
  }
  assert.deepEqual(app.selected, app.pins.map(pin => pin.id)); assert.equal(JSON.stringify(app.props.damagePins), before)
  assert.equal(app.focus.first, 100); assert.equal(app.focus.trigger, 100)
  app.click(group()); let prevented = false
  app.find(node => node.props['aria-label'] === 'Grouped damage records').props.onKeyDown({ key: 'Escape', preventDefault() { prevented = true } }); app.render()
  assert.equal(prevented, true); assert.equal(app.focus.trigger, 101)
  assert.equal(nodes(app.tree).some(node => node.props['aria-label'] === 'Grouped damage records'), false)
})

test('actual web context-loss retry keeps evidence, clears only the selected model and rejects old-generation callbacks', () => {
  const app = viewerHarness(), before = JSON.stringify(app.props.damagePins)
  const oldScene = app.scene(), monitor = app.find(node => node.type.name === 'ContextMonitor')
  const mounted = app.renderChild(monitor); let prevented = false
  app.listeners.get('webglcontextlost')({ preventDefault() { prevented = true } }); app.render()
  assert.equal(prevented, true); assert.equal(app.tree.type, app.api.ReferenceViewerUnavailable)
  assert.equal(app.tree.props.loadFailed, true); assert.equal(app.tree.props.manualOnly, undefined)
  app.tree.props.onRetry(); app.render()
  assert.deepEqual(app.cleared, [transporter.url]); assert.equal(JSON.stringify(app.props.damagePins), before)
  monitor.props.onLost(); oldScene.props.onProjection({ key: oldScene.props.projectionKey, width: 320, height: 280,
    positions: app.pins.map(pin => ({ id: pin.id, x: 100, y: 100, visible: true })) }); app.render()
  assert.notEqual(app.tree.type, app.api.ReferenceViewerUnavailable)
  assert.equal(nodes(app.tree).some(node => node.props['aria-label']?.startsWith('100 overlapping')), false)
  app.project(app.pins.map(pin => ({ id: pin.id, x: 100, y: 100, visible: true })))
  assert.ok(app.find(node => node.props['aria-label']?.startsWith('100 overlapping')))
  mounted.runtime.unmount(); assert.equal(app.listeners.has('webglcontextlost'), false)
})

test('actual web GLB failure boundary exposes retry without changing model binding or saved rows', () => {
  const app = viewerHarness(), before = JSON.stringify(app.props.damagePins)
  const boundary = app.find(node => node.type.name === 'ReferenceRenderBoundary'), expected = new Error('Actual selected GLB read failed')
  app.setLoadError(expected)
  let caught
  try { app.renderChild(app.scene()) } catch (error) { caught = error }
  assert.equal(caught, expected)
  const instance = new boundary.type(boundary.props)
  instance.state = boundary.type.getDerivedStateFromError(caught); instance.componentDidCatch(caught); app.render()
  assert.equal(instance.render(), null); assert.equal(app.tree.type, app.api.ReferenceViewerUnavailable)
  const retryView = app.api.ReferenceViewerUnavailable(app.tree.props)
  const retry = nodes(retryView).find(node => node.props['aria-label'] === 'Retry loading the 3D vehicle reference')
  assert.ok(retry); assert.match(retry.props.className, /min-h-11 min-w-11/)
  app.setLoadError(undefined); retry.props.onClick(); app.render()
  assert.equal(app.scene().props.model.id, transporter.id); assert.deepEqual(app.cleared, [transporter.url])
  assert.equal(JSON.stringify(app.props.damagePins), before)
})

test('actual web projection scheduler does no idle ray work and throttles camera movement with a final frame', async () => {
  const app = viewerHarness(), scene = await actualScene(transporter)
  app.setScene(scene)
  const bounds = geometry.validateReferenceScene(transporter, scene)
  const fit = geometry.fitReferenceCamera(bounds, 320 / 280, 42, new THREE.Vector3(1, .65, 1.1))
  app.three.camera.position.copy(fit.position); app.three.camera.lookAt(fit.target)
  const inner = app.renderChild(app.scene())
  const projector = nodes(inner.tree).find(node => node.type.name === 'ReferenceMarkerProjector')
  const mounted = app.renderChild(projector)
  const original = THREE.Raycaster.prototype.intersectObject; let rays = 0
  THREE.Raycaster.prototype.intersectObject = function (...args) { rays++; return original.apply(this, args) }
  try {
    app.frame(0); const first = rays; assert.ok(first <= 1)
    app.frame(10); app.frame(150); assert.equal(rays, first); assert.equal(app.timers.size, 0)
    app.three.camera.position.x += .1; app.three.camera.lookAt(fit.target)
    app.frame(160); const moved = rays; assert.ok(moved <= first + 1)
    app.three.camera.position.x += .1; app.three.camera.lookAt(fit.target)
    app.frame(170); assert.equal(rays, moved); assert.equal(app.timers.size, 1)
    app.flushTimers(); app.frame(280); assert.ok(rays <= moved + 1); assert.equal(app.timers.size, 0)
    app.frame(281); assert.equal(app.timers.size, 0)
  } finally { THREE.Raycaster.prototype.intersectObject = original; mounted.runtime.unmount(); inner.runtime.unmount() }
})

test('actual omitted-pin web scene settles after one projection without an idle invalidation loop', async () => {
  const app = viewerHarness({ damagePins: undefined })
  app.setScene(await actualScene(transporter))
  const initialPins = app.scene().props.damagePins
  assert.deepEqual(initialPins, [])
  const scene = app.renderChild(app.scene())
  const projected = () => nodes(scene.tree).find(node => node.type.name === 'ReferenceMarkerProjector')
  const projector = app.renderChild(projected())
  app.frame(0); app.render()
  const initialInvalidations = app.frameState.invalidations
  for (let index = 1; index <= 5; index++) {
    assert.equal(app.scene().props.damagePins, initialPins)
    scene.render(app.scene()); projector.render(projected()); app.frame(index * 150); app.render()
  }
  assert.equal(app.frameState.invalidations, initialInvalidations)
  assert.equal(app.timers.size, 0)
  projector.runtime.unmount(); scene.runtime.unmount()
})
