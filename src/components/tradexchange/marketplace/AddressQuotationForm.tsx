"use client"
import type { MarketplaceVehicle } from '@/lib/marketplaceVehicle'
import { useEffect, useRef, useState } from 'react'
import { useAuth } from '@/context/AuthContext'
import { QuotationAvailability } from './QuotationAvailability'
import { Button } from '@/components/ui/Button'
import { apiClient } from '@/lib/apiClient'
import { addressWithPostcode, quotationErrorMessage, money, type Quotation } from '@/lib/tradeMarketplace'

type Props = { selectedVehicle?: MarketplaceVehicle; revisionId: string; inspection: boolean; details: Record<string, string>; quote: Quotation; onQuote: (quote: Quotation) => void }
/** Private addresses go only to the authenticated quotation API, never URLs or browser storage. */
export function AddressQuotationForm(props: Props) {
    const { user } = useAuth()
    if (!user) return <p role="status">Sign in before confirming service addresses.</p>
    return <AddressForm key={JSON.stringify([user.id, props.revisionId, props.inspection, props.details, props.selectedVehicle])} {...props} />
}
function AddressForm({ revisionId, inspection, details, quote, onQuote, selectedVehicle }: Props) {
    const initial = useRef(quote)
    const [collection, setCollection] = useState(''), [destination, setDestination] = useState('')
    const [busy, setBusy] = useState(false), [error, setError] = useState('')
    const request = useRef(0), pending = useRef(false), active = useRef(false)
    useEffect(() => { active.current = true; return () => { active.current = false; request.current++ } }, [])
    const input = 'mt-1 w-full min-h-12 rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] p-3 text-[var(--text-primary)]'
    function invalidate() { request.current++; pending.current = false; setBusy(false); setError(''); onQuote(initial.current) }
    async function recalculate(event: React.FormEvent) {
        event.preventDefault()
        if (!active.current || pending.current || !collection.trim() || (!inspection && !destination.trim())) return
        const ticket = ++request.current
        pending.current = true; setBusy(true); setError(''); onQuote(initial.current)
        try {
            const result = await apiClient<{ data: Quotation }>('/services/marketplace/revisions/' + encodeURIComponent(revisionId) + '/quotations', {
                method: 'POST', body: JSON.stringify({ ...details, collectionAddress: addressWithPostcode(collection, details.collectionPostcode), ...(!inspection ? { destinationAddress: addressWithPostcode(destination, details.destinationPostcode) } : {}) }),
            })
            if (!active.current || ticket !== request.current) return
            const value = result.data
            if (!value || typeof value.id !== 'string' || !value.id || value.precision !== 'ADDRESS_ESTIMATE' ||
                !Number.isFinite(Date.parse(value.expiresAt)) || !value.price || !Number.isSafeInteger(value.price.grossPence) || value.price.grossPence < 0)
                throw new Error('The address quotation could not be verified. Recalculate before continuing.')
            onQuote(value)
        } catch (e) {
            if (active.current && ticket === request.current) setError(quotationErrorMessage(e))
        } finally { if (active.current && ticket === request.current) { pending.current = false; setBusy(false) } }
    }
    const difference = quote.price.grossPence - initial.current.price.grossPence
    return <section className="border-t border-[var(--border-default)] pt-4 space-y-3" aria-label="Confirm service addresses">
        <h4 className="text-lg font-bold">{inspection ? 'Confirm the vehicle location' : 'Confirm the full addresses'}</h4>
        <p>Enter the building, street and town. Your postcode is already included. {inspection ? 'The selected package will be checked again.' : 'The road route and total will be calculated again using these addresses.'}</p>
        <form onSubmit={recalculate} onChange={invalidate} className="grid gap-3">
            <label className="font-semibold">{inspection ? 'Vehicle location address' : 'Full collection address'}<input required maxLength={300} className={input} autoComplete="off" value={collection} onChange={e => setCollection(e.target.value)} aria-describedby="collection-address-postcode" /><span id="collection-address-postcode" className="block mt-1">Postcode already included: {details.collectionPostcode}</span></label>
            {!inspection && <label className="font-semibold">Full destination address<input required maxLength={300} className={input} autoComplete="off" value={destination} onChange={e => setDestination(e.target.value)} aria-describedby="destination-address-postcode" /><span id="destination-address-postcode" className="block mt-1">Postcode already included: {details.destinationPostcode}</span></label>}
            <Button type="submit" className="min-h-12 bg-[#c91620] text-white hover:bg-[#a9121b] disabled:opacity-100 disabled:bg-[var(--bg-input)] disabled:text-[var(--text-primary)]" disabled={busy}>{busy ? 'Checking addresses…' : 'Recalculate for these addresses'}</Button>
        </form>
        {error && <p role="alert" className="text-red-700 dark:text-red-300">{error}</p>}
        {!busy && quote.precision === 'ADDRESS_ESTIMATE' && <p role="status" className="font-semibold">{difference === 0 ? 'The total is unchanged.' : 'The total has ' + (difference > 0 ? 'increased' : 'decreased') + ' by ' + money(Math.abs(difference)) + ' from the postcode estimate.'} Review the new itemised price above. This has not created a booking or taken payment.</p>}
        {!busy && quote.reservationAvailable === true && quote.precision === 'ADDRESS_ESTIMATE' && <QuotationAvailability quote={quote} selectedVehicle={selectedVehicle} />}
    </section>
}
