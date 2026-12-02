"use client"
import { useEffect, useRef, useState } from 'react'
import { QuotationAvailability } from './QuotationAvailability'
import { Button } from '@/components/ui/Button'
import { apiClient } from '@/lib/apiClient'
import { addressWithPostcode, quotationErrorMessage, money, type Quotation } from '@/lib/tradeMarketplace'

/** Private addresses go only to the authenticated quotation API, never URLs or browser storage. */
export function AddressQuotationForm({ revisionId, inspection, details, quote, onQuote }: {
    revisionId: string; inspection: boolean; details: Record<string, string>; quote: Quotation; onQuote: (quote: Quotation) => void
}) {
    const initial = useRef(quote)
    const [collection, setCollection] = useState(''), [destination, setDestination] = useState('')
    const [busy, setBusy] = useState(false), [error, setError] = useState('')
    const request = useRef(0)
    useEffect(() => () => { request.current++ }, [])
    const input = 'mt-1 w-full min-h-11 rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] p-3'
    function invalidate() { request.current++; setBusy(false); setError(''); onQuote(initial.current) }
    async function recalculate(event: React.FormEvent) {
        event.preventDefault()
        const ticket = ++request.current
        setBusy(true); setError('')
        try {
            const result = await apiClient<{ data: Quotation }>(`/services/marketplace/revisions/${encodeURIComponent(revisionId)}/quotations`, {
                method: 'POST', body: JSON.stringify({ ...details, collectionAddress: addressWithPostcode(collection, details.collectionPostcode), ...(!inspection ? { destinationAddress: addressWithPostcode(destination, details.destinationPostcode) } : {}) }),
            })
            if (ticket === request.current) onQuote(result.data)
        } catch (e) {
            if (ticket === request.current) setError(quotationErrorMessage(e))
        } finally { if (ticket === request.current) setBusy(false) }
    }
    const difference = quote.price.grossPence - initial.current.price.grossPence
    return <section className="border-t border-[var(--border-default)] pt-4 space-y-3" aria-label="Confirm service addresses">
        <h4 className="text-lg font-bold">{inspection ? 'Confirm the vehicle location' : 'Confirm the full addresses'}</h4>
        <p className="text-sm">Enter the building, street and town. Your postcode is already included. {inspection ? 'The selected package will be checked again.' : 'The road route and total will be calculated again using these addresses.'}</p>
        <form onSubmit={recalculate} onChange={invalidate} className="grid gap-3">
            <label className="text-sm font-semibold">{inspection ? 'Vehicle location address' : 'Full collection address'}<input required maxLength={300} className={input} autoComplete="off" value={collection} onChange={e => setCollection(e.target.value)} aria-describedby="collection-address-postcode" /><span id="collection-address-postcode" className="block text-xs mt-1">Postcode already included: {details.collectionPostcode}</span></label>
            {!inspection && <label className="text-sm font-semibold">Full destination address<input required maxLength={300} className={input} autoComplete="off" value={destination} onChange={e => setDestination(e.target.value)} aria-describedby="destination-address-postcode" /><span id="destination-address-postcode" className="block text-xs mt-1">Postcode already included: {details.destinationPostcode}</span></label>}
            <Button type="submit" disabled={busy}>{busy ? 'Checking addresses…' : 'Recalculate for these addresses'}</Button>
        </form>
        {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
        {quote.precision === 'ADDRESS_ESTIMATE' && <p role="status" className="text-sm font-semibold">{difference === 0 ? 'The total is unchanged.' : `The total has ${difference > 0 ? 'increased' : 'decreased'} by ${money(Math.abs(difference))} from the postcode estimate.`} Review the new itemised price above. This has not created a booking or taken payment.</p>}
        {quote.reservationAvailable && quote.precision === 'ADDRESS_ESTIMATE' && <QuotationAvailability key={quote.id} quote={quote} />}
    </section>
}
