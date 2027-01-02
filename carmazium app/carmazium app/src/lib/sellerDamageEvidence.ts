import {
  buildDamageSavePayload,
  damageCreateIntent,
  damageSchemaKind,
  isDamageModelId,
  type DamageModelId,
  type DamageModelIntent,
  type DamageModelProvenance,
  type DamageVehicleType,
} from './damageModelContract'

export type SellerDamageView = 'FRONT' | 'SIDE' | 'REAR' | 'TOP' | 'INTERIOR'
export type SellerDamageType = 'SCRATCH' | 'SCUFF' | 'DENT' | 'CRACK' | 'OTHER'
export interface SellerDamagePoint { fx: number; fy: number; fz: number }
export type SellerDamageSurfacePoint = SellerDamagePoint

/** The values a seller may deliberately change; raw wire data is kept separately. */
export interface SellerDamageEditorSnapshot {
  id: string
  zone: string
  description: string
  photoUrl?: string
  type?: SellerDamageType
  surfacePoint?: SellerDamagePoint
  bodyType: string
  view: SellerDamageView
  x: number
  y: number
  referenceModelId?: string | null
  referenceSchemaVersion?: number | null
  size?: string
}

export interface SellerDamageRecord extends SellerDamageEditorSnapshot {
  /** Includes unknown fields and even malformed rows; never manufacture an existing ID. */
  sourceRecord?: unknown
  originalEditorSnapshot?: SellerDamageEditorSnapshot
  readOnlyReason?: string
  rawReadOnlyReason?: unknown
}

export interface SellerDamageRawProvenance {
  [key: string]: unknown
  damageSchemaVersion?: unknown
  damageModelId?: unknown
}

export interface SellerDamageBinding extends DamageModelProvenance {
  rawProvenance?: SellerDamageRawProvenance
  readOnlyReason?: string
  rawDamageRecords?: unknown
}

export interface SellerDamageDraftState extends SellerDamageBinding {
  /** Malformed versions become unsupported 0; their original value remains in rawProvenance. */
  damageSchemaVersion: number
  damageModelId: string | null
  records: SellerDamageRecord[]
  rawProvenance: SellerDamageRawProvenance
}

export interface SellerDamageStoredFields {
  damageRecords: SellerDamageRecord[]
  damageSchemaVersion: number
  damageModelId: string | null
  damageRawProvenance: SellerDamageRawProvenance
  damageReadOnlyReason?: string
  damageRawRecords?: unknown
}

export interface SellerDamageSaveInput {
  records: readonly SellerDamageRecord[]
  sourceBinding: SellerDamageBinding
  targetBinding: SellerDamageBinding
}

export interface SellerDamageCreateClassification {
  vehicleType: unknown
  bodyType?: unknown
}

const VIEWS: readonly string[] = ['FRONT', 'SIDE', 'REAR', 'TOP', 'INTERIOR']
const TYPES: readonly string[] = ['SCRATCH', 'SCUFF', 'DENT', 'CRACK', 'OTHER']
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const KNOWN_TYPE = /^(SCRATCH|SCUFF|DENT|CRACK|OTHER)(?: - (.*))?$/i
// Checked against the backend's actual catalogue in the focused helper tests.
const CLASSIFICATION_MODELS: Record<'CAR' | 'HGV', Readonly<Record<string, DamageModelId>>> = {
  CAR: {
    SEDAN: 'sedan-v1', HATCHBACK: 'hatchback-v1', SUV: 'suv-v1', CROSSOVER: 'suv-v1',
    ESTATE: 'estate-v1', STATION_WAGON: 'estate-v1', COUPE: 'coupe-v1', SPORTS_CAR: 'coupe-v1',
    CONVERTIBLE: 'convertible-v1', MPV: 'mpv-v1', MINIVAN: 'mpv-v1', VAN: 'van-v1',
    PICKUP_TRUCK: 'pickup-v1', CAMPERVAN: 'campervan-v1', MOTORHOME: 'motorhome-v1', CARAVAN: 'caravan-v1',
  },
  HGV: {
    HGV_TRACTOR_UNIT: 'hgv-tractor-v1', HGV_BOX: 'hgv-box-v1', HGV_REFRIGERATED: 'hgv-box-v1',
    HGV_CURTAIN_SIDER: 'hgv-curtain-v1', HGV_FLATBED: 'hgv-flatbed-v1', HGV_DROPSIDE: 'hgv-flatbed-v1',
    HGV_TIPPER: 'hgv-tipper-v1', HGV_TANKER: 'hgv-tanker-v1', HGV_CAR_TRANSPORTER: 'hgv-transporter-v1',
  },
}
const EDITOR_FIELDS = [
  'id', 'zone', 'description', 'photoUrl', 'type', 'surfacePoint', 'bodyType',
  'view', 'x', 'y', 'referenceModelId', 'referenceSchemaVersion', 'size',
] as const

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function own(value: object, key: PropertyKey): boolean {
  return Object.prototype.hasOwnProperty.call(value, key)
}

