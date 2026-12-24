"use client"
import type { MarketplaceVehicle } from '@/lib/marketplaceVehicle'
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useAuth } from '@/context/AuthContext'
import { Button } from '@/components/ui/Button'
import { apiClient } from '@/lib/apiClient'
import { money, quotationErrorMessage, type Quotation } from '@/lib/tradeMarketplace'

type Window = { startMinute: number; endMinute: number; remaining: number }
type Hold = { id: string; quotationId: string; date: string; startMinute: number; endMinute: number; expiresAt: string; status: string; message: string; bookingAvailable?: boolean }
const clock = (minute: number) => Math.floor(minute / 60).toString().padStart(2, '0') + ':' + (minute % 60).toString().padStart(2, '0')
const field = 'mt-1 min-h-12 w-full rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] p-3 text-[var(--text-primary)]'
const identifier = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9_-]+$/.test(value)
const future = (value: string) => Number.isFinite(Date.parse(value)) && Date.parse(value) > Date.now()

export function QuotationAvailability({ quote, selectedVehicle = {}, initialDate = '' }: { quote: Quotation; initialDate?: string; selectedVehicle?: MarketplaceVehicle }) {
    const { user } = useAuth()
    if (!user) return <p role="status">Sign in to check availability for your quotation.</p>
    return <AvailabilityForm key={JSON.stringify([user.id, quote.id, quote.expiresAt, quote.price.grossPence, quote.precision, quote.reservationAvailable, selectedVehicle])} quote={quote} selectedVehicle={selectedVehicle} initialDate={initialDate} />
}

/** Server flags and the stored quotation remain authoritative. Each account and
 * quotation owns its requests; a late result cannot navigate a different scope. */
