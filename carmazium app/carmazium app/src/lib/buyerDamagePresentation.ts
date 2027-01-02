import { buildBuyerDamagePins, type BuyerDamagePin, type PublicDamageRecord } from './damageMarkers'
import { damageSchemaKind, isDamageModelId } from './damageModelContract'
import { findDamageModelPanel, getDamageModelById } from './damageModelRegistry'

export type BuyerDamageAvailability = 'ready' | 'partial' | 'loading' | 'unavailable' | 'unsupported' | 'mismatch' | 'malformed'
export type BuyerDamageReasonCode = 'SNAPSHOT_UNAVAILABLE' | 'REPORT_UNAVAILABLE' | 'REPORT_LOADING'
  | 'REPORT_LOAD_FAILED' | 'REPORT_STALE' | 'REPORT_MALFORMED' | 'UNSUPPORTED_SCHEMA'
  | 'UNSUPPORTED_MODEL' | 'MODEL_IDENTITY_MISSING' | 'PROVENANCE_MISMATCH' | 'PARTIAL_RECORDS'

export interface BuyerDamageReportState {
  status: 'idle' | 'loading' | 'error' | 'success'
  /** Whole parsed report or raw API envelope. Never pass only its array. */
  value?: unknown
  /** A previously verified response retained during refresh/error. */
  stale?: boolean
}

export interface BuyerDamagePresentationInput {
  source: 'listing' | 'purchase'
  /** Saved listing, or the purchase record itself. Nested/live listing objects are never consulted. */
  snapshot: unknown
  /** Ignored for purchase records, including CURRENT_LISTING fallback records already supplied by the server. */
  report?: BuyerDamageReportState
}

export interface BuyerDamageRow {
  /** Display-only key. It is never used as a manufactured damage-record identity. */
  key: string
  id: string | null
  number: number
  /** Safe display label; rawPart retains the original panel ID or custom wording. */
  part: string
  rawPart: string | null
  type: string
  description: string
  size: string
  view: string | null
  imageUrl: string | null
  raw: unknown
  issue: string | null
}

export interface BuyerDamageViewerProvenance {
  damageSchemaVersion: number
  damageModelId: string | null
  bodyType?: string
}

export interface BuyerDamagePresentation {
  availability: BuyerDamageAvailability
  reasonCode: BuyerDamageReasonCode | null
  reason: string | null
  records: BuyerDamageRow[]
  rawRecords: readonly unknown[]
  /** Retains a malformed/non-array container without interpreting it as an empty report. */
  rawRecordValue: unknown
  rawReport: unknown
  pins: BuyerDamagePin[]
  viewerProvenance: BuyerDamageViewerProvenance
  canRenderModel: boolean
  canGrade: boolean
  canSayNoDamage: boolean
  /** Only a valid stored grade is returned; this helper never derives one from missing data. */
  grade: 1 | 2 | 3 | 4 | 5 | null
  photoUrls: string[]
  stale: boolean
  recordSource: 'snapshot' | 'report' | 'none'
  /** CURRENT_LISTING is current information, not evidence captured at purchase. */
  snapshotSource: 'PURCHASE_SNAPSHOT' | 'CURRENT_LISTING' | null
}

interface Problem {
  availability: BuyerDamageAvailability
  reasonCode: BuyerDamageReasonCode
  reason: string
}

interface Identity {
  schemaVersion: number
  modelId: string | null
  problem: Problem | null
}

const VIEWS = ['FRONT', 'SIDE', 'REAR', 'TOP', 'INTERIOR']
const LEGACY_LEISURE = ['CARAVAN', 'CAMPERVAN', 'MOTORHOME']
const KNOWN_TYPE = /^(SCRATCH|SCUFF|DENT|CRACK|OTHER)(?: - ([\s\S]*))?$/i
const UUID_SHAPE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function own(value: object, key: PropertyKey): boolean {
  return Object.prototype.hasOwnProperty.call(value, key)
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.replace(CONTROL, '').trim() : ''
}

function photo(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim() || value.length > 8192 || /[\u0000-\u001f\u007f]/.test(value)) return null
  const trimmed = value.trim()
  try {
    const url = new URL(trimmed)
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? trimmed : null
  } catch { return null }
}

function id(value: unknown): string | null {
  return typeof value === 'string' && value.trim() && value.length <= 200
    && !/[\u0000-\u001f\u007f]/.test(value) ? value : null
}

function idKey(value: string): string { return UUID_SHAPE.test(value) ? value.toLowerCase() : value }

function problem(availability: BuyerDamageAvailability, reasonCode: BuyerDamageReasonCode, reason: string): Problem {
  return { availability, reasonCode, reason }
}

