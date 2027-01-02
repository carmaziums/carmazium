"use client"

import * as React from "react"
import * as THREE from "three"
import { Canvas, useFrame, useThree, type ThreeEvent } from "@react-three/fiber"
import { Html, OrbitControls, useGLTF } from "@react-three/drei"
import type { OrbitControls as OrbitControlsApi } from "three-stdlib"
import { Camera, Loader2, Minus, Plus, RotateCcw } from "lucide-react"
import type { DamageModelDefinition } from "@/lib/damageModelRegistry"
import { isValidModelSurfacePoint } from "@/lib/damageModelRegistry"
import { fitReferenceCamera, referencePointIsVisible, referencePointToWorld, referenceSurfaceHit,
  SurfaceTapGesture, validateReferenceScene } from "@/lib/damageViewerGeometry"
import { layoutDamageMarkers, type ProjectedDamageMarker } from "@/lib/damageMarkerLayout"
import type { SurfaceDamagePin, ThreeDVehicleViewerProps } from "./ThreeDVehicleViewer"

type ViewName = 'overview' | 'front' | 'left' | 'right' | 'rear' | 'top'
type ViewRequest = { view: ViewName; revision: number }
type ZoomRequest = { scale: number; revision: number }
const VIEW_DIRECTIONS: Record<ViewName, readonly [number, number, number]> = {
  overview: [1, 0.65, 1.1], front: [0, 0.24, 1], left: [-1, 0.2, 0],
  right: [1, 0.2, 0], rear: [0, 0.24, -1], top: [0, 1, 0.001],
}

export function ReferenceViewerUnavailable({ manualOnly = false, loadFailed = false, onRetry }: {
  manualOnly?: boolean
  loadFailed?: boolean
  onRetry?: () => void
}) {
  return (
    <div role="status" className="flex min-h-64 flex-col items-center justify-center gap-3 rounded-2xl border border-[var(--border-default)] bg-[var(--bg-input)] p-6 text-center">
      <p className="text-sm font-semibold">{manualOnly ? "Manual damage report" : "3D reference unavailable"}</p>
      <p className="max-w-md text-sm text-[var(--text-secondary)]">
        {manualOnly ? "There is no matching 3D reference for this vehicle. Damage is recorded as named areas in the report."
          : loadFailed ? "The 3D preview could not load on this device. Saved damage is kept in the report."
          : "This saved vehicle reference or damage format is not supported here. Its saved damage remains in the list."}
      </p>
      {onRetry && <button type="button" onClick={onRetry} aria-label="Retry loading the 3D vehicle reference"
        className="flex min-h-11 min-w-11 items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-slate-900">
        <RotateCcw size={16} aria-hidden />Retry 3D preview
      </button>}
    </div>
  )
}

function ReferenceLoading() {
  return <Html center><div role="status" className="flex w-48 flex-col items-center gap-3 rounded-xl bg-white/95 p-4 text-slate-700 shadow-sm">
    <Loader2 size={24} className="animate-spin" aria-hidden />
    <span className="text-sm">Loading vehicle reference…</span>
  </div></Html>
}

function ContextMonitor({ onLost }: { onLost: () => void }) {
  const { gl } = useThree()
  React.useEffect(() => {
    const canvas = gl.domElement
    const lost = (event: Event) => { event.preventDefault(); onLost() }
    canvas.addEventListener('webglcontextlost', lost)
    return () => canvas.removeEventListener('webglcontextlost', lost)
  }, [gl, onLost])
  return null
}

