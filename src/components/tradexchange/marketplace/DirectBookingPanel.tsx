"use client"
import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { apiClient } from '@/lib/apiClient'
import { money, quotationErrorMessage } from '@/lib/tradeMarketplace'
type Booking = { status: string; grossPence: number; providerPence: number; platformFeePence: number; viewer: string; canConfirm: boolean; canCancel: boolean; message: string; deadline: string }
const labels: Record<string, string> = { AWAITING_PROVIDER: 'Waiting for provider confirmation', AWAITING_PAYMENT: 'Provider confirmed — awaiting payment', CANCELLED: 'Booking cancelled', EXPIRED: 'Booking expired' }
export function DirectBookingPanel({ jobId, onChange }: { jobId: string; onChange: () => unknown }) {
    const [booking, setBooking] = useState<Booking | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false)
    const load = useCallback(async () => {
        try { setBooking((await apiClient<{ data: Booking }>(`/services/marketplace/bookings/${encodeURIComponent(jobId)}`)).data) }
        catch (e) { setError(quotationErrorMessage(e)) }
    }, [jobId])
    useEffect(() => { void load() }, [load])
    async function act(action: string) {
        setBusy(true); setError('')
        try {
            const result = await apiClient<{ data: Booking }>(`/services/marketplace/bookings/${encodeURIComponent(jobId)}/action`, { method: 'POST', body: JSON.stringify({ action }) })
            setBooking(result.data); onChange()
        } catch (e) { setError(quotationErrorMessage(e)) } finally { setBusy(false) }
    }
    return <section className="my-5 rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] p-4 sm:p-5" aria-label="Direct booking">
        <p className="text-xs font-bold uppercase text-[var(--text-muted)]">Direct service booking</p>
        {booking ? <>
            <h2 className="mt-2 text-xl font-bold">{labels[booking.status] ?? booking.status.replaceAll('_', ' ')}</h2>
            <p className="mt-2 text-sm">{booking.message}</p>
            <p className="my-3 text-2xl font-bold">{money(booking.grossPence)}</p>
            {booking.viewer === 'provider' && <p className="mb-3 text-sm">Provider allocation: {money(booking.providerPence)} · CarMazium commission: {money(booking.platformFeePence)}. Subject to approved tax and payment arrangements.</p>}
            {['AWAITING_PROVIDER', 'AWAITING_PAYMENT'].includes(booking.status) && <p className="mb-3 text-sm">Response/payment deadline: {new Date(booking.deadline).toLocaleString('en-GB', { timeZone: 'Europe/London' })} (UK time).</p>}
            <div className="flex flex-wrap gap-3">
                {booking.canConfirm && <Button disabled={busy} onClick={() => void act('CONFIRM')}>Confirm booking</Button>}
                {booking.canCancel && <Button variant="outline" disabled={busy} onClick={() => void act(booking.viewer === 'provider' ? 'DECLINE' : 'CANCEL')}>{booking.viewer === 'provider' ? 'Decline booking' : 'Cancel booking'}</Button>}
                <Button variant="outline" disabled={busy} onClick={() => void load()}>Refresh status</Button>
            </div>
        </> : <p className="mt-2 text-sm">Loading direct booking…</p>}
        {error && <p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-300">{error}</p>}
    </section>
}