/** JSON-shaped data is cloned without a JSON round trip, which would turn NaN into null. */
function copy<T>(value: T): T {
  if (Array.isArray(value)) return value.map(item => copy(item)) as T
  if (isObject(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, copy(item)])) as T
  }
  return value
}

function same(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length
      && left.every((item, index) => same(item, right[index]))
  }
  if (!isObject(left) || !isObject(right)) return false
  const keys = Object.keys(left)
  return keys.length === Object.keys(right).length
    && keys.every(key => own(right, key) && same(left[key], right[key]))
}

function validNumber(value: unknown, minimum: number, maximum: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= minimum && value <= maximum
}

function validPoint(value: unknown): value is SellerDamagePoint {
  return isObject(value) && ['fx', 'fy', 'fz'].every(key => validNumber(value[key], 0, 1))
}

function point(value: unknown): SellerDamagePoint | undefined {
  return validPoint(value) ? { fx: value.fx, fy: value.fy, fz: value.fz } : undefined
}

function validUrl(value: unknown): boolean {
  if (value == null || value === '') return true
  if (typeof value !== 'string' || value.length > 2048) return false
  try { new URL(value); return true } catch { return false }
}

function validNewPhoto(value: string | undefined): boolean {
  if (!value) return true
  try { return value.length <= 2048 && new URL(value).protocol === 'https:' } catch { return false }
}

function snapshot(record: SellerDamageEditorSnapshot): SellerDamageEditorSnapshot {
  return Object.fromEntries(EDITOR_FIELDS.filter(key => own(record, key))
    .map(key => [key, copy(record[key])])) as unknown as SellerDamageEditorSnapshot
}

function editorIssue(value: unknown): string | null {
  if (!isObject(value)) return 'This saved damage entry is unreadable. Reload its original report before editing.'
  if (typeof value.id !== 'string' || !UUID.test(value.id)) {
    return 'This saved damage entry has no valid existing ID. Reload its original report before editing.'
  }
  if (typeof value.zone !== 'string' || !value.zone.trim() || value.zone.length > 160) {
    return 'Choose a valid damage location before saving.'
  }
  if (typeof value.description !== 'string' || value.description.length > 4000) {
    return 'This damage description is unavailable or too long.'
  }
  if (value.type !== undefined && !TYPES.includes(value.type as string)) {
    return 'This saved damage category is not supported by this editor.'
  }
  if (typeof value.bodyType !== 'string' || value.bodyType.length > 80) {
    return 'This damage entry has an unsupported reference body type.'
  }
  if (!VIEWS.includes(value.view as string) || !validNumber(value.x, -10, 100) || !validNumber(value.y, -10, 100)) {
    return 'This saved damage location is not supported by this editor.'
  }
  if (value.surfacePoint !== undefined && !validPoint(value.surfacePoint)) {
    return 'This saved surface point is invalid. Its original coordinates have been retained.'
  }
  if (value.photoUrl !== undefined && (typeof value.photoUrl !== 'string' || !validUrl(value.photoUrl))) {
    return 'This saved damage photograph has an unsupported address.'
  }
  if (value.size !== undefined && (typeof value.size !== 'string' || !value.size.trim() || value.size.length > 80)) {
    return 'This saved damage size is unsupported.'
  }
  if (value.referenceSchemaVersion !== undefined && ![1, 2].includes(value.referenceSchemaVersion as number)) {
    return 'This damage entry uses an unsupported coordinate schema.'
  }
  if (value.referenceModelId !== undefined && value.referenceModelId !== null && !isDamageModelId(value.referenceModelId)) {
    return 'This damage entry uses a reference model that is unavailable in this app.'
  }
  return null
}

