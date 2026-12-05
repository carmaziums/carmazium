"use client"
import { marketplaceVehicleJourney, type MarketplaceVehicle } from '@/lib/marketplaceVehicle'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { ProviderCard } from './ProviderCard'
import { QuotationPriceBreakdown } from './QuotationPriceBreakdown'
import { RoutingAttribution } from './RoutingAttribution'
import { discoveryKeys, compareProviders, comparisonJourney, money, quotationErrorMessage, serviceCategories, serviceLabels, vehicleTypes, type ComparisonRequest, type ComparisonResult, type ServiceCategory } from '@/lib/tradeMarketplace'

const field = 'mt-1 min-h-12 w-full rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] p-3 text-[var(--text-primary)]'
export function MarketplaceComparison({ query, selectedVehicle = {} }: { query: URLSearchParams; selectedVehicle?: MarketplaceVehicle }) {
    const [category, setCategory] = useState<ServiceCategory>('delivery')
    const [collection, setCollection] = useState(''), [destination, setDestination] = useState(''), [vehicle, setVehicle] = useState('')
    const [condition, setCondition] = useState('RUNNING'), [date, setDate] = useState('')
    const [result, setResult] = useState<ComparisonResult | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState('')
    const [clock, setClock] = useState(Date.now())
    const request = useRef(0), inFlight = useRef(false), submitted = useRef<ComparisonRequest | null>(null)
    const queryKey = query.toString()
    function invalidate() { request.current++; inFlight.current = false; submitted.current = null; setBusy(false); setResult(null); setError('') }
    useEffect(() => {
        invalidate()
        const params = new URLSearchParams(queryKey)
        setCategory(serviceCategories.includes(params.get('category') as ServiceCategory) ? params.get('category') as ServiceCategory : 'delivery')
        setCollection(params.get('collectionPostcode') || ''); setDestination(params.get('destinationPostcode') || ''); setVehicle(params.get('vehicleType') || '')
    }, [queryKey])
    useEffect(() => () => { request.current++ }, [])
    useEffect(() => { if (!result) return; const timer = setInterval(() => setClock(Date.now()), 1000); return () => clearInterval(timer) }, [result])
    async function calculate(event?: React.FormEvent, page = 1) {
        event?.preventDefault()
        if (inFlight.current) return
        const body: ComparisonRequest = page > 1 && submitted.current ? { ...submitted.current, page: String(page) } : {
            ...Object.fromEntries(discoveryKeys.filter(key => query.has(key)).map(key => [key, query.get(key)!])),
            category, collectionPostcode: collection, vehicleType: vehicle,
            ...(category !== 'inspection' ? { destinationPostcode: destination, vehicleCondition: condition } : {}),
            ...(date ? { preferredDate: date } : {}), ...(query.get('name') ? { name: query.get('name')! } : {}), page: String(page),
        }
        const ticket = ++request.current
        inFlight.current = true; setBusy(true); setError(''); setResult(null)
        try {
            const next = await compareProviders(body)
            if (ticket === request.current) { submitted.current = body; setResult(next); setClock(Date.now()) }
        } catch (e) { if (ticket === request.current) setError(quotationErrorMessage(e)) }
        finally { if (ticket === request.current) { inFlight.current = false; setBusy(false) } }
    }
    const expired = !!result && clock >= Date.parse(result.expiresAt)
    return <section aria-labelledby="compare-service-prices" className="space-y-5 rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] p-5 text-[var(--text-primary)]">
        <div><h2 id="compare-service-prices" className="text-2xl font-bold">Compare prices for your journey</h2>
            <p className="mt-2 text-base">Enter the details once to compare published prices from eligible businesses. Sign in to calculate. No booking or payment is made.</p>
            {discoveryKeys.some(key => query.has(key)) && <p className="mt-2 font-semibold">Provider location filters apply. Comparison remains lowest total first.</p>}
            {query.get('name') && <p className="mt-2 font-semibold">Business filter: {query.get('name')}</p>}
        </div>
        <form onSubmit={event => void calculate(event)} onChange={invalidate} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <label className="text-sm font-semibold">Service<select className={field} value={category} onChange={e => setCategory(e.target.value as ServiceCategory)}>{serviceCategories.map(value => <option key={value} value={value}>{serviceLabels[value]}</option>)}</select></label>
            <label className="text-sm font-semibold">{category === 'inspection' ? 'Vehicle location postcode' : 'Collection postcode'}<input required maxLength={12} className={field} value={collection} onChange={e => setCollection(e.target.value)} /></label>
            {category !== 'inspection' && <label className="text-sm font-semibold">Destination postcode<input required maxLength={12} className={field} value={destination} onChange={e => setDestination(e.target.value)} /></label>}
            <label className="text-sm font-semibold">Vehicle type<select required className={field} value={vehicle} onChange={e => setVehicle(e.target.value)}><option value="">Choose vehicle type</option>{vehicleTypes.map(value => <option key={value} value={value}>{value.toLowerCase().replaceAll('_', ' ')}</option>)}</select></label>
            {category !== 'inspection' && <label className="text-sm font-semibold">Vehicle condition<select className={field} value={condition} onChange={e => setCondition(e.target.value)}><option value="RUNNING">Running and driveable</option><option value="NON_RUNNING">Non-running</option><option value="DAMAGED">Damaged</option></select></label>}
            <label className="text-sm font-semibold">Preferred service date (optional)<input type="date" className={field} value={date} onChange={e => setDate(e.target.value)} /></label>
            <Button type="submit" disabled={busy} className="min-h-12 self-end bg-[#c91620] disabled:opacity-100 disabled:bg-[var(--bg-input)] disabled:text-[var(--text-primary)]">{busy ? 'Comparing prices…' : 'Compare published prices'}</Button>
        </form>
        {busy && <p role="status">Calculating the same journey for eligible providers…</p>}
        {error && <p role="alert" className="rounded-xl bg-red-50 p-4 text-red-900 dark:bg-red-950 dark:text-red-100">{error}</p>}
        {result && <div className="space-y-5">
            <div role="status"><h3 className="text-xl font-bold">{expired ? 'Comparison expired — calculate again' : result.total + (result.details.category === 'inspection' ? ' package prices' : ' provider prices') + ' · Lowest total first'}</h3>
                <p className="mt-2">{result.message}</p>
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
                <div className="p-2"><h4 className="text-2xl font-bold">Estimated total {money(item.price.grossPence)}</h4>
                    <QuotationPriceBreakdown price={item.price} serviceLabel={item.package ? 'Package price' : 'Mileage / service charge'} showTotal={false} />
                    {item.package && <div className="mt-3"><p className="font-bold">{item.package.name} · {item.package.durationMinutes} minutes</p><p>{item.package.description}</p><ul className="mt-2 list-disc pl-5">{item.package.includedChecks.map(check => <li key={check}>{check}</li>)}</ul></div>}
                </div>
                <ProviderCard provider={item.provider} journey={marketplaceVehicleJourney(comparisonJourney(result, item), selectedVehicle)} />
            </article>)}</div>}
            {!expired && result.total > result.pageSize && <nav aria-label="Comparison pages" className="flex items-center justify-between gap-3">
                <Button variant="outline" className="disabled:opacity-100" disabled={busy || result.page <= 1} onClick={() => void calculate(undefined, result.page - 1)}>Previous</Button>
                <span>Page {result.page} of {Math.ceil(result.total / result.pageSize)}</span>
                <Button variant="outline" className="disabled:opacity-100" disabled={busy || result.page * result.pageSize >= result.total} onClick={() => void calculate(undefined, result.page + 1)}>Next</Button>
            </nav>}
        </div>}
    </section>
}
