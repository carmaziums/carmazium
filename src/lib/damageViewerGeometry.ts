import * as THREE from 'three'
import { damageZoneFromMesh, type DamageModelDefinition, type DamagePanelView, type ModelSurfacePoint } from './damageModelRegistry'

export interface ReferenceSurfaceTap {
  zoneId: string
  point: { fx: number; fy: number; fz: number }
  view: DamagePanelView
  referenceSchemaVersion: 2
  referenceModelId: string
}

/** The immutable registry bounds are the coordinate frame written to evidence. */
export function referencePointToWorld(model: DamageModelDefinition, point: ModelSurfacePoint): THREE.Vector3 {
  return new THREE.Vector3(
    model.bounds.min[0] + point.fx * model.bounds.size[0],
    model.bounds.min[1] + point.fy * model.bounds.size[1],
    model.bounds.min[2] + point.fz * model.bounds.size[2],
  )
}

/** Reject a stale asset or wrongly tagged primitive before enabling surface taps. */
export function validateReferenceScene(model: DamageModelDefinition, scene: THREE.Object3D): THREE.Box3 {
  scene.updateMatrixWorld(true)
  let meshes = 0
  scene.traverse(object => {
    if (!(object as THREE.Mesh).isMesh) return
    meshes++
    if (!damageZoneFromMesh(model.id, object)) throw new Error('The 3D reference does not match its saved panel map.')
  })
  const bounds = new THREE.Box3().setFromObject(scene, true)
  const expected = new THREE.Box3(new THREE.Vector3(...model.bounds.min), new THREE.Vector3(...model.bounds.max))
  const tolerance = Math.max(...model.bounds.size) * 0.00001 + 0.0001
  if (!meshes || bounds.isEmpty() || ![...bounds.min.toArray(), ...bounds.max.toArray()].every(Number.isFinite)
    || bounds.min.distanceTo(expected.min) > tolerance || bounds.max.distanceTo(expected.max) > tolerance) {
    throw new Error('The 3D reference dimensions do not match its saved coordinate frame.')
  }
  return bounds
}

/** Only the nearest actual mesh hit supplies a panel; no spatial panel guessing. */
export function referenceSurfaceHit(
  model: DamageModelDefinition,
  object: THREE.Object3D,
  position: THREE.Vector3,
): ReferenceSurfaceTap | null {
  const panel = damageZoneFromMesh(model.id, object)
  if (!panel) return null
  const values = position.toArray().map((value, index) => (value - model.bounds.min[index]) / model.bounds.size[index])
  // Tiny floating-point edge errors are allowed; off-model intersections are not.
  if (!values.every(value => Number.isFinite(value) && value >= -0.000001 && value <= 1.000001)) return null
  const [fx, fy, fz] = values.map(value => THREE.MathUtils.clamp(value, 0, 1))
  return { zoneId: panel.id, point: { fx, fy, fz }, view: panel.view,
    referenceSchemaVersion: 2, referenceModelId: model.id }
}

export interface FittedReferenceCamera {
  position: THREE.Vector3
  target: THREE.Vector3
  distance: number
}

/**
 * Fits every projected box corner, including its depth, to the current aspect.
 * A long transporter on a narrow phone therefore gets a different distance from
 * a small motorcycle; neither relies on a hard-coded sedan camera position.
 */