function wireIssue(value: unknown): string | null {
  if (!isObject(value)) return 'This saved damage entry is unreadable. Its original data has been retained.'
  if (typeof value.id !== 'string' || !UUID.test(value.id)) {
    return 'This saved damage entry has no valid existing ID. Reload its original report before editing.'
  }
  if (typeof value.part !== 'string' || !value.part.trim() || value.part.length > 160) {
    return 'This saved damage entry has an unsupported location.'
  }
  if (typeof value.type !== 'string' || value.type.length > 4000) {
    return 'This saved damage entry has an unsupported description.'
  }
  if (typeof value.size !== 'string' || !value.size.trim() || value.size.length > 80) {
    return 'This saved damage entry has an unsupported size.'
  }
  const coords = value.coords
  if (!isObject(coords) || !VIEWS.includes(coords.view as string)
    || !validNumber(coords.x, -10, 100) || !validNumber(coords.y, -10, 100)) {
    return 'This saved damage location is not supported by this editor. Its original coordinates have been retained.'
  }
  if (coords.referenceBodyType !== undefined
    && (typeof coords.referenceBodyType !== 'string' || coords.referenceBodyType.length > 80)) {
    return 'This saved damage entry has an unsupported reference body type.'
  }
  if (coords.surfacePoint !== undefined && !validPoint(coords.surfacePoint)) {
    return 'This saved surface point is invalid. Its original coordinates have been retained.'
  }
  if (coords.referenceSchemaVersion !== undefined && ![1, 2].includes(coords.referenceSchemaVersion as number)) {
    return 'This damage entry uses an unsupported coordinate schema.'
  }
  if (coords.referenceModelId !== undefined && coords.referenceModelId !== null && !isDamageModelId(coords.referenceModelId)) {
    return 'This damage entry uses a reference model that is unavailable in this app.'
  }
  if (!validUrl(value.imageUrl)) return 'This saved damage photograph has an unsupported address.'
  return null
}

function hydrateRecord(raw: unknown, fallbackBodyType: string): SellerDamageRecord {
  const source = isObject(raw) ? raw : {}
  const coords = isObject(source.coords) ? source.coords : {}
  const originalType = typeof source.type === 'string' ? source.type : ''
  const parsed = KNOWN_TYPE.exec(originalType)
  const record: SellerDamageRecord = {
    id: typeof source.id === 'string' ? source.id : '',
    zone: typeof source.part === 'string' ? source.part : 'Unknown damage location',
    description: parsed ? parsed[2] ?? '' : originalType,
    type: parsed ? parsed[1].toUpperCase() as SellerDamageType : 'OTHER',
    bodyType: typeof coords.referenceBodyType === 'string' ? coords.referenceBodyType
      : typeof source.bodyType === 'string' ? source.bodyType : fallbackBodyType,
    view: VIEWS.includes(coords.view as string) ? coords.view as SellerDamageView : 'TOP',
    x: validNumber(coords.x, -10, 100) ? coords.x : 0,
    y: validNumber(coords.y, -10, 100) ? coords.y : 0,
    sourceRecord: copy(raw),
  }
  if (typeof source.imageUrl === 'string') record.photoUrl = source.imageUrl
  if (typeof source.size === 'string') record.size = source.size
  const surfacePoint = point(coords.surfacePoint)
  if (surfacePoint) record.surfacePoint = surfacePoint
  if (typeof coords.referenceSchemaVersion === 'number' || coords.referenceSchemaVersion === null) {
    record.referenceSchemaVersion = coords.referenceSchemaVersion
  }
  if (typeof coords.referenceModelId === 'string' || coords.referenceModelId === null) {
    record.referenceModelId = coords.referenceModelId
  }
  record.originalEditorSnapshot = snapshot(record)
  const issue = wireIssue(raw) ?? editorIssue(record)
  if (issue) record.readOnlyReason = issue
  return record
}

function formatType(record: SellerDamageRecord, original?: Record<string, unknown>): string {
  const before = record.originalEditorSnapshot
  if (original && before && record.type === before.type && typeof original.type === 'string') {
    const parsed = KNOWN_TYPE.exec(original.type)
    // OTHER is a display fallback for unknown historic strings, not a new category assignment.
    if (!parsed) return record.description
    const description = record.description.trim()
    return parsed[1] + (description ? ` - ${description}` : '')
  }
  const description = record.description.trim()
  return record.type ? record.type + (description ? ` - ${description}` : '') : record.description
}

