"use client"

import * as React from "react"
import { buttonVariants } from "@/components/ui/buttonVariants"
import dynamic from "next/dynamic"
import { Camera, X, Plus, AlertTriangle, CheckCircle2, Trash2, Pencil, ChevronDown, ChevronUp, Images } from "lucide-react"
import Image from "next/image"
import { ALL_ZONES } from "./ThreeDVehicleViewer"
import { uploadImage } from "@/lib/supabase"
import { prepareImageForUpload } from "@/lib/vehiclePhotoCompression"
import type { ThreeDVehicleViewerProps, SurfacePoint, VehicleSurfaceTap } from "./ThreeDVehicleViewer"
import { ThreeDErrorBoundary } from "./ThreeDErrorBoundary"
import { computeExteriorGradeFromDefectCount } from "@/lib/exteriorGrade"
import { buildBuyerDamagePins } from "@/lib/damageMarkers"
import { damageSchemaKind, type DamageModelProvenance } from "@/lib/damageModelContract"
import { additionalManualDamageAreas, findDamageModelPanel, getDamageModelDefinition, isExactPointForDamageModel,
  type DamagePanelView } from "@/lib/damageModelRegistry"
import { getSellerDamageRecordIssue, type SellerDamageRecord } from "@/lib/sellerDamageEvidence"

// Dynamic import — Three.js must not run on the server
const ThreeDVehicleViewer = dynamic<ThreeDVehicleViewerProps>(
  () => import("./ThreeDVehicleViewer").then(m => m.ThreeDVehicleViewer),
  {
    ssr: false,
    loading: () => (
      <div className="w-full rounded-2xl border border-white/8 bg-slate-950/80 flex items-center justify-center" style={{ height: 380 }}>
        <p className="text-[var(--text-muted)] text-sm">Loading 3D model…</p>
      </div>
    ),
  }
)

// ─── Types ────────────────────────────────────────────────────────────────────

export type BodyType = "SEDAN" | "SUV" | "HATCHBACK"

export type DamageRecord = SellerDamageRecord

export interface VehicleDamageMapperProps extends DamageModelProvenance {
  bodyType?: string
  readOnly?: boolean
  onComplete: (records: DamageRecord[]) => void
  onPendingChange?: (hasUncommittedDamage: boolean) => void
  existingRecords?: DamageRecord[]
}

// ─── Body type selector options ───────────────────────────────────────────────

const BODY_TYPES = ["SEDAN", "HATCHBACK", "SUV"] as const
const BODY_TYPE_LABELS: Record<string, string> = {
  SEDAN: "Sedan",
  HATCHBACK: "Hatchback",
  SUV: "SUV / 4x4",
}

const EMPTY_RECORDS: DamageRecord[] = []
const MAX_DAMAGE_RECORDS = 100
const VIEW_LABELS: Record<DamagePanelView, string> = { FRONT: 'Front', SIDE: 'Sides and running gear', REAR: 'Rear', TOP: 'Top and roof', INTERIOR: 'Interior' }
interface MapperArea { id: string; label: string; view: DamagePanelView; position: readonly [number, number, number]; point?: SurfacePoint }
const MANUAL_ONLY_AREAS: MapperArea[] = [
  { id: 'front-area', label: 'Front area', view: 'FRONT', position: [0, 0, 0] },
  { id: 'side-area', label: 'Side area', view: 'SIDE', position: [0, 0, 0] },
  { id: 'rear-area', label: 'Rear area', view: 'REAR', position: [0, 0, 0] },
  { id: 'top-area', label: 'Top / roof area', view: 'TOP', position: [0, 0, 0] },
  { id: 'interior-area', label: 'Interior area', view: 'INTERIOR', position: [0, 0, 0] },
]

/** Unsupported evidence remains in the report; editing must never rebind it. */
export function damageMapperRecordIssue(record: DamageRecord, context: DamageModelProvenance): string | null {
  const rawIssue = getSellerDamageRecordIssue(record)
  if (rawIssue) return rawIssue
  const kind = damageSchemaKind(context.damageSchemaVersion)
  if (kind === 'unsupported') return 'This saved damage format is not supported by this editor.'
  if (kind === 'legacy') {
    return (record.referenceSchemaVersion != null && record.referenceSchemaVersion !== 1) || record.referenceModelId != null
      ? 'This entry belongs to a different saved vehicle reference.' : null
  }
  const model = getDamageModelDefinition(context)
  if (!model && context.damageModelId !== null) return 'This saved vehicle reference is not available in this editor.'
  if ((record.referenceSchemaVersion !== undefined && record.referenceSchemaVersion !== 2)
    || (record.referenceModelId !== undefined && record.referenceModelId !== (model?.id ?? null))) {
    return 'This entry belongs to a different saved vehicle reference.'
  }
  if (record.surfacePoint != null && (!model || !isExactPointForDamageModel(context, {
    surfacePoint: record.surfacePoint, referenceModelId: record.referenceModelId, referenceSchemaVersion: record.referenceSchemaVersion,
  }) || !findDamageModelPanel(model.id, record.zone))) {
    return 'This saved surface point cannot be matched safely to the current reference.'
  }
  return null
}

