"use client"
import Link from 'next/link'
import { useSavedProviders } from '@/lib/useSavedProviders'
import { marketplaceVehicleJourney, type MarketplaceVehicle } from '@/lib/marketplaceVehicle'
import { useEffect, useRef, useState } from 'react'
import { Grid2X2, List, SlidersHorizontal } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { ProviderCard } from './ProviderCard'
import { SavedProvidersManager } from './SavedProvidersManager'
import { ProviderLocationFilters } from './ProviderLocationFilters'
import { MarketplaceComparison } from './MarketplaceComparison'
import { ResponsiveFilterPanel } from '@/components/ui/ResponsiveFilterPanel'
import { restoredDiscoveryFilters, discoveryParams, discoveryKeys, type DiscoveryFilters, findProviders, findSavedProviders, serviceCategories, serviceLabels, vehicleTypes, vehicleConditions, vehicleConditionLabels, type ProviderOffering, type ServiceCategory } from '@/lib/tradeMarketplace'

export { priceLabel, ProviderCard } from './ProviderCard'
const geographyEnabled = process.env.NEXT_PUBLIC_TRADEXCHANGE_DISCOVERY_GEOGRAPHY_ENABLED === 'true'
const input = 'w-full mt-1 min-h-11 rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] p-3'
export function ServiceMarketplace({ initialCategory = 'delivery', selectedVehicle = {} }: { initialCategory?: ServiceCategory; selectedVehicle?: MarketplaceVehicle }) {
    const saved = useSavedProviders(), [savedOnly, setSavedOnly] = useState(false)
    useEffect(() => { if (!saved.actorId) setSavedOnly(false) }, [saved.actorId])
    const [selfCollection, setSelfCollection] = useState(false)
    const [geography, setGeography] = useState<DiscoveryFilters>({}), [locationReset, setLocationReset] = useState(0)
    const [category, setCategory] = useState<ServiceCategory>(initialCategory)
    const [name, setName] = useState(''), [collection, setCollection] = useState(''), [destination, setDestination] = useState(''), [vehicle, setVehicle] = useState('')
    const [condition, setCondition] = useState('')
    const [query, setQuery] = useState(() => new URLSearchParams({ category: initialCategory, page: '1' }))
    const [loadedResult, setResult] = useState<{ items: ProviderOffering[]; total: number; page: number; pageSize: number; discoveryAttribution?: string | null } | null>(null)
    const modeKey = savedOnly ? 'saved:' + saved.actorId + ':' + saved.generation + ':' + saved.version : 'all'
    const resultKey = query.toString() + ':' + modeKey, [loadedKey, setLoadedKey] = useState('')
    const result = loadedKey === resultKey ? loadedResult : null
    const returnParams = new URLSearchParams(marketplaceVehicleJourney(query.toString(), selectedVehicle))
    if (initialCategory === 'collection' || initialCategory === 'recovery') returnParams.set('kind', initialCategory)
    const signInReturn = '/services/' + (initialCategory === 'inspection' ? 'inspection' : 'delivery') + '?' + returnParams.toString()
    const [loading, setLoading] = useState(true), [error, setError] = useState(''), [filters, setFilters] = useState(false), [view, setView] = useState<'grid' | 'list'>('grid')
    const [restored, setRestored] = useState(false)
    const resultsSummary = useRef<HTMLParagraphElement>(null), resultsError = useRef<HTMLParagraphElement>(null)
    const pageFocus = useRef<{ key: string; previous: HTMLElement; ready: boolean } | null>(null)
    const restoreTarget = useRef<{ query: string; scroll: number } | null>(null), scrollReady = useRef(false)
    useEffect(() => {
        try { const saved = JSON.parse(sessionStorage.getItem(`trade-marketplace:${initialCategory}`) || 'null'); if (saved && typeof saved.query === 'string') { restoreTarget.current = saved; const p = new URLSearchParams(saved.query); if (serviceCategories.includes(p.get('category') as ServiceCategory)) { setCategory(p.get('category') as ServiceCategory); setName(p.get('name') || ''); setCollection(p.get('collectionPostcode') || ''); setDestination(p.get('destinationPostcode') || ''); setVehicle(p.get('vehicleType') || ''); const savedCondition = p.get('vehicleCondition'); setCondition(vehicleConditions.includes(savedCondition as typeof vehicleConditions[number]) ? savedCondition! : ''); if (p.get('category') === 'inspection' || !vehicleConditions.includes(savedCondition as typeof vehicleConditions[number])) p.delete('vehicleCondition'); if (geographyEnabled) setGeography(restoredDiscoveryFilters(p)); else for (const key of discoveryKeys) p.delete(key); setQuery(p); setView(saved.view === 'list' ? 'list' : 'grid') } } } catch { /* Storage can be unavailable in private browsing. */ }
        setRestored(true)
    }, [initialCategory])
    useEffect(() => {
        if (!restored) return
        const submitted = query.toString()
        const persist = () => {
            // Hidden tabs can defer animation frames indefinitely. Save the submitted
            // filters now, keeping the previous scroll offset until layout is ready.
            const previous = restoreTarget.current
            const scroll = scrollReady.current ? window.scrollY
                : previous?.query === submitted && Number.isFinite(previous.scroll) ? previous.scroll : 0
            try {
                sessionStorage.setItem(`trade-marketplace:${initialCategory}`, JSON.stringify({ query: submitted, view, scroll }))
            } catch { /* Storage can be unavailable in private browsing. */ }
        }
        persist()
        window.addEventListener('scroll', persist, { passive: true })
        window.addEventListener('pagehide', persist)
        document.addEventListener('click', persist, true)
        return () => {
            window.removeEventListener('scroll', persist)
            window.removeEventListener('pagehide', persist)
            document.removeEventListener('click', persist, true)
        }
    }, [query, view, restored, initialCategory])
    useEffect(() => {
        if (!restored || loading || !result || scrollReady.current) return
        const saved = restoreTarget.current
        let second = 0
        const first = requestAnimationFrame(() => { second = requestAnimationFrame(() => {
            if (saved?.query === query.toString() && Number.isFinite(saved.scroll)) window.scrollTo({ top: saved.scroll, behavior: 'instant' })
            scrollReady.current = true
        }) })
        return () => { cancelAnimationFrame(first); cancelAnimationFrame(second) }
    }, [restored, loading, result, query])
    useEffect(() => {
        let stopped = false
        const actor = saved.actorId, current = () => !stopped && (!savedOnly || !!actor && saved.isCurrent(actor))
        setLoading(true); setError(''); setResult(null)
        if (savedOnly && (!actor || !saved.ready)) { setLoading(saved.loading); return () => { stopped = true } }
        const request = savedOnly ? findSavedProviders(query, actor!) : findProviders(query)
        request.then(data => { if (current()) { setResult(data); setLoadedKey(resultKey) } })
            .catch(e => { if (current()) { setError(e.message || 'Unable to load providers.'); setResult(null) } })
            .finally(() => { if (current()) { if (pageFocus.current?.key === query.toString()) pageFocus.current.ready = true; setLoading(false) } })
        return () => { stopped = true }
    }, [query, modeKey, savedOnly && saved.ready, savedOnly && saved.loading])
    useEffect(() => {
        const pending = pageFocus.current
        if (!pending || !pending.ready || loading || pending.key !== query.toString() || !result && !error) return
        pageFocus.current = null
        if (document.activeElement === document.body || document.activeElement === pending.previous) (error ? resultsError : resultsSummary).current?.focus()
    }, [loading, result, error, query])
    function search(event: React.FormEvent) { event.preventDefault(); pageFocus.current = null; const p = new URLSearchParams({ category, page: '1' }); if (name.trim()) p.set('name', name.trim()); if (collection.trim()) p.set('collectionPostcode', collection.trim()); if (destination.trim() && category !== 'inspection') p.set('destinationPostcode', destination.trim()); if (vehicle) p.set('vehicleType', vehicle); if (category !== 'inspection' && vehicleConditions.includes(condition as typeof vehicleConditions[number])) p.set('vehicleCondition', condition); if (geographyEnabled) for (const [key, value] of Object.entries(discoveryParams(geography))) p.set(key, value); setQuery(p); setFilters(false) }
    function page(next: number) { const p = new URLSearchParams(query); p.set('page', String(next)); pageFocus.current = typeof document !== 'undefined' ? { key: p.toString(), previous: document.activeElement as HTMLElement, ready: false } : null; setQuery(p) }
    if (selfCollection) return <section className="mx-auto max-w-3xl p-6 space-y-4"><h1 className="text-2xl font-bold">Collect the vehicle yourself</h1><p>Arrange a collection time and location directly with the seller. No TradeXchange booking or transport payment is needed.</p><p>This choice does not mark the vehicle collected. After paying the seller and receiving the vehicle, open your purchase and select “I’ve collected this car”.</p><Button onClick={() => setSelfCollection(false)}>Find a transport provider</Button></section>
    return <div className="min-h-screen mx-auto max-w-7xl px-5 pt-8 pb-24 space-y-6"><header><p className="font-semibold text-primary">TradeXchange · Find. Compare. Calculate. Book.</p><h1 className="mt-3 text-3xl sm:text-4xl font-black font-heading">{serviceLabels[query.get('category') as ServiceCategory || initialCategory]} providers</h1><p className="mt-4 text-lg text-[var(--text-muted)]">Browse verified businesses and calculate from their published prices.</p><p className="mt-3 rounded-xl border border-[var(--border-default)] p-3 text-sm">Marketplace preview. Price calculations are estimates; direct booking and checkout are not active.</p></header>
        {selectedVehicle.listingId && <section className="rounded-xl border border-[var(--border-default)] p-4 space-y-3" aria-label="Selected vehicle"><p className="font-semibold">Selected vehicle: {selectedVehicle.vehicleDetails || selectedVehicle.vehicleRegistration || "CarMazium listing"}</p>{query.get("category") !== "inspection" && <Button variant="outline" onClick={() => setSelfCollection(true)}>I’m collecting this car myself</Button>}</section>}
        <section aria-label="Saved providers" className="rounded-xl border border-[var(--border-default)] p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-3"><Button type="button" variant={savedOnly ? 'default' : 'outline'} aria-pressed={savedOnly} disabled={!saved.actorId || !saved.ready}
                onClick={() => { if (!saved.actorId || !saved.ready || !saved.isCurrent(saved.actorId)) return; setSavedOnly(value => !value); const next = new URLSearchParams(query); next.set('page', '1'); setQuery(next); pageFocus.current = null }}>Saved providers</Button>
                {saved.actorId ? <Button type="button" variant="outline" disabled={saved.loading || saved.pending.size > 0} onClick={() => void saved.refresh()}>Refresh saved providers</Button>
                    : !saved.authLoading && <Link href={'/auth/login?redirect=' + encodeURIComponent(signInReturn)} className="font-semibold text-primary underline">Sign in to use saved providers</Link>}</div>
            <p className="text-sm">Saved for your account. This is not shared with your business. Unavailable providers remain saved but do not appear in searches.</p>
            {saved.error && <p role="alert" className="text-sm">{saved.error}</p>}
            <SavedProvidersManager key={saved.generation} saved={saved} visibleProviders={result?.items ?? []}/>
        </section>
        <MarketplaceComparison geographyEnabled={geographyEnabled} query={query} selectedVehicle={selectedVehicle} saved={saved} savedOnly={savedOnly} />
        <div className="flex gap-6 items-start"><div className="contents lg:block lg:w-72 lg:shrink-0"><ResponsiveFilterPanel pageScroll label="Service provider filters" open={filters} onClose={() => setFilters(false)}><form onSubmit={search} className="p-5 space-y-4 overflow-y-auto lg:overflow-visible"><h2 className="text-lg font-bold">Find a provider</h2><label className="block text-sm font-semibold">Service<select className={input} value={category} onChange={e => setCategory(e.target.value as ServiceCategory)}>{serviceCategories.map(c => <option key={c} value={c}>{serviceLabels[c]}</option>)}</select></label><label className="block text-sm font-semibold">Business name<input className={input} maxLength={120} value={name} onChange={e => setName(e.target.value)} /></label><label className="block text-sm font-semibold">{category === 'inspection' ? 'Vehicle postcode' : 'Collection postcode'}<input className={input} autoComplete="postal-code" value={collection} onChange={e => setCollection(e.target.value)} /></label>{category !== 'inspection' && <label className="block text-sm font-semibold">Destination postcode<input className={input} value={destination} onChange={e => setDestination(e.target.value)} /></label>}<label className="block text-sm font-semibold">Vehicle type<select className={input} value={vehicle} onChange={e => setVehicle(e.target.value)}><option value="">Any supported vehicle</option>{vehicleTypes.map(v => <option key={v} value={v}>{v.toLowerCase().replaceAll('_', ' ')}</option>)}</select></label>{category !== 'inspection' && <label className="block text-sm font-semibold">Vehicle condition<select className={input} value={condition} onChange={e => setCondition(e.target.value)}><option value="">Any supported condition</option>{vehicleConditions.map(value => <option key={value} value={value}>{vehicleConditionLabels[value]}</option>)}</select></label>}{geographyEnabled && <ProviderLocationFilters key={locationReset} value={geography} onChange={setGeography} />}<p className="text-sm text-[var(--text-muted)]">Collection and destination coverage are checked separately.</p><Button type="submit" className="w-full">Apply filters</Button><Button type="button" variant="outline" className="w-full" onClick={() => { pageFocus.current = null; setGeography({}); setLocationReset(v => v + 1); setCategory(initialCategory); setName(''); setCollection(''); setDestination(''); setVehicle(''); setCondition(''); setSavedOnly(false); setQuery(new URLSearchParams({ category: initialCategory, page: '1' })) }}>Clear filters</Button><Button type="button" variant="outline" className="w-full lg:hidden" onClick={() => setFilters(false)}>Close filters</Button></form></ResponsiveFilterPanel></div>
        <div className="min-w-0 flex-1 space-y-5" aria-busy={loading}>
        <div className="flex flex-wrap items-center justify-between gap-3"><Button variant="outline" className="lg:hidden" onClick={() => setFilters(true)}><SlidersHorizontal size={18} /> Filters</Button><p ref={resultsSummary} tabIndex={-1} role="status" aria-atomic="true" className="text-sm">{loading ? 'Finding eligible providers…' : result ? `Page ${result.page}: ${result.total} eligible services · ${query.get('sort') === 'nearest' ? 'Nearest first' : 'Business name A–Z'}` : 'Provider search'}</p><div className="flex gap-2"><Button aria-label="Grid view" aria-pressed={view === 'grid'} variant={view === 'grid' ? 'default' : 'outline'} onClick={() => setView('grid')}><Grid2X2 size={18} /></Button><Button aria-label="List view" aria-pressed={view === 'list'} variant={view === 'list' ? 'default' : 'outline'} onClick={() => setView('list')}><List size={18} /></Button></div></div>
{loading ? null : error ? <p ref={resultsError} tabIndex={-1} role="alert" className="rounded-xl border border-red-400 p-5">{error}</p> : !result?.items.length ? <div className="rounded-2xl border border-[var(--border-default)] p-8"><h2 className="text-xl font-bold">No eligible providers found</h2><p className="mt-2 text-[var(--text-muted)]">Try another service or collection area. Businesses appear only after publishing complete settings and passing current verification.</p></div> : <div className={view === 'grid' ? 'grid gap-5 md:grid-cols-2' : 'grid gap-5'}>{result.items.map(p => <ProviderCard key={p.id} provider={p} saved={saved} journey={marketplaceVehicleJourney(query.toString(), selectedVehicle)} />)}</div>}
        {!loading && result?.discoveryAttribution && <p className="text-sm text-[var(--text-secondary)]">{result.discoveryAttribution}</p>}
        {!loading && result && result.total > result.pageSize && <nav aria-label="Provider pages" className="flex justify-between"><Button variant="outline" disabled={result.page <= 1} onClick={() => page(result.page - 1)}>Previous</Button><span>Page {result.page}</span><Button variant="outline" disabled={result.page * result.pageSize >= result.total} onClick={() => page(result.page + 1)}>Next</Button></nav>}</div></div>
    </div>
}