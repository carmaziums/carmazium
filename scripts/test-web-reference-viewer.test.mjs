import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { webcrypto } from 'node:crypto'
import ts from 'typescript'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const nodeRequire = createRequire(import.meta.url)
const THREE = nodeRequire('three')
const React = nodeRequire('react')
const uiMocks = {
  '@react-three/fiber': { Canvas: 'Canvas' },
  '@react-three/drei': {},
  'lucide-react': new Proxy({}, { get: (_, name) => String(name) }),
  'next/dynamic': () => 'TestVehicleViewer',
  'next/image': 'TestImage',
  '@/components/ui/buttonVariants': { buttonVariants: ({ className }) => className ?? '' },
  '@/lib/supabase': { uploadImage: async () => 'https://example.test/new-photo.jpg' },
  '@/lib/vehiclePhotoCompression': { prepareImageForUpload: async file => file },
}

/** Real TS modules, with only platform UI dependencies replaced for callbacks. */
function moduleLoader(overrides = {}) {
  const modules = new Map()
  const mocks = { ...uiMocks, ...overrides }
  function load(file) {
    if (modules.has(file)) return modules.get(file)
    const module = { exports: {} }
    modules.set(file, module.exports)
    const compiled = ts.transpileModule(readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText
    const require = name => {
      if (Object.hasOwn(mocks, name)) return mocks[name]
      if (name.startsWith('./') || name.startsWith('../') || name.startsWith('@/')) {
        const base = name.startsWith('@/') ? resolve(root, 'src', name.slice(2)) : resolve(dirname(file), name)
        for (const extension of ['.ts', '.tsx']) {
          try { readFileSync(base + extension); return load(base + extension) } catch (error) { if (error.code !== 'ENOENT') throw error }
        }
        throw new Error('Missing local test dependency: ' + name)
      }
      return nodeRequire(name)
    }
    new Function('require', 'module', 'exports', 'crypto', compiled)(require, module, module.exports, webcrypto)
    return module.exports
  }
  return relative => load(resolve(root, relative))
}
const load = moduleLoader()
const registry = load('src/lib/damageModelRegistry.ts')
const geometry = load('src/lib/damageViewerGeometry.ts')
const markers = load('src/lib/damageMarkers.ts')
const evidence = load('src/lib/sellerDamageEvidence.ts')
const viewer = load('src/components/listing/ThreeDVehicleViewer.tsx')
const manifest = JSON.parse(readFileSync(resolve(root, 'public/assets/3D/v2/manifest.json'), 'utf8'))
const scenes = new Map()
async function actualScene(id) {
  if (!scenes.has(id)) {
    const bytes = readFileSync(resolve(root, 'public', registry.getDamageModelById(id).url.slice(1)))
    scenes.set(id, new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '').then(gltf => {
      gltf.scene.updateMatrixWorld(true)
      return gltf.scene
    }))
  }
  return scenes.get(id)
}
const binding = { damageSchemaVersion: 2, damageModelId: 'motorcycle-v1' }
const tank = registry.findDamageModelPanel('motorcycle-v1', 'tank')
const exactCoords = { surfacePoint: { ...tank.point }, referenceSchemaVersion: 2, referenceModelId: 'motorcycle-v1' }

test('viewer dispatch uses saved schema and ID, including asset IDs ending in -v1', () => {
  for (const damageSchemaVersion of [undefined, null, 1]) {
    assert.equal(viewer.ThreeDVehicleViewer({ damageSchemaVersion, bodyType: 'SUV' }).type.name, 'LegacyThreeDVehicleViewer')
  }
  const reference = viewer.ThreeDVehicleViewer({ ...binding, bodyType: 'SEDAN' }).props.children
  assert.equal(reference.props.model.id, 'motorcycle-v1')
  for (const damageSchemaVersion of [0, 3, '2', NaN, Infinity]) {
    const unavailable = viewer.ThreeDVehicleViewer({ damageSchemaVersion, damageModelId: 'sedan-v1' }).props.children
    assert.equal(unavailable.props.model, undefined)
    assert.equal(unavailable.props.manualOnly, false)
  }
  assert.equal(viewer.ThreeDVehicleViewer({ damageSchemaVersion: 2, damageModelId: null }).props.children.props.manualOnly, true)
  for (const damageModelId of [undefined, '', 'future-model-v9']) {
    assert.equal(viewer.ThreeDVehicleViewer({ damageSchemaVersion: 2, damageModelId }).props.children.props.model, undefined)
  }
})