function readIdentity(value: Record<string, unknown>): Identity {
  const version = value.damageSchemaVersion
  const kind = damageSchemaKind(version)
  const modelId = value.damageModelId
  if (kind === 'unsupported') return {
    schemaVersion: typeof version === 'number' && Number.isInteger(version) ? version : 0,
    modelId: typeof modelId === 'string' ? modelId : '',
    problem: problem('unsupported', 'UNSUPPORTED_SCHEMA', 'This saved damage format is not supported. Readable details and photos are retained below.'),
  }
  if (kind === 'legacy') {
    if (modelId != null) return { schemaVersion: 0, modelId: typeof modelId === 'string' ? modelId : '',
      problem: problem('malformed', 'PROVENANCE_MISMATCH', 'The saved damage format and reference model disagree. The report cannot be placed safely on a vehicle shape.') }
    return { schemaVersion: 1, modelId: null, problem: null }
  }
  if (modelId === null) return { schemaVersion: 2, modelId: null, problem: null }
  if (modelId === undefined || modelId === '') return { schemaVersion: 2, modelId: '',
    problem: problem('unsupported', 'MODEL_IDENTITY_MISSING', 'The saved damage report is missing its reference-model identity. Readable details and photos are retained below.') }
  if (!isDamageModelId(modelId) || !getDamageModelById(modelId)) return {
    schemaVersion: 2, modelId: typeof modelId === 'string' ? modelId : '',
    problem: problem('unsupported', 'UNSUPPORTED_MODEL', 'This saved damage reference model is unavailable. Readable details and photos are retained below.'),
  }
  return { schemaVersion: 2, modelId, problem: null }
}

interface ReportRead {
  value: unknown
  identity: Identity | null
  problem: Problem | null
}

function readReport(value: unknown): ReportRead {
  const malformed = problem('malformed', 'REPORT_MALFORMED', 'The damage response is incomplete or malformed. Available details are retained, but its completeness cannot be confirmed.')
  if (!object(value)) return { value, identity: null, problem: malformed }
  const hasParsed = own(value, 'records')
  const hasWire = own(value, 'data')
  const records = hasParsed ? value.records : value.data
  if ((!hasParsed && !hasWire) || (own(value, 'success') && value.success !== true)
    || (!hasParsed && value.success !== true) || (hasParsed && hasWire)) {
    return { value: records, identity: null, problem: malformed }
  }
  const identity = readIdentity(value)
  return { value: records, identity, problem: Array.isArray(records) ? identity.problem : malformed }
}

function validPoint(value: unknown): boolean {
  return object(value) && ['fx', 'fy', 'fz'].every(axis => typeof value[axis] === 'number'
    && Number.isFinite(value[axis]) && (value[axis] as number) >= 0 && (value[axis] as number) <= 1)
}

function coordinateIssue(raw: Record<string, unknown>, identity: Identity): string | null {
  const coords = raw.coords
  if (coords === undefined) return null // Historic/manual named areas need not contain a point.
  if (!object(coords)) return 'The saved coordinate data is unreadable; this entry is listed without a 3D pin.'
  if (coords.view != null && (typeof coords.view !== 'string' || !VIEWS.includes(coords.view))) {
    return 'The saved view is unsupported; this entry is listed without a 3D pin.'
  }
  for (const axis of ['x', 'y']) {
    if (coords[axis] !== undefined && (typeof coords[axis] !== 'number' || !Number.isFinite(coords[axis]))) {
      return 'The saved map coordinates are invalid; this entry is listed without a 3D pin.'
    }
  }
  if (coords.referenceBodyType != null && typeof coords.referenceBodyType !== 'string') {
    return 'The saved body reference is unreadable; this entry is listed without a 3D pin.'
  }
  if (coords.surfacePoint !== undefined && !validPoint(coords.surfacePoint)) {
    return 'The saved surface point is invalid; this entry is listed without a substitute point.'
  }
  if (identity.problem) return null
  if (identity.schemaVersion === 1) {
    if (coords.referenceModelId != null || (coords.referenceSchemaVersion != null && coords.referenceSchemaVersion !== 1)) {
      return 'This entry belongs to a different saved vehicle reference; it is listed without a 3D pin.'
    }
    return null
  }
  if ((coords.referenceSchemaVersion !== undefined && coords.referenceSchemaVersion !== 2)
    || (coords.referenceModelId !== undefined && coords.referenceModelId !== identity.modelId)) {
    return 'This entry belongs to a different saved vehicle reference; it is listed without a 3D pin.'
  }
  if (coords.surfacePoint !== undefined && (!identity.modelId
    || coords.referenceSchemaVersion !== 2 || coords.referenceModelId !== identity.modelId)) {
    return 'This exact point has no compatible saved model identity; it is listed without a substitute point.'
  }
  return null
}

