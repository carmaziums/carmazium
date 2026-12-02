"use client"
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/Button'
import { apiClient } from '@/lib/apiClient'
import { blankConfiguration, loadOfferings, saveOffering, serviceCategories, serviceLabels, marketplaceExperienceEnabled, type Capability, type OfferingConfiguration, type OfferingRevision, type ServiceCategory } from '@/lib/tradeMarketplace'
import { copyTransportSettings } from '@/lib/tradeMarketplaceEditing'
import { ServiceConfigurationEditor } from './ServiceConfigurationEditor'

const requirementLabels: Record<string, string> = { title: 'Service title', description: 'Service description', vehicleTypes: 'Supported vehicles', collectionCoverage: 'Collection / service coverage', destinationCoverage: 'Destination coverage', pricing: 'Your prices', inspectionPackages: 'Inspection packages', availability: 'Working hours', businessVerification: 'Shared business verification', serviceVerification: 'Current service approval and insurance', servicePaused: 'Enable this service', verifiedOperatingCoordinates: 'Verified operating-base coordinates', operatingPostcode: 'Postcode on existing business profile', advancedPricingAutomation: 'Automatic support for advanced pricing' }
export function ProviderServiceManager({ capabilities, businessUserId }: { capabilities: Capability[]; businessUserId?: string }) {
    const [rows, setRows] = useState<OfferingRevision[]>([])
    const [category, setCategory] = useState<ServiceCategory>('delivery')
    const [configuration, setConfiguration] = useState<OfferingConfiguration>(blankConfiguration('delivery'))
    const [loading, setLoading] = useState(true)
    const [busy, setBusy] = useState(false)
    const [dirty, setDirty] = useState(false)
    const [error, setError] = useState('')
    const [notice, setNotice] = useState('')
    const [editorKey, setEditorKey] = useState(0)
    const [copySource, setCopySource] = useState('')
    const [checking, setChecking] = useState(false)
    const [reasons, setReasons] = useState<string[] | null>(null)
    const capability = capabilities.find(c => c.serviceType === (category === 'inspection' ? 'INSPECTION' : 'DELIVERY'))
    const current = rows.find(r => r.category === category && r.capabilityId === capability?.id)
    useEffect(() => { let cancelled = false; loadOfferings().then(data => { if (!cancelled) { setRows(data); setConfiguration(data.find(r => r.category === 'delivery')?.configuration ?? blankConfiguration('delivery')) } }).catch(e => { if (!cancelled) setError(e.message || 'Could not load service settings.') }).finally(() => { if (!cancelled) setLoading(false) }); return () => { cancelled = true } }, [])
    useEffect(() => {
        if (!dirty) return
        const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
        const navigation = (event: MouseEvent) => {
            const link = (event.target as Element)?.closest?.('a[href]') as HTMLAnchorElement | null
            if (link && link.origin === window.location.origin && link.pathname !== window.location.pathname && !window.confirm('Leave without saving your service settings?')) { event.preventDefault(); event.stopPropagation() }
        }
        window.addEventListener('beforeunload', warn); document.addEventListener('click', navigation, true)
        return () => { window.removeEventListener('beforeunload', warn); document.removeEventListener('click', navigation, true) }
    }, [dirty])
    useEffect(() => {
        setReasons(null)
        if (!marketplaceExperienceEnabled || !current || dirty) return
        let stopped = false; setChecking(true)
        apiClient<{ data: { reasons: string[] } }>(`/services/marketplace/revisions/${current.id}/readiness`).then(result => { if (!stopped) setReasons(result.data.reasons) }).catch(() => { if (!stopped) setError('Publication checks are unavailable. Reload before publishing.') }).finally(() => { if (!stopped) setChecking(false) })
        return () => { stopped = true }
    }, [current?.id, dirty, capability?.status, capability?.verificationStatus, capability?.verificationExpiresAt])
    const choose = (next: ServiceCategory) => { setCategory(next); setCopySource(''); setEditorKey(k => k + 1); setConfiguration(rows.find(r => r.category === next)?.configuration ?? blankConfiguration(next)); setNotice(''); setReasons(null); setError('') }
    async function save(event: React.FormEvent) {
        event.preventDefault(); if (!capability) return; setBusy(true); setError(''); setNotice('')
        try { const row = await saveOffering(capability.id, category, current?.revision ?? 0, configuration); setRows(old => [...old.filter(r => !(r.category === category && r.capabilityId === capability.id)), row]); setConfiguration(row.configuration); setDirty(false); setReasons(row.missingFields); setNotice(`Saved revision ${row.revision}. These settings have not been published.`) }
        catch (e) { setError(e instanceof Error ? e.message : 'Could not save. Your changes remain in this form.') }
        finally { setBusy(false) }
    }
    async function publish(action: 'PUBLISH' | 'PAUSE') { if (!current) return; setBusy(true); setError(''); try { if (action === 'PUBLISH') { const check = await apiClient<{ data: { reasons: string[] } }>(`/services/marketplace/revisions/${current.id}/readiness`); setReasons(check.data.reasons); if (check.data.reasons.length) { setNotice('Complete the outstanding checks before publishing.'); return } } await apiClient(`/services/marketplace/revisions/${current.id}/publication`, { method: 'POST', body: JSON.stringify({ action }) }); setNotice(action === 'PUBLISH' ? 'Saved service revision published. Eligibility is checked again whenever customers browse or calculate.' : 'Service removed from new marketplace searches. Historical work is preserved.'); setReasons(null) } catch (e) { setError(e instanceof Error ? e.message : 'Publication update failed.') } finally { setBusy(false) } }
    return <section id="service-settings" className="rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] p-5 md:p-7 space-y-5 scroll-mt-24">
        <div><h2 className="text-2xl font-bold">Manage your services</h2><p className="mt-2 text-[var(--text-muted)]">Your existing business profile, logo and verification are reused across every service.</p></div>
        <p className="rounded-xl bg-blue-50 text-blue-950 dark:bg-blue-950 dark:text-blue-100 p-4">Prepare your fixed-price services here. Saving a draft does not publish it or change existing jobs.</p>
        <div className="flex flex-wrap gap-2" aria-label="Service category">{serviceCategories.map(c => <Button key={c} type="button" variant={category === c ? 'default' : 'outline'} aria-pressed={category === c} disabled={busy || loading || (dirty && c !== category)} onClick={() => choose(c)}>{serviceLabels[c]}</Button>)}</div>
        {dirty && <p className="text-sm">Save your changes before switching services, or <button type="button" className="underline" onClick={() => { setConfiguration(current?.configuration ?? blankConfiguration(category)); setDirty(false); setReasons(null); setEditorKey(k => k + 1) }}>discard unsaved changes</button>.</p>}
        {error && <p role="alert" className="rounded-xl bg-red-50 text-red-900 dark:bg-red-950 dark:text-red-100 p-4">{error}</p>}
        {notice && <p role="status" className="rounded-xl border border-[var(--border-default)] p-4">{notice}</p>}
        {loading ? <p role="status">Loading service settings…</p> : !capability ? <p>Activate {category === 'inspection' ? 'vehicle inspection' : 'transport'} in My Services above. Your existing account will be used.</p> : <form onSubmit={save} className="space-y-6"><fieldset disabled={busy} className="space-y-5">
            <p className="text-sm">{capability.status === 'APPROVED' && capability.verificationStatus === 'VERIFIED' ? 'Service approval is recorded. Publication checks confirm whether insurance and eligibility remain current.' : 'Service checks need attention before publication. Your existing business verification is reused.'} {current ? 'You have saved settings for this service.' : 'No saved prices yet.'}</p>
            {category !== 'inspection' && <div className="flex flex-wrap gap-3 items-end rounded-xl bg-[var(--bg-input)] p-4"><label className="text-sm font-semibold flex-1">Copy settings from another transport service<select className="mt-2 w-full min-h-11 rounded-xl border border-[var(--border-default)] bg-[var(--bg-card)] p-3" value={copySource} onChange={e => setCopySource(e.target.value)}><option value="">Choose a saved service</option>{rows.filter(r => r.category !== category && r.category !== 'inspection' && r.capabilityId === capability.id).map(r => <option key={r.id} value={r.id}>{serviceLabels[r.category]}</option>)}</select></label><Button type="button" variant="outline" disabled={!copySource || dirty} onClick={() => { const source = rows.find(r => r.id === copySource); if (!source) return; setConfiguration(copyTransportSettings(source.configuration, category, configuration.title || serviceLabels[category])); setDirty(true); setReasons(null); setEditorKey(k => k + 1); setNotice('Settings copied into this draft. Check the description, prices and coverage before saving. Approval and publication have not been copied.') }}>Copy settings</Button><p className="w-full text-sm text-[var(--text-muted)]">Copies prices, vehicles, description, coverage and availability. Each service keeps its own approval. Save or discard edits before copying.</p></div>}
            <ServiceConfigurationEditor key={`${category}:${current?.revision ?? 0}:${editorKey}`} category={category} value={configuration} onChange={value => { setConfiguration(value); setDirty(true); setReasons(null) }} />
            <div className="flex flex-wrap gap-3"><Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save service settings'}</Button></div>
        </fieldset></form>}
        {checking && !dirty && <p role="status">Checking publication requirements…</p>}
        {dirty && <p className="text-sm">Readiness will be checked automatically after saving these changes.</p>}
        {reasons !== null && <div className="space-y-2"><h3 className="font-bold">Ready to publish?</h3>{reasons.length ? <ul className="list-disc pl-5">{reasons.map(r => <li key={r}>{requirementLabels[r] || r}</li>)}</ul> : <p>Configuration complete. Current identity, insurance and service checks still apply.</p>}</div>}
        {marketplaceExperienceEnabled && current && <div className="flex flex-wrap gap-3"><Button type="button" disabled={busy || checking || dirty || reasons === null || reasons.length > 0} onClick={() => publish('PUBLISH')}>Publish saved service</Button><Button type="button" variant="outline" disabled={busy} onClick={() => publish('PAUSE')}>Pause marketplace service</Button>{businessUserId && <Link href={`/profile/${businessUserId}#service-${category}`} className="self-center font-semibold text-primary underline">View shared business profile</Link>}</div>}
    </section>
}