test('schema2 exact and approximate pins use only their own immutable panel catalogue', () => {
  const records = [
    { id: 'manual-outside', part: 'Cabin / interior' },
    { id: 'tank-hit', part: 'tank', type: 'DENT - saved', imageUrl: 'https://example.test/photo.jpg', coords: exactCoords },
    { id: 'tank-area', part: 'Fuel tank', type: 'SCRATCH' },
  ]
  const before = JSON.stringify(records)
  const pins = markers.buildBuyerDamagePins(records, { ...binding, bodyType: 'SUV' })
  assert.deepEqual(pins.map(pin => [pin.id, pin.number, pin.approximate]), [['tank-hit', 2, false], ['tank-area', 3, true]])
  assert.ok(pins.every(pin => pin.referenceModelId === 'motorcycle-v1' && pin.referenceSchemaVersion === 2))
  assert.deepEqual(pins[0].point, exactCoords.surfacePoint)
  assert.deepEqual(pins[1].point, tank.point)
  assert.equal(JSON.stringify(records), before)
})

test('unbound, mismatched, malformed and unknown exact evidence never becomes an approximate v2 pin', () => {
  const records = [
    { part: 'tank', coords: { surfacePoint: tank.point } },
    { part: 'tank', coords: { ...exactCoords, referenceSchemaVersion: 1 } },
    { part: 'tank', coords: { ...exactCoords, referenceModelId: 'campervan-v1' } },
    { part: 'tank', coords: { ...exactCoords, surfacePoint: { ...tank.point, fx: -1e-7 } } },
    { part: 'tank', coords: { ...exactCoords, surfacePoint: { ...tank.point, fy: 1.0000001 } } },
    { part: 'tank', coords: { ...exactCoords, surfacePoint: 'corrupt' } },
    { part: 'tank', coords: { surfacePoint: null } },
    { part: 'tank', coords: { referenceSchemaVersion: null } },
    { part: 'tank', coords: { referenceModelId: null } },
    { part: 'tank', coords: null },
    { part: 'unknown-panel', coords: exactCoords },
    { part: 'tank', coords: { referenceModelId: 'campervan-v1' } },
  ]
  const snapshot = structuredClone(records)
  assert.deepEqual(markers.buildBuyerDamagePins(records, binding), [])
  assert.deepEqual(records, snapshot)
  for (const context of [{ damageSchemaVersion: 2, damageModelId: null }, { damageSchemaVersion: 7, damageModelId: 'motorcycle-v1' }, { damageSchemaVersion: 2, damageModelId: 'future-v1' }]) {
    assert.deepEqual(markers.buildBuyerDamagePins([{ part: 'tank', coords: exactCoords }], context), [])
  }
  assert.deepEqual(markers.buildBuyerDamagePins([{ part: 'bonnet', coords: exactCoords }], 'SEDAN'), [])
})

test('all20 actual GLBs validate against runtime identity and fit portrait, square and wide viewports', async () => {
  for (const model of Object.values(registry.DAMAGE_MODEL_DEFINITIONS)) {
    const scene = await actualScene(model.id)
    const bounds = geometry.validateReferenceScene(model, scene)
    for (const aspect of [0.6, 1, 2.5]) {
      for (const direction of [[1, .65, 1.1], [1, .2, 0], [0, 1, .001]]) {
        const fit = geometry.fitReferenceCamera(bounds, aspect, 42, new THREE.Vector3(...direction))
        const camera = new THREE.PerspectiveCamera(42, aspect, .01, 2000)
        camera.position.copy(fit.position); camera.lookAt(fit.target); camera.updateMatrixWorld()
        for (const x of [bounds.min.x, bounds.max.x]) for (const y of [bounds.min.y, bounds.max.y]) for (const z of [bounds.min.z, bounds.max.z]) {
          const projected = new THREE.Vector3(x, y, z).project(camera)
          assert.ok(Math.abs(projected.x) <= 1 / 1.18 + 1e-5 && Math.abs(projected.y) <= 1 / 1.18 + 1e-5, `${model.id}: ${aspect} aspect clips a projected corner`)
          assert.ok(projected.z > -1 && projected.z < 1)
        }
      }
    }
  }
})

