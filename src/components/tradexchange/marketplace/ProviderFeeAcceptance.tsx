"use client"
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { acceptProviderFeeDisclosure, loadProviderFeeDisclosure, providerFeeAcceptanceEnabled, type ProviderFeeDisclosure } from '@/lib/tradeMarketplace'

export function ProviderFeeAcceptance({ actorId }: { actorId: string }) {
    if (!providerFeeAcceptanceEnabled) return null
    return <FeeAcceptance key={actorId} actorId={actorId}/>
}
function FeeAcceptance({ actorId }: { actorId: string }) {
    const [document, setDocument] = useState<ProviderFeeDisclosure | null>(null), [checked, setChecked] = useState(false)
    const [busy, setBusy] = useState(false), [error, setError] = useState(''), [revision, setRevision] = useState(0)
    const active = useRef(false), pending = useRef(false)
    useEffect(() => {
        active.current = true; let current = true; setDocument(null); setChecked(false); setBusy(true); setError('')
        loadProviderFeeDisclosure(actorId).then(next => { if (current) setDocument(next) })
            .catch(() => { if (current) setError('The fee disclosure could not be loaded. Reload to try again.') })
            .finally(() => { if (current) setBusy(false) })
        return () => { current = false; active.current = false }
    }, [actorId, revision])
    async function accept() {
        if (!active.current || pending.current || busy || !checked || !document || document.acceptance) return
        pending.current = true; setBusy(true); setError('')
        try {
            const acceptance = await acceptProviderFeeDisclosure(document, actorId, 'WEB')
            if (active.current) { setDocument({ ...document, acceptance }); setChecked(false) }
        } catch { if (active.current) { setDocument(null); setChecked(false); setError('Acceptance could not be confirmed. Reload to check its saved status before trying again.') } }
        finally { pending.current = false; if (active.current) setBusy(false) }
    }
    return <section aria-label="Provider fees" className="rounded-xl border border-[var(--border-default)] p-4 space-y-3">
        <h3 className="text-lg font-bold">Provider fees</h3>
        {document && <><p className="whitespace-pre-line text-base">{document.text}</p>
            {document.acceptance ? <p role="status">Your fee acknowledgement is saved. Payment activation remains separate.</p>
                : <><label className="flex items-start gap-3 text-base"><input type="checkbox" className="mt-1 h-5 w-5" checked={checked} disabled={busy} onChange={e => setChecked(e.target.checked)}/>I have read and accept this provider fee policy for new bookings.</label>
                    <Button type="button" disabled={busy || !checked} onClick={() => void accept()}>Accept provider fee policy</Button></>}
        </>}
        {error && <p role="alert">{error}</p>}
        {busy && <p role="status">Checking fee acknowledgement...</p>}
        <Button type="button" variant="outline" disabled={busy} onClick={() => setRevision(n => n + 1)}>Reload fee acknowledgement</Button>
    </section>
}
