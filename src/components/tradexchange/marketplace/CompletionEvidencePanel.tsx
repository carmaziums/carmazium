"use client"
import { useCallback, useEffect, useState } from 'react'
import { apiClient } from '@/lib/apiClient'
import { Button } from '@/components/ui/Button'
import { quotationErrorMessage } from '@/lib/tradeMarketplace'
export type CompletionInput = { completionCode: string; completionSummary: string; completionEvidenceIds: string[] }
type Entry = { id: string; kind: string; label: string; url: string | null }
type Evidence = { entries: Entry[]; proof: { summary: string; evidenceIds: string[]; createdAt: string } | null }
export function CompletionEvidencePanel({ jobId, status, role, onInput }: { jobId: string; status: string; role: 'customer' | 'provider'; onInput?: (value: CompletionInput) => void }) {
    const [data, setData] = useState<Evidence | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false)
    const [code, setCode] = useState(''), [summary, setSummary] = useState(''), [ids, setIds] = useState<string[]>([])
    const [issued, setIssued] = useState<{ code: string; expiresAt: string } | null>(null)
    const load = useCallback(async () => { setData((await apiClient<{ data: Evidence }>(`/services/operations/jobs/${encodeURIComponent(jobId)}/completion-evidence`)).data) }, [jobId])
    useEffect(() => { void load().catch(e => setError(quotationErrorMessage(e))) }, [load, status])
    useEffect(() => { onInput?.({ completionCode: code, completionSummary: summary, completionEvidenceIds: ids }) }, [code, summary, ids, onInput])
    useEffect(() => { if (!issued) return; const timer = setTimeout(() => setIssued(null), Math.max(0, Date.parse(issued.expiresAt) - Date.now())); return () => clearTimeout(timer) }, [issued])
    useEffect(() => { if (status !== 'IN_PROGRESS') { setIssued(null); setCode('') } }, [status])
    const run = async (task: () => Promise<void>) => { if (busy) return; setBusy(true); setError(''); try { await task() } catch (e) { setError(quotationErrorMessage(e)) } finally { setBusy(false) } }
    const upload = (file?: File) => { if (!file) return; void run(async () => {
        if (file.size > 10 * 1024 * 1024) throw new Error('Choose a photo or PDF no larger than 10 MB.')
        const body = new FormData(); body.append('file', file); body.append('label', file.name)
        const result = await apiClient<{ data: Entry }>(`/services/operations/jobs/${encodeURIComponent(jobId)}/completion-evidence`, { method: 'POST', body })
        setIds(old => [...old, result.data.id].slice(0, 10)); await load()
    }) }
    return <section aria-label="Completion evidence" className="my-4 space-y-3 rounded-xl border border-[var(--border-default)] bg-[var(--bg-card)] p-4">
        <h3 className="font-bold">Completion evidence and customer code</h3>
        <p className="text-sm">Share the code only when the service has been carried out and you have reviewed the evidence. It records completion. Payment follows your confirmation or the 48-hour review window, unless disputed. If something is wrong, raise a dispute.</p>
        {data?.proof && <p className="whitespace-pre-wrap text-sm">{data.proof.summary}</p>}
        {data?.entries.map(e => <div key={e.id} className="flex items-center gap-3 break-all text-sm">
            {role === 'provider' && status === 'IN_PROGRESS' && <input type="checkbox" aria-label={`Use ${e.label} as completion evidence`} checked={ids.includes(e.id)} disabled={busy} onChange={event => setIds(old => event.target.checked ? [...old, e.id].slice(0,10) : old.filter(id => id !== e.id))} />}
            {e.url ? <a className="underline" href={e.url} target="_blank" rel="noopener noreferrer">{e.label || 'View evidence'}</a> : <span>{e.label}: preview unavailable; refresh to retry.</span>}
            {data.proof?.evidenceIds.includes(e.id) && <span>Recorded</span>}
        </div>)}
        {data && data.entries.length === 0 && <p className="text-sm">No completion evidence uploaded yet.</p>}
        {role === 'provider' && status === 'IN_PROGRESS' && <>
            <label className="block text-sm">Upload handover photos or inspection report (maximum 10 MB)<input className="mt-2 block w-full text-sm" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" disabled={busy} onChange={e => { upload(e.target.files?.[0]); e.target.value = '' }} /></label>
            <label className="block text-sm">Completion summary<textarea className="mt-1 block w-full rounded border bg-[var(--bg-input)] p-2" maxLength={4000} rows={3} value={summary} onChange={e => setSummary(e.target.value)} /></label>
            <label className="block text-sm">Eight-digit customer code<input className="mt-1 block w-full rounded border bg-[var(--bg-input)] p-2" inputMode="numeric" autoComplete="off" maxLength={8} value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} /></label>
            <p className="text-xs">Select one to ten files. Transport completion requires at least one handover photo.</p>
        </>}
        {role === 'customer' && status === 'IN_PROGRESS' && <>
            <Button disabled={busy || !data?.entries.length} onClick={() => void run(async () => { setIssued((await apiClient<{ data: { code: string; expiresAt: string } }>(`/services/jobs/${encodeURIComponent(jobId)}/completion-code`, { method: 'POST' })).data) })}>{issued ? 'Replace completion code' : 'Generate completion code'}</Button>
            {issued && <p role="status" className="text-lg font-bold">{issued.code} <span className="block text-sm font-normal">Expires at {new Date(issued.expiresAt).toLocaleTimeString('en-GB')}. A replacement invalidates this code.</span></p>}
        </>}
        <Button variant="outline" disabled={busy} onClick={() => void run(load)}>Refresh evidence</Button>
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    </section>
}