test('real first-hit mesh callbacks resolve model, revision, semantic panel and canonical view for all20', async () => {
  for (const model of Object.values(registry.DAMAGE_MODEL_DEFINITIONS)) {
    const scene = await actualScene(model.id)
    const probe = manifest.models.find(item => item.id === model.id).rayProbes[0]
    const raycaster = new THREE.Raycaster(new THREE.Vector3(...probe.origin), new THREE.Vector3(...probe.direction).normalize())
    const hit = raycaster.intersectObject(scene, true)[0]
    assert.ok(hit, model.id)
    const tap = geometry.referenceSurfaceHit(model, hit.object, hit.point)
    assert.equal(tap.zoneId, probe.panelId)
    assert.equal(tap.referenceSchemaVersion, 2)
    assert.equal(tap.referenceModelId, model.id)
    assert.equal(tap.view, registry.findDamageModelPanel(model.id, probe.panelId).view)
    assert.ok(geometry.referencePointToWorld(model, tap.point).distanceTo(hit.point) < 1e-5)
  }
})

test('runtime rejects stale mesh ancestry, wrong dimensions and points outside the saved coordinate frame', async () => {
  const model = registry.getDamageModelById('motorcycle-v1')
  const scene = (await actualScene(model.id)).clone(true)
  let node
  scene.traverse(object => { if (object.userData.damageZoneId === 'tank') node = object })
  assert.ok(node)
  node.userData.assetRevision = 9
  assert.equal(geometry.referenceSurfaceHit(model, node, geometry.referencePointToWorld(model, tank.point)), null)
  assert.throws(() => geometry.validateReferenceScene(model, scene), /panel map/)
  node.userData.assetRevision = 1
  assert.equal(geometry.referenceSurfaceHit(model, node, new THREE.Vector3(100, 0, 0)), null)
  scene.scale.x = 1.1
  assert.throws(() => geometry.validateReferenceScene(model, scene), /dimensions/)
})

test('actual motorcycle and transporter geometry keeps visible points through empty bounding-box space', async () => {
  for (const id of ['motorcycle-v1', 'hgv-transporter-v1']) {
    const model = registry.getDamageModelById(id)
    const scene = await actualScene(id)
    const [minX, minY, minZ] = model.bounds.min
    const [width, height, length] = model.bounds.size
    const maxX = model.bounds.max[0]
    let visibleGap = false
    let hiddenBackPoint = false
    for (const slope of [0, .35, .7]) {
    for (let yi = 1; yi < 20 && !(visibleGap && hiddenBackPoint); yi++) {
      for (let zi = 1; zi < 40 && !(visibleGap && hiddenBackPoint); zi++) {
        const originX = maxX + width * 3
        const origin = new THREE.Vector3(originX, minY + height * yi / 20 + (originX - (minX + width / 2)) * slope, minZ + length * zi / 40)
        const ray = new THREE.Raycaster(origin, new THREE.Vector3(-1, -slope, 0).normalize())
        const hits = ray.intersectObject(scene, true)
        if (!hits.length) continue
        const camera = new THREE.PerspectiveCamera(45, 1, .01, 1000)
        camera.position.copy(origin); camera.lookAt(hits[0].point); camera.updateMatrixWorld()
        if (hits[0].point.x < maxX - width * .35) {
          assert.ok(geometry.referencePointIsVisible(scene, camera, hits[0].point), `${id} incorrectly occluded a visible frame-gap hit`)
          visibleGap = true
        }
        const behind = hits.find(hit => hit.distance > hits[0].distance + .05)
        if (behind) {
          assert.equal(geometry.referencePointIsVisible(scene, camera, behind.point), false, `${id} showed a point through an intervening mesh`)
          hiddenBackPoint = true
        }
      }
    }
    }
    assert.ok(visibleGap && hiddenBackPoint, `${id}: visible open space=${visibleGap}, genuine mesh occlusion=${hiddenBackPoint}`)
  }
})

