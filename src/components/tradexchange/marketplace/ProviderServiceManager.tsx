"use client"
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/Button'
import { apiClient } from '@/lib/apiClient'
import { blankConfiguration, loadOfferings, saveOffering, serviceCategories, serviceLabels, marketplaceExperienceEnabled, type Capability, type OfferingConfiguration, type OfferingRevision, type ServiceCategory, type TransportSettings } from '@/lib/tradeMarketplace'
import { transportSettingsFromRows, transportConditionSettingsEditable } from '@/lib/tradeMarketplaceEditing'
import { TransportSettingsEditor } from './TransportSettingsEditor'
import { ServiceConfigurationEditor } from './ServiceConfigurationEditor'
import { ProviderFeeAcceptance } from './ProviderFeeAcceptance'

const requirementLabels: Record<string, string> = { title: 'Service title', description: 'Service description', vehicleTypes: 'Supported vehicles', collectionCoverage: 'Collection / service coverage', destinationCoverage: 'Destination coverage', pricing: 'Your prices', inspectionPackages: 'Inspection packages', availability: 'Working hours', businessVerification: 'Shared business verification', publicProfileVisibility: 'Enable public profile visibility in account preferences', serviceVerification: 'Current service approval and insurance', servicePaused: 'Enable this service', verifiedOperatingCoordinates: 'Verified operating-base coordinates', operatingPostcode: 'Postcode on existing business profile', advancedPricingAutomation: 'Automatic support for advanced pricing' }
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
    const [transport, setTransport] = useState<TransportSettings>({ defaults: blankConfiguration('delivery'), overrides: {} })
    const transportChangeRevision = useRef(0), renderedTransportRevision = transportChangeRevision.current
    const setTransportDraft = (next: TransportSettings) => { transportChangeRevision.current++; setTransport(next) }
    const [checking, setChecking] = useState(false)
    const [reasons, setReasons] = useState<string[] | null>(null)
    const capability = capabilities.find(c => c.serviceType === (category === 'inspection' ? 'INSPECTION' : 'DELIVERY'))
    const current = rows.find(r => r.category === category && r.capabilityId === capability?.id)
    useEffect(() => { let cancelled = false; loadOfferings().then(data => { if (!cancelled) { setRows(data); setTransportDraft(transportSettingsFromRows(data, blankConfiguration('delivery'))); setConfiguration(data.find(r => r.category === 'delivery')?.configuration ?? blankConfiguration('delivery')) } }).catch(e => { if (!cancelled) setError(e.message || 'Could not load service settings.') }).finally(() => { if (!cancelled) setLoading(false) }); return () => { cancelled = true } }, [])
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
    const choose = (next: ServiceCategory) => { setCategory(next); setTransportDraft(transportSettingsFromRows(rows, blankConfiguration('delivery'))); setEditorKey(k => k + 1); setConfiguration(rows.find(r => r.category === next)?.configuration ?? blankConfiguration(next)); setNotice(''); setReasons(null); setError('') }
    async function save(event: React.FormEvent) {
        event.preventDefault(); if (!capability || (category !== 'inspection' && (renderedTransportRevision !== transportChangeRevision.current || !transportConditionSettingsEditable(transport)))) return; setBusy(true); setError(''); setNotice('')
        try {
            if (category !== 'inspection') {
                const result = await apiClient<{ data: OfferingRevision[] }>(`/services/capabilities/${encodeURIComponent(capability.id)}/transport-settings`, { method: 'PUT', body: JSON.stringify({ settings: transport, expectedRevisions: Object.fromEntries(['delivery', 'collection', 'recovery'].map(c => [c, rows.find(r => r.capabilityId === capability.id && r.category === c)?.revision ?? 0])) }) })
                setRows(old => [...old.filter(r => r.capabilityId !== capability.id || r.category === 'inspection'), ...result.data]); setTransportDraft(transportSettingsFromRows(result.data, transport.defaults)); setNotice('Shared transportation settings and service overrides saved together. Publication remains separate for each service.')
            } else {
                const row = await saveOffering(capability.id, category, current?.revision ?? 0, configuration); setRows(old => [...old.filter(r => !(r.category === category && r.capabilityId === capability.id)), row]); setConfiguration(row.configuration); setNotice(`Saved revision ${row.revision}. These settings have not been published.`)
            }
            setDirty(false); setReasons(null)
        }
        catch (e) { setError(e instanceof Error ? e.message : 'Could not save. Your changes remain in this form.') }
        finally { setBusy(false) }
    }
    async function publish(action: 'PUBLISH' | 'PAUSE') { if (!current) return; setBusy(true); setError(''); try { if (action === 'PUBLISH') { const check = await apiClient<{ data: { reasons: string[] } }>(`/services/marketplace/revisions/${current.id}/readiness`); setReasons(check.data.reasons); if (check.data.reasons.length) { setNotice('Complete the outstanding checks before publishing.'); return } } await apiClient(`/services/marketplace/revisions/${current.id}/publication`, { method: 'POST', body: JSON.stringify({ action }) }); setNotice(action === 'PUBLISH' ? 'Saved service revision published. Eligibility is checked again whenever customers browse or calculate.' : 'Service removed from new marketplace searches. Historical work is preserved.'); setReasons(null) } catch (e) { setError(e instanceof Error ? e.message : 'Publication update failed.') } finally { setBusy(false) } }
    return <section id="service-settings" className="rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] p-5 md:p-7 space-y-5 scroll-mt-24">
        <div><h2 className="text-2xl font-bold">Manage your services</h2><p className="mt-2 text-[var(--text-muted)]">Your existing business profile, logo and verification are reused across every service.</p></div>
        <p className="rounded-xl bg-blue-50 text-blue-950 dark:bg-blue-950 dark:text-blue-100 p-4">Prepare your fixed-price services here. Saving a draft does not publish it or change existing jobs.</p>
        {businessUserId && <ProviderFeeAcceptance actorId={businessUserId}/>}
        <div className="flex flex-wrap gap-2" aria-label="Service category">{(['delivery', 'inspection'] as const).map(c => <Button key={c} type="button" variant={(category === 'inspection') === (c === 'inspection') ? 'default' : 'outline'} aria-pressed={(category === 'inspection') === (c === 'inspection')} disabled={busy || loading || dirty} onClick={() => choose(c)}>{c === 'delivery' ? 'Transportation' : 'Inspection'}</Button>)}</div>
        {dirty && <p className="text-sm">Save your changes before switching services, or <button type="button" className="underline" onClick={() => { setConfiguration(current?.configuration ?? blankConfiguration(category)); setTransportDraft(transportSettingsFromRows(rows, blankConfiguration('delivery'))); setDirty(false); setReasons(null); setEditorKey(k => k + 1) }}>discard unsaved changes</button>.</p>}
        {error && <p role="alert" className="rounded-xl bg-red-50 text-red-900 dark:bg-red-950 dark:text-red-100 p-4">{error}</p>}
        {notice && <p role="status" className="rounded-xl border border-[var(--border-default)] p-4">{notice}</p>}
        {loading ? <p role="status">Loading service settings…</p> : !capability ? <p>Activate {category === 'inspection' ? 'vehicle inspection' : 'transport'} in My Services above. Your existing account will be used.</p> : <form onSubmit={save} className="space-y-6"><fieldset disabled={busy} className="space-y-5">
            <p className="text-sm">{capability.status === 'APPROVED' && capability.verificationStatus === 'VERIFIED' ? 'Service approval is recorded. Publication checks confirm whether insurance and eligibility remain current.' : 'Service checks need attention before publication. Your existing business verification is reused.'} {current ? 'You have saved settings for this service.' : 'No saved prices yet.'}</p>
            {category !== 'inspection' ? <TransportSettingsEditor key={editorKey} value={transport} onChange={value => { setTransportDraft(value); setDirty(true); setReasons(null) }} /> : <ServiceConfigurationEditor key={`${category}:${current?.revision ?? 0}:${editorKey}`} category={category} value={configuration} onChange={value => { setConfiguration(value); setDirty(true); setReasons(null) }} />}
            <div className="flex flex-wrap gap-3"><Button type="submit" disabled={busy || (category !== 'inspection' && !transportConditionSettingsEditable(transport))}>{busy ? 'Saving…' : category === 'inspection' ? 'Save inspection settings' : 'Save transportation settings'}</Button></div>
        </fieldset></form>}
        {category !== 'inspection' && <label className="block text-sm font-semibold">Service publication checks<select disabled={dirty || busy} className="mt-2 block w-full min-h-11 rounded-xl border bg-[var(--bg-input)] p-3" value={category} onChange={e => choose(e.target.value as ServiceCategory)}>{serviceCategories.filter(c => c !== 'inspection').map(c => <option key={c} value={c}>{serviceLabels[c]}</option>)}</select></label>}
        {checking && !dirty && <p role="status">Checking publication requirements…</p>}
        {dirty && <p className="text-sm">Readiness will be checked automatically after saving these changes.</p>}
        {reasons !== null && <div className="space-y-2"><h3 className="font-bold">Ready to publish?</h3>{reasons.length ? <ul className="list-disc pl-5">{reasons.map(r => <li key={r}>{requirementLabels[r] || r}</li>)}</ul> : <p>Configuration complete. Current identity, insurance and service checks still apply.</p>}</div>}
        {marketplaceExperienceEnabled && current && <div className="flex flex-wrap gap-3"><Button type="button" disabled={busy || checking || dirty || reasons === null || reasons.length > 0} onClick={() => publish('PUBLISH')}>Publish saved service</Button><Button type="button" variant="outline" disabled={busy} onClick={() => publish('PAUSE')}>Pause marketplace service</Button>{businessUserId && <Link href={`/profile/${businessUserId}#service-${category}`} className="self-center font-semibold text-primary underline">View shared business profile</Link>}</div>}
    </section>
}
