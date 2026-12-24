"use client"
import { marketplaceVehicle, type MarketplaceVehicle } from '@/lib/marketplaceVehicle'
import { useSearchParams } from 'next/navigation'
import { Suspense, useEffect, useRef, useState } from 'react'
import { useAuth } from '@/context/AuthContext'
import { Button } from '@/components/ui/Button'
import { apiClient } from '@/lib/apiClient'
import { addressWithPostcode, quotationErrorMessage, findProviders, coverageLabel, money, serviceLabels, type ProviderOffering, type Quotation, type ServiceCategory } from '@/lib/tradeMarketplace'
import { priceLabel } from './ProviderCard'
import { AddressQuotationForm } from './AddressQuotationForm'
import { QuotationAvailability } from './QuotationAvailability'
import { QuotationPriceBreakdown } from './QuotationPriceBreakdown'
import { RoutingAttribution } from './RoutingAttribution'
const input = 'mt-1 w-full min-h-11 rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] p-3'
export function BusinessServices({ businessUserId }: { businessUserId: string }) {
    return <BusinessServiceList key={businessUserId} businessUserId={businessUserId} />
}
function BusinessServiceList({ businessUserId }: { businessUserId: string }) {
    const [providers, setProviders] = useState<ProviderOffering[]>([]), [error, setError] = useState('')
    useEffect(() => { let stopped = false; findProviders(new URLSearchParams({ businessUserId })).then(result => { if (!stopped) setProviders(result.items) }).catch(() => { if (!stopped) setError('Service information is temporarily unavailable. Please reload before requesting a quotation.') }); return () => { stopped = true } }, [businessUserId])
    const [selected, setSelected] = useState<ServiceCategory>('delivery')
    useEffect(() => {
        if (!providers.length) return
        const sync = () => { const category = window.location.hash.replace('#service-', '') as ServiceCategory; const next = providers.find(p => p.category === category) || providers[0]; setSelected(next.category); if (window.location.hash.startsWith('#service-')) requestAnimationFrame(() => document.getElementById('business-service-calculator')?.scrollIntoView({ block: 'start' })) }
        sync(); window.addEventListener('hashchange', sync); return () => window.removeEventListener('hashchange', sync)
    }, [providers])
    function choose(category: ServiceCategory) { setSelected(category); history.replaceState(history.state, '', `${location.pathname}${location.search}#service-${category}`) }
    if (error) return <p role="alert">{error}</p>
    const provider = providers.find(p => p.category === selected) || providers[0]
    if (!provider) return null
    const transport = providers.filter(p => p.category !== 'inspection'), inspection = providers.find(p => p.category === 'inspection')
    return <section id="business-service-calculator" className="rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] p-5 sm:p-6 space-y-4 scroll-mt-24">
        <div className="flex flex-wrap gap-2" aria-label="Business services">{transport.length > 0 && <Button variant={provider.category !== 'inspection' ? 'default' : 'outline'} aria-pressed={provider.category !== 'inspection'} onClick={() => choose(transport.find(p => p.category === selected)?.category || transport[0].category)}>Vehicle Transportation</Button>}{inspection && <Button variant={provider.category === 'inspection' ? 'default' : 'outline'} aria-pressed={provider.category === 'inspection'} onClick={() => choose('inspection')}>Vehicle Inspection</Button>}</div>
        {providers.map(p => <span key={p.category} id={`service-${p.category}`} className="block scroll-mt-24" />)}
        <h2 className="text-2xl font-bold">{provider.category === 'inspection' ? 'Vehicle inspection' : 'Calculate your transport price'}</h2>
        {provider.category !== 'inspection' && <label className="block text-sm font-semibold">Which service do you require?<select className={input} value={provider.category} onChange={e => choose(e.target.value as ServiceCategory)}>{transport.map(p => <option key={p.id} value={p.category}>{serviceLabels[p.category]}</option>)}</select></label>}
        <p>{provider.description}</p><p className="font-semibold">{priceLabel(provider)}</p><p className="text-sm">{provider.category === 'inspection' ? 'Service' : 'Collection'} coverage: {coverageLabel(provider.collectionCoverage)}{provider.category !== 'inspection' && ` · Destination: ${coverageLabel(provider.destinationCoverage)}`}</p>
        <QuotationCalculator provider={provider} />
    </section>
}
export function QuotationCalculator({ provider }: { provider: ProviderOffering }) {
    return <Suspense fallback={<p role="status">Loading quotation details…</p>}><SelectedVehicleCalculator provider={provider} /></Suspense>
}
function SelectedVehicleCalculator({ provider }: { provider: ProviderOffering }) {
    const { user } = useAuth(), params = useSearchParams()
    const selectedVehicle = marketplaceVehicle(params)
    return <CalculatorForm key={JSON.stringify([user?.id || 'guest', provider.id, params.toString()])} provider={provider} selectedVehicle={selectedVehicle} />
}
function CalculatorForm({ provider, selectedVehicle }: { provider: ProviderOffering; selectedVehicle: MarketplaceVehicle }) {
    const [collection, setCollection] = useState(''), [destination, setDestination] = useState(''), [vehicle, setVehicle] = useState(''), [condition, setCondition] = useState(''), [date, setDate] = useState(''), [packageId, setPackageId] = useState('')
    const [collectionAddress, setCollectionAddress] = useState(''), [destinationAddress, setDestinationAddress] = useState('')
    const needsFullAddress = provider.coverageRequiresAddress === true || provider.collectionCoverage?.kind === 'BASE_RADIUS' || (provider.category !== 'inspection' && (provider.destinationCoverage?.kind === 'BASE_RADIUS' || provider.pricing?.billableLegs?.some(leg => leg !== 'COLLECTION_TO_DESTINATION') === true))
    const [busy, setBusy] = useState(false), [error, setError] = useState(''), [quote, setQuote] = useState<Quotation | null>(null)
    const [clock, setClock] = useState(Date.now())
    const request = useRef(0), pending = useRef(false), active = useRef(false)
    const renderedVersion = request.current
    useEffect(() => { const p = new URLSearchParams(window.location.search); setCollection(p.get('collectionPostcode') || ''); setDestination(p.get('destinationPostcode') || ''); setVehicle(p.get('vehicleType') || ''); setDate(p.get('preferredDate') || ''); setCondition(p.get('vehicleCondition') || ''); setPackageId(p.get('packageId') || '') }, [])
    useEffect(() => {
        const refresh = quote !== null && collection && provider.vehicleTypes.includes(vehicle) && (provider.category === 'inspection' ? provider.inspectionPackages.some(p => p.id === packageId && p.vehicleTypes.includes(vehicle)) : destination && condition)
        request.current++; pending.current = false; setQuote(null); setError(''); setBusy(false)
        if (refresh) void calculate()
    }, [provider.id])
    useEffect(() => { active.current = true; return () => { active.current = false; request.current++ } }, [])
    useEffect(() => { if (!quote) return; const timer = setInterval(() => setClock(Date.now()), 1000); return () => clearInterval(timer) }, [quote])
    async function calculate(event?: React.FormEvent) {
        event?.preventDefault()
        if (!active.current || renderedVersion !== request.current || pending.current || !provider.vehicleTypes.includes(vehicle) || !collection.trim() || (provider.category === 'inspection' ? !provider.inspectionPackages.some(p => p.id === packageId && p.vehicleTypes.includes(vehicle)) : !destination.trim() || !condition)) return
        if (needsFullAddress && (!collectionAddress.trim() || (provider.category !== 'inspection' && !destinationAddress.trim()))) { setError(provider.category === 'inspection' ? 'Enter the full vehicle location address to calculate this service.' : 'Enter both full addresses to calculate this service.'); return }
        const ticket = ++request.current
        pending.current = true; setBusy(true); setError(''); setQuote(null)
        try {
            const result = await apiClient<{ data: Quotation }>(`/services/marketplace/revisions/${encodeURIComponent(provider.id)}/quotations`, {
                method: 'POST', body: JSON.stringify({
                    collectionPostcode: collection,
                    ...(provider.category !== 'inspection' ? { destinationPostcode: destination, vehicleCondition: condition } : { packageId }),
                    vehicleType: vehicle, ...(date ? { preferredDate: date } : {}),
                    ...(needsFullAddress ? { collectionAddress: addressWithPostcode(collectionAddress, collection),
                        ...(provider.category !== 'inspection' ? { destinationAddress: addressWithPostcode(destinationAddress, destination) } : {}) } : {}),
                }),
            })
            if (ticket === request.current) {
                const value = result.data
                if (!value || typeof value.id !== 'string' || !value.id || !Number.isFinite(Date.parse(value.expiresAt)) || !value.price || !Number.isSafeInteger(value.price.grossPence) || value.price.grossPence < 0 || (needsFullAddress && value.precision !== 'ADDRESS_ESTIMATE')) throw new Error('The quotation could not be verified. Calculate again.')
                setQuote(value); setClock(Date.now())
            }
        } catch (e) { if (ticket === request.current) setError(quotationErrorMessage(e)) }
        finally { if (ticket === request.current) { pending.current = false; setBusy(false) } }
    }
    return <div className="grid gap-5 items-start" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 22rem), 1fr))' }}><div className="rounded-2xl border border-[var(--border-default)] p-4 sm:p-5 space-y-4"><h3 className="text-xl font-bold">Calculate your {provider.category} price</h3><form onSubmit={calculate} onChange={() => { request.current++; pending.current = false; setBusy(false); setQuote(null); setError('') }} className="grid gap-4"><label className="text-sm font-semibold">{provider.category === 'inspection' ? 'Vehicle location postcode' : 'Point A · collection postcode'}<input className={input} required maxLength={12} value={collection} onChange={e => setCollection(e.target.value)} /></label>{provider.category !== 'inspection' && <label className="text-sm font-semibold">Point B · destination postcode<input className={input} required maxLength={12} value={destination} onChange={e => setDestination(e.target.value)} /></label>}{needsFullAddress && <><p className="text-sm">This service needs full addresses to check coverage and calculate the price. Your postcodes are already included.</p><label className="text-sm font-semibold">{provider.category === 'inspection' ? 'Vehicle location address' : 'Full collection address'}<input required maxLength={300} autoComplete="off" className={input} value={collectionAddress} onChange={e => setCollectionAddress(e.target.value)} /></label>{provider.category !== 'inspection' && <label className="text-sm font-semibold">Full destination address<input required maxLength={300} autoComplete="off" className={input} value={destinationAddress} onChange={e => setDestinationAddress(e.target.value)} /></label>}</>}<label className="text-sm font-semibold">Vehicle type<select className={input} required value={vehicle} onChange={e => setVehicle(e.target.value)}><option value="">Select vehicle type</option>{vehicle && !provider.vehicleTypes.includes(vehicle) && <option value={vehicle} disabled>{vehicle.toLowerCase()} — not supported by this service</option>}{provider.vehicleTypes.map(v => <option key={v} value={v}>{v.toLowerCase().replaceAll('_', ' ')}</option>)}</select></label>{provider.category !== 'inspection' ? <label className="text-sm font-semibold">Vehicle condition<select required className={input} value={condition} onChange={e => setCondition(e.target.value)}><option value="">Select condition</option><option value="RUNNING">Running and driveable</option><option value="NON_RUNNING">Non-running</option><option value="DAMAGED">Damaged</option></select></label> : <label className="text-sm font-semibold">Inspection package<select required className={input} value={packageId} onChange={e => setPackageId(e.target.value)}><option value="">Select package</option>{provider.inspectionPackages.filter(p => !vehicle || p.vehicleTypes.includes(vehicle)).map(p => <option key={p.id} value={p.id}>{p.name} · {p.pricing.model.kind === 'FIXED' ? money(p.pricing.model.pricePence) : 'Calculate price'}</option>)}</select></label>}<label className="text-sm font-semibold">Preferred service date (optional for a price)<input className={input} type="date" value={date} onChange={e => setDate(e.target.value)} /></label><Button type="submit" disabled={busy || !provider.vehicleTypes.includes(vehicle)} className="self-end min-h-12 bg-[#c91620] text-white hover:bg-[#a9121b] disabled:opacity-100 disabled:bg-[var(--bg-input)] disabled:text-[var(--text-primary)]">{busy ? 'Calculating…' : 'Calculate price'}</Button></form>
        {provider.inspectionPackages.find(p => p.id === packageId) && <ul className="list-disc pl-5">{provider.inspectionPackages.find(p => p.id === packageId)!.includedChecks.map(check => <li key={check}>{check}</li>)}</ul>}
        {error && <p role="alert" className="rounded-xl bg-red-50 text-red-900 dark:bg-red-950 dark:text-red-100 p-4">{error}</p>}
        </div><aside className="rounded-2xl bg-[var(--bg-input)] p-4 sm:p-5"><h3 className="text-xl font-bold mb-4">Your quotation</h3>{!quote && <p className="text-[var(--text-muted)]">Enter your service details to see an itemised estimate from this business’s published prices. A date is optional until you check availability. Calculating a price does not create a booking or take payment.</p>}
        {quote && <div role="status" className="rounded-xl border border-[var(--border-default)] p-5 space-y-3"><div className="rounded-xl border-l-4 border-[#e6323a] bg-[#111c31] p-4 text-white sm:p-5"><h4 className="break-words text-2xl sm:text-3xl font-black tabular-nums">{clock >= Date.parse(quote.expiresAt) ? 'Estimate expired — calculate again' : `${quote.precision === 'ADDRESS_ESTIMATE' ? 'Address-specific total' : 'Estimated total'} ${money(quote.price.grossPence)}`}</h4><p className="mt-2 text-sm text-slate-100">{clock >= Date.parse(quote.expiresAt) ? 'Previous price breakdown for reference only.' : 'Review the itemised price before checking availability.'}</p></div><div className="space-y-2"><RoutingAttribution routeMiles={quote.routeMiles} attribution={quote.attribution} /><QuotationPriceBreakdown price={quote.price} serviceLabel={provider.category === 'inspection' ? 'Package price' : 'Mileage / service charge'} /></div><p className="text-sm">{quote.message}</p><p className="text-sm font-semibold">A service date and confirmed availability are required before booking.</p><p className="text-sm text-[var(--text-muted)]">Valid until {new Date(quote.expiresAt).toLocaleString('en-GB', { timeZone: 'Europe/London' })} (UK time). No payment has been requested.</p>{clock < Date.parse(quote.expiresAt) && (needsFullAddress ? (quote.reservationAvailable === true && <QuotationAvailability quote={quote} selectedVehicle={selectedVehicle} initialDate={date} />) : <AddressQuotationForm selectedVehicle={selectedVehicle} revisionId={provider.id} inspection={provider.category === 'inspection'} details={{ collectionPostcode: collection, ...(provider.category !== 'inspection' ? { destinationPostcode: destination, vehicleCondition: condition } : { packageId }), vehicleType: vehicle, ...(date ? { preferredDate: date } : {}) }} quote={quote} onQuote={result => { setQuote(result); setClock(Date.now()) }} />)}</div>}</aside>
    </div>
}