test('tap gesture ignores drags, return-to-start drags, multi-touch, cancellations and repeated clicks', () => {
  const gesture = new geometry.SurfaceTapGesture()
  assert.equal(gesture.consume(0), false)
  gesture.begin(1, 10, 10); gesture.end(1, 12, 12)
  gesture.lostCapture(1)
  assert.equal(gesture.consume(2), true)
  assert.equal(gesture.consume(2), false)
  gesture.begin(1, 0, 0); gesture.move(1, 20, 0); gesture.end(1, 0, 0)
  assert.equal(gesture.consume(0), false)
  gesture.begin(1, 0, 0); gesture.begin(2, 0, 0); gesture.end(2, 0, 0); gesture.end(1, 0, 0)
  assert.equal(gesture.consume(0), false)
  gesture.begin(1, 0, 0); gesture.cancel(); gesture.end(1, 0, 0)
  assert.equal(gesture.consume(0), false)
  gesture.begin(1, 0, 0); gesture.lostCapture(1); gesture.end(1, 0, 0)
  assert.equal(gesture.consume(0), false)
  gesture.begin(1, 0, 0, 2); gesture.end(1, 0, 0)
  assert.equal(gesture.consume(0), false)
  gesture.begin(1, 0, 0); gesture.end(1, 0, 0)
  assert.equal(gesture.consume(12), false)
})

// A deterministic hook runner exercises the component's own event callbacks.
// DOM/WebGL integration is separately checked in the existing Chrome QA tab.
function mapperHarness(initialProps = {}) {
  const slots = []; let cursor = 0; let dirty = false; let effects = []; let tree
  const sameDeps = (a, b) => a && b && a.length === b.length && a.every((value, index) => Object.is(value, b[index]))
  const hooks = { ...React,
    useState(initial) {
      const index = cursor++
      if (!slots[index]) slots[index] = { value: typeof initial === 'function' ? initial() : initial }
      return [slots[index].value, value => { const next = typeof value === 'function' ? value(slots[index].value) : value; if (!Object.is(next, slots[index].value)) { slots[index].value = next; dirty = true } }]
    },
    useRef(initial) { const index = cursor++; return slots[index] ??= { current: initial } },
    useEffect(effect, deps) {
      const index = cursor++
      if (!sameDeps(slots[index]?.deps, deps)) { slots[index] = { deps }; effects.push(effect) }
    },
    useId() { const index = cursor++; return `test-field-${index}` },
  }
  hooks.useMemo = (factory, deps) => { const index = cursor++; if (!sameDeps(slots[index]?.deps, deps)) slots[index] = { deps, value: factory() }; return slots[index].value }
  hooks.useCallback = (callback, deps) => hooks.useMemo(() => callback, deps)
  const local = moduleLoader({ react: hooks })
  const { VehicleDamageMapper } = local('src/components/listing/VehicleDamageMapper.tsx')
  const saved = []; const pending = []
  let props = { existingRecords: [], onComplete: records => { saved.push(records); props = { ...props, existingRecords: records } }, onPendingChange: value => pending.push(value), ...initialProps }
  function render(patch) {
    if (patch) props = { ...props, ...patch }
    for (let count = 0; count < 20; count++) {
      cursor = 0; dirty = false; effects = []
      tree = VehicleDamageMapper(props)
      for (const effect of effects) effect()
      if (!dirty) return tree
    }
    throw new Error('Mapper did not settle after effects')
  }
  const all = () => {
    const nodes = []
    function walk(value) { if (Array.isArray(value)) return value.forEach(walk); if (!value || typeof value !== 'object') return; if (value.props) { nodes.push(value); walk(value.props.children) } }
    walk(tree); return nodes
  }
  const content = value => Array.isArray(value) ? value.map(content).join('') : value && typeof value === 'object' ? content(value.props?.children) : String(value ?? '')
  const find = predicate => { const node = all().find(predicate); assert.ok(node, 'Expected mapper control was absent'); return node }
  const button = label => find(node => node.type === 'button' && (node.props['aria-label'] === label || content(node.props.children).trim() === label))
  const click = label => { const node = button(label); assert.ok(!node.props.disabled, `${label} was disabled`); node.props.onClick(); render() }
  const tap = (patch = {}) => {
    const component = find(node => node.type === 'TestVehicleViewer')
    assert.equal(typeof component.props.onSurfaceTap, 'function')
    component.props.onSurfaceTap({ zoneId: 'tank', point: { ...tank.point }, view: tank.view, referenceSchemaVersion: 2, referenceModelId: 'motorcycle-v1', ...patch })
    render()
  }
  render()
  return { render, all, find, button, click, tap, saved, pending, content, get tree() { return tree } }
}