// ─── Main component ───────────────────────────────────────────────────────────

export function VehicleDamageMapper({ bodyType: initialBodyType, damageSchemaVersion, damageModelId, readOnly = false,
  onComplete, onPendingChange, existingRecords = EMPTY_RECORDS }: VehicleDamageMapperProps) {
  // Internally we only need one of the 3 model categories for body type selection
  function resolveBodyType(bt: string | undefined): string {
    if (!bt) return "SEDAN"
    if (["SUV", "CROSSOVER", "PICKUP_TRUCK", "MINIVAN", "MPV", "VAN"].includes(bt)) return "SUV"
    if (["HATCHBACK", "ESTATE", "STATION_WAGON"].includes(bt)) return "HATCHBACK"
    return "SEDAN"
  }

  const [bodyType, setBodyType] = React.useState<string>(() => resolveBodyType(initialBodyType))
  const [records, setRecords] = React.useState<DamageRecord[]>(existingRecords)
  const provenance = { damageSchemaVersion, damageModelId }
  const schemaKind = damageSchemaKind(damageSchemaVersion)
  const referenceModel = getDamageModelDefinition(provenance)
  const manualOnly = schemaKind === 'v2' && damageModelId === null
  const canEdit = !readOnly && (schemaKind === 'legacy' || Boolean(referenceModel) || manualOnly)
  const areas: MapperArea[] = schemaKind === 'legacy'
    ? ALL_ZONES.map(area => ({ ...area, view: 'TOP' as const }))
    : referenceModel ? [
      ...referenceModel.panels.map(panel => ({ id: panel.id, label: panel.label, view: panel.view,
        point: panel.point, position: [panel.point.fx, panel.point.fy, panel.point.fz] as const })),
      ...additionalManualDamageAreas(referenceModel.id).filter(area => area.id !== 'other-area')
        .map(area => ({ ...area, position: [0, 0, 0] as const })),
    ] : manualOnly ? MANUAL_ONLY_AREAS : []
  React.useEffect(() => { setBodyType(resolveBodyType(initialBodyType)) }, [initialBodyType])

  // Sync existing records when the parent loads them asynchronously (edit mode)
  React.useEffect(() => {
    setRecords(existingRecords)
  }, [existingRecords])

  // Zone being configured (clicked in viewer or legend)
  const [pendingZoneId, setPendingZoneId] = React.useState<string | null>(null)
  const [pendingDesc, setPendingDesc] = React.useState("")
  const [pendingPhoto, setPendingPhoto] = React.useState<string | undefined>()
  const [pendingSurfacePoint, setPendingSurfacePoint] = React.useState<SurfacePoint | null>(null)
  const [pendingView, setPendingView] = React.useState<DamagePanelView>('SIDE')
  const [editingDamageId, setEditingDamageId] = React.useState<string | null>(null)
  const [pendingType, setPendingType] = React.useState<NonNullable<DamageRecord["type"]>>("SCRATCH")
  const [uploading, setUploading] = React.useState(false)
  const [uploadError, setUploadError] = React.useState<string | null>(null)
  const [editorNotice, setEditorNotice] = React.useState<string | null>(null)
  const [manualOpen, setManualOpen] = React.useState(false)
  const uploadInFlightRef = React.useRef(false)
  const fileInputRef = React.useRef<HTMLInputElement>(null)
  const cameraInputRef = React.useRef<HTMLInputElement>(null)
  const fieldId = React.useId()

  const [customZoneInput, setCustomZoneInput] = React.useState('')
  const [pendingCustomLabel, setPendingCustomLabel] = React.useState('')

  // Keep wizard navigation blocked while a damage edit is unfinished or a photo
  // upload is still in progress. Leaving Step 2 cannot discard this entry.
  React.useEffect(() => {
    onPendingChange?.(Boolean(pendingZoneId) || uploading)
  }, [pendingZoneId, uploading, onPendingChange])

  const markedZones = records.map(r => r.zone)
  const pendingZone =
    pendingZoneId === '__custom__'
      ? { id: '__custom__', label: pendingCustomLabel, position: [0, 0, 0] as [number, number, number] }
      : areas.find(z => z.id === pendingZoneId) ?? null

  function blockUnfinishedEditor(): boolean {
    if (uploadInFlightRef.current) return true
    if (!pendingZoneId) return false
    setEditorNotice("Save or cancel the current damage entry before choosing another location. Your details have been kept.")
    return true
  }

  function blockAdditionalRecord(): boolean {
    if (records.length < MAX_DAMAGE_RECORDS) return false
    setEditorNotice("This report has reached the 100-entry limit. Edit or remove an existing entry before adding another.")
    return true
  }

  function handleZoneClick(zoneId: string) {
    if (!canEdit || !areas.some(area => area.id === zoneId) || blockUnfinishedEditor()) return false
    if (blockAdditionalRecord()) return false
    setEditorNotice(null)
    setEditingDamageId(null)
    setPendingZoneId(zoneId)
    setPendingDesc("")
    setPendingPhoto(undefined)
    setPendingSurfacePoint(null)
    setPendingView(areas.find(area => area.id === zoneId)?.view ?? 'SIDE')
    setPendingCustomLabel('')
    setPendingType("SCRATCH")
    setUploadError(null)
    return true
  }

  function handleSurfaceTap(tap: VehicleSurfaceTap) {
    if (!canEdit) return
    if (schemaKind === 'v2' && (!referenceModel || !isExactPointForDamageModel(provenance, {
      surfacePoint: tap.point, referenceSchemaVersion: tap.referenceSchemaVersion, referenceModelId: tap.referenceModelId,
    }) || !findDamageModelPanel(referenceModel.id, tap.zoneId))) return
    if (!handleZoneClick(tap.zoneId)) return
    setPendingSurfacePoint(tap.point)
    if (schemaKind === 'v2') setPendingView(findDamageModelPanel(damageModelId, tap.zoneId)!.view)
    else if (tap.view) setPendingView(tap.view)
    setManualOpen(false)
  }

  function editRecord(id: string) {
    if (!canEdit || blockUnfinishedEditor()) return
    setEditorNotice(null)
    const record = records.find(item => item.id === id)
    if (!record || damageMapperRecordIssue(record, provenance)) return
    setEditingDamageId(id)
    setPendingZoneId(areas.some(zone => zone.id === record.zone) ? record.zone : "__custom__")
    if (!areas.some(zone => zone.id === record.zone)) setPendingCustomLabel(record.zone)
    setPendingDesc(record.description)
    setPendingPhoto(record.photoUrl)
    setPendingSurfacePoint(record.surfacePoint ?? null)
    setPendingView(record.view)
    setPendingType(record.type ?? "OTHER")
    setUploadError(null)
    setManualOpen(false)
  }

  function chooseCorrectedZone(zoneId: string) {
    if (!canEdit || uploadInFlightRef.current || !areas.some(area => area.id === zoneId)) return
    if (!pendingZoneId) { handleZoneClick(zoneId); setManualOpen(false); return }
    // Legacy corrections retain their historical behavior. A schema-2 point is
    // attached to its semantic mesh: choosing another panel becomes manual.
    if (schemaKind === 'v2' && zoneId !== pendingZoneId) setPendingSurfacePoint(null)
    setPendingZoneId(zoneId)
    setPendingView(areas.find(area => area.id === zoneId)?.view ?? 'SIDE')
    setManualOpen(false)
  }

  function resetEditor() {
    if (uploadInFlightRef.current) return
    setEditorNotice(null)
    setPendingZoneId(null)
    setPendingDesc("")
    setPendingPhoto(undefined)
    setPendingSurfacePoint(null)
    setPendingView('SIDE')
    setPendingType("SCRATCH")
    setEditingDamageId(null)
    setPendingCustomLabel("")
    setUploadError(null)
  }

  function handleCustomZone() {
    const label = customZoneInput.trim()
    if (!canEdit || !label || uploadInFlightRef.current) return
    // Manual area correction keeps the open editor fields and photo intact.
    // An arbitrary custom area cannot imply a precise physical 3D hit.
    if (pendingZoneId) {
      setPendingCustomLabel(label)
      setPendingZoneId('__custom__')
      setPendingSurfacePoint(null)
      setEditorNotice(null)
      setManualOpen(false)
      return
    }
    if (blockAdditionalRecord()) return
    setPendingCustomLabel(label)
    setPendingZoneId('__custom__')
    setPendingDesc("")
    setPendingPhoto(undefined)
    setPendingSurfacePoint(null)
    setPendingView('SIDE')
    setEditingDamageId(null)
    setPendingType("SCRATCH")
    setManualOpen(false)
  }

  async function handlePhotoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!canEdit || !pendingZoneId || !file || uploadInFlightRef.current) return
    uploadInFlightRef.current = true
    setUploading(true)
    setUploadError(null)
    try {
      const isSupportedImage = file.type.startsWith("image/") || /\.(heic|heif)$/i.test(file.name)
      if (!isSupportedImage || file.size > 15 * 1024 * 1024) {
        throw new Error("Choose a supported image no larger than 15 MB.")
      }
      const preparedFile = await prepareImageForUpload(file)
      const url = await uploadImage(preparedFile, "listings", "damage")
      if (!url.startsWith("https://")) throw new Error("Photo storage did not return a permanent URL.")
      setPendingPhoto(url)
    } catch (error) {
      // Never silently commit a base64/data URL as permanent seller evidence.
      // Seller may select the same image again to retry.
      setUploadError(error instanceof Error ? error.message : "Photo upload failed. Try again.")
    } finally {
      uploadInFlightRef.current = false
      setUploading(false)
      e.target.value = ""
    }
  }

  function addRecord() {
    if (!canEdit || !pendingZoneId || uploading || uploadError) return
    const zone = areas.find(item => item.id === pendingZoneId)
    if (pendingZoneId === "__custom__" && !pendingCustomLabel.trim()) return
    if (pendingZoneId !== "__custom__" && !zone) return
    const edited = records.find(item => item.id === editingDamageId)
    if (edited && damageMapperRecordIssue(edited, provenance)) return
    if (!edited && blockAdditionalRecord()) return
    const zoneId = pendingZoneId === "__custom__"
      ? edited && pendingCustomLabel === edited.zone ? edited.zone : pendingCustomLabel.trim()
      : pendingZoneId
    const samePoint = edited?.surfacePoint == null && pendingSurfacePoint == null
      || Boolean(edited?.surfacePoint && pendingSurfacePoint && (['fx', 'fy', 'fz'] as const)
        .every(axis => edited.surfacePoint![axis] === pendingSurfacePoint[axis]))
    const locationChanged = !edited || edited.zone !== zoneId || !samePoint
      || (schemaKind === 'v2' && edited.view !== pendingView)
    const rec: DamageRecord = {
      ...edited,
      id: edited?.id ?? crypto.randomUUID(),
      zone: zoneId,
      description: edited && pendingDesc === edited.description ? edited.description : pendingDesc.trim(),
      photoUrl: pendingPhoto,
      type: pendingType,
      surfacePoint: pendingSurfacePoint ?? undefined,
      bodyType: edited && (!locationChanged || edited.surfacePoint) ? edited.bodyType : schemaKind === 'legacy' ? bodyType : initialBodyType ?? '',
      view: schemaKind === 'v2' ? pendingView : edited?.view ?? "TOP",
      x: edited && !locationChanged ? edited.x : schemaKind === 'v2' ? pendingSurfacePoint?.fx ?? zone?.point?.fx ?? 0 : edited?.x ?? zone?.position[0] ?? 0,
      y: edited && !locationChanged ? edited.y : schemaKind === 'v2' ? pendingSurfacePoint?.fy ?? zone?.point?.fy ?? 0 : edited?.y ?? zone?.position[1] ?? 0,
      ...(schemaKind === 'v2' && locationChanged ? { referenceSchemaVersion: 2, referenceModelId: damageModelId } : {}),
    }
    const updated = edited ? records.map(item => item.id === edited.id ? rec : item) : [...records, rec]
    setRecords(updated)
    onComplete(updated)
    resetEditor()
  }

  function removeRecord(id: string) {
    const record = records.find(item => item.id === id)
    if (!canEdit || !record || damageMapperRecordIssue(record, provenance) || blockUnfinishedEditor()) return
    const updated = records.filter(r => r.id !== id)
    setRecords(updated)
    onComplete(updated)
  }

  function zoneLabel(zoneId: string) {
    return areas.find(z => z.id === zoneId)?.label ?? zoneId
  }

  const pins = buildBuyerDamagePins(records.map(item => damageMapperRecordIssue(item, provenance) ? { id: item.id } : ({ id: item.id, part: item.zone, type: item.type, imageUrl: item.photoUrl,
    coords: { surfacePoint: item.surfacePoint, referenceBodyType: item.bodyType,
      referenceSchemaVersion: item.referenceSchemaVersion, referenceModelId: item.referenceModelId } })),
  { ...provenance, bodyType })
  const photoCount = records.filter(item => Boolean(item.photoUrl)).length
  const reportAvailable = canEdit && records.every(record => !damageMapperRecordIssue(record, provenance))
  const grade = computeExteriorGradeFromDefectCount(records.length)
  const GRADE_META: Record<number, { label: string; desc: string; color: string; bg: string }> = {
    1: { label: 'Excellent', desc: 'Negligible or no cosmetic damage', color: 'text-emerald-400', bg: 'bg-emerald-500/10 border-emerald-500/20' },
    2: { label: 'Great', desc: 'Minor cosmetic damage only', color: 'text-green-400', bg: 'bg-green-500/10 border-green-500/20' },
    3: { label: 'Good', desc: 'Noticeable but moderate damage', color: 'text-yellow-400', bg: 'bg-yellow-500/10 border-yellow-500/20' },
    4: { label: 'Average', desc: 'Multiple moderate damage areas', color: 'text-orange-400', bg: 'bg-orange-500/10 border-orange-500/20' },
    5: { label: 'Below Average', desc: 'Extensive wear and major damage', color: 'text-red-400', bg: 'bg-red-500/10 border-red-500/20' },
  }
  const gm = GRADE_META[grade]

  return (
    <div className="space-y-5">
      {/* Grade badge */}
      {reportAvailable ? <div className={`flex items-center justify-between p-3 rounded-xl border ${gm.bg}`}>
        <div className="flex items-center gap-2">
          <span className={`text-2xl font-black ${gm.color}`}>{grade}</span>
          <div>
            <p className={`text-sm font-bold ${gm.color}`}>{gm.label}</p>
            <p className="text-[11px] text-[var(--text-muted)]">{gm.desc}</p>
          </div>
        </div>
        <span className="text-[10px] font-bold text-[var(--text-muted)] uppercase tracking-wide">{records.length} damages · {pins.length} 3D pins · {photoCount} photos</span>
      </div> : <div role="status" className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] p-3">
        <p className="text-sm font-semibold">Condition grade unavailable</p>
        <p className="mt-1 text-xs text-[var(--text-secondary)]">The saved report is unavailable or cannot be verified here. Any known entries remain listed below.</p>
      </div>}

      {/* Instruction banner */}
      <div className="p-4 rounded-xl bg-blue-50 dark:bg-blue-500/10 border border-blue-200 dark:border-blue-500/20">
        <p className="text-xs font-bold text-blue-800 dark:text-blue-300 mb-0.5">{canEdit ? 'How to mark damage' : 'Saved damage — read-only'}</p>
        <p className="text-xs text-slate-700 dark:text-[var(--text-muted)]">
          {!canEdit ? 'This saved report cannot be changed safely in this editor. Its entries and photos are retained below.'
            : manualOnly ? 'Choose a named area below, add a photo or description, and save each damage entry. This vehicle has no matching 3D reference.'
            : 'Rotate the vehicle reference, then tap a visible surface. Check the selected panel, take or choose a photo, and select the damage type. Save each entry before adding another. You can also choose an area manually.'}
        </p>
      </div>
      {editorNotice && !pendingZone && <p role="alert" className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs">{editorNotice}</p>}

      {/* Body type override (in case wizard didn't pass one) */}
      {schemaKind === 'legacy' && <div className="space-y-2">
        <p className="text-[10px] font-bold uppercase tracking-widest text-[var(--text-muted)]">Vehicle Type</p>
        <div className="flex gap-2">
          {BODY_TYPES.map(bt => (
            <button
              key={bt}
              type="button"
              disabled={!canEdit}
              onClick={() => { if (!blockUnfinishedEditor()) setBodyType(bt) }}
              aria-pressed={bodyType === bt}
              className={`min-h-11 flex-1 py-2 rounded-xl border text-xs font-bold transition-all disabled:opacity-50 ${
                bodyType === bt
                  ? "border-primary bg-primary/10 text-primary"
                  : "border-[var(--border-default)] bg-[var(--bg-input)] text-[var(--text-muted)] hover:border-primary/30"
              }`}
            >
              {BODY_TYPE_LABELS[bt]}
            </button>
          ))}
        </div>
      </div>}
      {referenceModel && <p className="text-xs text-[var(--text-secondary)]">Saved vehicle reference: <strong>{referenceModel.label}</strong>. The shape is illustrative; check each area against your vehicle.</p>}

      {/* 3D Viewer — wrapped in an error boundary because WebGL isn't
          guaranteed on every device (in-app browsers, low-power mode,
          older phones). Without this, a WebGL init failure here would
          crash the entire listing page. */}
      <ThreeDErrorBoundary
        fallback={
          <div
            className="w-full rounded-2xl border border-white/8 bg-slate-950/80 flex flex-col items-center justify-center gap-2 text-center px-6"
            style={{ height: 400 }}
          >
            <AlertTriangle className="text-amber-400" size={22} />
            <p className="text-sm font-bold">3D preview isn&apos;t available on this device</p>
            <p className="text-xs text-[var(--text-muted)] max-w-xs">No problem — just pick the damaged area from the list below to mark it.</p>
          </div>
        }
      >
        <ThreeDVehicleViewer
          bodyType={schemaKind === 'legacy' ? bodyType : initialBodyType}
          damageSchemaVersion={damageSchemaVersion}
          damageModelId={damageModelId}
          selectedZone={pendingZoneId}
          markedZones={markedZones}
          onZoneClick={handleZoneClick}
          onSurfaceTap={canEdit && !manualOnly ? handleSurfaceTap : undefined}
          damagePins={pins}
          onDamagePinPress={canEdit ? editRecord : undefined}
          selectedDamageId={editingDamageId}
        />
      </ThreeDErrorBoundary>

      {/* Pending zone panel */}
      {pendingZone && canEdit && (
        <div className="rounded-2xl border border-primary/30 bg-primary/5 p-5 space-y-4 animate-in fade-in slide-in-from-bottom-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <AlertTriangle size={15} className="text-primary" />
              <p className="font-bold text-[var(--text-primary)] text-sm">
                {editingDamageId ? "Editing damage:" : "Selected panel:"} <span className="text-primary">{pendingZone.label}</span>
              </p>
            </div>
            <button type="button" onClick={resetEditor} disabled={uploading} aria-label="Cancel damage entry" className="flex min-h-11 min-w-11 items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-primary dark:hover:text-white">
              <X size={15} />
            </button>
          </div>

          {editorNotice && <p role="alert" className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300">{editorNotice}</p>}
          <div className="space-y-1.5">
            <p className="text-xs text-[var(--text-muted)]">
              {pendingSurfacePoint ? schemaKind === 'v2' ? "Saved point on the selected reference panel. Check the area against your vehicle." : "Suggested from a generic 3D model. Check that this panel matches your vehicle." : "Manually selected area. Any 3D pin is an approximate panel location."}
            </p>
            <button type="button" onClick={() => setManualOpen(true)} disabled={uploading}
              className="min-h-11 rounded-lg border border-[var(--border-default)] px-3 py-2 text-xs text-primary">
              <Pencil size={13} className="inline mr-1" /> Change panel
            </button>
          </div>
          {schemaKind === 'v2' && pendingZoneId === '__custom__' && <div className="space-y-1.5">
            <label htmlFor={`${fieldId}-view`} className="text-xs font-semibold">Area view</label>
            <select id={`${fieldId}-view`} value={pendingView} onChange={event => setPendingView(event.target.value as DamagePanelView)} disabled={uploading}
              className="min-h-11 w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-3 text-sm">
              {(Object.keys(VIEW_LABELS) as DamagePanelView[]).map(view => <option key={view} value={view}>{VIEW_LABELS[view]}</option>)}
            </select>
          </div>}
          <div className="space-y-1.5">
            <p className="text-[10px] font-bold uppercase tracking-widest text-[var(--text-muted)]">Damage type</p>
            <div className="flex flex-wrap gap-2">
              {(["SCRATCH", "SCUFF", "DENT", "CRACK", "OTHER"] as const).map(type => (
                <button type="button" key={type} onClick={() => setPendingType(type)}
                  disabled={uploading} aria-pressed={pendingType === type}
                  className={`min-h-11 rounded-full border px-3 py-2 text-xs font-semibold ${pendingType === type
                    ? "border-primary bg-primary/15 text-primary"
                    : "border-[var(--border-default)] text-[var(--text-secondary)]"}`}>
                  {type}
                </button>
              ))}
            </div>
          </div>
          <div className="space-y-1.5">
            <label htmlFor={`${fieldId}-description`} className="text-[10px] font-bold uppercase tracking-widest text-[var(--text-muted)]">Description (optional)</label>
            <textarea
              id={`${fieldId}-description`}
              value={pendingDesc}
              onChange={e => setPendingDesc(e.target.value)}
              placeholder="e.g. Deep scratch approx 10cm, paint chipped to metal…"
              rows={3}
              className="w-full bg-[var(--bg-input)] border border-[var(--border-default)] rounded-xl px-4 py-3 text-sm placeholder:text-[var(--text-secondary)] focus:border-primary focus:outline-none resize-none"
            />
          </div>

          <div className="space-y-1.5">
            <p className="text-[10px] font-bold uppercase tracking-widest text-[var(--text-muted)]">Damage photo (optional)</p>
            <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handlePhotoUpload} />
            <input ref={cameraInputRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={handlePhotoUpload} />
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={uploading} onClick={() => cameraInputRef.current?.click()}
                className="min-h-11 rounded-xl border border-[var(--border-default)] px-3 py-2 text-sm">
                <Camera size={14} className="inline mr-2" />Take Photo
              </button>
              <button type="button" disabled={uploading} onClick={() => fileInputRef.current?.click()}
                className="min-h-11 rounded-xl border border-[var(--border-default)] px-3 py-2 text-sm">
                <Images size={14} className="inline mr-2" />Gallery
              </button>
            </div>
            {uploadError && <p role="alert" className="text-xs text-red-500">
              {uploadError} Your damage details remain in this editor. Select the photo again to retry.
              <button type="button" onClick={() => { setUploadError(null); setPendingPhoto(undefined) }}
                className={buttonVariants({ variant: "outline", size: "sm", className: "ml-2 mt-2 min-h-11" })}>Continue without photo</button>
            </p>}
            {pendingPhoto ? (
              <div className="relative inline-block">
                <Image src={pendingPhoto} alt="damage" width={120} height={90} className="rounded-xl object-cover border border-[var(--border-default)]" />
                <button
                  type="button"
                  onClick={() => { setPendingPhoto(undefined); setUploadError(null) }}
                  aria-label="Remove photo from this damage entry"
                  disabled={uploading}
                  className="absolute -top-2 -right-2 min-h-11 min-w-11 bg-red-600 text-white rounded-full text-xs flex items-center justify-center"
                >
                  <X size={10} />
                </button>
              </div>
            ) : uploading ? (
              <p role="status" className="text-xs text-[var(--text-muted)]">Uploading damage photo…</p>
            ) : null}
          </div>

          <button
            type="button"
            onClick={addRecord}
            disabled={uploading || Boolean(uploadError)}
            className="min-h-11 w-full py-2.5 rounded-xl bg-primary hover:bg-red-600 text-white font-bold text-sm transition-all disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2"
          >
            <Plus size={16} /> {editingDamageId ? "Save Changes" : "Save & Add Another"}
          </button>
        </div>
      )}

      <p className="text-xs text-[var(--text-muted)]">
        {reportAvailable ? <>{records.length} damages · {pins.length} 3D pins · {photoCount} uploaded photos
          {records.length > pins.length ? ` · ${records.length - pins.length} listed without a 3D pin` : ""}</>
          : records.length ? `${records.length} saved entries shown · ${photoCount} photos` : 'Damage totals unavailable.'}
      </p>
      {canEdit && <button type="button" onClick={() => setManualOpen(open => !open)}
        aria-expanded={manualOpen} className="flex min-h-11 w-full items-center justify-between rounded-xl border border-[var(--border-default)] px-4 py-3 text-sm font-semibold">
        Choose area manually {manualOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
      </button>}
      {manualOpen && canEdit && <div className="space-y-3">
        {/* Zone legend — grouped by area (BCA-standard categories) */}
      {(schemaKind === 'legacy' ? [
        {
          label: "Exterior — Front",
          ids: ["front-bumper", "ns-headlight", "os-headlight", "bonnet", "nsf-wing", "osf-wing"],
        },
        {
          label: "Exterior — Windscreens & Roof",
          ids: ["windshield", "rear-windshield", "roof"],
        },
        {
          label: "Exterior — Doors & Sills",
          ids: ["front-left-door", "front-right-door", "rear-left-door", "rear-right-door", "ns-sill", "os-sill"],
        },
        {
          label: "Exterior — Rear",
          ids: ["nsr-quarter", "osr-quarter", "boot", "ns-rear-light", "os-rear-light", "rear-bumper"],
        },
        {
          label: "Wheels",
          ids: ["nsf-wheel", "osf-wheel", "nsr-wheel", "osr-wheel"],
        },
        {
          label: "Interior",
          ids: ["dashboard", "steering-wheel", "driver-seat", "passenger-seat", "rear-seat", "centre-console", "headlining", "boot-interior"],
        },
      ] : (Object.keys(VIEW_LABELS) as DamagePanelView[]).map(view => ({ label: VIEW_LABELS[view], ids: areas.filter(area => area.view === view).map(area => area.id) })))
      .filter(group => group.ids.length > 0).map(group => {
        const groupZones = areas.filter(z => group.ids.includes(z.id))
        return (
          <div key={group.label} className="space-y-1">
            <p className="text-[9px] font-bold uppercase tracking-widest text-[var(--text-secondary)] pt-1">{group.label}</p>
            <div className="grid grid-cols-2 gap-1">
              {groupZones.map(z => {
                const isMarked = records.some(r => r.zone === z.id)
                const isSelected = pendingZoneId === z.id
                return (
                  <button
                    type="button"
                    key={z.id}
                    onClick={() => chooseCorrectedZone(z.id)}
                    disabled={uploading}
                    aria-pressed={isSelected}
                    aria-label={`Select damaged area: ${z.label}`}
                    className={`flex items-center gap-2 min-h-11 px-2.5 py-2 rounded-lg text-left text-xs border cursor-pointer transition-colors disabled:opacity-50 ${
                      isSelected
                        ? "bg-primary/15 border-primary/40 text-primary"
                        : isMarked
                          ? "bg-amber-500/10 border-amber-500/20 text-amber-400"
                          : "bg-[var(--bg-input)] border-[var(--border-default)] text-[var(--text-muted)] hover:border-primary/20 hover:text-[var(--text-secondary)]"
                    }`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${isSelected ? "bg-primary" : isMarked ? "bg-amber-400" : "bg-gray-600"}`} />
                    {z.label}
                  </button>
                )
              })}
            </div>
          </div>
        )
      })}

      {/* Custom area input */}
      <div className="space-y-1.5">
        <label htmlFor={`${fieldId}-custom`} className="text-[10px] font-bold uppercase tracking-widest text-[var(--text-muted)]">Other Damage Area</label>
        <div className="flex gap-2">
          <input
            id={`${fieldId}-custom`}
            type="text"
            placeholder="e.g. Interior – Driver Seat, Engine Bay…"
            value={customZoneInput}
            onChange={e => setCustomZoneInput(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); handleCustomZone() } }}
            className="min-h-11 min-w-0 flex-1 rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] px-3 py-2 text-sm placeholder:text-[var(--text-secondary)] focus:border-primary focus:outline-none"
            maxLength={80}
          />
          <button
            type="button"
            onClick={handleCustomZone}
            disabled={!customZoneInput.trim() || uploading}
            className="min-h-11 rounded-xl bg-slate-700 px-4 py-2 text-sm font-bold text-white hover:bg-slate-600 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            Mark
          </button>
        </div>
        <p className="text-[10px] text-[var(--text-secondary)]">
          Not in the list above? Type any area and press Mark to describe the damage.
        </p>
      </div>

      </div>}

      {/* Recorded damage list */}
      {records.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 size={15} className="text-amber-400" />
            <p className="text-sm font-bold">
              {records.length} damage{records.length !== 1 ? "s" : ""} recorded
            </p>
          </div>
          <div className="space-y-2">
            {records.map((rec, index) => {
              const issue = damageMapperRecordIssue(rec, provenance)
              return (
              <div key={`${rec.id}:${index}`} className={`flex items-start gap-3 p-3 rounded-xl bg-[var(--bg-input)] border ${editingDamageId === rec.id ? "border-primary" : "border-[var(--border-default)]"}`}>
                {rec.photoUrl && (
                  <Image
                    src={rec.photoUrl}
                    alt=""
                    width={56}
                    height={42}
                    className="rounded-lg object-cover shrink-0 border border-[var(--border-default)]"
                  />
                )}
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-bold text-amber-700 dark:text-amber-300">#{index + 1} · {zoneLabel(rec.zone) || 'Saved damage entry'} · {rec.type || "OTHER"}</p>
                  <p className="text-xs text-[var(--text-muted)] mt-0.5 line-clamp-2">{rec.description}</p>
                  {schemaKind === 'v2' && <p className="mt-1 text-xs text-[var(--text-secondary)]">{VIEW_LABELS[rec.view] ?? rec.view}</p>}
                  {issue && <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">Read-only: {issue} Saved evidence is retained.</p>}
                </div>
                <button type="button" disabled={uploading || !canEdit || Boolean(issue)} onClick={() => editRecord(rec.id)}
                  aria-label={`Edit damage ${index + 1}`} className="flex min-h-11 min-w-11 items-center justify-center rounded-lg p-2 text-primary hover:bg-primary/10 disabled:opacity-40">
                  <Pencil size={15} />
                </button>
                <button
                  type="button"
                  onClick={() => removeRecord(rec.id)}
                  disabled={uploading || !canEdit || Boolean(issue)}
                  aria-label={`Remove damage ${index + 1}`}
                  className="min-h-11 min-w-11 flex items-center justify-center rounded-lg text-[var(--text-secondary)] hover:text-red-400 transition-colors shrink-0 disabled:opacity-50"
                >
                  <Trash2 size={13} />
                </button>
              </div>
            )})}
          </div>
        </div>
      )}
    </div>
  )
}
