"use client"
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/Button'
import { apiClient } from '@/lib/apiClient'
import { money, quotationErrorMessage, type Quotation } from '@/lib/tradeMarketplace'

type Window = { startMinute: number; endMinute: number; remaining: number }
type Hold = { id: string; expiresAt: string; message: string; bookingAvailable?: boolean }
const clock = (minute: number) => `${Math.floor(minute / 60).toString().padStart(2, '0')}:${(minute % 60).toString().padStart(2, '0')}`

/** Capacity preview remains private and explicitly cannot create a booking or charge. */
export function QuotationAvailability({ quote }: { quote: Quotation }) {
    const router = useRouter()
    const [registration, setRegistration] = useState(''), [vehicleDetails, setVehicleDetails] = useState('')
    const [date, setDate] = useState(''), [windows, setWindows] = useState<Window[] | null>(null)
    const [selected, setSelected] = useState(''), [accepted, setAccepted] = useState(false)
    const [busy, setBusy] = useState(false), [error, setError] = useState(''), [hold, setHold] = useState<Hold | null>(null)
    const [now, setNow] = useState(Date.now()), [cancelled, setCancelled] = useState(false)
    const ticket = useRef(0)
    useEffect(() => { const requestState = ticket; const timer = setInterval(() => setNow(Date.now()), 1000); return () => { clearInterval(timer); requestState.current++ } }, [])
    const expired = now >= Date.parse(quote.expiresAt) || (hold !== null && now >= Date.parse(hold.expiresAt))
    async function run(work: () => Promise<void>) {
        setBusy(true); setError('')
        try { await work() } catch (e) { setError(quotationErrorMessage(e)) } finally { setBusy(false) }
    }
    async function check(event: React.FormEvent) {
        event.preventDefault()
        const current = ++ticket.current
        await run(async () => {
            const response = await apiClient<{ data: { windows: Window[] } }>(`/services/marketplace/quotations/${encodeURIComponent(quote.id)}/availability?date=${encodeURIComponent(date)}`)
            if (current === ticket.current) { setWindows(response.data.windows); setSelected(''); setAccepted(false) }
        })
    }
    async function reserve() {
        const window = windows?.find(w => String(w.startMinute) === selected)
        if (!window || !accepted) return
        await run(async () => {
            const response = await apiClient<{ data: Hold }>(`/services/marketplace/quotations/${encodeURIComponent(quote.id)}/holds`, {
                method: 'POST', body: JSON.stringify({ date, startMinute: window.startMinute, endMinute: window.endMinute, acceptedGrossPence: quote.price.grossPence }),
            })
            setHold(response.data)
        })
    }
    async function book(event: React.FormEvent) {
        event.preventDefault()
        if (!hold) return
        await run(async () => {
            const result = await apiClient<{ data: { href: string } }>(`/services/marketplace/holds/${encodeURIComponent(hold.id)}/booking`, {
                method: 'POST', body: JSON.stringify({ acceptedGrossPence: quote.price.grossPence, vehicleRegistration: registration, vehicleDetails }),
            })
            if (!result.data.href.startsWith('/services/jobs/')) throw new Error('Booking destination could not be verified.')
            router.push(result.data.href)
        })
    }
    async function cancel() {
        if (!hold) return
        await run(async () => {
            await apiClient(`/services/marketplace/holds/${encodeURIComponent(hold.id)}/cancel`, { method: 'POST' })
            setCancelled(true); setHold(null); setWindows(null)
        })
    }
    return <section className="space-y-3 border-t border-[var(--border-default)] pt-4" aria-label="Check service availability">
        <h4 className="text-lg font-bold">Check availability</h4>
        <p className="text-sm">Development preview: check availability and hold capacity. Checkout is not active.</p>
        {(expired || cancelled) ? <p role="status" className="text-sm font-semibold">{cancelled ? 'Your hold has been released.' : 'This quotation or hold has expired.'} Recalculate to continue.</p> :
            hold ? <div role="status" className="rounded-xl bg-emerald-50 p-3 text-emerald-950">
                <p className="font-semibold">Capacity held until {new Date(hold.expiresAt).toLocaleTimeString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' })} (UK time)</p>
                <p className="my-2 text-sm">{hold.message} Changing the quotation will not extend this hold.</p>
                <Button type="button" disabled={busy} onClick={cancel}>Release hold</Button>
                {hold.bookingAvailable && <form onSubmit={book} className="mt-4 space-y-3">
                    <label className="block text-sm font-semibold">Vehicle registration
                        <input value={registration} maxLength={15} onChange={e => setRegistration(e.target.value)} className="mt-1 min-h-11 w-full rounded-xl border bg-white p-2 text-slate-900" />
                    </label>
                    <label className="block text-sm font-semibold">Vehicle details (required if no registration)
                        <textarea value={vehicleDetails} maxLength={300} required={!registration.trim()} onChange={e => setVehicleDetails(e.target.value)} className="mt-1 w-full rounded-xl border bg-white p-2 text-slate-900" />
                    </label>
                    <p className="text-sm">Create a direct booking at {money(quote.price.grossPence)} for the confirmed addresses and service window. Provider confirmation may be required. Checkout remains inactive.</p>
                    <Button type="submit" disabled={busy}>Create direct booking</Button>
                </form>}
            </div> : <>
                <form onSubmit={check} className="flex flex-wrap items-end gap-3">
                    <label className="min-w-0 flex-1 text-sm font-semibold">Preferred service date
                        <input type="date" required value={date} disabled={busy} onChange={e => { ticket.current++; setDate(e.target.value); setWindows(null); setSelected(''); setAccepted(false) }}
                            className="mt-1 block min-h-11 w-full min-w-0 rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] p-2" />
                    </label>
                    <Button type="submit" disabled={busy || !date}>{busy ? 'Checking…' : 'Check availability'}</Button>
                </form>
                {windows !== null && (windows.some(w => w.remaining > 0) ? <div className="space-y-3">
                    <label className="block text-sm font-semibold">Available service window (UK time)
                        <select value={selected} disabled={busy} onChange={e => { setSelected(e.target.value); setAccepted(false) }} className="mt-1 min-h-11 w-full rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] p-2">
                            <option value="">Choose a window</option>
                            {windows.filter(w => w.remaining > 0).map(w => <option key={w.startMinute} value={w.startMinute}>{clock(w.startMinute)}–{clock(w.endMinute)}</option>)}
                        </select>
                    </label>
                    <label className="flex gap-2 text-sm"><input type="checkbox" checked={accepted} disabled={busy} onChange={e => setAccepted(e.target.checked)} />
                        <span>I accept the quoted total of <strong>{money(quote.price.grossPence)}</strong> for these addresses and details. This hold does not confirm a booking.</span>
                    </label>
                    <Button type="button" onClick={reserve} disabled={busy || !selected || !accepted}>Hold capacity temporarily</Button>
                </div> : <p role="status" className="text-sm">No capacity is available for this date. Choose another date.</p>)}
            </>}
        {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
    </section>
}
