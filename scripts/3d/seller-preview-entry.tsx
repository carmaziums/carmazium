import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { VehicleDamageMapper } from '../../src/components/listing/VehicleDamageMapper'
import { ThreeDVehicleViewer } from '../../src/components/listing/ThreeDVehicleViewer'
import { ThreeDErrorBoundary } from '../../src/components/listing/ThreeDErrorBoundary'
import { DAMAGE_MODEL_IDS, damageSchemaKind, type DamageModelId } from '../../src/lib/damageModelContract'
import { damagePanelPoint, getDamageModelById } from '../../src/lib/damageModelRegistry'
import { buildBuyerDamagePins } from '../../src/lib/damageMarkers'
import {
  buildSellerDamageDraft, restoreSellerDamageDraft, prepareSellerDamageSave,
  serializeSellerDamageRecords, type SellerDamageDraftState, type SellerDamageRecord,
} from '../../src/lib/sellerDamageEvidence'

const STORAGE_KEY = 'carmazium:qa:seller-damage:local-fixture-v1'
const PHOTO = 'https://seller-preview.invalid/fixture/damage-photo.svg'
const TYPES = ['v2', 'legacy', 'manual', 'unknown-version', 'unknown-model'] as const
type Mode = typeof TYPES[number]
const MODE_LABELS: Record<Mode, string> = {
  v2: 'Schema 2 · original model', legacy: 'Legacy · original behavior', manual: 'Schema 2 · manual only',
  'unknown-version': 'Unsupported schema fixture', 'unknown-model': 'Unknown model fixture',
}
const BODY_TYPES: Record<DamageModelId, string> = {
  'sedan-v1': 'SEDAN', 'hatchback-v1': 'HATCHBACK', 'suv-v1': 'SUV', 'estate-v1': 'ESTATE',
  'coupe-v1': 'COUPE', 'convertible-v1': 'CONVERTIBLE', 'mpv-v1': 'MPV', 'van-v1': 'VAN',
  'pickup-v1': 'PICKUP_TRUCK', 'motorcycle-v1': 'MOTORCYCLE', 'campervan-v1': 'CAMPERVAN',
  'motorhome-v1': 'MOTORHOME', 'caravan-v1': 'CARAVAN', 'hgv-tractor-v1': 'HGV_TRACTOR_UNIT',
  'hgv-box-v1': 'HGV_BOX', 'hgv-curtain-v1': 'HGV_CURTAIN_SIDER', 'hgv-flatbed-v1': 'HGV_FLATBED',
  'hgv-tipper-v1': 'HGV_TIPPER', 'hgv-tanker-v1': 'HGV_TANKER', 'hgv-transporter-v1': 'HGV_CAR_TRANSPORTER',
}

interface QaDiagnostics {
  ready: boolean
  errors: string[]
  blockedRequests: string[]
  localAssetRemaps: string[]
  fixtureUploads: unknown[]
  state?: unknown
  lastPreparedPayload?: unknown
}
const diagnostics: QaDiagnostics = { ready: false, errors: [], blockedRequests: [], localAssetRemaps: [], fixtureUploads: [] }
;(window as unknown as { __sellerDamageQa: QaDiagnostics }).__sellerDamageQa = diagnostics
window.addEventListener('error', event => diagnostics.errors.push(event.message))
window.addEventListener('unhandledrejection', event => diagnostics.errors.push(String(event.reason)))

