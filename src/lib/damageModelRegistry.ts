import { getDamageModelAvailability, type DamageModelId, type DamageModelProvenance } from './damageModelContract'
import { DAMAGE_MODEL_DEFINITIONS } from './damageModelRegistry.generated'

export type DamagePanelView = 'FRONT' | 'SIDE' | 'REAR' | 'TOP' | 'INTERIOR'
export interface ModelSurfacePoint { readonly fx: number; readonly fy: number; readonly fz: number }
export interface DamageModelPanel {
  readonly id: string
  readonly label: string
  readonly view: DamagePanelView
  readonly point: ModelSurfacePoint
  readonly normal: readonly [number, number, number]
}
export interface DamageModelDefinition {
  readonly id: DamageModelId
  readonly assetRevision: number
  readonly label: string
  readonly url: string
  readonly sha256: string
  readonly byteSize: number
  readonly bounds: {
    readonly min: readonly [number, number, number]
    readonly max: readonly [number, number, number]
    readonly size: readonly [number, number, number]
  }
  readonly panels: readonly DamageModelPanel[]
}

/** Geometry is selected only by the persisted schema and immutable asset identity. */
export function getDamageModelDefinition(provenance: DamageModelProvenance): DamageModelDefinition | null {
  const availability = getDamageModelAvailability(provenance)
  return availability.status === 'supported' ? DAMAGE_MODEL_DEFINITIONS[availability.modelId] ?? null : null
}

export function getDamageModelById(modelId: unknown): DamageModelDefinition | null {
  if (typeof modelId !== 'string' || !Object.prototype.hasOwnProperty.call(DAMAGE_MODEL_DEFINITIONS, modelId)) return null
  return DAMAGE_MODEL_DEFINITIONS[modelId as DamageModelId] ?? null
}

export function isValidModelSurfacePoint(value: unknown): value is ModelSurfacePoint {
  if (!value || typeof value !== 'object') return false
  const point = value as Record<string, unknown>
  return ['fx', 'fy', 'fz'].every(key => typeof point[key] === 'number'
    && Number.isFinite(point[key]) && (point[key] as number) >= 0 && (point[key] as number) <= 1)
}

const panelKey = (value: string) => value.trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

/** A manual named area is resolved within its saved model, never another family. */
export function findDamageModelPanel(modelId: unknown, part: unknown): DamageModelPanel | null {
  if (typeof part !== 'string' || !part.trim()) return null
  const definition = getDamageModelById(modelId)
  const key = panelKey(part)
  return definition?.panels.find(panel => panelKey(panel.id) === key || panelKey(panel.label) === key) ?? null
}

/** Mesh extras sit on parent groups when the exported panel has several materials. */
export function damageZoneFromMesh(
  modelId: unknown,
  object: { userData?: Record<string, unknown>; parent?: unknown } | null | undefined,
): DamageModelPanel | null {
  const definition = getDamageModelById(modelId)
  if (!definition) return null
  let current = object
  const seen = new Set<unknown>()
  while (current && !seen.has(current)) {
    seen.add(current)
    if (typeof current.userData?.damageZoneId === 'string') {
      if (current.userData.modelId !== definition.id || current.userData.assetRevision !== definition.assetRevision) return null
      return findDamageModelPanel(modelId, current.userData.damageZoneId)
    }
    const parent = current.parent
    current = parent && typeof parent === 'object' ? parent as typeof object : null
  }
  return null
}

/** Exact points with different/missing provenance stay in the report, not on this mesh. */
export function isExactPointForDamageModel(
  provenance: DamageModelProvenance,
  coords: { referenceSchemaVersion?: unknown; referenceModelId?: unknown; surfacePoint?: unknown } | null | undefined,
): boolean {
  const definition = getDamageModelDefinition(provenance)
  return Boolean(definition && coords?.referenceSchemaVersion === 2
    && coords.referenceModelId === definition.id && isValidModelSurfacePoint(coords.surfacePoint))
}

/** Copies avoid sharing mutable marker state with the immutable panel catalogue. */
export function damagePanelPoint(panel: DamageModelPanel): { fx: number; fy: number; fz: number } {
  return { fx: panel.point.fx, fy: panel.point.fy, fz: panel.point.fz }
}

export interface ManualDamageArea { readonly id: string; readonly label: string; readonly view: DamagePanelView }
export function additionalManualDamageAreas(modelId: unknown): readonly ManualDamageArea[] {
  const model = getDamageModelById(modelId)
  const areas: ManualDamageArea[] = []
  if (model && model.id !== 'motorcycle-v1') {
    if (model.id !== 'caravan-v1') areas.push({ id: 'cab-interior', label: 'Cabin / interior', view: 'INTERIOR' })
    if (['campervan-v1', 'motorhome-v1', 'caravan-v1'].includes(model.id)) {
      areas.push({ id: 'living-area-interior', label: 'Living area / interior', view: 'INTERIOR' })
    }
  }
  areas.push({ id: 'other-area', label: 'Other area — describe below', view: 'SIDE' })
  return areas
}

export { DAMAGE_MODEL_DEFINITIONS }