function partLabel(part: string | null, identity: Identity): string {
  if (!part) return 'Unknown area'
  const panel = !identity.problem && identity.schemaVersion === 2 && identity.modelId
    ? findDamageModelPanel(identity.modelId, part) : null
  if (panel) return panel.label
  const readable = text(part)
  return /^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/.test(readable)
    ? readable.replace(/-/g, ' ').replace(/\b[a-z]/g, letter => letter.toUpperCase()) : readable || 'Unknown area'
}

function readRows(rawRecords: readonly unknown[], identity: Identity): BuyerDamageRow[] {
  const counts = new Map<string, number>()
  for (const raw of rawRecords) {
    const value = object(raw) ? id(raw.id) : null
    if (value) counts.set(idKey(value), (counts.get(idKey(value)) ?? 0) + 1)
  }
  return Array.from(rawRecords, (raw, index) => {
    const item = object(raw) ? raw : {}
    const originalId = id(item.id)
    const duplicate = Boolean(originalId && (counts.get(idKey(originalId)) ?? 0) > 1)
    const rowId = duplicate ? null : originalId
    const rawPart = typeof item.part === 'string' && text(item.part) ? item.part : null
    const originalType = text(item.type)
    const parsedType = KNOWN_TYPE.exec(originalType)
    const suffix = text(parsedType?.[2])
    const explicitDescription = text(item.description)
    const descriptions = [...new Set([suffix, explicitDescription, typeof raw === 'string' ? text(raw) : ''].filter(Boolean))]
    const imageUrl = photo(item.imageUrl)
    let issue: string | null = !object(raw) ? 'This saved entry uses an unsupported record format.'
      : duplicate ? 'This saved entry has a duplicate ID; its text and photo remain available.'
        : !rowId ? 'This saved entry has no reliable ID; its text and photo remain available.'
          : !rawPart ? 'This saved entry has no readable area name.' : null
    for (const key of ['type', 'description', 'size']) {
      if (item[key] != null && typeof item[key] !== 'string') issue ??= 'Some saved damage text is unreadable. Available details are retained.'
    }
    if (item.imageUrl != null && item.imageUrl !== '' && !imageUrl) {
      issue ??= 'This saved photo address is unavailable. The original record is retained.'
    }
    issue ??= coordinateIssue(item, identity)
    return {
      key: `damage-row-${index}`, id: rowId, number: index + 1,
      part: partLabel(rawPart, identity), rawPart,
      type: parsedType ? parsedType[1].toUpperCase() : originalType || 'Details not provided',
      description: descriptions.join('\n'), size: text(item.size),
      view: object(item.coords) ? text(item.coords.view) || null : null,
      imageUrl, raw, issue,
    }
  })
}

