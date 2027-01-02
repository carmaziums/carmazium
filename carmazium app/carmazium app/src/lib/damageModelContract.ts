/** Shared web/native data contract. Asset revision "-v1" is independent of schema 2. */
export type DamageSchemaVersion = 1 | 2
export type DamageModelIntent = 'V2_FRESH' | 'LEGACY'
export type DamageVehicleType = 'CAR' | 'MOTORCYCLE' | 'HGV'

export const DAMAGE_MODEL_IDS = [
  'sedan-v1', 'hatchback-v1', 'suv-v1', 'estate-v1', 'coupe-v1',
  'convertible-v1', 'mpv-v1', 'van-v1', 'pickup-v1', 'motorcycle-v1',
  'campervan-v1', 'motorhome-v1', 'caravan-v1', 'hgv-tractor-v1',
  'hgv-box-v1', 'hgv-curtain-v1', 'hgv-flatbed-v1', 'hgv-tipper-v1',
  'hgv-tanker-v1', 'hgv-transporter-v1',
] as const
export type DamageModelId = typeof DAMAGE_MODEL_IDS[number]

/** Keep future numeric versions and model IDs intact when reading saved data. */
export interface DamageModelProvenance {
  damageSchemaVersion?: number | null
  damageModelId?: string | null
}

export interface DamageModelDefinition {
  id: string
  vehicleType: DamageVehicleType
  bodyTypes: string[]
}

export interface DamageCapabilities {
  activeSchemaVersion: DamageSchemaVersion
  supportedSchemaVersions: DamageSchemaVersion[]
  models: DamageModelDefinition[]
}

export type DamageModelAvailability =
  | { status: 'legacy'; schemaVersion: 1; modelId: null }
  | { status: 'supported'; schemaVersion: 2; modelId: DamageModelId }
  | { status: 'unavailable'; schemaVersion: unknown; modelId: unknown;
      reason: 'unsupported-schema' | 'missing-model' | 'unsupported-model' }

export function damageSchemaKind(value: unknown): 'legacy' | 'v2' | 'unsupported' {
  if (value == null || value === 1) return 'legacy'
  return value === 2 ? 'v2' : 'unsupported'
}

export function isDamageModelId(value: unknown): value is DamageModelId {
  return typeof value === 'string' && (DAMAGE_MODEL_IDS as readonly string[]).includes(value)
}

/** Unknown versions/models and schema-2 manual-only listings never select a legacy asset. */
export function getDamageModelAvailability(provenance: DamageModelProvenance = {}): DamageModelAvailability {
  const version = provenance.damageSchemaVersion
  const modelId = provenance.damageModelId
  const kind = damageSchemaKind(version)
  if (kind === 'legacy') return { status: 'legacy', schemaVersion: 1, modelId: null }
  if (kind === 'unsupported') {
    return { status: 'unavailable', schemaVersion: version, modelId, reason: 'unsupported-schema' }
  }
  if (modelId == null || modelId === '') {
    return { status: 'unavailable', schemaVersion: 2, modelId, reason: 'missing-model' }
  }
  return isDamageModelId(modelId)
    ? { status: 'supported', schemaVersion: 2, modelId }
    : { status: 'unavailable', schemaVersion: 2, modelId, reason: 'unsupported-model' }
}

/** A display decision never filters, rewrites or clears the underlying evidence. */
export function getDamageDisplayState<T>(records: readonly T[], provenance: DamageModelProvenance = {}) {
  return { ...getDamageModelAvailability(provenance), records }
}

export interface DamageDraftProvenance {
  /** 0 is an invalid persisted value, retained as unsupported instead of becoming legacy. */
  damageSchemaVersion: number
  damageModelId: string | null
}

function objectValue(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : {}
}

/** Nonfinite numbers serialize to null; retain them as unsupported across JSON storage. */
function storedDamageSchemaVersion(value: unknown): number | null {
  if (value == null) return null
  return typeof value === 'number' && Number.isInteger(value) ? value : 0
}

export function readDamageDraftProvenance(raw: unknown): DamageDraftProvenance {
  const value = objectValue(raw)
  return {
    damageSchemaVersion: storedDamageSchemaVersion(value.damageSchemaVersion) ?? 1,
    damageModelId: typeof value.damageModelId === 'string' ? value.damageModelId : null,
  }
}

/** Read the saved discriminator before merging defaults, including a future default of 2. */
export function restoreDamageDraft<TDefaults extends object, TDraft extends object>(
  defaults: TDefaults,
  raw: TDraft,
): TDefaults & TDraft & DamageDraftProvenance {
  return { ...defaults, ...raw, ...readDamageDraftProvenance(raw) }
}

export type DamageDraftSource =
  | { kind: 'server'; value: DamageModelProvenance }
  | { kind: 'restored'; value: unknown }
  | { kind: 'fresh'; capabilities?: DamageCapabilities | null; vehicleType?: unknown; bodyType?: unknown }

