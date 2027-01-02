import type { DamagePoint, PublicDamageRecord } from './damageMarkers';
import type { DamageModelProvenance } from './damageModelContract';
import { DAMAGE_ZONES_3D, CUSTOM_ZONE_COORDS } from '../components/damage/damageZones';
import { additionalManualDamageAreas, findDamageModelPanel, getDamageModelById } from './damageModelRegistry';
import {
  assertSellerDamageBinding, getSellerDamageCreateFields, getSellerDamageRecordIssue,
  hydrateSellerDamageRecords, prepareSellerDamageSave, restoreSellerDamageDraft,
  serializeSellerDamageRecords,
  type SellerDamageBinding, type SellerDamageDraftState, type SellerDamageRecord,
  type SellerDamageType, type SellerDamageView,
} from './sellerDamageEvidence';

export interface DamageEntry {
  [key: string]: unknown;
  id: string; zone: string; type: SellerDamageType; description: string;
  referenceBodyType?: string; surfacePoint?: DamagePoint; imageUrl?: string; originalType?: string; size?: string;
  referenceModelId?: string | null; referenceSchemaVersion?: number | null;
  coords?: {
    x?: number; y?: number; view?: SellerDamageView;
    surfacePoint?: DamagePoint | null; referenceBodyType?: string | null;
    referenceModelId?: string | null; referenceSchemaVersion?: number | null;
    [key: string]: unknown;
  };
  /** Complete raw wire record and edit baseline, persisted with the native draft. */
  evidence?: NativeSellerDamageRecord;
  readOnlyReason?: string;
}

interface NativeSellerDamageRecord extends SellerDamageRecord {
  /** Retains the original local entry, including fields an older UI did not understand. */
  nativeOriginalEntry?: unknown;
}

/** Only the rich callback from a freshly validated v2 surface selection may
 * move an existing exact point to a different panel. */
export interface NativeDamageReferenceTap {
  zoneId: string;
  point: DamagePoint;
  view: SellerDamageView;
  referenceSchemaVersion: 2;
  referenceModelId: string;
}

export interface NativeDamageDraftState extends Omit<SellerDamageDraftState, 'records'> {
  records: DamageEntry[];
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function own(value: object, key: PropertyKey): boolean { return Object.prototype.hasOwnProperty.call(value, key); }
function clone<T>(value: T): T {
  if (Array.isArray(value)) return value.map(clone) as T;
  if (object(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clone(item)])) as T;
  return value;
}
function validSurfacePoint(value: unknown): value is DamagePoint {
  return object(value) && ['fx', 'fy', 'fz'].every(axis => typeof value[axis] === 'number'
    && Number.isFinite(value[axis]) && (value[axis] as number) >= 0 && (value[axis] as number) <= 1);
}

/** Legacy nearest-area suggestion is used only by the legacy callback. */
export function suggestDamageZone(point: DamagePoint) {
  const distance = (zone: NonNullable<(typeof DAMAGE_ZONES_3D)[number]['box']>) =>
    ((point.fx - zone.fx) * 2.2) ** 2 + ((point.fy - zone.fy) * 1.6) ** 2 + ((point.fz - zone.fz) * 5.2) ** 2;
  return DAMAGE_ZONES_3D.filter(zone => zone.box).sort((a, b) => distance(a.box!) - distance(b.box!))[0]?.label ?? 'Other exterior area';
}

export function nativeDamageZoneLabel(zone: string, modelId?: string | null): string {
  return (modelId ? findDamageModelPanel(modelId, zone)?.label : undefined)
    ?? additionalManualDamageAreas(modelId).find(area => area.id === zone || area.label === zone)?.label
    ?? DAMAGE_ZONES_3D.find(item => item.id === zone || item.label === zone)?.label ?? zone;
}

function canonicalZone(zone: string, modelId?: string | null): string {
  if (modelId) return getDamageModelById(modelId)?.panels.find(panel => panel.id === zone || panel.label === zone)?.id
    ?? additionalManualDamageAreas(modelId).find(area => area.id === zone || area.label === zone)?.id ?? zone;
  return DAMAGE_ZONES_3D.find(item => item.id === zone || item.label === zone)?.id
    ?? additionalManualDamageAreas(modelId).find(area => area.id === zone || area.label === zone)?.id ?? zone;
}