function hundredDamageRecords() {
  return evidence.hydrateSellerDamageRecords(Array.from({ length: 100 }, (_, index) => ({
    id: `10000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`, part: 'tank', type: 'DENT - Saved evidence',
    size: 'SMALL', imageUrl: index === 0 ? 'https://example.test/retained.jpg' : null,
    coords: { ...exactCoords, x: .5, y: .5, view: tank.view },
  })), 'MOTORCYCLE')
}

test('seller100-entry limit blocks new exact/manual/custom entries while edits and removals stay available', () => {
  const records = hundredDamageRecords(), original = JSON.stringify(records)
  const app = mapperHarness({ ...binding, bodyType: 'MOTORCYCLE', existingRecords: records })
  app.tap()
  assert.equal(app.all().some(node => node.type === 'textarea'), false)
  assert.match(app.content(app.tree), /100-entry limit/)
  app.click('Choose area manually'); app.click(`Select damaged area: ${tank.label}`)
  assert.equal(app.all().some(node => node.type === 'textarea'), false)
  app.click('Choose area manually')
  app.find(node => node.type === 'input' && node.props.type === 'text').props.onChange({ target: { value: 'Custom side area' } }); app.render()
  app.find(node => node.type === 'input' && node.props.type === 'text').props.onKeyDown({ key: 'Enter', preventDefault() {} }); app.render()
  assert.equal(app.all().some(node => node.type === 'textarea'), false)
  assert.equal(app.saved.length, 0); assert.equal(JSON.stringify(records), original)
  app.click('Edit damage 1')
  app.find(node => node.type === 'textarea').props.onChange({ target: { value: 'Deliberate updated description' } }); app.render()
  app.click('Save Changes')
  assert.equal(app.saved.at(-1).length, 100); assert.equal(app.saved.at(-1)[0].id, records[0].id)
  assert.equal(app.saved.at(-1)[0].photoUrl, records[0].photoUrl)
  assert.deepEqual(app.saved.at(-1)[0].surfacePoint, records[0].surfacePoint)
  assert.deepEqual(app.saved.at(-1).slice(1), records.slice(1))
  app.click('Remove damage 100'); assert.equal(app.saved.at(-1).length, 99)
  app.tap(); app.click('Save & Add Another'); assert.equal(app.saved.at(-1).length, 100)
})

test('seller100-entry defensive save guard keeps a pending entry when an authoritative refresh fills the last slot', () => {
  const records = hundredDamageRecords()
  const app = mapperHarness({ ...binding, existingRecords: records.slice(0, 99) })
  app.tap()
  app.find(node => node.type === 'textarea').props.onChange({ target: { value: 'Keep my pending details' } }); app.render()
  app.render({ existingRecords: records })
  app.click('Save & Add Another')
  assert.equal(app.saved.length, 0)
  assert.equal(app.find(node => node.type === 'textarea').props.value, 'Keep my pending details')
  assert.match(app.content(app.tree), /100-entry limit/)
  assert.equal(app.pending.at(-1), true)
  app.click('Cancel damage entry'); app.click('Edit damage 100'); app.click('Save Changes')
  assert.equal(app.saved.at(-1).length, 100)
})

test('seller tap saves semantic ID, canonical view, point and schema/model provenance without car-family overrides', () => {
  const app = mapperHarness({ ...binding, bodyType: 'MOTORCYCLE' })
  assert.equal(app.all().some(node => node.type === 'button' && app.content(node.props.children) === 'SUV / 4x4'), false)
  app.tap({ view: 'REAR' }) // The registry, not a stale callback view, remains authoritative.
  assert.equal(app.pending.at(-1), true)
  app.click('Save & Add Another')
  const record = app.saved[0][0]
  assert.match(record.id, /^[a-f0-9-]{36}$/)
  assert.equal(record.zone, 'tank'); assert.equal(record.view, tank.view)
  assert.deepEqual(record.surfacePoint, tank.point)
  assert.equal(record.referenceSchemaVersion, 2); assert.equal(record.referenceModelId, 'motorcycle-v1')
  assert.equal(app.pending.at(-1), false)
})

