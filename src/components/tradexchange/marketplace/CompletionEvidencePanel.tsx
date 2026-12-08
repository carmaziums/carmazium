"use client"
import { useCallback, useEffect, useRef, useState } from 'react'
import { apiClient } from '@/lib/apiClient'
import { Button } from '@/components/ui/Button'
import { quotationErrorMessage } from '@/lib/tradeMarketplace'
export type CompletionInput = { completionCode: string; completionSummary: string; completionEvidenceIds: string[] }
type Entry = { id: string; kind: string; label: string; url: string | null }
type Evidence = { entries: Entry[]; proof: { summary: string; evidenceIds: string[]; createdAt: string } | null }
type CompletionProps = { jobId: string; status: string; role: 'customer' | 'provider'; onInput?: (value: CompletionInput) => void };
export function CompletionEvidencePanel(props: CompletionProps) {
    return <CompletionEvidenceForm key={JSON.stringify([props.jobId, props.role, props.status])} {...props} />;
}
function CompletionEvidenceForm({ jobId, status, role, onInput }: CompletionProps) {
    // Each mounted job/role/status owns its pending work. In particular, a
    // native file picker must not upload after navigation or an account switch.
    const scope = useRef({ active: true, busy: false, load: 0 });
    useEffect(() => {
        const current = { active: true, busy: false, load: 0 };
        scope.current = current;
        return () => { current.active = false; };
    }, []);
    const [data, setData] = useState<Evidence | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false)
    const [code, setCode] = useState(''), [summary, setSummary] = useState(''), [ids, setIds] = useState<string[]>([])
    const [issued, setIssued] = useState<{ code: string; expiresAt: string } | null>(null)
    const load = useCallback(async () => {
        const current = scope.current, request = ++current.load;
        try {
            const result = await apiClient<{ data: Evidence }>(`/services/operations/jobs/${encodeURIComponent(jobId)}/completion-evidence`);
            if (current.active && request === current.load) setData(result.data);
        } catch (error) {
            if (current.active && request === current.load) throw error;
        }
    }, [jobId]);
    useEffect(() => { void load().catch(e => setError(quotationErrorMessage(e))) }, [load, status])
    useEffect(() => { onInput?.({ completionCode: code, completionSummary: summary, completionEvidenceIds: ids }) }, [code, summary, ids, onInput])
    useEffect(() => { if (!issued) return; const timer = setTimeout(() => setIssued(null), Math.max(0, Date.parse(issued.expiresAt) - Date.now())); return () => clearTimeout(timer) }, [issued])
    useEffect(() => { if (status !== 'IN_PROGRESS') { setIssued(null); setCode('') } }, [status])
    const run = async (task: () => Promise<void>) => {
        const current = scope.current;
        if (!current.active || current.busy) return;
        current.busy = true; setBusy(true); setError('');
        try { await task(); }
        catch (e: any) { if (current.active) setError(quotationErrorMessage(e)); }
        finally { current.busy = false; if (current.active) setBusy(false); }
    };
    const upload = (file?: File) => { if (!file) return; void run(async () => {
        const current = scope.current;
        if (file.size > 10 * 1024 * 1024) throw new Error('Choose a photo or PDF no larger than 10 MB.')
        const body = new FormData(); body.append('file', file); body.append('label', file.name)
        const result = await apiClient<{ data: Entry }>(`/services/operations/jobs/${encodeURIComponent(jobId)}/completion-evidence`, { method: 'POST', body })
        if (!current.active) return;
        setIds(old => [...old, result.data.id].slice(0, 10)); await load()
    }) }
    return <section aria-label="Completion evidence" className="my-4 space-y-3 rounded-xl border border-[var(--border-default)] bg-[var(--bg-card)] p-4">
        <h3 className="font-bold">Completion evidence and customer code</h3>
        <p className="text-sm">{role === 'provider'
        ? 'Finish the work and upload the evidence before asking the customer for their code. Submitting the code records completion. It does not release payment.'
        : 'Share the code with your provider only after checking the work and evidence. The code does not release payment. Check your booking for the release terms. If something is wrong, raise a dispute promptly.'}</p>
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
            <Button disabled={busy || !data?.entries.length} onClick={() => void run(async () => { const current = scope.current; const result = await apiClient<{ data: { code: string; expiresAt: string } }>(`/services/jobs/${encodeURIComponent(jobId)}/completion-code`, { method: 'POST' }); if (current.active) setIssued(result.data); })}>{issued ? 'Replace completion code' : 'Generate completion code'}</Button>
            {!data?.entries.length && <p className="text-sm">Available after your provider uploads completion evidence.</p>}
            {issued && <p role="status" className="text-lg font-bold">{issued.code} <span className="block text-sm font-normal">Expires at {new Date(issued.expiresAt).toLocaleTimeString('en-GB')}. A replacement invalidates this code.</span></p>}
        </>}
        <Button variant="outline" disabled={busy} onClick={() => void run(load)}>Refresh evidence</Button>
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    </section>
}