const NATIVE_ENTRY_FIELDS = new Set(['id', 'zone', 'type', 'description', 'referenceBodyType', 'surfacePoint',
  'imageUrl', 'originalType', 'size', 'referenceModelId', 'referenceSchemaVersion', 'coords', 'evidence', 'readOnlyReason']);
function nativeExtensions(entry: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(entry).filter(([key]) => !NATIVE_ENTRY_FIELDS.has(key))
    .map(([key, value]) => [key, clone(value)]));
}

/** Historical native wire encoding for local drafts predating raw snapshots. */
function legacyWire(entry: DamageEntry): Record<string, unknown> {
  const zone = DAMAGE_ZONES_3D.find(item => item.label === entry.zone || item.id === entry.zone);
  const coords = clone(entry.coords ?? zone?.coords ?? CUSTOM_ZONE_COORDS) as NonNullable<DamageEntry['coords']>;
  if (!entry.surfacePoint && validSurfacePoint(coords.surfacePoint)) delete coords.surfacePoint;
  return {
    ...nativeExtensions(entry),
    id: entry.id, part: zone?.id ?? entry.zone,
    type: entry.originalType ?? (entry.description.trim() ? `${entry.type} - ${entry.description.trim()}` : entry.type),
    size: entry.size ?? 'MODERATE',
    coords: { ...coords, ...(entry.surfacePoint ? { surfacePoint: clone(entry.surfacePoint) } : {}),
      ...(entry.referenceBodyType ? { referenceBodyType: entry.referenceBodyType } : {}),
      ...(entry.referenceModelId !== undefined ? { referenceModelId: entry.referenceModelId } : {}),
      ...(entry.referenceSchemaVersion !== undefined ? { referenceSchemaVersion: entry.referenceSchemaVersion } : {}) },
    imageUrl: entry.imageUrl ?? null,
  };
}

function retainReadOnlyMetadata(record: NativeSellerDamageRecord, entry: DamageEntry): NativeSellerDamageRecord {
  if (entry.readOnlyReason !== undefined && typeof entry.readOnlyReason !== 'string') {
    record.rawReadOnlyReason = clone(entry.readOnlyReason);
    record.readOnlyReason = 'This saved native entry contains unreadable editability metadata. Its original value has been retained.';
  } else if (entry.readOnlyReason) record.readOnlyReason = entry.readOnlyReason;
  return record;
}

export function nativeDamageEntryToEditor(entry: DamageEntry): NativeSellerDamageRecord {
  if (!object(entry)) throw new Error('This saved native damage entry is unreadable.');
  if (entry.evidence !== undefined && !object(entry.evidence)) {
    const retained: NativeSellerDamageRecord = hydrateSellerDamageRecords([entry])[0];
    retained.nativeOriginalEntry = clone(entry);
    retained.readOnlyReason = 'This saved native entry has an unreadable original record. Its full data has been retained.';
    return retained;
  }
  if (!entry.evidence) {
    const record: NativeSellerDamageRecord = hydrateSellerDamageRecords([legacyWire(entry)], entry.referenceBodyType ?? '')[0];
    record.nativeOriginalEntry = clone(entry);
    if (entry.originalType === undefined && typeof entry.description === 'string') record.description = entry.description;
    return retainReadOnlyMetadata(record, entry);
  }
  const before = entry.evidence;
  const unchangedZone = entry.zone === before.zone || entry.zone === nativeDamageZoneLabel(before.zone, before.referenceModelId);
  const record: NativeSellerDamageRecord = {
    ...clone(before), id: entry.id,
    zone: unchangedZone ? before.zone : canonicalZone(entry.zone, entry.referenceModelId),
    type: entry.type, description: entry.description,
    bodyType: entry.referenceBodyType ?? before.bodyType,
  };
  if (entry.imageUrl === undefined) delete record.photoUrl; else record.photoUrl = entry.imageUrl;
  if (entry.surfacePoint === undefined) delete record.surfacePoint; else record.surfacePoint = clone(entry.surfacePoint);
  if (entry.size !== undefined) record.size = entry.size;
  for (const key of ['referenceSchemaVersion', 'referenceModelId'] as const) {
    if (own(entry, key)) {
      if (entry[key] === undefined) delete record[key];
      else Object.assign(record, { [key]: entry[key] });
    }
  }
  if (entry.coords && object(entry.coords)) {
    for (const key of ['x', 'y', 'view'] as const) {
      if (own(entry.coords, key)) Object.assign(record, { [key]: entry.coords[key] });
    }
  }
  return retainReadOnlyMetadata(record, entry);
}

