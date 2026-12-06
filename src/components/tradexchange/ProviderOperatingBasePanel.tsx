"use client"
import * as React from 'react'
import { useAuth } from '@/context/AuthContext'
import { Button } from '@/components/ui/Button'
import { chooseWorkspace, readWorkspaceSelection } from '@/lib/dashboardWorkspace'
import { getOperatingBase, submitOperatingBase, type OperatingBaseAddressSource, type OperatingBaseRecord } from '@/lib/serviceOperationsApi'

const checkboxStyle: React.CSSProperties = { width: 24, height: 24, minWidth: 24, minHeight: 24, flexShrink: 0 }
type Capture = { latitude: number; longitude: number; accuracyMetres: number; capturedAt: string }
const field = 'min-h-12 w-full rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] p-3 text-base text-[var(--text-primary)]'
const labels = { BUSINESS_ADDRESS: 'Business address', KYC_TRADING_ADDRESS: 'Trading address' }

export function ProviderOperatingBasePanel({ capabilityId, sourceVersion = '' }: { capabilityId: string; sourceVersion?: string }) {
    const { user, profile } = useAuth()
    const businessId = profile?.dealerProfile?.id || '', userId = user?.id || ''
    const scope = JSON.stringify([userId, profile?.id, profile?.role, businessId, capabilityId, sourceVersion])
    const scopeRef = React.useRef(scope); scopeRef.current = scope
    const generation = React.useRef(0), active = React.useRef(false), pending = React.useRef(false)
    const [record, setRecord] = React.useState<{ scope: string; data: OperatingBaseRecord } | null>(null)
    const [addressSource, setAddressSource] = React.useState<OperatingBaseAddressSource>('BUSINESS_ADDRESS')
    const [capture, setCapture] = React.useState<Capture | null>(null), [atPremises, setAtPremises] = React.useState(false), [useProof, setUseProof] = React.useState(false)
    const [busy, setBusy] = React.useState(''), [error, setError] = React.useState(''), [notice, setNotice] = React.useState(''), [now, setNow] = React.useState(Date.now())
    const owner = !!userId && profile?.id === userId && profile?.role === 'DEALER' && !!businessId
    function allowed() {
        const selected = readWorkspaceSelection()
        return owner && selected?.userId === userId && selected.id === 'dealer:' + businessId
    }
    const authorized = allowed(), data = authorized && record?.scope === scope ? record.data : null
    const current = data?.submissions[0]
    const valid = (ticket: number) => active.current && ticket === generation.current && scopeRef.current === scope && allowed()
    const fresh = (point: Capture) => Number.isFinite(Date.parse(point.capturedAt)) && Date.parse(point.capturedAt) >= Date.now() - 15 * 60000 && Date.parse(point.capturedAt) <= Date.now() + 30000
    function clearCapture() { generation.current++; pending.current = false; setBusy(''); setCapture(null); setAtPremises(false); setUseProof(false); setNotice('') }
    async function reload(message = '') {
        if (!active.current || scopeRef.current !== scope) return
        if (!allowed()) { setRecord(null); return }
        const ticket = ++generation.current; pending.current = true; setBusy('load'); setRecord(null); setCapture(null); setAtPremises(false); setUseProof(false); setError(''); setNotice(message)
        try {
            const next = await getOperatingBase(capabilityId)
            if (!valid(ticket)) return
            if (next.businessId !== businessId) throw Error('This operating-base record belongs to a different business.')
            setRecord({ scope, data: next })
            setAddressSource(next.addresses.BUSINESS_ADDRESS ? 'BUSINESS_ADDRESS' : 'KYC_TRADING_ADDRESS')
        } catch (e) { if (valid(ticket)) setError(e instanceof Error ? e.message : 'The operating base could not be loaded.') }
        finally { if (valid(ticket)) { pending.current = false; setBusy('') } }
    }
    React.useEffect(() => {
        active.current = true
        if (authorized) void reload()
        else { generation.current++; pending.current = false; setRecord(null); setCapture(null); setBusy('') }
        return () => { active.current = false; generation.current++; pending.current = false }
    }, [scope, authorized])
    React.useEffect(() => { if (!capture) return; const timer = setInterval(() => setNow(Date.now()), 15000); return () => clearInterval(timer) }, [capture])
    function capturePosition() {
        if (!active.current || scopeRef.current !== scope || pending.current || !data || !allowed() || !atPremises || !data.privateProofAvailable || !data.addresses[addressSource]) return
        if (!navigator.geolocation) { setError('This browser cannot provide device location. Use a location-enabled device at the premises.'); return }
        const ticket = ++generation.current; pending.current = true; setBusy('capture'); setCapture(null); setError(''); setNotice('')
        try { navigator.geolocation.getCurrentPosition(position => {
            if (!valid(ticket)) return
            const capturedDate = new Date(position.timestamp)
            const point = { latitude: position.coords.latitude, longitude: position.coords.longitude, accuracyMetres: position.coords.accuracy,
                capturedAt: Number.isFinite(capturedDate.getTime()) ? capturedDate.toISOString() : '' }
            if (![point.latitude, point.longitude, point.accuracyMetres].every(Number.isFinite) || point.latitude < 49 || point.latitude > 61 || point.longitude < -9 || point.longitude > 2.5 ||
                point.accuracyMetres < 1 || point.accuracyMetres > 100 || !fresh(point)) {
                setError('A fresh UK device reading accurate to 100 metres or better is required. Move to the premises and capture again.')
            } else { setCapture(point); setNow(Date.now()) }
            pending.current = false; setBusy('')
        }, failure => {
            if (!valid(ticket)) return
            setError(failure.code === 1 ? 'Device location access was denied. Allow location access at the premises, then capture again.' : 'The device could not provide a fresh location. Try again at the premises.')
            pending.current = false; setBusy('')
        }, { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 }) } catch {
            if (valid(ticket)) { setError('The device location request could not start. Allow location access in a secure browser at the premises.'); pending.current = false; setBusy('') }
        }
    }
    async function submit() {
        if (!active.current || scopeRef.current !== scope || pending.current || !data || !capture || !allowed() || !atPremises || !useProof || !data.privateProofAvailable || !fresh(capture)) return
        const ticket = ++generation.current; pending.current = true; setBusy('submit'); setError(''); setNotice('')
        let message = 'Operating base submitted for review.'
        try {
            await submitOperatingBase(capabilityId, { expectedRevision: data.currentRevision, addressSource, ...capture, firstPartyAtPremises: true, useExistingPrivateAddressProof: true })
        } catch (e) { message = 'The submission result could not be confirmed. The current record has been reloaded; check its status before submitting again. ' + (e instanceof Error ? e.message : '') }
        if (valid(ticket)) await reload(message)
    }
    if (!owner) return null
    if (!authorized) return <section className="rounded-xl border border-[var(--border-default)] p-4 space-y-3 text-base">
        <h3 className="text-lg font-semibold">Operating base</h3><p>Select your own Work account to manage its private operating-base evidence.</p>
        <Button onClick={() => { if (profile && scopeRef.current === scope) chooseWorkspace(profile, 'dealer:' + businessId) }}>Open my Work dashboard</Button>
    </section>
    const expired = !!capture && (now >= Date.parse(capture.capturedAt) + 15 * 60000 || !fresh(capture))
    return <section aria-labelledby="operating-base-owner-title" className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-card)] p-4 space-y-4 text-base text-[var(--text-primary)]">
        <h3 id="operating-base-owner-title" className="text-lg font-semibold">Operating base</h3>
        <p>Use your existing business address and private address proof. This location stays private and is shared across your services.</p>
        <p>An approved operating base is required for radius coverage. Service publication and other eligibility checks still apply.</p>
        {busy === 'load' && <p role="status">Loading operating-base evidence…</p>}
        {data && <>
            {current && <div className="space-y-2"><p className="font-semibold">Current evidence: {current.status === 'UNVERIFIED' ? 'Awaiting review' : current.status.toLowerCase()}</p>
                {current.status === 'STALE' && <p>The business address or proof changed. Submit a fresh device reading for review.</p>}
                {current.review?.note && <p>Review note: {current.review.note}</p>}
                {current.withdrawal && <p>Approval withdrawn: {current.withdrawal.reason}. Submit fresh evidence for a new review.</p>}</div>}
            {data.submissions.length > 1 && <details className="rounded-xl border border-[var(--border-default)] p-3">
                <summary className="cursor-pointer py-2 font-semibold">Previous operating-base submissions</summary>
                <ol className="space-y-3 pt-3">{data.submissions.slice(1).map(item => <li key={item.id} className="space-y-1">
                    <p>Revision {item.revision}: {item.status.toLowerCase()}, submitted {new Date(item.submittedAt).toLocaleDateString('en-GB', { timeZone: 'Europe/London' })}.</p>
                    {item.review?.note && <p>Review note: {item.review.note}</p>}
                    {item.withdrawal && <p>Approval withdrawn: {item.withdrawal.reason}</p>}
                </li>)}</ol>
            </details>}
            {!data.privateProofAvailable && <p role="alert">Add or correct the private proof of address in your <a className="underline font-semibold" href="/profile?section=verification">existing business verification</a> before submitting.</p>}
            <label className="block space-y-2 font-semibold">Existing address<select aria-label="Existing operating-base address" className={field} value={addressSource} disabled={!!busy}
                onChange={e => { clearCapture(); setAddressSource(e.target.value as OperatingBaseAddressSource) }}>
                {(Object.keys(labels) as OperatingBaseAddressSource[]).map(source => <option key={source} value={source} disabled={!data.addresses[source]}>{labels[source]}</option>)}
            </select></label>
            <p className="whitespace-pre-wrap break-words">{data.addresses[addressSource] || 'Save an existing business or trading address before continuing.'}</p>
            <label className="flex min-h-12 items-start gap-3"><input aria-label="I am at the selected premises" type="checkbox" style={checkboxStyle} className="mt-1" checked={atPremises} disabled={!!busy} onChange={e => { clearCapture(); setAtPremises(e.target.checked) }}/>I am physically at these premises and will capture this device’s location here.</label>
            <Button className="min-h-12" disabled={!!busy || !atPremises || !data.privateProofAvailable || !data.addresses[addressSource]} onClick={capturePosition}>{busy === 'capture' ? 'Reading device location…' : 'Capture device location'}</Button>
            {capture && <p role="status">{expired ? 'This device reading expired. Capture again before submitting.' : 'Device reading captured at ' + new Date(capture.capturedAt).toLocaleTimeString('en-GB', { timeZone: 'Europe/London' }) + ' UK time, reported accuracy ' + Math.ceil(capture.accuracyMetres) + ' metres.'} A device reading still needs administrator review.</p>}
            <label className="flex min-h-12 items-start gap-3"><input aria-label="Use existing private address proof" type="checkbox" style={checkboxStyle} className="mt-1" checked={useProof} disabled={!!busy || !data.privateProofAvailable} onChange={e => setUseProof(e.target.checked)}/>Use my existing private address proof for this operating-base review.</label>
            <Button className="min-h-12" disabled={!!busy || !capture || expired || !atPremises || !useProof || !data.privateProofAvailable} onClick={() => void submit()}>Submit operating base for review</Button>
        </>}
        {error && <p role="alert" className="text-red-800 dark:text-red-200">{error}</p>}
        {notice && <p role="status">{notice}</p>}
        <Button variant="outline" className="min-h-12" disabled={!!busy} onClick={() => void reload()}>Reload operating-base record</Button>
    </section>
}