test('seller rejects stale callbacks and keeps an unfinished entry when another point is tapped', () => {
  const app = mapperHarness(binding)
  app.tap({ referenceModelId: 'campervan-v1' })
  assert.equal(app.all().some(node => node.type === 'textarea'), false)
  app.tap()
  app.find(node => node.type === 'textarea').props.onChange({ target: { value: 'Keep this description' } }); app.render()
  app.tap({ zoneId: 'seat', point: { fx: .5, fy: .5, fz: .3 } })
  app.click('Save & Add Another')
  assert.equal(app.saved[0][0].zone, 'tank')
  assert.equal(app.saved[0][0].description, 'Keep this description')
  assert.deepEqual(app.saved[0][0].surfacePoint, tank.point)
})

test('manual-only schema2 supports all five views, keyboard custom areas and no fabricated points', () => {
  const app = mapperHarness({ damageSchemaVersion: 2, damageModelId: null, bodyType: 'OTHER' })
  assert.equal(app.find(node => node.type === 'TestVehicleViewer').props.onSurfaceTap, undefined)
  app.click('Choose area manually')
  app.click('Select damaged area: Interior area')
  app.click('Save & Add Another')
  assert.equal(app.saved[0][0].view, 'INTERIOR')
  assert.equal(app.saved[0][0].referenceSchemaVersion, 2)
  assert.equal(app.saved[0][0].referenceModelId, null)
  assert.equal(app.saved[0][0].surfacePoint, undefined)
  app.click('Choose area manually')
  app.find(node => node.type === 'input' && node.props.type === 'text').props.onChange({ target: { value: 'Rear service compartment' } }); app.render()
  let prevented = false
  app.find(node => node.type === 'input' && node.props.type === 'text').props.onKeyDown({ key: 'Enter', preventDefault() { prevented = true } }); app.render()
  assert.equal(prevented, true)
  const select = app.find(node => node.type === 'select')
  assert.equal(select.props.children.length, 5)
  select.props.onChange({ target: { value: 'REAR' } }); app.render()
  app.click('Save & Add Another')
  assert.equal(app.saved.at(-1)[1].view, 'REAR')
  assert.equal(app.find(node => node.type === 'TestVehicleViewer').props.damagePins.length, 0)
})

test('model-specific area lists reflect a two-door coupe and an open convertible', () => {
  for (const damageModelId of ['coupe-v1', 'convertible-v1']) {
    const app = mapperHarness({ damageSchemaVersion: 2, damageModelId })
    app.click('Choose area manually')
    const labels = app.all().filter(node => node.type === 'button').map(node => node.props['aria-label'] ?? '')
    assert.equal(labels.some(label => /rear door/i.test(label)), false)
    assert.ok(labels.some(label => /left door/i.test(label)))
    if (damageModelId === 'convertible-v1') assert.equal(labels.some(label => label === 'Select damaged area: Roof'), false)
  }
})

test('editing preserves the original record and snapshot, including unknown legacy coordinate fields and size', () => {
  const raw = { id: '10000000-0000-4000-8000-000000000001', part: 'boot', type: 'HISTORIC_KIND - Previously reported', size: 'HISTORIC_SIZE', imageUrl: 'https://example.test/original.jpg',
    coords: { x: 12, y: 14, view: 'REAR', referenceBodyType: 'SUV', surfacePoint: { fx: .4, fy: .2, fz: .1 }, unknownOrientation: { keep: true } }, unknownEvidence: [1, 2] }
  const hydrated = evidence.hydrateSellerDamageRecords([raw], 'SUV')
  const app = mapperHarness({ existingRecords: hydrated, bodyType: 'SUV' })
  app.click('Edit damage 1')
  app.click('Save Changes')
  const edited = app.saved[0][0]
  assert.equal(edited.sourceRecord, hydrated[0].sourceRecord)
  assert.equal(edited.originalEditorSnapshot, hydrated[0].originalEditorSnapshot)
  assert.deepEqual(evidence.serializeSellerDamageRecords([edited]), [raw])
})