function fromEditor(record: NativeSellerDamageRecord): DamageEntry {
  const source = object(record.sourceRecord) ? record.sourceRecord : {};
  const sourceCoords = object(source.coords) ? clone(source.coords) : {};
  const coords: NonNullable<DamageEntry['coords']> = { ...sourceCoords, x: record.x, y: record.y, view: record.view };
  if (record.surfacePoint) coords.surfacePoint = { ...(object(sourceCoords.surfacePoint) ? sourceCoords.surfacePoint : {}), ...record.surfacePoint };
  else if (validSurfacePoint(coords.surfacePoint)) delete coords.surfacePoint;
  const entry: DamageEntry = {
    ...(object(record.nativeOriginalEntry) ? nativeExtensions(record.nativeOriginalEntry) : {}),
    id: record.id, zone: record.referenceSchemaVersion === 2 ? record.zone : nativeDamageZoneLabel(record.zone),
    type: record.type ?? 'OTHER', description: record.description, referenceBodyType: record.bodyType,
    size: record.size, coords, evidence: clone(record),
    ...(record.photoUrl !== undefined ? { imageUrl: record.photoUrl } : {}),
    ...(record.surfacePoint ? { surfacePoint: clone(record.surfacePoint) } : {}),
    ...(own(record, 'referenceModelId') ? { referenceModelId: record.referenceModelId } : {}),
    ...(own(record, 'referenceSchemaVersion') ? { referenceSchemaVersion: record.referenceSchemaVersion } : {}),
    ...(typeof source.type === 'string' ? { originalType: source.type } : {}),
  };
  const issue = getSellerDamageRecordIssue(record);
  if (issue) entry.readOnlyReason = issue;
  return entry;
}

export function damageRecordToEntry(raw: unknown, fallbackBodyType?: unknown): DamageEntry {
  return fromEditor(hydrateSellerDamageRecords([raw], typeof fallbackBodyType === 'string' ? fallbackBodyType : '')[0]);
}

/** Display/compatibility adapter. All writes must use prepareNativeDamageSave. */
export function damageEntryToRecord(entry: DamageEntry): PublicDamageRecord {
  if (!entry.evidence) return legacyWire(entry) as PublicDamageRecord;
  const record = nativeDamageEntryToEditor(entry);
  if (!getSellerDamageRecordIssue(record)) return serializeSellerDamageRecords([record])[0] as PublicDamageRecord;
  const original = clone(record.sourceRecord);
  if (object(original)) {
    if (entry.surfacePoint === undefined && object(original.coords) && validSurfacePoint(original.coords.surfacePoint)) {
      delete original.coords.surfacePoint;
    }
    return original as PublicDamageRecord;
  }
  return { id: entry.id, part: entry.zone, type: entry.description || entry.type, imageUrl: entry.imageUrl };
}

export function getNativeDamageEntryIssue(entry: DamageEntry): string | null {
  try { return getSellerDamageRecordIssue(nativeDamageEntryToEditor(entry)); }
  catch { return 'This saved damage entry is unreadable. Its original data has been retained.'; }
}

export function restoreNativeDamageDraft(raw: unknown): NativeDamageDraftState {
  const value = object(raw) ? { ...raw } : {};
  // Zustand defaults can own an undefined optional field; JSON cannot. Keep
  // explicit null/malformed persisted metadata visible to the shared guard.
  if (value.damageRawProvenance === undefined) delete value.damageRawProvenance;
  const originalRecords = own(value, 'damageRecords') ? value.damageRecords : value.records;
  const converted = Array.isArray(originalRecords) ? originalRecords.map(item => {
    if (!object(item) || typeof item.zone !== 'string') return item;
    if (!own(item, 'evidence') && (own(item, 'sourceRecord') || own(item, 'originalEditorSnapshot'))) return item;
    try { return nativeDamageEntryToEditor(item as unknown as DamageEntry); }
    catch {
      const retained = hydrateSellerDamageRecords([item], typeof value.bodyType === 'string' ? value.bodyType : '')[0];
      retained.readOnlyReason = 'This saved native draft entry is unreadable. Its original data has been retained.';
      return retained;
    }
  }) : originalRecords;
  const restored = restoreSellerDamageDraft(object(raw)
    ? { ...value, ...(originalRecords !== undefined ? { damageRecords: converted } : {}) } : raw);
  return { ...restored, records: restored.records.map(fromEditor) };
}

