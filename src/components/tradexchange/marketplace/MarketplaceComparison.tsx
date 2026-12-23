"use client"
import type { SavedProvidersController } from '@/lib/useSavedProviders'
import { marketplaceVehicleJourney, type MarketplaceVehicle } from '@/lib/marketplaceVehicle'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { ProviderCard } from './ProviderCard'
import { QuotationPriceBreakdown } from './QuotationPriceBreakdown'
import { RoutingAttribution } from './RoutingAttribution'
import { discoveryKeys, compareProviders, compareSavedProviders, comparisonJourney, money, quotationErrorMessage, serviceCategories, serviceLabels, vehicleTypes, vehicleConditions, type ComparisonRequest, type ComparisonResult, type ServiceCategory } from '@/lib/tradeMarketplace'

function windowLabel(window: { startsAt: string; endsAt: string }) {
    const format = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
    return 'Provisional window from ' + format.format(new Date(window.startsAt)) + ' to ' + format.format(new Date(window.endsAt)) + ' (UK time)'
}
const field = 'mt-1 min-h-12 w-full rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] p-3 text-[var(--text-primary)]'
export function MarketplaceComparison({ query, geographyEnabled = false, selectedVehicle = {}, saved, savedOnly = false }: { query: URLSearchParams; geographyEnabled?: boolean; selectedVehicle?: MarketplaceVehicle; saved?: SavedProvidersController; savedOnly?: boolean }) {
    const [category, setCategory] = useState<ServiceCategory>(() => serviceCategories.includes(query.get('category') as ServiceCategory) ? query.get('category') as ServiceCategory : 'delivery')
    const [order, setOrder] = useState<'price' | 'nearest' | 'earliest'>('price')
    const orderLabel = order === 'earliest' ? 'Earliest availability first' : order === 'nearest' ? 'Nearest first' : 'Lowest total first'
    const [collection, setCollection] = useState(''), [destination, setDestination] = useState(''), [vehicle, setVehicle] = useState('')
    const [condition, setCondition] = useState('RUNNING'), [date, setDate] = useState('')
    const [storedResult, setResult] = useState<ComparisonResult | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState('')
    const modeKey = savedOnly ? 'saved:' + saved?.actorId + ':' + saved?.generation + ':' + saved?.version : 'all'
    const [resultMode, setResultMode] = useState(modeKey)
    const latestMode = useRef(modeKey); latestMode.current = modeKey
    const result = resultMode === modeKey ? storedResult : null
    const [clock, setClock] = useState(Date.now())
    const request = useRef(0), inFlight = useRef(false), submitted = useRef<ComparisonRequest | null>(null)
    const summary = useRef<HTMLParagraphElement>(null), failure = useRef<HTMLParagraphElement>(null)
    const pageFocus = useRef<HTMLElement | null>(null)
    const queryKey = query.toString()
    function invalidate() { pageFocus.current = null; request.current++; inFlight.current = false; submitted.current = null; setBusy(false); setResult(null); setError('') }
    useEffect(() => {
        invalidate()
        const params = new URLSearchParams(queryKey)
        setCategory(serviceCategories.includes(params.get('category') as ServiceCategory) ? params.get('category') as ServiceCategory : 'delivery')
        setCollection(params.get('collectionPostcode') || ''); setDestination(params.get('destinationPostcode') || ''); setVehicle(params.get('vehicleType') || '')
        const selectedCondition = params.get('vehicleCondition')
        if (vehicleConditions.includes(selectedCondition as typeof vehicleConditions[number])) setCondition(selectedCondition!)
    }, [queryKey])
    useEffect(() => { invalidate() }, [modeKey])
    useEffect(() => () => { request.current++ }, [])
    useEffect(() => {
        if (!result) return
        const remaining = Date.parse(result.expiresAt) - Date.now()
        if (!Number.isFinite(remaining) || remaining <= 0) return
        const timer = setTimeout(() => setClock(Date.now()), Math.min(remaining, 2_147_483_647))
        return () => clearTimeout(timer)
    }, [result, clock])
    useEffect(() => {
        const previous = pageFocus.current
        if (!previous || busy || !result && !error) return
        pageFocus.current = null
        // A removed page button loses focus to body. Do not interrupt someone who moved on.
        if (document.activeElement === document.body || document.activeElement === previous) (error ? failure : summary).current?.focus()
    }, [busy, result, error])
    async function calculate(event?: React.FormEvent, page = 1) {
        event?.preventDefault()
        if (inFlight.current || latestMode.current !== modeKey || savedOnly && (!saved?.actorId || !saved.ready || !saved.isCurrent(saved.actorId))) return
        pageFocus.current = !event && typeof document !== 'undefined' ? document.activeElement as HTMLElement : null
        const body: ComparisonRequest = !event && submitted.current ? { ...submitted.current, comparisonVersion: result?.comparisonVersion, page: String(page) } : {
            ...Object.fromEntries(discoveryKeys.filter(key => query.has(key)).map(key => [key, query.get(key)!])),
            ...(order === "price" ? {} : { comparisonOrder: order }), category, collectionPostcode: collection, vehicleType: vehicle,
            ...(category !== 'inspection' ? { destinationPostcode: destination, vehicleCondition: condition } : {}),
            ...(date ? { preferredDate: date } : {}), ...(query.get('name') ? { name: query.get('name')! } : {}), page: String(page),
        }
        const ticket = ++request.current
        inFlight.current = true; setBusy(true); setError(''); setResult(null)
        try {
            const next = await (savedOnly ? compareSavedProviders(body, saved!.actorId!) : compareProviders(body))
            if ((next.comparisonOrder ?? 'price') !== order) throw new Error('This comparison order is unavailable.')
            if (ticket === request.current && latestMode.current === modeKey && (!savedOnly || saved!.isCurrent(saved!.actorId!))) { submitted.current = body; setResultMode(modeKey); setResult(next); setClock(Date.now()) }
        } catch (e) { if (ticket === request.current && latestMode.current === modeKey && (!savedOnly || saved!.isCurrent(saved!.actorId!))) setError(quotationErrorMessage(e)) }
        finally { if (ticket === request.current && latestMode.current === modeKey) { inFlight.current = false; setBusy(false) } }
    }
    const expired = !!result && (!Number.isFinite(Date.parse(result.expiresAt)) || clock >= Date.parse(result.expiresAt))
    return <section aria-labelledby="compare-service-prices" className="space-y-5 rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] p-3 text-[var(--text-primary)] sm:p-5">
        <div><div className="mb-4 rounded-2xl border-l-4 border-[#e6323a] bg-[#111c31] p-5 text-white sm:p-7"><p className="mb-2 text-sm font-semibold uppercase tracking-wider text-[#fda4af]">TradeXchange / Journey calculator</p><h2 id="compare-service-prices" className="text-2xl font-bold sm:text-3xl">Compare prices for your journey</h2><p className="mt-2 text-base text-slate-100">One journey. Published provider prices. Your choice.</p></div>
            <p className="mt-2 text-base">Enter the details once to compare published prices from eligible businesses.{!saved?.actorId && ' Sign in to calculate.'} No booking or payment is made.</p>
            {discoveryKeys.some(key => query.has(key)) && <p className="mt-2 font-semibold">Provider location filters apply.</p>}
            {savedOnly && <p className="mt-2 font-semibold">Comparing providers saved for your account. Current eligibility and filters still apply.</p>}
            {query.get('name') && <p className="mt-2 font-semibold">Business filter: {query.get('name')}</p>}
        </div>
        <form onSubmit={event => void calculate(event)} onChange={invalidate} className="grid gap-4 rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] p-3 sm:grid-cols-2 sm:p-5 lg:grid-cols-3">
            <label className="text-sm font-semibold">Service<select className={field} value={category} onChange={e => setCategory(e.target.value as ServiceCategory)}>{serviceCategories.map(value => <option key={value} value={value}>{serviceLabels[value]}</option>)}</select></label>
            <label className="text-sm font-semibold">{category === 'inspection' ? 'Vehicle location postcode' : 'Collection postcode'}<input required maxLength={12} className={field} value={collection} onChange={e => setCollection(e.target.value)} /></label>
            {category !== 'inspection' && <label className="text-sm font-semibold">Destination postcode<input required maxLength={12} className={field} value={destination} onChange={e => setDestination(e.target.value)} /></label>}
            <label className="text-sm font-semibold">Vehicle type<select required className={field} value={vehicle} onChange={e => setVehicle(e.target.value)}><option value="">Choose vehicle type</option>{vehicleTypes.map(value => <option key={value} value={value}>{value.toLowerCase().replaceAll('_', ' ')}</option>)}</select></label>
            {category !== 'inspection' && <label className="text-sm font-semibold">Vehicle condition<select className={field} value={condition} onChange={e => setCondition(e.target.value)}><option value="RUNNING">Running and driveable</option><option value="NON_RUNNING">Non-running</option><option value="DAMAGED">Damaged</option></select></label>}
            <label className="text-sm font-semibold">Preferred service date (optional)<input type="date" className={field} value={date} onChange={e => setDate(e.target.value)} /></label>
            <label className="text-sm font-semibold">Compare by<select className={field} value={order} onChange={e => setOrder(e.target.value as typeof order)}>
                <option value="price">Lowest total first</option>{geographyEnabled && <option value="nearest">Nearest first</option>}<option value="earliest">Earliest availability first</option>
            </select></label>
            {order === 'earliest' && <p>Choose a date to check that day, or leave it blank to search the next 30 days including today. Times are provisional.</p>}
            {order === 'nearest' && <p>Nearest uses your chosen search location, or the vehicle postcode if none is selected. Straight-line distance is only for finding providers.</p>}
            <Button type="submit" disabled={busy || savedOnly && (!saved?.actorId || !saved.ready)} className="min-h-12 self-end bg-[#c91620] disabled:opacity-100 disabled:bg-[var(--bg-input)] disabled:text-[var(--text-primary)]">{busy ? 'Comparing prices…' : 'Compare published prices'}</Button>
        </form>
        <p ref={summary} tabIndex={-1} role="status" aria-atomic="true">{busy ? 'Calculating the same journey for eligible providers…' : result ? expired ? 'Comparison expired — calculate again' : `Page ${result.page}: ${result.total} ${result.details.category === 'inspection' ? 'package' : 'provider'} prices · ${orderLabel}` : ''}</p>
        {error && <p ref={failure} tabIndex={-1} role="alert" className="rounded-xl bg-red-50 p-4 text-red-900 dark:bg-red-950 dark:text-red-100">{error}</p>}
        {result && <div className="space-y-5">
            <div><h3 className="text-xl font-bold">{expired ? 'Comparison expired — calculate again' : result.total + (result.details.category === 'inspection' ? ' package prices' : ' provider prices') + ' · ' + orderLabel}</h3>
                <p className="mt-2">{result.message}</p>
                {!expired && <p className="mt-3 rounded-xl border border-[var(--border-default)] p-3 text-sm font-semibold">Comparison valid until <time dateTime={result.expiresAt}>{new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(result.expiresAt))} (UK time)</time>. Availability is provisional; this is not a booking.</p>}
                {(result.unavailablePriceCount || 0) > 0 && <p role="status" className="mt-2 font-semibold">{result.unavailablePriceCount} matching options could not be priced and are not included in these results.</p>}
                {result.discoveryAttribution && <p className="mt-2 text-sm">{result.discoveryAttribution}</p>}
                <p className="mt-2">{result.details.collectionPostcode}{result.details.destinationPostcode ? ' to ' + result.details.destinationPostcode : ''} · {result.details.vehicleType.toLowerCase().replaceAll('_', ' ')}</p>
                <RoutingAttribution routeMiles={result.routeMiles} attribution={result.attribution} />
                {result.routeMiles !== null && <p className="mt-2">Postcode estimate; full addresses may change the price.</p>}
                {result.details.category === 'inspection' && <p className="mt-2 font-semibold">Package scope varies. Compare the included checks and duration before choosing.</p>}
                <p className="mt-2">Working days are checked when a date is supplied. Capacity is confirmed separately.</p>
            </div>
            {!expired && result.items.length === 0 && <p>No eligible published prices match these details. Try another date, vehicle type or area.</p>}
            {!expired && <div className="grid gap-5 md:grid-cols-2">{result.items.map(item => <article key={item.provider.id + ':' + (item.package?.id || '')} className="space-y-3 rounded-2xl border border-[var(--border-default)] p-3">
                {item.window && <p className="p-2 text-base font-semibold">{windowLabel(item.window)}</p>}
                <div className="p-2"><div className="mb-4 rounded-xl border-l-4 border-[#e6323a] bg-[#111c31] p-4 text-white"><h4 className="text-base font-semibold">Estimated total</h4><p className="mt-1 break-words text-3xl font-bold tabular-nums">{money(item.price.grossPence)}</p><p className="mt-2 text-sm text-slate-100">Review the full breakdown below. Confirm the full address and availability before booking.</p></div>
                    <QuotationPriceBreakdown price={item.price} serviceLabel={item.package ? 'Package price' : 'Mileage / service charge'} showTotal={false} />
                    {item.package && <div className="mt-3"><p className="font-bold">{item.package.name} · {item.package.durationMinutes} minutes</p><p>{item.package.description}</p><ul className="mt-2 list-disc pl-5">{item.package.includedChecks.map(check => <li key={check}>{check}</li>)}</ul></div>}
                </div>
                <ProviderCard provider={item.provider} saved={saved} journey={marketplaceVehicleJourney(comparisonJourney(result, item), selectedVehicle)} />
            </article>)}</div>}
            {!expired && result.total > result.pageSize && <nav aria-label="Comparison pages" className="flex items-center justify-between gap-3">
                <Button variant="outline" className="disabled:opacity-100" disabled={busy || result.page <= 1} onClick={() => void calculate(undefined, result.page - 1)}>Previous</Button>
                <span>Page {result.page} of {Math.ceil(result.total / result.pageSize)}</span>
                <Button variant="outline" className="disabled:opacity-100" disabled={busy || result.page * result.pageSize >= result.total} onClick={() => void calculate(undefined, result.page + 1)}>Next</Button>
            </nav>}
        </div>}
    </section>
}