function serializeRecord(record: SellerDamageRecord): Record<string, unknown> {
  const issue = getSellerDamageRecordIssue(record)
  if (issue) throw new Error(issue)
  const original = own(record, 'sourceRecord') ? record.sourceRecord as Record<string, unknown> : undefined
  const before = record.originalEditorSnapshot
  const changed = (key: keyof SellerDamageEditorSnapshot) => !before || !same(record[key], before[key])
  const output: Record<string, unknown> = original ? copy(original) : { id: record.id }
  if (changed('zone')) output.part = record.zone
  if (changed('type') || changed('description')) output.type = formatType(record, original)
  if (changed('size')) output.size = record.size ?? (original ? original.size : 'MEDIUM')
  if (changed('photoUrl')) {
    if (!validNewPhoto(record.photoUrl)) throw new Error('New damage photographs must use a valid HTTPS address.')
    output.imageUrl = record.photoUrl ?? ''
  }
  const coords: Record<string, unknown> = original ? copy(original.coords as Record<string, unknown>) : {}
  for (const key of ['x', 'y', 'view'] as const) if (changed(key)) coords[key] = record[key]
  if (changed('bodyType')) {
    if (record.bodyType) coords.referenceBodyType = record.bodyType
    else delete coords.referenceBodyType
  }
  if (changed('surfacePoint')) {
    if (record.surfacePoint) {
      coords.surfacePoint = {
        ...(isObject(coords.surfacePoint) ? coords.surfacePoint : {}),
        ...copy(record.surfacePoint),
      }
    } else delete coords.surfacePoint
  }
  for (const key of ['referenceModelId', 'referenceSchemaVersion'] as const) {
    if (!changed(key)) continue
    if (record[key] === undefined) delete coords[key]
    else coords[key] = record[key]
  }
  output.coords = coords
  const outputIssue = wireIssue(output)
  if (outputIssue) throw new Error(outputIssue)
  return output
}

interface ResolvedBinding { schemaVersion: 1 | 2; modelId: string | null }

function resolveBinding(binding: SellerDamageBinding): ResolvedBinding {
  if (!isObject(binding)) throw new Error('The saved condition-report identity is unavailable. Reload before saving.')
  if (binding.readOnlyReason !== undefined && typeof binding.readOnlyReason !== 'string') {
    throw new Error('The saved condition-report editability metadata is unreadable.')
  }
  if (typeof binding.readOnlyReason === 'string' && binding.readOnlyReason) throw new Error(binding.readOnlyReason)
  if (binding.rawDamageRecords !== undefined) {
    throw new Error('The saved condition report is unreadable. Its original data must be reviewed before saving.')
  }
  const kind = damageSchemaKind(binding.damageSchemaVersion)
  if (kind === 'unsupported') throw new Error('This saved damage format is not supported by this app.')
  const raw = binding.rawProvenance
  if (raw !== undefined) {
    if (!isObject(raw)) throw new Error('The original damage provenance is unreadable.')
    if (own(raw, 'damageSchemaVersion')) {
      const originalKind = damageSchemaKind(raw.damageSchemaVersion)
      if (originalKind === 'unsupported') throw new Error('The original saved damage format is not supported by this app.')
      if (originalKind !== kind) throw new Error('The original saved damage format cannot be changed during an ordinary edit.')
      if (originalKind === 'v2' && raw.damageModelId !== null && !isDamageModelId(raw.damageModelId)) {
        throw new Error('The original damage reference model is unavailable. Reload before saving.')
      }
    }
    if (own(raw, 'damageModelId') && raw.damageModelId !== null && typeof raw.damageModelId !== 'string') {
      throw new Error('The original damage reference model is unreadable.')
    }
    if (kind === 'v2' && own(raw, 'damageModelId') && raw.damageModelId !== binding.damageModelId) {
      throw new Error('The original damage reference model cannot be changed during an ordinary edit.')
    }
  }
  if (kind === 'legacy') return { schemaVersion: 1, modelId: null }
  if (binding.damageModelId !== null && !isDamageModelId(binding.damageModelId)) {
    throw new Error('This damage reference model is unavailable. Reload its original report before saving.')
  }
  return { schemaVersion: 2, modelId: binding.damageModelId }
}