function CameraFit({ bounds, controls, viewRequest, zoomRequest }: {
  bounds: THREE.Box3
  controls: React.RefObject<OrbitControlsApi | null>
  viewRequest: ViewRequest
  zoomRequest: ZoomRequest
}) {
  const { camera, size, invalidate } = useThree()
  const previous = React.useRef<ViewRequest | null>(null)
  React.useLayoutEffect(() => {
    if (!(camera instanceof THREE.PerspectiveCamera)) return
    const requestedView = previous.current?.revision !== viewRequest.revision
    const direction = requestedView || !previous.current
      ? new THREE.Vector3(...VIEW_DIRECTIONS[viewRequest.view])
      : camera.position.clone().sub(bounds.getCenter(new THREE.Vector3()))
    const fit = fitReferenceCamera(bounds, Math.max(size.width, 1) / Math.max(size.height, 1), camera.fov, direction)
    const longest = Math.max(...bounds.getSize(new THREE.Vector3()).toArray())
    /* eslint-disable react-hooks/immutability -- R3F camera and OrbitControls are imperative Three.js scene objects, not immutable React state. */
    camera.position.copy(fit.position)
    camera.aspect = Math.max(size.width, 1) / Math.max(size.height, 1)
    camera.near = Math.max(0.01, longest / 500)
    camera.far = Math.max(100, longest * 50)
    camera.lookAt(fit.target)
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
    if (controls.current) {
      controls.current.target.copy(fit.target)
      controls.current.minDistance = longest * 0.3
      controls.current.maxDistance = fit.distance * 3
      controls.current.update()
    }
    /* eslint-enable react-hooks/immutability */
    previous.current = viewRequest
    invalidate()
  }, [bounds, camera, controls, size.width, size.height, viewRequest, invalidate])

  React.useEffect(() => {
    if (!zoomRequest.revision || !controls.current) return
    const orbit = controls.current
    const direction = camera.position.clone().sub(orbit.target)
    const distance = THREE.MathUtils.clamp(direction.length() * zoomRequest.scale, orbit.minDistance, orbit.maxDistance)
    camera.position.copy(orbit.target).add(direction.normalize().multiplyScalar(distance))
    orbit.update()
    invalidate()
  }, [camera, controls, zoomRequest, invalidate])
  return null
}

interface ReferenceProjection { key: string; width: number; height: number; positions: ProjectedDamageMarker[] }

/** One ray per distinct position, even when a panel has many saved entries. */
export function projectReferenceDamagePins(model: DamageModelDefinition, scene: THREE.Object3D,
  camera: THREE.Camera, pins: readonly SurfaceDamagePin[], width: number, height: number): ProjectedDamageMarker[] {
  const raycaster = new THREE.Raycaster(), visibility = new Map<string, boolean>()
  camera.updateMatrixWorld(true)
  return pins.map(pin => {
    const position = referencePointToWorld(model, pin.point), ndc = position.clone().project(camera)
    const key = [pin.point.fx, pin.point.fy, pin.point.fz].join(':')
    if (!visibility.has(key)) visibility.set(key, referencePointIsVisible(scene, camera, position, 0.002, raycaster))
    return { id: pin.id, x: (ndc.x * 0.5 + 0.5) * width, y: (0.5 - ndc.y * 0.5) * height, visible: visibility.get(key)! }
  })
}

function ReferenceMarkerProjector({ model, scene, pins, projectionKey, onProjection }: {
  model: DamageModelDefinition; scene: THREE.Object3D; pins: SurfaceDamagePin[];
  projectionKey: string; onProjection: (projection: ReferenceProjection) => void
}) {
  const { camera, size, invalidate } = useThree()
  const last = React.useRef({ time: -Infinity, input: '', signature: '' })
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  React.useEffect(() => {
    last.current = { time: -Infinity, input: '', signature: '' }; invalidate()
    return () => { if (timer.current !== null) clearTimeout(timer.current); timer.current = null }
  }, [model, scene, pins, projectionKey, size.width, size.height, invalidate])
  useFrame(() => {
    camera.updateMatrixWorld(true)
    const input = JSON.stringify([projectionKey, size.width, size.height, camera.matrixWorld.elements, camera.projectionMatrix.elements])
    if (input === last.current.input) return
    const now = performance.now(), remaining = 120 - (now - last.current.time)
    if (remaining > 0) {
      if (timer.current === null) timer.current = setTimeout(() => { timer.current = null; invalidate() }, remaining)
      return
    }
    if (timer.current !== null) { clearTimeout(timer.current); timer.current = null }
    const positions = projectReferenceDamagePins(model, scene, camera, pins, size.width, size.height)
    const signature = JSON.stringify([projectionKey, size.width, size.height, positions])
    last.current.time = now
    last.current.input = input
    if (signature !== last.current.signature) {
      last.current.signature = signature
      onProjection({ key: projectionKey, width: size.width, height: size.height, positions })
    }
  })
  return null
}

class ReferenceRenderBoundary extends React.Component<{
  children: React.ReactNode; onFailure: () => void
}, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch() { this.props.onFailure() }
  render() { return this.state.failed ? null : this.props.children }
}