export function fitReferenceCamera(
  bounds: THREE.Box3,
  aspect: number,
  verticalFov: number,
  direction = new THREE.Vector3(1, 0.65, 1.1),
  padding = 1.18,
): FittedReferenceCamera {
  if (bounds.isEmpty() || !Number.isFinite(aspect) || aspect <= 0 || verticalFov <= 0 || verticalFov >= 170) {
    throw new Error('Cannot frame an invalid reference viewport.')
  }
  const away = direction.clone().normalize()
  if (!away.lengthSq()) away.set(1, 0.65, 1.1).normalize()
  const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), away)
  if (right.lengthSq() < 0.000001) right.set(1, 0, 0)
  right.normalize()
  const up = new THREE.Vector3().crossVectors(away, right).normalize()
  const target = bounds.getCenter(new THREE.Vector3())
  const tanVertical = Math.tan(THREE.MathUtils.degToRad(verticalFov) / 2) / padding
  const tanHorizontal = tanVertical * aspect
  let distance = 0
  for (const x of [bounds.min.x, bounds.max.x]) {
    for (const y of [bounds.min.y, bounds.max.y]) {
      for (const z of [bounds.min.z, bounds.max.z]) {
        const corner = new THREE.Vector3(x, y, z).sub(target)
        distance = Math.max(distance, corner.dot(away) + Math.abs(corner.dot(right)) / tanHorizontal,
          corner.dot(away) + Math.abs(corner.dot(up)) / tanVertical)
      }
    }
  }
  distance = Math.max(distance, bounds.getSize(new THREE.Vector3()).length() * 0.15)
  return { target, position: target.clone().addScaledVector(away, distance), distance }
}

function isVisibleMesh(object: THREE.Object3D, materialIndex?: number): boolean {
  for (let ancestor: THREE.Object3D | null = object; ancestor; ancestor = ancestor.parent) {
    if (!ancestor.visible) return false
  }
  const material = (object as THREE.Mesh).material
  const active = Array.isArray(material) ? material[materialIndex ?? 0] : material
  return Boolean(active && active.visible && active.opacity > 0)
}

/** Occlusion uses triangles, so empty motorcycle/transporter frame gaps stay open. */
export function referencePointIsVisible(
  scene: THREE.Object3D,
  camera: THREE.Camera,
  point: THREE.Vector3,
  tolerance = 0.002,
  raycaster = new THREE.Raycaster(),
): boolean {
  camera.updateMatrixWorld()
  const projected = point.clone().project(camera)
  if (![projected.x, projected.y, projected.z].every(Number.isFinite)
    || Math.abs(projected.x) > 1.02 || Math.abs(projected.y) > 1.02 || Math.abs(projected.z) > 1) return false
  const origin = camera.getWorldPosition(new THREE.Vector3())
  const direction = point.clone().sub(origin)
  const distance = direction.length()
  if (distance <= tolerance) return false
  raycaster.set(origin, direction.normalize())
  raycaster.near = 0
  raycaster.far = distance - tolerance
  return !raycaster.intersectObject(scene, true).some(hit => isVisibleMesh(hit.object, hit.face?.materialIndex))
}

/** Retains maximum travel: dragging away and back must never create a marker. */
export class SurfaceTapGesture {
  private active = new Map<number, { x: number; y: number }>()
  private cancelled = false
  private ready = false

  begin(id: number, x: number, y: number, button = 0) {
    if (this.active.size === 0) this.cancelled = false
    this.ready = false
    this.active.set(id, { x, y })
    if (this.active.size > 1 || button !== 0) this.cancelled = true
  }

  move(id: number, x: number, y: number) {
    const start = this.active.get(id)
    if (start && Math.hypot(x - start.x, y - start.y) > 6) this.cancelled = true
  }

  end(id: number, x: number, y: number) {
    if (!this.active.has(id)) return
    this.move(id, x, y)
    this.active.delete(id)
    this.ready = !this.cancelled && this.active.size === 0
  }

  cancel() {
    this.active.clear()
    this.cancelled = true
    this.ready = false
  }

  lostCapture(id: number) {
    // OrbitControls releases capture after pointerup too. That normal release
    // must preserve the completed tap; losing an active pointer cancels it.
    if (this.active.has(id)) this.cancel()
  }

  consume(delta: number): boolean {
    const allowed = this.ready && !this.cancelled && this.active.size === 0 && Number.isFinite(delta) && delta <= 6
    this.ready = false
    return allowed
  }
}
