"use client"
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Building2, Grid2X2, List, SlidersHorizontal, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { ResponsiveFilterPanel } from '@/components/ui/ResponsiveFilterPanel'
import { profileImageStyle } from '@/lib/profileImagePresentation'
import { coverageLabel, findProviders, money, serviceCategories, serviceLabels, vehicleTypes, type ProviderOffering, type ServiceCategory } from '@/lib/tradeMarketplace'

export function priceLabel(provider: ProviderOffering) {
    const model = provider.pricing?.model
    if (model?.kind === 'MILEAGE') return `${money(model.pencePerMile)} per mile`
    if (model?.kind === 'FIXED') return `Service price ${money(model.pricePence)}`
    if (provider.inspectionPackages.length) return `Packages from ${money(Math.min(...provider.inspectionPackages.map(p => p.pricing.model.kind === 'FIXED' ? p.pricing.model.pricePence : Infinity)))}`
    return 'Calculate your price'
}
export function ProviderCard({ provider, journey = '' }: { provider: ProviderOffering; journey?: string }) {
    const logo = provider.logo ? profileImageStyle(provider.logo, 'contain') : null
    return <Link href={`/profile/${provider.businessUserId}${journey ? `?${journey}` : ''}#service-${provider.category}`} className="group block shadow-sm transition-shadow hover:shadow-lg rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] p-5 hover:border-primary focus-visible:outline-2 focus-visible:outline-primary">
        <div className="flex gap-4 items-center">{logo ? <img src={logo.src} style={logo.style} alt={`${provider.businessName} logo`} loading="lazy" className="size-24 rounded-xl bg-white" /> : <span className="flex size-24 shrink-0 items-center justify-center rounded-xl bg-[var(--bg-input)]"><Building2 aria-hidden="true" /></span>}<div><h3 className="text-xl font-bold group-hover:text-primary">{provider.businessName}</h3><p className="text-sm text-[var(--text-muted)]">Operating postcode area: {provider.operatingArea || 'Not provided'}</p></div></div>
        <p className="mt-4 font-semibold">{serviceLabels[provider.category]}</p><p className="mt-1 text-sm text-[var(--text-muted)]">{provider.description}</p>
        <dl className="mt-4 space-y-2 text-sm"><div><dt className="font-semibold">{provider.category === 'inspection' ? 'Service coverage' : 'Collection coverage'}</dt><dd>{coverageLabel(provider.collectionCoverage)}</dd></div>{provider.category !== 'inspection' && <div><dt className="font-semibold">Destination coverage</dt><dd>{coverageLabel(provider.destinationCoverage)}</dd></div>}</dl>
        <p className="mt-4 text-xl font-bold">{priceLabel(provider)}</p>{provider.pricing && <p className="text-sm">Minimum {money(provider.pricing.minimumPence)} · Base charge {money(provider.pricing.basePence)} · {provider.pricing.tax.mode === 'NONE' ? 'No provider VAT' : provider.pricing.tax.mode === 'INCLUSIVE' ? 'VAT included' : 'VAT added at calculation'}</p>}
        <p className="mt-3 text-sm font-semibold">{provider.rating?.count && provider.rating.average != null ? `Overall account rating ${provider.rating.average.toFixed(1)}/5 (${provider.rating.count} ${provider.rating.count === 1 ? 'review' : 'reviews'})` : 'No account reviews yet'}</p>
        {provider.verified && <p className="mt-4 flex items-center gap-2 text-sm"><ShieldCheck size={17} aria-hidden="true" /> Verified {serviceLabels[provider.category].toLowerCase()} provider</p>}
        <p className="mt-2 text-sm text-[var(--text-muted)]">Choose a date to check working hours. Booking capacity is confirmed separately.</p><span className="mt-5 flex min-h-12 items-center justify-center rounded-xl bg-primary px-4 py-3 font-bold text-white">View Provider & Get Quote →</span>
    </Link>
}
const input = 'w-full mt-1 min-h-11 rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] p-3'
export function ServiceMarketplace({ initialCategory = 'delivery' }: { initialCategory?: ServiceCategory }) {
    const [category, setCategory] = useState<ServiceCategory>(initialCategory)
    const [name, setName] = useState(''), [collection, setCollection] = useState(''), [destination, setDestination] = useState(''), [vehicle, setVehicle] = useState('')
    const [query, setQuery] = useState(() => new URLSearchParams({ category: initialCategory, page: '1' }))
    const [result, setResult] = useState<{ items: ProviderOffering[]; total: number; page: number; pageSize: number } | null>(null)
    const [loading, setLoading] = useState(true), [error, setError] = useState(''), [filters, setFilters] = useState(false), [view, setView] = useState<'grid' | 'list'>('grid')
    const [restored, setRestored] = useState(false)
    const restoreTarget = useRef<{ query: string; scroll: number } | null>(null), scrollReady = useRef(false)
    useEffect(() => {
        try { const saved = JSON.parse(sessionStorage.getItem(`trade-marketplace:${initialCategory}`) || 'null'); if (saved && typeof saved.query === 'string') { restoreTarget.current = saved; const p = new URLSearchParams(saved.query); if (serviceCategories.includes(p.get('category') as ServiceCategory)) { setCategory(p.get('category') as ServiceCategory); setName(p.get('name') || ''); setCollection(p.get('collectionPostcode') || ''); setDestination(p.get('destinationPostcode') || ''); setVehicle(p.get('vehicleType') || ''); setQuery(p); setView(saved.view === 'list' ? 'list' : 'grid') } } } catch { /* Storage can be unavailable in private browsing. */ }
        setRestored(true)
    }, [initialCategory])
    useEffect(() => { if (!restored) return; const persist = () => { if (!scrollReady.current) return; try { sessionStorage.setItem(`trade-marketplace:${initialCategory}`, JSON.stringify({ query: query.toString(), view, scroll: window.scrollY })) } catch {} }; window.addEventListener('scroll', persist, { passive: true }); window.addEventListener('pagehide', persist); document.addEventListener('click', persist, true); return () => { window.removeEventListener('scroll', persist); window.removeEventListener('pagehide', persist); document.removeEventListener('click', persist, true) } }, [query, view, restored, initialCategory])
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
    useEffect(() => { let stopped = false; setLoading(true); setError(''); findProviders(query).then(data => { if (!stopped) setResult(data) }).catch(e => { if (!stopped) { setError(e.message || 'Unable to load providers.'); setResult(null) } }).finally(() => { if (!stopped) setLoading(false) }); return () => { stopped = true } }, [query])
    function search(event: React.FormEvent) { event.preventDefault(); const p = new URLSearchParams({ category, page: '1' }); if (name.trim()) p.set('name', name.trim()); if (collection.trim()) p.set('collectionPostcode', collection.trim()); if (destination.trim() && category !== 'inspection') p.set('destinationPostcode', destination.trim()); if (vehicle) p.set('vehicleType', vehicle); setQuery(p); setFilters(false) }
    function page(next: number) { const p = new URLSearchParams(query); p.set('page', String(next)); setQuery(p) }
    return <div className="mx-auto max-w-7xl px-5 pt-8 pb-24 space-y-6"><header><p className="font-semibold text-primary">TradeXchange · Find. Compare. Calculate. Book.</p><h1 className="mt-3 text-3xl sm:text-4xl font-black font-heading">{serviceLabels[query.get('category') as ServiceCategory || initialCategory]} providers</h1><p className="mt-4 text-lg text-[var(--text-muted)]">Browse verified businesses and calculate from their published prices.</p><p className="mt-3 rounded-xl border border-[var(--border-default)] p-3 text-sm">Marketplace preview. Price calculations are estimates; direct booking and checkout are not active.</p></header>
        <div className="flex gap-6 items-start"><ResponsiveFilterPanel pageScroll label="Service provider filters" open={filters} onClose={() => setFilters(false)}><form onSubmit={search} className="p-5 space-y-4 overflow-y-auto lg:overflow-visible"><h2 className="text-lg font-bold">Find a provider</h2><label className="block text-sm font-semibold">Service<select className={input} value={category} onChange={e => setCategory(e.target.value as ServiceCategory)}>{serviceCategories.map(c => <option key={c} value={c}>{serviceLabels[c]}</option>)}</select></label><label className="block text-sm font-semibold">Business name<input className={input} maxLength={120} value={name} onChange={e => setName(e.target.value)} /></label><label className="block text-sm font-semibold">{category === 'inspection' ? 'Vehicle postcode' : 'Collection postcode'}<input className={input} autoComplete="postal-code" value={collection} onChange={e => setCollection(e.target.value)} /></label>{category !== 'inspection' && <label className="block text-sm font-semibold">Destination postcode<input className={input} value={destination} onChange={e => setDestination(e.target.value)} /></label>}<label className="block text-sm font-semibold">Vehicle type<select className={input} value={vehicle} onChange={e => setVehicle(e.target.value)}><option value="">Any supported vehicle</option>{vehicleTypes.map(v => <option key={v} value={v}>{v.toLowerCase().replaceAll('_', ' ')}</option>)}</select></label><p className="text-sm text-[var(--text-muted)]">Collection and destination coverage are checked separately. Distance-radius search awaits verified operating locations.</p><Button type="submit" className="w-full">Apply filters</Button><Button type="button" variant="outline" className="w-full" onClick={() => { setCategory(initialCategory); setName(''); setCollection(''); setDestination(''); setVehicle(''); setQuery(new URLSearchParams({ category: initialCategory, page: '1' })) }}>Clear filters</Button><Button type="button" variant="outline" className="w-full lg:hidden" onClick={() => setFilters(false)}>Close filters</Button></form></ResponsiveFilterPanel>
        <div className="min-w-0 flex-1 space-y-5" aria-busy={loading}>
        <div className="flex items-center justify-between gap-3"><Button variant="outline" className="lg:hidden" onClick={() => setFilters(true)}><SlidersHorizontal size={18} /> Filters</Button><p className="text-sm">{result ? `${result.total} eligible services · Business name A–Z` : 'Provider search'}</p><div className="flex gap-2"><Button aria-label="Grid view" aria-pressed={view === 'grid'} variant={view === 'grid' ? 'default' : 'outline'} onClick={() => setView('grid')}><Grid2X2 size={18} /></Button><Button aria-label="List view" aria-pressed={view === 'list'} variant={view === 'list' ? 'default' : 'outline'} onClick={() => setView('list')}><List size={18} /></Button></div></div>
{loading ? <p role="status">Finding eligible providers…</p> : error ? <p role="alert" className="rounded-xl border border-red-400 p-5">{error}</p> : !result?.items.length ? <div className="rounded-2xl border border-[var(--border-default)] p-8"><h2 className="text-xl font-bold">No eligible providers found</h2><p className="mt-2 text-[var(--text-muted)]">Try another service or collection area. Businesses appear only after publishing complete settings and passing current verification.</p></div> : <div className={view === 'grid' ? 'grid gap-5 md:grid-cols-2' : 'grid gap-5'}>{result.items.map(p => <ProviderCard key={p.id} provider={p} journey={new URLSearchParams([...query.entries()].filter(([key]) => ['collectionPostcode', 'destinationPostcode', 'vehicleType'].includes(key))).toString()} />)}</div>}
        {!loading && result && result.total > result.pageSize && <nav aria-label="Provider pages" className="flex justify-between"><Button variant="outline" disabled={result.page <= 1} onClick={() => page(result.page - 1)}>Previous</Button><span>Page {result.page}</span><Button variant="outline" disabled={result.page * result.pageSize >= result.total} onClick={() => page(result.page + 1)}>Next</Button></nav>}</div></div>
    </div>
}
