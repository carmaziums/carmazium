"use client"
import * as React from 'react'
import { useAuth } from '@/context/AuthContext'
import { Button } from '@/components/ui/Button'
import { getOperatingBase, getOperatingBaseProof, reviewOperatingBase, withdrawOperatingBase, type OperatingBaseRecord } from '@/lib/serviceOperationsApi'

const checkboxStyle: React.CSSProperties = { width: 24, height: 24, minWidth: 24, minHeight: 24, flexShrink: 0 }

export function AdminOperatingBasePanel({ capabilityId }: { capabilityId: string }) {
    const { user, profile } = useAuth()
    const authorized = !!user?.id && profile?.id === user.id && profile.role === 'ADMIN'
    const scope = JSON.stringify([user?.id, profile?.id, profile?.role, capabilityId])
    const scopeRef = React.useRef(scope); scopeRef.current = scope
    const generation = React.useRef(0), active = React.useRef(false), pending = React.useRef(false)
    const [record, setRecord] = React.useState<{ scope: string; data: OperatingBaseRecord } | null>(null)
    const [proof, setProof] = React.useState<{ scope: string; submissionId: string; version: string; url: string } | null>(null)
    const [opened, setOpened] = React.useState(false), [evidenceReviewed, setEvidenceReviewed] = React.useState(false), [pointCorroborated, setPointCorroborated] = React.useState(false)
    const [withdrawReason, setWithdrawReason] = React.useState(''), [confirmWithdraw, setConfirmWithdraw] = React.useState(false)
    const [note, setNote] = React.useState(''), [busy, setBusy] = React.useState(''), [error, setError] = React.useState(''), [notice, setNotice] = React.useState('')
    const data = authorized && record?.scope === scope ? record.data : null
    const current = data?.submissions[0]
    const proofUrl = proof?.scope === scope && proof.submissionId === current?.id && proof.version === current.reviewVersion ? proof.url : null
    const valid = (ticket: number) => authorized && active.current && ticket === generation.current && scopeRef.current === scope
    function clearReview() { setProof(null); setOpened(false); setEvidenceReviewed(false); setPointCorroborated(false); setNote(''); setWithdrawReason(''); setConfirmWithdraw(false) }
    async function reload(message = '') {
        if (!active.current || scopeRef.current !== scope) return
        if (!authorized) { setRecord(null); return }
        const ticket = ++generation.current; pending.current = true; setBusy('load'); setRecord(null); clearReview(); setError(''); setNotice(message)
        try {
            const next = await getOperatingBase(capabilityId, true)
            if (valid(ticket)) setRecord({ scope, data: next })
        } catch (e) { if (valid(ticket)) setError(e instanceof Error ? e.message : 'Operating-base evidence could not be loaded.') }
        finally { if (valid(ticket)) { pending.current = false; setBusy('') } }
    }
    React.useEffect(() => {
        active.current = true
        if (authorized) void reload()
        else { generation.current++; pending.current = false; setRecord(null); clearReview(); setBusy('') }
        return () => { active.current = false; generation.current++; pending.current = false }
    }, [scope, authorized])
    React.useEffect(() => {
        if (!proof) return
        const timer = setTimeout(() => { setProof(null) }, 60000)
        return () => clearTimeout(timer)
    }, [proof])
    async function preview() {
        if (!active.current || scopeRef.current !== scope || pending.current || !authorized || !current || ['STALE', 'WITHDRAWN'].includes(current.status) || current.revision !== data?.currentRevision) return
        const ticket = ++generation.current; pending.current = true; setBusy('proof'); setProof(null); setOpened(false); setEvidenceReviewed(false); setError('')
        try {
            const url = await getOperatingBaseProof(capabilityId, current.id, true)
            if (valid(ticket)) setProof({ scope, submissionId: current.id, version: current.reviewVersion, url })
        } catch (e) { if (valid(ticket)) setError(e instanceof Error ? e.message : 'The current private proof could not be opened.') }
        finally { if (valid(ticket)) { pending.current = false; setBusy('') } }
    }
    async function review(decision: 'APPROVED' | 'REJECTED') {
        if (!active.current || scopeRef.current !== scope || pending.current || !authorized || !data || !current || current.status !== 'UNVERIFIED' || current.revision !== data.currentRevision ||
            !opened || !evidenceReviewed || (decision === 'APPROVED' && !pointCorroborated) || note.trim().length < 10 || note.trim().length > 1000) return
        const ticket = ++generation.current; pending.current = true; setBusy('review'); setError(''); setNotice('')
        let message = decision === 'APPROVED' ? 'Operating-base evidence approved. Radius coverage and publication are separate checks.' : 'Operating-base evidence rejected. The owner can submit corrected evidence.'
        try {
            await reviewOperatingBase(capabilityId, current.id, { expectedRevision: data.currentRevision, expectedReviewVersion: current.reviewVersion,
                decision, evidenceReviewed: true, pointCorroborated, reviewNote: note.trim() })
        } catch (e) { message = 'The review result could not be confirmed. The current record has been reloaded; check its status before acting again. ' + (e instanceof Error ? e.message : '') }
        if (valid(ticket)) await reload(message)
    }
    async function withdraw() {
        if (!active.current || scopeRef.current !== scope || pending.current || !authorized || !data || !current || current.status !== 'APPROVED' || current.withdrawal || current.revision !== data.currentRevision || !confirmWithdraw || withdrawReason.trim().length < 10 || withdrawReason.trim().length > 1000) return
        const ticket = ++generation.current; pending.current = true; setBusy('withdraw'); setError(''); setNotice('')
        let message = 'Operating-base approval withdrawn from future coverage checks. Existing jobs are unchanged.'
        try { await withdrawOperatingBase(capabilityId, current.id, { expectedRevision: data.currentRevision, expectedReviewVersion: current.reviewVersion, reason: withdrawReason.trim() }) }
        catch (e) { message = 'The withdrawal result could not be confirmed. The current record has been reloaded; check its status before acting again. ' + (e instanceof Error ? e.message : '') }
        if (valid(ticket)) await reload(message)
    }
    if (!authorized) return null
    const reviewable = current?.status === 'UNVERIFIED' && current.revision === data?.currentRevision
    const ready = opened && evidenceReviewed && note.trim().length >= 10 && note.trim().length <= 1000
    return <section aria-labelledby="operating-base-admin-title" className="rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] p-5 space-y-4 text-base text-[var(--text-primary)]">
        <h2 id="operating-base-admin-title" className="text-xl font-bold">Operating-base evidence</h2>
        <p>This private location belongs to the existing shared business. An approved operating base is required for radius coverage. Service publication and other eligibility checks still apply.</p>
        {busy === 'load' && <p role="status">Loading operating-base evidence…</p>}
        {data && !current && <p>The owner has not submitted an operating-base device reading.</p>}
        {data && current && <div className="space-y-3">
            <p className="font-semibold">Status: {current.status === 'UNVERIFIED' ? 'Awaiting review' : current.status.toLowerCase()}</p>
            <p className="whitespace-pre-wrap break-words">Existing address: {data.addresses[current.addressSource] || 'Address unavailable'}</p>
            <p>Device-reported point: {current.point.latitude}, {current.point.longitude}. Reported accuracy: {current.point.accuracyMetres} metres.</p>
            <p>Captured: {new Date(current.point.capturedAt).toLocaleString('en-GB', { timeZone: 'Europe/London' })} UK time. This reading is not independently verified.</p>
            {['STALE', 'WITHDRAWN'].includes(current.status) ? <p role="alert">{current.status === 'WITHDRAWN' ? 'This approval was withdrawn. The owner must submit fresh evidence before a new approval.' : 'The address or private proof changed. The owner must submit a fresh reading before review.'}</p> : <>
                <Button className="min-h-12" variant="outline" disabled={!!busy} onClick={() => void preview()}>Get current private address proof</Button>
                {proofUrl && <a href={proofUrl} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" className="inline-flex min-h-12 items-center font-semibold underline"
                    onClick={() => { if (scopeRef.current === scope && authorized) setOpened(true) }}>Open private address proof</a>}
            </>}
            {current.review && <p>Review note: {current.review.note}</p>}
            {current.withdrawal && <p>Withdrawal reason: {current.withdrawal.reason}</p>}
            {current.status === 'APPROVED' && !current.withdrawal && current.revision === data.currentRevision && <div className="space-y-3">
                <p>Withdraw this base approval from future quotations and radius-coverage checks. Existing jobs will not be cancelled.</p>
                <label className="block space-y-2 font-semibold">Withdrawal reason<textarea aria-label="Operating-base withdrawal reason" className="min-h-28 w-full rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] p-3 font-normal text-base" value={withdrawReason} minLength={10} maxLength={1000} disabled={!!busy} onChange={e => setWithdrawReason(e.target.value)} /></label>
                <label className="flex min-h-12 items-start gap-3"><input aria-label="Confirm withdrawal of this operating-base approval" type="checkbox" style={checkboxStyle} className="mt-1" checked={confirmWithdraw} disabled={!!busy} onChange={e => setConfirmWithdraw(e.target.checked)} />I confirm withdrawal of this operating-base approval for future coverage checks.</label>
                <Button variant="outline" className="min-h-12" disabled={!!busy || !confirmWithdraw || withdrawReason.trim().length < 10 || withdrawReason.trim().length > 1000} onClick={() => void withdraw()}>Withdraw base approval</Button>
            </div>}
            {reviewable && <div className="space-y-4">
                <label className="flex min-h-12 items-start gap-3"><input aria-label="I reviewed the current private address proof" type="checkbox" style={checkboxStyle} className="mt-1" checked={evidenceReviewed} disabled={!!busy || !opened} onChange={e => setEvidenceReviewed(e.target.checked)}/>I reviewed the current private proof and checked the business address.</label>
                <label className="flex min-h-12 items-start gap-3"><input aria-label="I independently corroborated the device point" type="checkbox" style={checkboxStyle} className="mt-1" checked={pointCorroborated} disabled={!!busy} onChange={e => setPointCorroborated(e.target.checked)}/>I independently checked that this device point matches the premises.</label>
                <label className="block space-y-2 font-semibold">Review note: explain your decision and how you checked the location<textarea aria-label="Operating-base review note" className="min-h-28 w-full rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] p-3 font-normal text-base" value={note} minLength={10} maxLength={1000} disabled={!!busy} onChange={e => setNote(e.target.value)}/></label>
                <div className="flex flex-wrap gap-3"><Button className="min-h-12" disabled={!!busy || !ready || !pointCorroborated} onClick={() => void review('APPROVED')}>Approve operating-base evidence</Button>
                    <Button className="min-h-12" variant="outline" disabled={!!busy || !ready} onClick={() => void review('REJECTED')}>Reject operating-base evidence</Button></div>
            </div>}
        </div>}
        {error && <p role="alert" className="text-red-800 dark:text-red-200">{error}</p>}
        {notice && <p role="status">{notice}</p>}
        <Button className="min-h-12" variant="outline" disabled={!!busy} onClick={() => void reload()}>Reload operating-base evidence</Button>
    </section>
}