test('no-op edit/save preserves historic description and custom-area whitespace with exact wire identity and coordinates', () => {
  for (const context of [{}, binding]) {
    const coords = { x: 42, y: 13, view: 'SIDE', referenceBodyType: 'HISTORIC_BODY', extraAxis: { keep: true },
      ...(context.damageSchemaVersion === 2 ? { referenceSchemaVersion: 2, referenceModelId: 'motorcycle-v1' }
        : { surfacePoint: { fx: .4, fy: .2, fz: .1 } }) }
    const raw = { id: '10000000-0000-4000-8000-000000000008', part: ' Custom location  ',
      type: 'Historic paint description  ', size: 'HISTORIC_SIZE', imageUrl: 'https://example.test/unchanged.jpg', coords }
    const records = evidence.hydrateSellerDamageRecords([raw], 'HISTORIC_BODY')
    const app = mapperHarness({ ...context, bodyType: 'SEDAN', existingRecords: records })
    app.click('Edit damage 1')
    assert.equal(app.find(node => node.type === 'textarea').props.value, 'Historic paint description  ')
    app.click('Save Changes')
    const edited = app.saved[0][0]
    assert.equal(edited.zone, raw.part)
    assert.equal(edited.description, raw.type)
    assert.equal(edited.id, raw.id)
    assert.equal(edited.sourceRecord, records[0].sourceRecord)
    assert.equal(edited.originalEditorSnapshot, records[0].originalEditorSnapshot)
    assert.deepEqual(evidence.serializeSellerDamageRecords([edited]), [raw])
  }
})

test('correcting a v2 panel becomes manual while retaining ID, photo, description and raw evidence', () => {
  const raw = { id: '10000000-0000-4000-8000-000000000002', part: 'tank', type: 'DENT - Keep this description', size: 'SMALL', imageUrl: 'https://example.test/saved.jpg', coords: { ...exactCoords, x: .5, y: .5, view: tank.view } }
  const hydrated = evidence.hydrateSellerDamageRecords([raw])
  const app = mapperHarness({ ...binding, existingRecords: hydrated })
  app.click('Edit damage 1'); app.click('Change panel')
  const seat = registry.findDamageModelPanel('motorcycle-v1', 'seat')
  app.click(`Select damaged area: ${seat.label}`); app.click('Save Changes')
  const edited = app.saved[0][0]
  assert.equal(edited.id, hydrated[0].id)
  assert.equal(edited.description, hydrated[0].description)
  assert.equal(edited.photoUrl, hydrated[0].photoUrl)
  assert.equal(edited.sourceRecord, hydrated[0].sourceRecord)
  assert.equal(edited.surfacePoint, undefined)
  assert.equal(edited.view, seat.view)
  assert.equal(evidence.serializeSellerDamageRecords([edited])[0].coords.surfacePoint, undefined)
  assert.equal(app.find(node => node.type === 'TestVehicleViewer').props.damagePins[0].approximate, true)
})

test('v2 text-only edits preserve original x/y, reference metadata and reference body classification', () => {
  for (const coordinates of [
    { ...exactCoords, x: 50, y: 12, view: 'SIDE', referenceBodyType: 'ORIGINAL_BODY' },
    { x: 65, y: 27, view: 'FRONT', referenceBodyType: 'ORIGINAL_BODY', unknownAxis: 9 },
  ]) {
    const raw = { id: '10000000-0000-4000-8000-000000000005', part: 'tank', type: 'SCRATCH - Original note', size: 'SMALL',
      imageUrl: 'https://example.test/existing.jpg', coords: coordinates }
    const app = mapperHarness({ ...binding, bodyType: 'NEW_BODY', existingRecords: evidence.hydrateSellerDamageRecords([raw]) })
    app.click('Edit damage 1')
    app.find(node => node.type === 'textarea').props.onChange({ target: { value: 'Updated description' } }); app.render()
    app.click('Save Changes')
    const output = evidence.serializeSellerDamageRecords(app.saved[0])[0]
    assert.deepEqual(output.coords, coordinates)
    assert.equal(output.id, raw.id)
    assert.equal(output.imageUrl, raw.imageUrl)
    assert.equal(output.size, raw.size)
    assert.equal(output.type, 'SCRATCH - Updated description')
  }
})

test('explicit null provenance on a bound model is retained and read-only', () => {
  for (const patch of [{ referenceModelId: null }, { referenceSchemaVersion: null }, { surfacePoint: null }]) {
    const raw = { id: '10000000-0000-4000-8000-000000000006', part: 'tank', type: 'OTHER - Preserved null metadata', size: 'SMALL',
      coords: { x: 10, y: 20, view: 'SIDE', ...patch } }
    const records = evidence.hydrateSellerDamageRecords([raw])
    const app = mapperHarness({ ...binding, existingRecords: records })
    assert.equal(app.button('Edit damage 1').props.disabled, true)
    assert.equal(app.button('Remove damage 1').props.disabled, true)
    assert.deepEqual(records[0].sourceRecord, raw)
    assert.equal(app.find(node => node.type === 'TestVehicleViewer').props.damagePins.length, 0)
  }
})