function bindingIssue(binding: SellerDamageBinding): string | undefined {
  try { resolveBinding(binding); return undefined } catch (error) {
    return error instanceof Error ? error.message : 'The saved condition-report identity is unavailable.'
  }
}

function restoredRecord(raw: unknown, fallbackBodyType: string): SellerDamageRecord {
  if (!isObject(raw) || (!own(raw, 'zone') && !own(raw, 'originalEditorSnapshot') && !own(raw, 'sourceRecord'))) {
    return hydrateRecord(raw, fallbackBodyType)
  }
  // Existing local drafts already contain editor records. Re-hydrating them would discard edits.
  const displayable = typeof raw.id === 'string' && typeof raw.zone === 'string'
    && typeof raw.description === 'string' && typeof raw.bodyType === 'string'
    && VIEWS.includes(raw.view as string) && validNumber(raw.x, -10, 100) && validNumber(raw.y, -10, 100)
    && (raw.type === undefined || TYPES.includes(raw.type as string))
    && (raw.photoUrl === undefined || typeof raw.photoUrl === 'string')
    && (raw.surfacePoint === undefined || validPoint(raw.surfacePoint))
  if (!displayable) {
    const retained = hydrateRecord(raw, fallbackBodyType)
    retained.readOnlyReason = 'This saved editor entry is unreadable. Its full original data has been retained.'
    return retained
  }
  const record = copy(raw) as unknown as SellerDamageRecord
  if (raw.readOnlyReason !== undefined && typeof raw.readOnlyReason !== 'string') {
    record.rawReadOnlyReason = copy(raw.readOnlyReason)
    record.readOnlyReason = 'This saved damage entry contains unreadable editability metadata. Its original value has been retained.'
  }
  const issue = getSellerDamageRecordIssue(record)
  if (issue) record.readOnlyReason = issue
  return record
}

export function hydrateSellerDamageRecords(
  rawRecords: readonly unknown[], fallbackBodyType = '',
): SellerDamageRecord[] {
  if (!Array.isArray(rawRecords)) throw new Error('The saved condition report is not a list of damage records.')
  return rawRecords.map(raw => hydrateRecord(raw, fallbackBodyType))
}

export function getSellerDamageRecordIssue(record: SellerDamageRecord): string | null {
  const currentIssue = editorIssue(record)
  if (currentIssue) return currentIssue
  if (record.readOnlyReason !== undefined && typeof record.readOnlyReason !== 'string') {
    return 'This saved damage entry contains unreadable editability metadata. Its original value has been retained.'
  }
  if (record.readOnlyReason) return record.readOnlyReason
  if (!own(record, 'sourceRecord')) {
    if (record.originalEditorSnapshot !== undefined) {
      return 'This saved editor entry has lost its original record. Reload the condition report before editing.'
    }
    return validNewPhoto(record.photoUrl) ? null : 'New damage photographs must use a valid HTTPS address.'
  }
  const originalIssue = wireIssue(record.sourceRecord)
  if (originalIssue) return originalIssue
  const original = record.sourceRecord as Record<string, unknown>
  const before = record.originalEditorSnapshot
  if (!before || editorIssue(before)) {
    return 'This saved damage entry has no valid editor baseline. Reload its original report before editing.'
  }
  if (record.id !== original.id || before.id !== original.id) {
    return 'An existing damage record ID cannot be changed. Reload its original report before editing.'
  }
  const expected = hydrateRecord(original, before.bodyType).originalEditorSnapshot!
  if (EDITOR_FIELDS.some(key => !same(expected[key], before[key]))) {
    return 'This saved damage entry has an inconsistent editor baseline. Reload its original report before editing.'
  }
  if (!same(record.photoUrl, before.photoUrl) && !validNewPhoto(record.photoUrl)) {
    return 'New damage photographs must use a valid HTTPS address.'
  }
  return null
}

export function isSellerDamageRecordEditable(record: SellerDamageRecord): boolean {
  return getSellerDamageRecordIssue(record) === null
}

