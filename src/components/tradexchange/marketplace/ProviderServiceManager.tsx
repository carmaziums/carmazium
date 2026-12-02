"use client"
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/Button'
import { apiClient } from '@/lib/apiClient'
import { blankConfiguration, loadOfferings, saveOffering, serviceCategories, serviceLabels, marketplaceExperienceEnabled, type Capability, type OfferingConfiguration, type OfferingRevision, type ServiceCategory } from '@/lib/tradeMarketplace'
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
    const [reasons, setReasons] = useState<string[] | null>(null)
    const capability = capabilities.find(c => c.serviceType === (category === 'inspection' ? 'INSPECTION' : 'DELIVERY'))
    const current = rows.find(r => r.category === category && r.capabilityId === capability?.id)
    useEffect(() => { let cancelled = false; loadOfferings().then(data => { if (!cancelled) { setRows(data); setConfiguration(data.find(r => r.category === 'delivery')?.configuration ?? blankConfiguration('delivery')) } }).catch(e => { if (!cancelled) setError(e.message || 'Could not load service settings.') }).finally(() => { if (!cancelled) setLoading(false) }); return () => { cancelled = true } }, [])
    const choose = (next: ServiceCategory) => { setCategory(next); setConfiguration(rows.find(r => r.category === next)?.configuration ?? blankConfiguration(next)); setNotice(''); setReasons(null); setError('') }
    async function save(event: React.FormEvent) {
        event.preventDefault(); if (!capability) return; setBusy(true); setError(''); setNotice('')
        try { const row = await saveOffering(capability.id, category, current?.revision ?? 0, configuration); setRows(old => [...old.filter(r => !(r.category === category && r.capabilityId === capability.id)), row]); setConfiguration(row.configuration); setDirty(false); setReasons(row.missingFields); setNotice(`Saved revision ${row.revision}. These settings have not been published.`) }
        catch (e) { setError(e instanceof Error ? e.message : 'Could not save. Your changes remain in this form.') }
        finally { setBusy(false) }
    }
    async function readiness() { if (!current) return; setBusy(true); setError(''); try { const result = await apiClient<{ data: { reasons: string[] } }>(`/services/marketplace/revisions/${current.id}/readiness`); setReasons(result.data.reasons); setNotice(result.data.reasons.length ? 'Complete the requirements below before publishing.' : 'This saved revision meets the current publication checks.') } catch (e) { setError(e instanceof Error ? e.message : 'Readiness check failed.') } finally { setBusy(false) } }
    async function publish(action: 'PUBLISH' | 'PAUSE') { if (!current) return; setBusy(true); setError(''); try { await apiClient(`/services/marketplace/revisions/${current.id}/publication`, { method: 'POST', body: JSON.stringify({ action }) }); setNotice(action === 'PUBLISH' ? 'Saved service revision published. Eligibility is checked again whenever customers browse or calculate.' : 'Service removed from new marketplace searches. Historical work is preserved.'); setReasons(null) } catch (e) { setError(e instanceof Error ? e.message : 'Publication update failed.') } finally { setBusy(false) } }
    return <section id="service-settings" className="rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] p-5 md:p-7 space-y-5 scroll-mt-24">
        <div><h2 className="text-2xl font-bold">Service prices, coverage and availability</h2><p className="mt-2 text-[var(--text-muted)]">Your existing business profile, logo and verification are reused across every service.</p></div>
        <p className="rounded-xl bg-blue-50 text-blue-950 dark:bg-blue-950 dark:text-blue-100 p-4">Prepare your fixed-price services here. Saving a draft does not publish it or change existing jobs.</p>
        <div className="flex flex-wrap gap-2" aria-label="Service category">{serviceCategories.map(c => <Button key={c} type="button" variant={category === c ? 'default' : 'outline'} aria-pressed={category === c} disabled={busy || loading || (dirty && c !== category)} onClick={() => choose(c)}>{serviceLabels[c]}</Button>)}</div>
        {dirty && <p className="text-sm">Save your changes before switching services, or <button type="button" className="underline" onClick={() => { setConfiguration(current?.configuration ?? blankConfiguration(category)); setDirty(false); setReasons(null) }}>discard unsaved changes</button>.</p>}
        {error && <p role="alert" className="rounded-xl bg-red-50 text-red-900 dark:bg-red-950 dark:text-red-100 p-4">{error}</p>}
        {notice && <p role="status" className="rounded-xl border border-[var(--border-default)] p-4">{notice}</p>}
        {loading ? <p role="status">Loading service settings…</p> : !capability ? <p>Activate {category === 'inspection' ? 'vehicle inspection' : 'transport'} in My Services above. Your existing account will be used.</p> : <form onSubmit={save} className="space-y-6"><fieldset disabled={busy} className="space-y-5">
            <p className="text-sm">Service approval: {capability.status.toLowerCase()}. Verification: {(capability.verificationStatus || 'not submitted').toLowerCase().replaceAll('_', ' ')}. {current ? `Saved revision ${current.revision}.` : 'No saved prices yet.'}</p>
            <ServiceConfigurationEditor key={`${category}:${current?.revision ?? 0}`} category={category} value={configuration} onChange={value => { setConfiguration(value); setDirty(true); setReasons(null) }} />
            <div className="flex flex-wrap gap-3"><Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save service settings'}</Button>{marketplaceExperienceEnabled && <Button type="button" variant="outline" disabled={!current || dirty || busy} onClick={readiness}>Check publication requirements</Button>}</div>
        </fieldset></form>}
        {reasons !== null && <div className="space-y-2"><h3 className="font-bold">Publication requirements</h3>{reasons.length ? <ul className="list-disc pl-5">{reasons.map(r => <li key={r}>{requirementLabels[r] || r}</li>)}</ul> : <p>Configuration complete. Current identity, insurance and service checks still apply.</p>}</div>}
        {marketplaceExperienceEnabled && current && <div className="flex flex-wrap gap-3"><Button type="button" disabled={busy || dirty || reasons === null || reasons.length > 0} onClick={() => publish('PUBLISH')}>Publish saved service</Button><Button type="button" variant="outline" disabled={busy} onClick={() => publish('PAUSE')}>Pause marketplace service</Button>{businessUserId && <Link href={`/profile/${businessUserId}#service-${category}`} className="self-center font-semibold text-primary underline">View shared business profile</Link>}</div>}
    </section>
}