// The application components are real. External environmental resources are replayed locally;
// all service requests fail closed, and the server independently exposes only GET/HEAD assets.
if (!['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)) {
  throw new Error('The seller review harness must run on loopback.')
}
const nativeFetch = window.fetch.bind(window)
window.fetch = async (input, init) => {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  const url = new URL(raw, location.href)
  if (url.origin === location.origin) {
    if (!['GET', 'HEAD'].includes((init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase())) {
      diagnostics.blockedRequests.push(url.pathname)
      throw new Error('Local QA does not send mutation requests.')
    }
    return nativeFetch(input, init)
  }
  if (url.protocol === 'blob:' || url.protocol === 'data:') return nativeFetch(input, init)
  if (url.hostname === 'raw.githack.com' && url.pathname.endsWith('/potsdamer_platz_1k.hdr')) {
    diagnostics.localAssetRemaps.push('Legacy city HDR → local neutral lighting fixture')
    return nativeFetch('/__fixture/neutral-environment.hdr')
  }
  const decoder = /\/(draco_decoder\.js|draco_wasm_wrapper\.js|draco_decoder\.wasm)$/.exec(url.pathname)
  if (url.hostname === 'www.gstatic.com' && url.pathname.includes('/draco/') && decoder) {
    diagnostics.localAssetRemaps.push('Draco decoder → local installed Three.js decoder')
    return nativeFetch('/__fixture/draco/' + decoder[1])
  }
  diagnostics.blockedRequests.push(url.origin + url.pathname)
  throw new Error('Blocked external request in the local seller review harness.')
}

function historicalRecord(referenceSchemaVersion?: number) {
  return {
    id: '37a0cdd2-44e3-4596-9160-63d61d4c0b65', part: 'front-left-door',
    type: 'Historic paint description  ', size: 'MODERATE', imageUrl: PHOTO,
    coords: { x: 12.5, y: 31.25, view: 'SIDE', referenceBodyType: 'SEDAN',
      surfacePoint: { fx: .07, fy: .5, fz: .58 }, legacyExtra: { preserved: 'unchanged' },
      ...(referenceSchemaVersion !== undefined ? { referenceSchemaVersion, referenceModelId: 'future-model-v99' } : {}) },
    originalFixtureField: { retained: true },
  }
}

function fixture(mode: Mode, selected: DamageModelId, legacyBody = 'SEDAN') {
  const provenance = mode === 'legacy' ? { damageSchemaVersion: 1, damageModelId: null }
    : mode === 'manual' ? { damageSchemaVersion: 2, damageModelId: null }
      : mode === 'unknown-version' ? { damageSchemaVersion: 97, damageModelId: 'future-model-v99' }
        : mode === 'unknown-model' ? { damageSchemaVersion: 2, damageModelId: 'future-model-v99' }
          : { damageSchemaVersion: 2, damageModelId: selected }
  return {
    mode, bodyType: mode === 'legacy' ? legacyBody : mode === 'manual' ? 'OTHER' : BODY_TYPES[selected],
    evidence: restoreSellerDamageDraft({ ...provenance,
      damageRecords: mode.startsWith('unknown') ? [historicalRecord(mode === 'unknown-version' ? 97 : 2)] : [] }),
  }
}

function initialSession() {
  const raw = localStorage.getItem(STORAGE_KEY)
  if (raw) {
    try {
      const saved = JSON.parse(raw)
      return {
        mode: TYPES.includes(saved.qaMode) ? saved.qaMode as Mode : 'legacy' as Mode,
        bodyType: typeof saved.qaBodyType === 'string' ? saved.qaBodyType : 'SEDAN',
        evidence: restoreSellerDamageDraft(saved),
      }
    } catch {
      return { mode: 'unknown-version' as Mode, bodyType: 'SEDAN', evidence: restoreSellerDamageDraft(raw) }
    }
  }
  return fixture('v2', 'motorcycle-v1')
}

function crowdedTransporterFixture() {
  const modelId = 'hgv-transporter-v1' as const
  const panel = getDamageModelById(modelId)!.panels.find(item => item.id === 'cab-front')!
  return {
    mode: 'v2' as const, bodyType: BODY_TYPES[modelId],
    evidence: restoreSellerDamageDraft({ damageSchemaVersion: 2, damageModelId: modelId,
      damageRecords: Array.from({ length: 100 }, (_, index) => ({
        id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
        part: panel.id, type: `SCRATCH - Local QA coincident mark ${index + 1}`,
        size: 'SMALL',
        coords: { x: 50, y: 50, view: panel.view, referenceBodyType: BODY_TYPES[modelId],
          referenceSchemaVersion: 2, referenceModelId: modelId, surfacePoint: damagePanelPoint(panel) },
      })),
    }),
  }
}

function message(error: unknown) { return error instanceof Error ? error.message : String(error) }

function App() {
  const [session, setSession] = React.useState(initialSession)
  const [chosenMode, setChosenMode] = React.useState<Mode>(session.mode)
  const [chosenModel, setChosenModel] = React.useState<DamageModelId>(
    DAMAGE_MODEL_IDS.includes(session.evidence.damageModelId as DamageModelId)
      ? session.evidence.damageModelId as DamageModelId : 'motorcycle-v1')
  const [legacyBody, setLegacyBody] = React.useState('SEDAN')
  const [editorRevision, setEditorRevision] = React.useState(0)
  const [pending, setPending] = React.useState(false)
  const [notice, setNotice] = React.useState('Local component review ready. No application session is connected.')
  const [savedJson, setSavedJson] = React.useState(localStorage.getItem(STORAGE_KEY) ?? '')
  const [selectedPin, setSelectedPin] = React.useState<string | null>(null)
  const [showPublic, setShowPublic] = React.useState(false)
  const [serverStatus, setServerStatus] = React.useState<Record<string, unknown> | null>(null)
  const [fixtureCount, setFixtureCount] = React.useState(0)
  const evidence = session.evidence
  const prepared = React.useMemo(() => {
    try { return { value: prepareSellerDamageSave({ records: evidence.records, sourceBinding: evidence, targetBinding: evidence }), error: '' } }
    catch (error) { return { value: null, error: message(error) } }
  }, [evidence])
  const wireRecords = React.useMemo(() => {
    try { return serializeSellerDamageRecords(evidence.records) }
    catch { return evidence.records.map(record => record.sourceRecord ?? { id: record.id, part: record.zone }) }
  }, [evidence.records])
  const pins = React.useMemo(() => buildBuyerDamagePins(wireRecords as Parameters<typeof buildBuyerDamagePins>[0], {
    damageSchemaVersion: evidence.damageSchemaVersion, damageModelId: evidence.damageModelId, bodyType: session.bodyType,
  }), [wireRecords, evidence.damageSchemaVersion, evidence.damageModelId, session.bodyType])

  React.useEffect(() => {
    diagnostics.ready = true
    diagnostics.state = { mode: session.mode, bodyType: session.bodyType, evidence, pending, pins }
  }, [session, evidence, pending, pins])
  React.useEffect(() => {
    fetch('/__qa/status').then(response => response.json()).then(setServerStatus).catch(error => setNotice(message(error)))
    const upload = (event: Event) => {
      diagnostics.fixtureUploads.push((event as CustomEvent).detail)
      setFixtureCount(previous => previous + 1)
    }
    window.addEventListener('seller-preview:fixture-upload', upload)
    return () => window.removeEventListener('seller-preview:fixture-upload', upload)
  }, [])

  const complete = React.useCallback((records: SellerDamageRecord[]) => {
    setSession(previous => ({ ...previous, evidence: { ...previous.evidence, records } }))
  }, [])
  const replaceSession = (next: typeof session, note: string) => {
    if (pending) { setNotice('Save or cancel the open damage entry before changing the QA fixture.'); return }
    setSession(next); setChosenMode(next.mode); setEditorRevision(value => value + 1)
    setSelectedPin(null); setPending(false); setNotice(note)
  }
  const saveDraft = () => {
    if (pending) { setNotice('Save or cancel the open damage entry before saving the local draft.'); return }
    const saved = buildSellerDamageDraft({ qaMode: session.mode, qaBodyType: session.bodyType,
      ownerId: 'local-qa-fixture-owner', title: 'Local seller component QA fixture' }, evidence)
    const json = JSON.stringify(saved, null, 2)
    localStorage.setItem(STORAGE_KEY, json); setSavedJson(json)
    setNotice(`Saved ${evidence.records.length} entries to the isolated QA localStorage key. No request was sent.`)
  }
  const reloadDraft = () => {
    if (pending) { setNotice('Save or cancel the open damage entry before reopening the local draft.'); return }
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) { setNotice('There is no saved QA draft yet.'); return }
    try {
      const saved = JSON.parse(raw)
      replaceSession({ mode: TYPES.includes(saved.qaMode) ? saved.qaMode : 'legacy',
        bodyType: typeof saved.qaBodyType === 'string' ? saved.qaBodyType : 'SEDAN',
        evidence: restoreSellerDamageDraft(saved) }, 'Reopened the saved JSON through restoreSellerDamageDraft.')
      setSavedJson(raw)
    } catch (error) { setNotice('Saved QA JSON is unreadable and was retained: ' + message(error)) }
  }
  const attachFixturePhoto = async () => {
    const input = document.querySelector<HTMLInputElement>('#seller-preview-mapper input[type="file"]:not([capture])')
    if (!input || !pending) { setNotice('Open a damage entry first, then attach the local fixture photo.'); return }
    const canvas = document.createElement('canvas'); canvas.width = 640; canvas.height = 420
    const context = canvas.getContext('2d')!
    context.fillStyle = '#e5edf2'; context.fillRect(0, 0, canvas.width, canvas.height)
    context.fillStyle = '#bf1d28'; context.fillRect(45, 65, 550, 36)
    context.fillStyle = '#142a3b'; context.font = 'bold 38px sans-serif'; context.fillText('LOCAL QA FIXTURE', 55, 195)
    context.font = '23px sans-serif'; context.fillText('Test image. No real upload.', 55, 255)
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(Error('Fixture image failed.')), 'image/png'))
    const transfer = new DataTransfer()
    transfer.items.add(new File([blob], 'seller-preview-fixture.png', { type: 'image/png' }))
    input.files = transfer.files; input.dispatchEvent(new Event('change', { bubbles: true }))
    setNotice('Fixture image entered the real compression/editor flow; uploadImage is a local stub.')
  }

  return <main className="seller-qa-main">
    <header className="seller-qa-header">
      <p className="seller-qa-eyebrow">Loopback QA · no live listing</p>
      <h1>Seller condition-report component review</h1>
      <p>The real mapper, viewer and evidence helpers run here. Drafts use a separate localStorage key. Photos and legacy environment lighting are labelled local fixtures.</p>
    </header>
    <section className="seller-qa-panel seller-qa-controls" aria-label="Local QA fixture controls">
      <label>Fixture mode<select id="seller-preview-mode" value={chosenMode} onChange={event => setChosenMode(event.target.value as Mode)}>
        {TYPES.map(mode => <option key={mode} value={mode}>{MODE_LABELS[mode]}</option>)}
      </select></label>
      <label>Original model<select id="seller-preview-model" value={chosenModel} onChange={event => setChosenModel(event.target.value as DamageModelId)}>
        {DAMAGE_MODEL_IDS.map(id => <option key={id} value={id}>{getDamageModelById(id)?.label ?? id} · {id}</option>)}
      </select></label>
      <label>Legacy shape<select id="seller-preview-legacy-body" value={legacyBody} onChange={event => setLegacyBody(event.target.value)}>
        {['SEDAN', 'HATCHBACK', 'SUV'].map(body => <option key={body}>{body}</option>)}
      </select></label>
      <button id="seller-preview-start" type="button" onClick={() => replaceSession(fixture(chosenMode, chosenModel, legacyBody), 'Started a fresh local QA fixture. Stored QA JSON is unchanged.')}>Start chosen fixture</button>
      <button type="button" id="seller-preview-historical" onClick={() => replaceSession({ mode: 'legacy', bodyType: 'SEDAN',
        evidence: restoreSellerDamageDraft({ damageRecords: [historicalRecord()] }) }, 'Loaded a historical raw record fixture with its original type, size, ID and coordinate metadata.')}>Load historical record fixture</button>
      <button type="button" id="seller-preview-crowded" onClick={() => {
        if (pending) { setNotice('Save or cancel the open damage entry before changing the QA fixture.'); return }
        setChosenModel('hgv-transporter-v1')
        replaceSession(crowdedTransporterFixture(), 'Loaded 100 synthetic marks on the same transporter panel for narrow-screen selection and limit checks. No real listing is connected.')
      }}>Load 100 coincident transporter marks</button>
      <button type="button" onClick={() => document.documentElement.classList.toggle('dark')}>Toggle light / dark</button>
    </section>
    <section className="seller-qa-panel seller-qa-actions" aria-label="Local draft actions">
      <button type="button" id="seller-preview-save" onClick={saveDraft}>Save local draft JSON</button>
      <button type="button" id="seller-preview-reload" onClick={reloadDraft}>Reload saved JSON</button>
      <button type="button" id="seller-preview-prepare" onClick={() => {
        if (pending) { setNotice('Finish the open damage entry before preparing a save.'); return }
        if (prepared.error) { setNotice('Write blocked safely: ' + prepared.error); return }
        diagnostics.lastPreparedPayload = prepared.value; setNotice('The real helper prepared the displayed save envelope. No request was sent.')
      }}>Prepare damage save envelope</button>
      <button type="button" id="seller-preview-photo" disabled={!pending} onClick={() => void attachFixturePhoto().catch(error => setNotice(message(error)))}>Attach local fixture photo</button>
      <label className="seller-qa-check"><input type="checkbox" checked={showPublic} onChange={event => setShowPublic(event.target.checked)} /> Show saved-record viewer</label>
    </section>
    <p id="seller-preview-notice" role="status" className="seller-qa-notice">{notice}</p>
    <p className="seller-qa-disclaimer">Photo storage is stubbed: this page tests editor state and real serialization, not authentication, ownership, storage permissions, payments or end-to-end uploads. {fixtureCount} fixture upload calls.</p>
    {evidence.readOnlyReason && <p role="alert" id="seller-preview-readonly" className="seller-qa-notice">{evidence.readOnlyReason}</p>}
    <div className="seller-qa-columns">
      <section className="seller-qa-panel" id="seller-preview-mapper" aria-label="Actual seller damage mapper">
        <h2>Actual seller damage editor</h2>
        <p className="seller-qa-subtitle">{MODE_LABELS[session.mode]} · schema {evidence.damageSchemaVersion} · {evidence.damageModelId ?? 'no model binding'}</p>
        <VehicleDamageMapper key={editorRevision} bodyType={session.bodyType}
          damageSchemaVersion={evidence.damageSchemaVersion} damageModelId={evidence.damageModelId}
          readOnly={Boolean(evidence.readOnlyReason)} existingRecords={evidence.records}
          onComplete={complete} onPendingChange={setPending} />
      </section>
      <aside className="seller-qa-panel seller-qa-evidence" aria-label="Serialized condition report evidence">
        <h2>Save envelope</h2>
        <p>{evidence.records.length} saved entries · {pins.length} mapped pins · {pending ? 'entry open' : 'no unfinished entry'}</p>
        <pre id="seller-preview-wire-json">{prepared.error ? JSON.stringify({ blocked: prepared.error }, null, 2) : JSON.stringify(prepared.value, null, 2)}</pre>
        <details><summary>Current editor and source data</summary><pre id="seller-preview-current-json">{JSON.stringify(evidence, null, 2)}</pre></details>
        <details><summary>Persisted flat draft JSON</summary><pre id="seller-preview-saved-json">{savedJson || 'No local QA draft saved.'}</pre></details>
        <details><summary>Local resource availability</summary><pre>{JSON.stringify(serverStatus, null, 2)}</pre></details>
      </aside>
    </div>
    {showPublic && <section className="seller-qa-panel seller-qa-public" aria-label="Actual saved-record viewer">
      <h2>Actual viewer using serialized records</h2>
      <ThreeDErrorBoundary fallback={<p role="alert">The actual saved-record viewer reported an error. Its record list remains below.</p>}>
        <ThreeDVehicleViewer key={editorRevision} bodyType={session.bodyType}
          damageSchemaVersion={evidence.damageSchemaVersion} damageModelId={evidence.damageModelId}
          damagePins={pins} selectedDamageId={selectedPin} onDamagePinPress={setSelectedPin} />
      </ThreeDErrorBoundary>
      <p>Selected saved record: <strong>{selectedPin ?? 'none'}</strong>. Schema routing: {damageSchemaKind(evidence.damageSchemaVersion)}.</p>
      <pre>{JSON.stringify(wireRecords, null, 2)}</pre>
    </section>}
  </main>
}

createRoot(document.getElementById('root')!).render(<App />)