export function serializeSellerDamageRecords(records: readonly SellerDamageRecord[]): Record<string, unknown>[] {
  if (!Array.isArray(records)) throw new Error('The condition report is not a list of damage records.')
  const ids = new Set<string>()
  return records.map(record => {
    const result = serializeRecord(record)
    // PostgreSQL UUID identity is case-insensitive; retain the original string on the wire.
    const id = (result.id as string).toLowerCase()
    if (ids.has(id)) throw new Error('The condition report contains duplicate damage record IDs. Reload before saving.')
    ids.add(id)
    return result
  })
}

/** Call before any listing PATCH, conversion, publication or condition-report replacement. */
export function assertSellerDamageBinding(
  sourceBinding: SellerDamageBinding, targetBinding: SellerDamageBinding,
  records: readonly SellerDamageRecord[] = [],
): void {
  const source = resolveBinding(sourceBinding)
  const target = resolveBinding(targetBinding)
  if (source.schemaVersion !== target.schemaVersion || source.modelId !== target.modelId) {
    throw new Error('The condition report belongs to a different saved vehicle model or schema. '
      + 'Reload the listing and review or explicitly reset its damage report before saving.')
  }
  for (const record of serializeSellerDamageRecords(records)) {
    const coords = record.coords as Record<string, unknown>
    if (target.schemaVersion === 1) {
      if (coords.referenceModelId !== undefined
        || (coords.referenceSchemaVersion !== undefined && coords.referenceSchemaVersion !== 1)) {
        throw new Error('New-model coordinates cannot overwrite a legacy condition report.')
      }
      continue
    }
    if (coords.referenceSchemaVersion !== undefined && coords.referenceSchemaVersion !== 2) {
      throw new Error('This damage entry belongs to a different coordinate schema.')
    }
    if (coords.referenceModelId !== undefined && coords.referenceModelId !== target.modelId) {
      throw new Error('This damage entry belongs to a different reference model.')
    }
    if (coords.surfacePoint !== undefined && (!target.modelId
      || coords.referenceSchemaVersion !== 2 || coords.referenceModelId !== target.modelId)) {
      throw new Error('An exact surface point must keep its original schema and reference model. '
        + 'Reload or review this damage entry before saving.')
    }
  }
}

export function prepareSellerDamageSave(input: SellerDamageSaveInput) {
  assertSellerDamageBinding(input.sourceBinding, input.targetBinding, input.records)
  return buildDamageSavePayload(serializeSellerDamageRecords(input.records), {
    schemaVersion: input.targetBinding.damageSchemaVersion,
    modelId: input.targetBinding.damageModelId,
  })
}

export function restoreSellerDamageDraft(raw: unknown): SellerDamageDraftState {
  const value = isObject(raw) ? raw : {}
  const rawVersion = value.damageSchemaVersion
  const rawModel = value.damageModelId
  const rawProvenance: SellerDamageRawProvenance = isObject(value.damageRawProvenance)
    ? copy(value.damageRawProvenance) : {}
  if (!isObject(value.damageRawProvenance)) {
    if (own(value, 'damageSchemaVersion')) rawProvenance.damageSchemaVersion = copy(rawVersion)
    if (own(value, 'damageModelId')) rawProvenance.damageModelId = copy(rawModel)
  }
  const state: SellerDamageDraftState = {
    damageSchemaVersion: rawVersion == null ? 1
      : typeof rawVersion === 'number' && Number.isInteger(rawVersion) ? rawVersion : 0,
    damageModelId: typeof rawModel === 'string' ? rawModel : null,
    records: [],
    rawProvenance,
  }
  if (!isObject(raw)) {
    state.damageSchemaVersion = 0
    state.readOnlyReason = 'This saved draft is unreadable. Its original data has been retained.'
    state.rawDamageRecords = copy(raw)
  }
  if (own(value, 'damageRawProvenance') && !isObject(value.damageRawProvenance)) {
    state.rawProvenance.unrecognisedSavedValue = copy(value.damageRawProvenance)
    state.readOnlyReason = 'The saved draft contains unreadable damage provenance.'
  }
  if (typeof value.damageReadOnlyReason === 'string' && value.damageReadOnlyReason) {
    state.readOnlyReason = value.damageReadOnlyReason
  } else if (value.damageReadOnlyReason !== undefined && typeof value.damageReadOnlyReason !== 'string') {
    state.rawProvenance.unrecognisedReadOnlyReason = copy(value.damageReadOnlyReason)
    state.readOnlyReason = 'The saved draft contains unreadable editability metadata. Its original value has been retained.'
  }
  if (rawModel !== undefined && rawModel !== null && typeof rawModel !== 'string') {
    state.readOnlyReason ??= 'The saved draft contains an unreadable damage reference model.'
  }
  if (damageSchemaKind(rawVersion) === 'v2' && !own(value, 'damageModelId')) {
    state.readOnlyReason ??= 'The saved draft is missing its damage reference model. Reload before saving.'
  }
  const records = own(value, 'damageRecords') ? value.damageRecords
    : own(value, 'records') ? value.records : []
  if (Array.isArray(records)) {
    const bodyType = typeof value.bodyType === 'string' ? value.bodyType : ''
    state.records = records.map(record => restoredRecord(record, bodyType))
    const issue = state.records.map(getSellerDamageRecordIssue).find(Boolean)
    if (issue) state.readOnlyReason ??= issue
    const ids = state.records.map(record => record.id.toLowerCase())
    if (new Set(ids).size !== ids.length) {
      state.readOnlyReason ??= 'The saved condition report contains duplicate damage record IDs. Reload before saving.'
    }
  } else {
    state.rawDamageRecords = copy(records)
    state.readOnlyReason ??= 'The saved condition report is unreadable. Its original data has been retained.'
  }
  if (own(value, 'damageRawRecords') && value.damageRawRecords !== undefined) {
    state.rawDamageRecords = copy(value.damageRawRecords)
    state.readOnlyReason ??= 'The saved condition report contains unsupported original data. Reload before saving.'
  }
  state.readOnlyReason ??= bindingIssue(state)
  return state
}