function AvailabilityForm({ quote, selectedVehicle, initialDate }: { quote: Quotation; initialDate: string; selectedVehicle: MarketplaceVehicle }) {
    const router = useRouter()
    const [registration, setRegistration] = useState(selectedVehicle.vehicleRegistration || ''), [vehicleDetails, setVehicleDetails] = useState(selectedVehicle.vehicleDetails || '')
    const [date, setDate] = useState(initialDate), [windows, setWindows] = useState<Window[] | null>(null)
    const [selected, setSelected] = useState(''), [accepted, setAccepted] = useState(false)
    const [busy, setBusy] = useState(false), [error, setError] = useState(''), [hold, setHold] = useState<Hold | null>(null)
    const [now, setNow] = useState(Date.now()), [cancelled, setCancelled] = useState(false)
    const [holdAttempted, setHoldAttempted] = useState(false), [bookingAttempted, setBookingAttempted] = useState(false)
    const bookingInput = useRef<{ sourceAuctionId?: string; sourceOfferId?: string; listingId?: string; acceptedGrossPence: number; vehicleRegistration: string; vehicleDetails: string } | null>(null)
    const scope = useRef({ active: true, busy: false, version: 0, finished: false, mutation: false })
    useEffect(() => {
        const current = { active: true, busy: false, version: 0, finished: false, mutation: false }
        scope.current = current
        const timer = setInterval(() => setNow(Date.now()), 1000)
        return () => { current.active = false; current.version++; clearInterval(timer) }
    }, [])
    const eligible = quote.precision === 'ADDRESS_ESTIMATE' && quote.reservationAvailable === true &&
        identifier(quote.id) && Number.isSafeInteger(quote.price.grossPence) && quote.price.grossPence >= 0
    const expired = !future(quote.expiresAt) || now >= Date.parse(quote.expiresAt) || (hold !== null && (!future(hold.expiresAt) || now >= Date.parse(hold.expiresAt)))
    const renderedVersion = scope.current.version
    const ready = () => eligible && future(quote.expiresAt) && !cancelled && (!hold || future(hold.expiresAt))
    async function run(work: (current: typeof scope.current, version: number) => Promise<void>) {
        const current = scope.current
        if (!current.active || current.busy || current.finished) return
        const version = ++current.version
        current.busy = true; setBusy(true); setError('')
        try { await work(current, version) }
        catch (e) { if (current.active && version === current.version) setError(quotationErrorMessage(e)) }
        finally { if (current.active && version === current.version) { current.busy = false; setBusy(false) } }
    }
    async function check(event: React.FormEvent) {
        event.preventDefault()
        if (renderedVersion !== scope.current.version || !ready() || hold || holdAttempted || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return
        await run(async (current, version) => {
            setWindows(null); setSelected(''); setAccepted(false)
            const response = await apiClient<{ data: { date: string; timeZone: string; windows: Window[] } }>('/services/marketplace/quotations/' + encodeURIComponent(quote.id) + '/availability?date=' + encodeURIComponent(date))
            if (!current.active || version !== current.version) return
            const data = response.data
            if (data?.date !== date || data.timeZone !== 'Europe/London' || !Array.isArray(data.windows) ||
                data.windows.some(w => !Number.isInteger(w.startMinute) || !Number.isInteger(w.endMinute) || !Number.isInteger(w.remaining) ||
                    w.startMinute < 0 || w.endMinute > 1440 || w.startMinute >= w.endMinute || w.remaining < 0) ||
                new Set(data.windows.map(w => w.startMinute)).size !== data.windows.length) throw new Error('Availability could not be verified. Check again.')
            if (ready()) setWindows(data.windows)
        })
    }
    async function reserve() {
        const window = windows?.find(w => String(w.startMinute) === selected && w.remaining > 0)
        if (renderedVersion !== scope.current.version || !ready() || hold || !window || !accepted) return
        await run(async (current, version) => {
            current.mutation = true; setHoldAttempted(true)
            const response = await apiClient<{ data: Hold }>('/services/marketplace/quotations/' + encodeURIComponent(quote.id) + '/holds', {
                method: 'POST', body: JSON.stringify({ date, startMinute: window.startMinute, endMinute: window.endMinute, acceptedGrossPence: quote.price.grossPence }),
            })
            if (!current.active || version !== current.version) return
            const value = response.data
            if (!value || !identifier(value.id) || value.quotationId !== quote.id || value.date !== date || value.startMinute !== window.startMinute ||
                value.endMinute !== window.endMinute || value.status !== 'HELD' || !Number.isFinite(Date.parse(value.expiresAt)) ||
                Date.parse(value.expiresAt) > Date.parse(quote.expiresAt) || typeof value.message !== 'string') throw new Error('The hold could not be verified. Retry the same hold to recover its status.')
            setHold(value); setNow(Date.now())
        })
    }
    async function book(event: React.FormEvent) {
        event.preventDefault()
        if (renderedVersion !== scope.current.version || !(bookingInput.current ? eligible && !cancelled : ready()) || !hold || hold.bookingAvailable !== true) return
        const plate = registration.trim().toUpperCase(), description = vehicleDetails.trim()
        if (!bookingInput.current && ((!plate && description.length < 5) || (plate && !/^[A-Z0-9 -]{2,15}$/.test(plate)) || description.length > 300)) {
            setError('Enter a valid vehicle registration or at least five characters of identifying details.'); return
        }
        await run(async (current, version) => {
            current.mutation = true
            bookingInput.current ??= { ...(selectedVehicle.listingId ? { listingId: selectedVehicle.listingId, ...(selectedVehicle.sourceAuctionId ? { sourceAuctionId: selectedVehicle.sourceAuctionId } : {}), ...(selectedVehicle.sourceOfferId ? { sourceOfferId: selectedVehicle.sourceOfferId } : {}) } : {}), acceptedGrossPence: quote.price.grossPence, vehicleRegistration: plate, vehicleDetails: description }
            setBookingAttempted(true)
            const result = await apiClient<{ data: { jobId: string; href: string; viewer: string; grossPence: number } }>('/services/marketplace/holds/' + encodeURIComponent(hold.id) + '/booking', {
                method: 'POST', body: JSON.stringify(bookingInput.current),
            })
            if (!current.active || version !== current.version) return
            const value = result.data
            if (!value || !identifier(value.jobId) || value.href !== '/services/jobs/' + value.jobId || value.viewer !== 'customer' || value.grossPence !== quote.price.grossPence)
                throw new Error('Booking destination could not be verified. Retry to recover this booking or check your service requests.')
            current.finished = true
            router.push(value.href)
        })
    }
    async function cancel() {
        if (renderedVersion !== scope.current.version || !hold || cancelled) return
        await run(async (current, version) => {
            const result = await apiClient<{ data: { id: string; status: string } }>('/services/marketplace/holds/' + encodeURIComponent(hold.id) + '/cancel', { method: 'POST' })
            if (!current.active || version !== current.version) return
            if (result.data?.id !== hold.id || result.data.status !== 'CANCELLED') throw new Error('Hold release could not be verified. Retry or check your service requests.')
            current.finished = true; setCancelled(true); setHold(null); setWindows(null)
        })
    }
    function changeDate(value: string) {
        const current = scope.current
        if (holdAttempted || hold || current.finished || current.mutation) return
        current.version++; current.busy = false
        setDate(value); setWindows(null); setSelected(''); setAccepted(false); setBusy(false); setError('')
    }
    const availableWindows = windows?.filter(w => w.remaining > 0).length ?? 0
    const holdStatus = hold ? expired ? 'This quotation or hold has expired. Recalculate for a new booking; an interrupted booking can still be recovered.' : 'Capacity held until ' + new Date(hold.expiresAt).toLocaleString('en-GB', { timeZone: 'Europe/London' }) + ' (UK time)' : ''
    const announcement = error ? '' : !eligible ? 'Confirm the full addresses and recalculate before checking availability.' :
        cancelled ? 'Your hold has been released. Recalculate to continue.' : hold ? holdStatus :
        expired ? 'This quotation has expired. Recalculate to continue.' : busy ? holdAttempted ? 'Holding capacity' : 'Checking availability' :
        windows === null ? '' : availableWindows === 0 ? 'No capacity is available for this date. Choose another date.' :
        availableWindows + ' available service window' + (availableWindows === 1 ? '' : 's') + ' (UK time). Choose a window.'
    return <section className="space-y-3 border-t border-[var(--border-default)] pt-4" aria-label="Check service availability">
        <p role="status" aria-atomic="true" className="sr-only">{announcement}</p>
        <div className="rounded-xl border-l-4 border-[#e6323a] bg-[#111c31] p-4 text-white sm:p-5"><p className="text-xs font-bold uppercase tracking-wider text-[#f1f5f9]">Service scheduling</p><h4 className="mt-1 text-xl font-bold">{cancelled ? 'Hold released' : hold ? expired ? 'Hold expired' : 'Capacity held' : expired ? 'Quotation expired' : 'Check availability'}</h4><p className="mt-2 text-sm leading-relaxed text-[#f1f5f9]">Choose a service window, hold capacity, then create your booking.</p></div>
        <p>Availability and booking depend on the current server settings. Holding capacity does not take payment.</p>
        {!eligible ? <p>Confirm the full addresses and recalculate before checking availability.</p> :
            cancelled ? <p>Your hold has been released. Recalculate to continue.</p> :
            hold ? <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] p-3 text-[var(--text-primary)]">
                <p className="font-semibold">{holdStatus}</p>
                <div className="my-3 space-y-1 rounded-lg border border-[var(--border-default)] bg-[var(--bg-card)] p-3"><p className="text-sm font-semibold">{expired ? 'Previous service window (reference only)' : 'Held service window'}</p><p className="break-words text-lg font-bold">{hold.date} / {clock(hold.startMinute)} - {clock(hold.endMinute)} (UK time)</p></div><p className="my-2">{hold.message} Changing the quotation will not extend this hold.</p>
                <Button type="button" className="min-h-12 bg-[#c91620] text-white hover:bg-[#a9121b] disabled:opacity-100 disabled:bg-[var(--bg-input)] disabled:text-[var(--text-primary)]" disabled={busy} onClick={cancel}>Release hold</Button>
                {(!expired || bookingAttempted) && hold.bookingAvailable === true && <form onSubmit={book} className="mt-4 space-y-3">
                    {selectedVehicle.listingId && <p>Booking for your selected CarMazium vehicle.</p>}
                    <label className="block font-semibold">Vehicle registration
                        <input value={registration} maxLength={15} disabled={busy || bookingAttempted} onChange={e => setRegistration(e.target.value)} className={field} />
                    </label>
                    <label className="block font-semibold">Vehicle details (required if no registration)
                        <textarea value={vehicleDetails} maxLength={300} disabled={busy || bookingAttempted} required={!registration.trim()} onChange={e => setVehicleDetails(e.target.value)} className={field} />
                    </label>
                    <p>Create a direct booking at {money(quote.price.grossPence)} for the confirmed addresses and service window. Provider confirmation may be required. This does not take payment.</p>
                    {bookingAttempted && <p>Retrying recovers the same booking with the same vehicle details. You can also check your service requests.</p>}
                    <Button type="submit" className="min-h-12 bg-[#c91620] text-white hover:bg-[#a9121b] disabled:opacity-100 disabled:bg-[var(--bg-input)] disabled:text-[var(--text-primary)]" disabled={busy || (!registration.trim() && !vehicleDetails.trim())}>{bookingAttempted ? 'Recover direct booking' : 'Create direct booking'}</Button>
                </form>}
            </div> : expired ? <p>This quotation has expired. Recalculate to continue.</p> : <>
                <form onSubmit={check} className="flex flex-wrap items-end gap-3">
                    <label className="min-w-0 flex-[1_1_12rem] font-semibold">Preferred service date
                        <input type="date" required value={date} disabled={busy || holdAttempted} onChange={e => changeDate(e.target.value)} className={field} />
                    </label>
                    <Button type="submit" className="min-h-12 bg-[#c91620] text-white hover:bg-[#a9121b] disabled:opacity-100 disabled:bg-[var(--bg-input)] disabled:text-[var(--text-primary)]" disabled={busy || !date || holdAttempted}>{busy ? 'Checking…' : 'Check availability'}</Button>
                </form>
                {windows !== null && (windows.some(w => w.remaining > 0) ? <div className="space-y-3">
                    <label className="block font-semibold">Available service window (UK time)
                        <select value={selected} disabled={busy || holdAttempted} onChange={e => { if (!scope.current.busy && !holdAttempted) { setSelected(e.target.value); setAccepted(false) } }} className={field}>
                            <option value="">Choose a window</option>
                            {windows.filter(w => w.remaining > 0).map(w => <option key={w.startMinute} value={w.startMinute}>{clock(w.startMinute)}–{clock(w.endMinute)}</option>)}
                        </select>
                    </label>
                    <label className="flex min-h-12 items-center gap-3"><input type="checkbox" checked={accepted} disabled={busy || holdAttempted} onChange={e => { if (!scope.current.busy && !holdAttempted) setAccepted(e.target.checked) }} />
                        <span>I accept the quoted total of <strong>{money(quote.price.grossPence)}</strong> for these addresses and details. This hold does not confirm a booking.</span>
                    </label>
                    {holdAttempted && <p>Retry the same request to recover a hold whose response was interrupted. Unused holds expire automatically.</p>}
                    <Button type="button" className="min-h-12 bg-[#c91620] text-white hover:bg-[#a9121b] disabled:opacity-100 disabled:bg-[var(--bg-input)] disabled:text-[var(--text-primary)]" onClick={reserve} disabled={busy || !selected || !accepted}>{holdAttempted ? 'Recover capacity hold' : 'Hold capacity temporarily'}</Button>
                </div> : <p>No capacity is available for this date. Choose another date.</p>)}
            </>}
        {error && <p role="alert" className="text-red-700 dark:text-red-300">{error}</p>}
    </section>
}