function ReferenceScene({ model, gesture, viewRequest, zoomRequest, reducedMotion,
  onSurfaceTap, damagePins = [], projectionKey, onProjection }: ThreeDVehicleViewerProps & {
  model: DamageModelDefinition
  gesture: SurfaceTapGesture
  viewRequest: ViewRequest
  zoomRequest: ZoomRequest
  reducedMotion: boolean
  projectionKey: string
  onProjection: (projection: ReferenceProjection) => void
}) {
  // No preloads, texture environments or remote decoders: only this asset URL.
  const gltf = useGLTF(model.url, false, false)
  const scene = React.useMemo(() => gltf.scene.clone(true), [gltf.scene])
  const bounds = React.useMemo(() => validateReferenceScene(model, scene), [model, scene])
  const controls = React.useRef<OrbitControlsApi>(null)
  const pins = React.useMemo(() => damagePins.filter(pin => pin.referenceSchemaVersion === 2
    && pin.referenceModelId === model.id && isValidModelSurfacePoint(pin.point)), [damagePins, model.id])

  function handleMeshTap(event: ThreeEvent<MouseEvent>) {
    if (!onSurfaceTap) return
    event.stopPropagation()
    if (!gesture.consume(event.delta)) return
    const tap = referenceSurfaceHit(model, event.object, event.point)
    if (tap) onSurfaceTap(tap)
  }

  return <>
    <primitive object={scene} dispose={null} onClick={onSurfaceTap ? handleMeshTap : undefined} />
    <ReferenceMarkerProjector model={model} scene={scene} pins={pins} projectionKey={projectionKey} onProjection={onProjection} />
    <OrbitControls ref={controls} makeDefault enablePan={false} enableDamping={!reducedMotion}
      dampingFactor={0.12} minPolarAngle={0.001} maxPolarAngle={Math.PI * 0.96} />
    <CameraFit bounds={bounds} controls={controls} viewRequest={viewRequest} zoomRequest={zoomRequest} />
  </>
}