export function nativeDamageDraftFields(state: NativeDamageDraftState) {
  return {
    damageSchemaVersion: Number.isInteger(state.damageSchemaVersion) ? state.damageSchemaVersion : 0,
    damageModelId: state.damageModelId, damageRecords: clone(state.records),
    damageRawProvenance: clone(state.rawProvenance), damageReadOnlyReason: state.readOnlyReason,
    damageRawRecords: clone(state.rawDamageRecords),
  };
}

export function assertNativeDamageBinding(source: SellerDamageBinding, target: SellerDamageBinding,
  records: readonly DamageEntry[] = []) {
  return assertSellerDamageBinding(source, target, records.map(nativeDamageEntryToEditor));
}

export function prepareNativeDamageSave(records: readonly DamageEntry[], source: SellerDamageBinding, target: SellerDamageBinding) {
  return prepareSellerDamageSave({ records: records.map(nativeDamageEntryToEditor), sourceBinding: source, targetBinding: target });
}

export function getNativeDamageCreateFields(state: NativeDamageDraftState, classification: { vehicleType: unknown; bodyType?: unknown }) {
  const editorState = { ...state, records: state.records.map(nativeDamageEntryToEditor) };
  return getSellerDamageCreateFields(editorState, classification);
}

export function editNativeDamageEntry(previous: DamageEntry | null, values: {
  id: string; zone: string; type: SellerDamageType; description: string;
  surfacePoint?: DamagePoint; imageUrl?: string; view?: SellerDamageView;
  freshReferenceTap?: NativeDamageReferenceTap;
}, binding: DamageModelProvenance & { bodyType?: string }): DamageEntry {
  const before = previous ? nativeDamageEntryToEditor(previous) : null;
  const modelId = binding.damageSchemaVersion === 2 ? binding.damageModelId : null;
  const unchangedZone = before && (values.zone === before.zone || values.zone === nativeDamageZoneLabel(before.zone, modelId));
  const zone = unchangedZone ? before.zone : canonicalZone(values.zone, modelId);
  const panel = modelId ? findDamageModelPanel(modelId, zone) : null;
  const manual = additionalManualDamageAreas(modelId).find(area => area.id === zone);
  const legacy = DAMAGE_ZONES_3D.find(item => item.id === zone);
  const reference = panel ? { x: 50, y: 50, view: panel.view }
    : binding.damageSchemaVersion === 2 ? { x: 50, y: 50, view: manual?.view ?? values.view ?? 'TOP' as SellerDamageView }
      : legacy?.coords ?? CUSTOM_ZONE_COORDS;
  const tap = values.freshReferenceTap;
  if (tap !== undefined && (!object(tap) || binding.damageSchemaVersion !== 2 || !modelId || !panel
    || tap.referenceSchemaVersion !== 2 || tap.referenceModelId !== modelId || tap.zoneId !== panel.id
    || tap.view !== panel.view || !validSurfacePoint(tap.point)
    || (values.surfacePoint !== undefined && (!validSurfacePoint(values.surfacePoint)
      || ['fx', 'fy', 'fz'].some(axis => values.surfacePoint![axis as keyof DamagePoint] !== tap.point[axis as keyof DamagePoint]))))) {
    throw new Error('This surface selection does not match the saved vehicle model and area. Select the area again.');
  }
  const record: NativeSellerDamageRecord = before ? { ...clone(before) } : {
    id: values.id, zone, description: '', type: values.type, bodyType: binding.bodyType ?? '',
    ...reference, size: 'MODERATE',
    ...(binding.damageSchemaVersion === 2 ? { referenceSchemaVersion: 2, referenceModelId: modelId } : {}),
  };
  record.zone = zone; record.type = values.type;
  record.description = before ? values.description : values.description.trim();
  if (values.imageUrl !== undefined) record.photoUrl = values.imageUrl; else delete record.photoUrl;
  if (tap) {
    Object.assign(record, reference);
    record.surfacePoint = clone(tap.point);
  } else if (!before || unchangedZone) {
    if (values.surfacePoint) record.surfacePoint = clone(values.surfacePoint); else delete record.surfacePoint;
  } else {
    Object.assign(record, reference);
    delete record.surfacePoint; // A panel change cannot move the old exact point.
  }
  assertSellerDamageBinding(binding, binding, [record]);
  return fromEditor(record);
}