/** Read-only presentation: no mutation, body-to-v2 inference, grade calculation or data-source substitution. */
export function presentBuyerDamage(input: BuyerDamagePresentationInput): BuyerDamagePresentation {
  const snapshot = object(input.snapshot) ? input.snapshot : null
  const sourceIdentity = readIdentity(snapshot ?? { damageSchemaVersion: 0 })
  const bodyType = typeof snapshot?.bodyType === 'string' ? snapshot.bodyType : undefined
  const viewerProvenance: BuyerDamageViewerProvenance = {
    damageSchemaVersion: sourceIdentity.schemaVersion, damageModelId: sourceIdentity.modelId,
    ...(bodyType !== undefined ? { bodyType } : {}),
  }
  const recordField = input.source === 'purchase' ? 'damage' : 'damageRecords'
  const embeddedPresent = Boolean(snapshot && own(snapshot, recordField) && snapshot[recordField] !== undefined)
  const embedded = snapshot?.[recordField]
  const report = input.source === 'listing' ? input.report : undefined
  let recordSource: BuyerDamagePresentation['recordSource'] = embeddedPresent ? 'snapshot' : 'none'
  let rawRecordValue = embedded
  let reportRead: ReportRead | null = null
  if (report && (report.value != null || report.status === 'success')) {
    reportRead = readReport(report.value)
    const identityDiffers = reportRead.identity && (sourceIdentity.schemaVersion !== reportRead.identity.schemaVersion
      || sourceIdentity.modelId !== reportRead.identity.modelId)
    const unusableEmpty = Array.isArray(reportRead.value) && reportRead.value.length === 0
      && Boolean(reportRead.problem || sourceIdentity.problem || identityDiffers)
    // An invalid empty response cannot erase already supplied readable evidence.
    if ((!unusableEmpty && Array.isArray(reportRead.value)) || !Array.isArray(embedded)) {
      rawRecordValue = reportRead.value
      recordSource = reportRead.value === undefined ? 'none' : 'report'
    }
  }
  const isArray = Array.isArray(rawRecordValue)
  const rawRecords: readonly unknown[] = Array.isArray(rawRecordValue) ? rawRecordValue : []
  const records = readRows(rawRecords, sourceIdentity)
  let failure: Problem | null = snapshot ? sourceIdentity.problem
    : problem('unavailable', 'SNAPSHOT_UNAVAILABLE', 'The saved vehicle record is unavailable. Its damage identity cannot be verified.')
  if (!failure && reportRead?.problem) failure = reportRead.problem
  if (!failure && reportRead?.identity && (sourceIdentity.schemaVersion !== reportRead.identity.schemaVersion
    || sourceIdentity.modelId !== reportRead.identity.modelId)) {
    failure = problem('mismatch', 'PROVENANCE_MISMATCH', 'The damage report and saved vehicle reference do not match. Readable details and photos are retained without 3D placement.')
  }
  if (!failure && !isArray) {
    if (rawRecordValue !== undefined) {
      failure = problem('malformed', 'REPORT_MALFORMED', 'The saved damage records are malformed. This cannot be interpreted as a report of no damage.')
    } else if (report?.status === 'loading') {
      failure = problem('loading', 'REPORT_LOADING', 'Loading the seller’s damage report.')
    } else if (report?.status === 'error') {
      failure = problem('unavailable', 'REPORT_LOAD_FAILED', 'The damage report could not be loaded. Ask the seller or retry before relying on its condition.')
    } else {
      failure = problem('unavailable', 'REPORT_UNAVAILABLE', 'Damage details are unavailable. This does not mean that no damage was reported.')
    }
  }
  // Only a verified container/binding can reach the real marker helper.
  const projectionSafe = !failure && isArray
  const stale = Boolean(report && isArray && (report.stale || report.status !== 'success'))
  if (!failure && stale) {
    failure = report?.status === 'loading'
      ? problem('partial', 'REPORT_LOADING', 'Refreshing the damage report. Previously loaded details are shown; current completeness is not confirmed.')
      : report?.status === 'error'
        ? problem('partial', 'REPORT_LOAD_FAILED', 'The latest damage report could not be loaded. Previously loaded details are shown; current completeness is not confirmed.')
        : problem('partial', 'REPORT_STALE', 'Previously loaded damage details are shown. Refresh to confirm the current report.')
  }
  if (!failure && records.some(record => record.issue !== null)) {
    failure = problem('partial', 'PARTIAL_RECORDS', 'Some saved entries cannot be interpreted safely. Their readable details and photos remain available; the report is not confirmed complete.')
  }
  const legacyLeisure = sourceIdentity.schemaVersion === 1 && LEGACY_LEISURE.includes(bodyType?.trim().toUpperCase() ?? '')
  const malformedLegacyBody = sourceIdentity.schemaVersion === 1 && snapshot?.bodyType != null && typeof snapshot.bodyType !== 'string'
  const canRenderModel = projectionSafe && !legacyLeisure && !malformedLegacyBody
    && (sourceIdentity.schemaVersion === 1 || Boolean(sourceIdentity.modelId && getDamageModelById(sourceIdentity.modelId)))
  const markerRecords: PublicDamageRecord[] = records.map(record => {
    if (record.issue || !record.id || !object(record.raw)) return {}
    return { id: record.id, part: record.rawPart, type: typeof record.raw.type === 'string' ? record.raw.type : undefined,
      imageUrl: record.imageUrl, coords: record.raw.coords as PublicDamageRecord['coords'] }
  })
  const pins = canRenderModel ? buildBuyerDamagePins(markerRecords, viewerProvenance) : []
  const storedGrade = snapshot?.exteriorGrade
  const canGrade = !failure && typeof storedGrade === 'number' && Number.isInteger(storedGrade) && storedGrade >= 1 && storedGrade <= 5
  const snapshotSource = input.source === 'purchase' && (snapshot?.source === 'PURCHASE_SNAPSHOT' || snapshot?.source === 'CURRENT_LISTING')
    ? snapshot.source : null
  return {
    availability: failure?.availability ?? 'ready', reasonCode: failure?.reasonCode ?? null, reason: failure?.reason ?? null,
    records, rawRecords, rawRecordValue, rawReport: report?.value,
    pins, viewerProvenance, canRenderModel, canGrade,
    canSayNoDamage: !failure && isArray && records.length === 0,
    grade: canGrade ? storedGrade as 1 | 2 | 3 | 4 | 5 : null,
    photoUrls: [...new Set(records.flatMap(record => record.imageUrl ? [record.imageUrl] : []))],
    stale, recordSource, snapshotSource,
  }
}