export function ReferenceVehicleViewer({ model, ...props }: ThreeDVehicleViewerProps & { model: DamageModelDefinition }) {
  const container = React.useRef<HTMLDivElement>(null)
  const groupList = React.useRef<HTMLDivElement>(null)
  const groupTrigger = React.useRef<HTMLButtonElement | null>(null)
  const [inView, setInView] = React.useState(false)
  const [failed, setFailed] = React.useState(false)
  const [attempt, setAttempt] = React.useState(0)
  const generation = React.useRef(0)
  const [projection, setProjection] = React.useState<ReferenceProjection | null>(null)
  const [openedGroup, setOpenedGroup] = React.useState<string[] | null>(null)
  const [reducedMotion, setReducedMotion] = React.useState(false)
  const [viewRequest, setViewRequest] = React.useState<ViewRequest>({ view: 'overview', revision: 0 })
  const [zoomRequest, setZoomRequest] = React.useState<ZoomRequest>({ scale: 1, revision: 0 })
  const gesture = React.useMemo(() => new SurfaceTapGesture(), [])
  const handleFailure = React.useCallback(() => {
    if (generation.current === attempt) setFailed(true)
  }, [attempt])
  const handleProjection = React.useCallback((value: ReferenceProjection) => {
    if (generation.current === attempt) setProjection(value)
  }, [attempt])
  const retry = React.useCallback(() => {
    generation.current += 1
    useGLTF.clear(model.url)
    gesture.cancel(); setProjection(null); setOpenedGroup(null); setFailed(false); setAttempt(generation.current)
  }, [model.url, gesture])
  const pins = React.useMemo(() => (props.damagePins ?? []).filter(pin => pin.referenceSchemaVersion === 2
    && pin.referenceModelId === model.id && isValidModelSurfacePoint(pin.point)), [props.damagePins, model.id])
  const projectionKey = JSON.stringify([model.id, pins.map(pin => [pin.id, pin.point.fx, pin.point.fy, pin.point.fz])])
  const markerLayout = React.useMemo(() => projection?.key === projectionKey
    ? layoutDamageMarkers(projection.positions, projection.width, projection.height) : { groups: [], listIds: [] }, [projection, projectionKey])
  const groupedPins = openedGroup ? pins.filter(pin => openedGroup.includes(pin.id)) : []
  const openGroup = (ids: string[], trigger: HTMLButtonElement) => { groupTrigger.current = trigger; setOpenedGroup(ids) }
  const closeGroup = () => { setOpenedGroup(null); groupTrigger.current?.focus() }
  React.useEffect(() => {
    if (openedGroup) groupList.current?.querySelector<HTMLButtonElement>('button:not([disabled])')?.focus()
  }, [openedGroup])
  React.useEffect(() => {
    const cancel = () => gesture.cancel()
    window.addEventListener('blur', cancel)
    return () => window.removeEventListener('blur', cancel)
  }, [gesture])
  React.useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)')
    const update = () => setReducedMotion(query.matches)
    update()
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  React.useEffect(() => {
    if (inView || !container.current) return
    if (typeof IntersectionObserver === 'undefined') { setInView(true); return }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) setInView(true)
    }, { rootMargin: '200px' })
    observer.observe(container.current)
    return () => observer.disconnect()
  }, [inView])

  if (failed) return <ReferenceViewerUnavailable loadFailed onRetry={retry} />
  return <div ref={container} className="overflow-hidden rounded-2xl border border-[var(--border-default)]">
    <div className="relative h-[400px] bg-slate-100" role="group"
      aria-label={`${model.label} illustrative 3D reference. ${props.onSurfaceTap ? 'Tap a visible surface to add damage, or choose an area from the keyboard-accessible list below.' : 'Saved damage pins. Damage details are listed below.'} Use the view and zoom buttons to explore.`}
      onPointerDownCapture={event => gesture.begin(event.pointerId, event.clientX, event.clientY, event.button)}
      onPointerMoveCapture={event => gesture.move(event.pointerId, event.clientX, event.clientY)}
      onPointerUpCapture={event => gesture.end(event.pointerId, event.clientX, event.clientY)}
      onPointerCancelCapture={() => gesture.cancel()}
      onLostPointerCaptureCapture={event => gesture.lostCapture(event.pointerId)}
    >
      {!inView ? <div role="status" className="flex h-full items-center justify-center gap-2 text-sm text-slate-700"><Loader2 size={20} className="animate-spin" aria-hidden />3D vehicle reference</div>
        : <ReferenceRenderBoundary key={`${model.id}:${attempt}`} onFailure={handleFailure}>
          <Canvas key={`${model.id}:${attempt}`} frameloop="demand" dpr={[1, 1.75]} camera={{ position: [5, 3, 7], fov: 42 }}
            gl={{ antialias: true, alpha: false, powerPreference: 'default' }}
            style={{ touchAction: 'none' }}
            onCreated={({ gl }) => { gl.setClearColor('#e9eef4'); gl.toneMapping = THREE.ACESFilmicToneMapping; gl.toneMappingExposure = 1.1 }}>
            <ambientLight intensity={0.8} />
            <hemisphereLight args={['#ffffff', '#dce4ee', 2]} />
            <directionalLight position={[7, 10, 7]} intensity={2.6} />
            <directionalLight position={[-6, 5, -5]} intensity={1.5} />
            <ContextMonitor onLost={handleFailure} />
            <React.Suspense fallback={<ReferenceLoading />}>
              <ReferenceScene {...props} model={model} damagePins={pins} gesture={gesture} viewRequest={viewRequest} zoomRequest={zoomRequest} reducedMotion={reducedMotion}
                projectionKey={projectionKey} onProjection={handleProjection} />
            </React.Suspense>
          </Canvas>
        </ReferenceRenderBoundary>}
      <div className="pointer-events-none absolute inset-0" aria-label="Damage marks">
        {markerLayout.groups.map(group => {
          const members = pins.filter(pin => group.ids.includes(pin.id)), pin = members[0], clustered = members.length > 1
          const selected = props.selectedDamageId != null && group.ids.includes(props.selectedDamageId)
          return <button key={group.key} type="button" disabled={!clustered && !props.onDamagePinPress}
            style={{ left: group.x - 22, top: group.y - 22 }}
            aria-label={clustered ? `${members.length} overlapping damage marks. Open grouped damage records.`
              : `Damage ${pin.number}. ${pin.type || 'Other'}. ${pin.approximate ? 'Approximate reported panel.' : 'Seller-marked surface point.'} ${pin.hasPhoto ? 'Photo attached.' : 'No photo attached.'}`}
            aria-pressed={selected} aria-expanded={clustered ? groupedPins.some(item => group.ids.includes(item.id)) : undefined}
            onPointerDown={event => event.stopPropagation()}
            onClick={event => { event.stopPropagation(); if (clustered) openGroup(group.ids, event.currentTarget); else props.onDamagePinPress?.(pin.id) }}
            className={`pointer-events-auto absolute flex h-11 w-11 items-center justify-center rounded-full border-2 border-white text-sm font-bold text-white shadow-lg focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-inset focus-visible:ring-slate-900 ${members.every(item => item.approximate) ? 'border-dashed' : ''} ${selected ? 'bg-primary ring-2 ring-inset ring-white' : 'bg-amber-700'}`}>
            {clustered ? members.length : pin.number}
            {clustered ? <span aria-hidden className="absolute bottom-0 text-[9px] leading-none">group</span>
              : pin.hasPhoto && <Camera size={12} aria-hidden className="absolute bottom-0 right-0 rounded-full bg-slate-900" />}
          </button>
        })}
      </div>
      <span className="pointer-events-none absolute left-3 top-3 max-w-[calc(100%-1.5rem)] rounded-lg bg-white/95 px-3 py-2 text-xs text-slate-700 shadow-sm">
        {model.label} reference · illustrative shape
      </span>
      {props.damagePins?.some(pin => pin.approximate) && <span className="pointer-events-none absolute bottom-3 left-3 right-3 rounded-lg bg-white/95 px-3 py-2 text-xs text-slate-700">
        Dashed pins show approximate reported panels. Rotate to see pins on another side.
      </span>}
    </div>
    <div className="flex flex-wrap items-center gap-1.5 bg-[var(--bg-input)] p-2" role="group" aria-label="3D reference view controls">
      {([['overview', 'Reset view'], ['front', 'Front'], ['left', 'Left'], ['right', 'Right'], ['rear', 'Rear'], ['top', 'Top']] as const).map(([view, label]) =>
        <button key={view} type="button" onClick={() => setViewRequest(previous => ({ view, revision: previous.revision + 1 }))}
          className="flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-lg border border-[var(--border-default)] px-3 text-xs font-semibold text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          aria-label={`${label} of vehicle reference`}>
          {view === 'overview' && <RotateCcw size={14} aria-hidden />}{label}
        </button>)}
      <button type="button" aria-label="Zoom in on vehicle reference" onClick={() => setZoomRequest(previous => ({ scale: 0.8, revision: previous.revision + 1 }))}
        className="flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-[var(--border-default)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"><Plus size={18} aria-hidden /></button>
      <button type="button" aria-label="Zoom out of vehicle reference" onClick={() => setZoomRequest(previous => ({ scale: 1.25, revision: previous.revision + 1 }))}
        className="flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-[var(--border-default)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"><Minus size={18} aria-hidden /></button>
    </div>
    {markerLayout.listIds.length > 0 && <button type="button" onClick={event => openGroup(markerLayout.listIds, event.currentTarget)}
      className="m-2 min-h-11 min-w-11 rounded-lg border px-3" aria-label="Open damage marks as a list">View {markerLayout.listIds.length} damage marks</button>}
    {groupedPins.length > 0 && <div ref={groupList} className="space-y-2 border-t border-[var(--border-default)] bg-[var(--bg-input)] p-3" role="group" aria-label="Grouped damage records"
      onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); closeGroup() } }}>
      <p className="text-sm font-semibold">Grouped damage records ({groupedPins.length})</p>
      <p className="text-xs text-[var(--text-secondary)]">Choose a saved entry. Grouping changes only the screen controls, not its recorded location.</p>
      <div className="flex flex-wrap gap-2">{groupedPins.map(pin => <button key={pin.id} type="button" disabled={!props.onDamagePinPress}
        onClick={() => { closeGroup(); props.onDamagePinPress?.(pin.id) }} aria-pressed={props.selectedDamageId === pin.id}
        aria-label={`Select damage ${pin.number}. ${pin.type || 'Other'}. ${pin.hasPhoto ? 'Photo attached.' : 'No photo attached.'}`}
        className="min-h-11 min-w-11 rounded-lg border border-[var(--border-default)] px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
        {pin.number}. {pin.type || 'Other'}{pin.hasPhoto ? ' · Photo' : ''}
      </button>)}</div>
      <button type="button" onClick={closeGroup} aria-label="Close grouped damage records"
        className="min-h-11 min-w-11 rounded-lg border border-[var(--border-default)] px-3 text-sm">Close grouped records</button>
    </div>}
  </div>
}