/** Returns a flat draft. The caller continues to use its existing owner-bound storage key. */
export function buildSellerDamageDraft<T extends object>(
  form: T, state: SellerDamageDraftState,
): T & SellerDamageStoredFields {
  const safeVersion = typeof state.damageSchemaVersion === 'number'
    && Number.isInteger(state.damageSchemaVersion) ? state.damageSchemaVersion : 0
  const saved: SellerDamageStoredFields = {
    damageRecords: copy(state.records),
    damageSchemaVersion: safeVersion,
    damageModelId: state.damageModelId,
    damageRawProvenance: copy(state.rawProvenance),
    damageReadOnlyReason: state.readOnlyReason ?? bindingIssue(state),
    damageRawRecords: copy(state.rawDamageRecords),
  }
  return { ...copy(form), ...saved }
}

/** Create-only fields; server-owned version/model fields never enter a create or update DTO. */
export function getSellerDamageCreateFields(
  state: SellerDamageBinding, classification: SellerDamageCreateClassification,
): { vehicleType: DamageVehicleType; bodyType?: string; damageModelIntent: DamageModelIntent } {
  const binding = resolveBinding(state)
  if ('records' in state && Array.isArray(state.records)) {
    assertSellerDamageBinding(state, state, state.records)
  }
  const vehicleType = typeof classification.vehicleType === 'string'
    ? classification.vehicleType.trim().toUpperCase() : ''
  if (!['CAR', 'MOTORCYCLE', 'HGV'].includes(vehicleType)) {
    throw new Error('Choose the vehicle classification before creating its draft.')
  }
  if (classification.bodyType != null && typeof classification.bodyType !== 'string') {
    throw new Error('Choose a valid vehicle body type before creating its draft.')
  }
  const bodyType = typeof classification.bodyType === 'string' ? classification.bodyType.trim().toUpperCase() : ''
  if (bodyType.length > 80) throw new Error('Choose a valid vehicle body type before creating its draft.')
  if (binding.schemaVersion === 2) {
    if (vehicleType !== 'MOTORCYCLE' && !bodyType) {
      throw new Error('Choose the vehicle body type before creating its condition-report draft.')
    }
    const modelId = vehicleType === 'MOTORCYCLE' ? 'motorcycle-v1'
      : CLASSIFICATION_MODELS[vehicleType as 'CAR' | 'HGV'][bodyType] ?? null
    if (modelId !== binding.modelId) {
      throw new Error('The selected vehicle classification does not match this condition report. '
        + 'Review its vehicle shape before creating a draft.')
    }
  }
  return {
    vehicleType: vehicleType as DamageVehicleType,
    ...(bodyType ? { bodyType } : {}),
    damageModelIntent: damageCreateIntent(state),
  }
}