test('mismatched evidence and unsupported listings stay visible and cannot be edited or removed', () => {
  const raw = { id: '10000000-0000-4000-8000-000000000003', part: 'tank', type: 'OTHER - Retain me', size: 'MEDIUM', imageUrl: 'https://example.test/proof.jpg', coords: { ...exactCoords, referenceModelId: 'motorhome-v1', x: 50, y: 12, view: 'SIDE' } }
  const hydrated = evidence.hydrateSellerDamageRecords([raw])
  for (const context of [binding, { damageSchemaVersion: 99, damageModelId: 'motorcycle-v1' }, { damageSchemaVersion: 2, damageModelId: 'unavailable-v9' }]) {
    const app = mapperHarness({ ...context, existingRecords: hydrated })
    assert.equal(app.button('Edit damage 1').props.disabled, true)
    assert.equal(app.button('Remove damage 1').props.disabled, true)
    app.button('Remove damage 1').props.onClick(); app.render()
    assert.equal(app.saved.length, 0)
    assert.equal(app.find(node => node.type === 'TestVehicleViewer').props.damagePins.length, 0)
    assert.ok(app.content(app.tree).includes('Retain me'))
    assert.ok(app.all().some(node => node.type === 'TestImage' && node.props.src === raw.imageUrl))
  }
  assert.deepEqual(hydrated[0].sourceRecord, raw)
})

test('authoritative empty record props clear a previous report; no stale internal entries survive', () => {
  const hydrated = evidence.hydrateSellerDamageRecords([{ id: '10000000-0000-4000-8000-000000000004', part: 'boot', type: 'OTHER', size: 'SMALL', coords: { x: 10, y: 20, view: 'REAR' } }])
  const app = mapperHarness({ existingRecords: hydrated })
  assert.ok(app.button('Edit damage 1'))
  app.render({ existingRecords: [] })
  assert.equal(app.all().some(node => node.props['aria-label'] === 'Edit damage 1'), false)
})

test('unavailable or read-only empty reports never imply zero defects or an excellent condition grade', () => {
  for (const context of [
    { damageSchemaVersion: 9, damageModelId: 'future-v9' },
    { ...binding, readOnly: true },
    { readOnly: true },
  ]) {
    const app = mapperHarness({ ...context, existingRecords: [] })
    const content = app.content(app.tree)
    assert.match(content, /Condition grade unavailable/)
    assert.match(content, /Damage totals unavailable/)
    assert.doesNotMatch(content, /Excellent|Negligible or no cosmetic damage|0 damages/)
  }
  const available = mapperHarness({ ...binding, existingRecords: [] })
  assert.match(available.content(available.tree), /Excellent/)
})

test('an unavailable report keeps its known rows without grading the incomplete report', () => {
  const raw = { id: '10000000-0000-4000-8000-000000000007', part: 'tank', type: 'DENT - Known saved evidence', size: 'SMALL',
    imageUrl: 'https://example.test/known.jpg', coords: { x: 10, y: 20, view: 'SIDE', ...exactCoords } }
  const app = mapperHarness({ ...binding, readOnly: true, existingRecords: evidence.hydrateSellerDamageRecords([raw]) })
  const content = app.content(app.tree)
  assert.match(content, /Condition grade unavailable/)
  assert.match(content, /Known saved evidence/)
  assert.match(content, /1 saved entries shown/)
  assert.equal(app.button('Edit damage 1').props.disabled, true)
  assert.ok(app.all().some(node => node.type === 'TestImage' && node.props.src === raw.imageUrl))
})

test('seller manual and entry buttons provide at least44px targets', () => {
  const app = mapperHarness(binding)
  app.click('Choose area manually')
  for (const node of app.all().filter(item => item.type === 'button')) assert.match(node.props.className ?? '', /min-h-11|h-11/)
  app.click(`Select damaged area: ${tank.label}`)
  for (const node of app.all().filter(item => item.type === 'button')) assert.match(node.props.className ?? '', /min-h-11|h-11/)
})