/** Existing data is authoritative; only an explicit fresh session consults activation. */
export function resolveDamageDraftProvenance(source: DamageDraftSource): DamageDraftProvenance {
  if (source.kind !== 'fresh') return readDamageDraftProvenance(source.value)
  const capabilities = source.capabilities
  if (capabilities?.activeSchemaVersion !== 2 || !capabilities.supportedSchemaVersions.includes(2)) {
    return { damageSchemaVersion: 1, damageModelId: null }
  }
  const vehicleType = typeof source.vehicleType === 'string' ? source.vehicleType.trim().toUpperCase() : ''
  const bodyType = typeof source.bodyType === 'string' ? source.bodyType.trim().toUpperCase() : ''
  const model = capabilities.models.find(candidate => candidate.vehicleType === vehicleType
    && (vehicleType === 'MOTORCYCLE' || candidate.bodyTypes.includes(bodyType)))
  return { damageSchemaVersion: 2, damageModelId: model?.id ?? null }
}

export function damageCreateIntent(provenance: DamageModelProvenance): DamageModelIntent {
  const kind = damageSchemaKind(provenance.damageSchemaVersion)
  if (kind === 'unsupported') throw new Error('This saved damage format is not supported by this app.')
  return kind === 'v2' ? 'V2_FRESH' : 'LEGACY'
}

export function withoutDamageCreateIntent<T extends object>(payload: T): Omit<T, 'damageModelIntent'> {
  const { damageModelIntent: ignored, ...fields } = payload as T & { damageModelIntent?: unknown }
  void ignored
  return fields
}

export interface DamageSaveContext {
  schemaVersion?: number | null
  /** Explicit null is the schema-2 manual-only state. */
  modelId?: string | null
}

export function buildDamageSavePayload<T>(detections: readonly T[], context?: DamageSaveContext) {
  const kind = damageSchemaKind(context?.schemaVersion)
  if (kind === 'legacy') return { detections }
  if (kind === 'unsupported') throw new Error('This saved damage format is not supported by this app.')
  if (context?.modelId !== null && !isDamageModelId(context?.modelId)) {
    throw new Error('This damage reference model is not available in this app.')
  }
  return { detections, schemaVersion: 2 as const, modelId: context!.modelId }
}

/** Advertises response-reading support; activation still needs separate fresh-origin intent. */
export function damageSchemaReadHeaders(endpoint: string, method = 'GET'): Record<string, string> {
  const verb = method.toUpperCase()
  const path = endpoint.split('?')[0]
  // Only these mutations return an advert or create/reuse a bound listing that
  // the caller must be able to inspect. Damage saves keep their own envelope.
  if (verb === 'POST') {
    const listingResponse = path === '/listings' || path === '/listings/import-from-url'
      || /^\/listings\/[^/]+\/(convert-to-retail|also-list-retail|also-auction|complete-purchase)$/.test(path)
      || /^\/watchlist\/[^/]+$/.test(path)
    return listingResponse ? { 'X-CarMazium-Damage-Schema': '2' } : {}
  }
  if (verb === 'PATCH') {
    return /^\/listings\/[^/]+(?:\/(?:status|sold))?$/.test(path)
      ? { 'X-CarMazium-Damage-Schema': '2' } : {}
  }
  if (!['GET', 'HEAD'].includes(verb)) return {}
  const relevant = /^\/(listings|auctions|damage|watchlist)(\/|$)/.test(path)
    || /^\/dealers\/(purchases|inventory)(\/|$)/.test(path)
    || /^\/sellers\/[^/]+\/listings(\/|$)/.test(path)
  return relevant ? { 'X-CarMazium-Damage-Schema': '2' } : {}
}

export function parseDamageCapabilities(response: unknown): DamageCapabilities {
  const envelope = objectValue(response)
  const value = objectValue(envelope.data)
  const versions = value.supportedSchemaVersions
  const models = value.models
  if (envelope.success !== true || ![1, 2].includes(value.activeSchemaVersion as number)
    || !Array.isArray(versions) || !versions.includes(1) || !versions.includes(2)
    || versions.some(version => version !== 1 && version !== 2)
    || !Array.isArray(models) || models.some(candidate => {
      const model = objectValue(candidate)
      return typeof model.id !== 'string' || !model.id
        || !['CAR', 'MOTORCYCLE', 'HGV'].includes(model.vehicleType as string)
        || !Array.isArray(model.bodyTypes) || model.bodyTypes.some(body => typeof body !== 'string')
    })) {
    throw new Error('Damage model capabilities are unavailable.')
  }
  return value as unknown as DamageCapabilities
}

export interface DamageReport<T> extends DamageModelProvenance {
  records: T[]
}

/** Retains empty-report provenance and unknown-format evidence for a list-only view. */
export function parseDamageReport<T = Record<string, unknown>>(response: unknown): DamageReport<T> {
  const envelope = objectValue(response)
  if (envelope.success !== true || !Array.isArray(envelope.data)) {
    throw new Error('Damage records are unavailable.')
  }
  const version = envelope.damageSchemaVersion
  // Only an explicit null is schema-2 manual-only. Missing/malformed identity
  // must remain unavailable instead of acquiring manual-only write capability.
  const modelId = typeof envelope.damageModelId === 'string' ? envelope.damageModelId
    : storedDamageSchemaVersion(version) === 2 && envelope.damageModelId !== null ? '' : null
  return {
    records: envelope.data as T[],
    damageSchemaVersion: storedDamageSchemaVersion(version),
    damageModelId: modelId,
  }
}
