"use client"
import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { apiClient } from '@/lib/apiClient'
import { money, quotationErrorMessage } from '@/lib/tradeMarketplace'
type Booking = { status: string; grossPence: number; supplierPricePence?: number; customerServiceChargePence?: number; providerPence: number; platformFeePence: number; viewer: string; canConfirm: boolean; canCancel: boolean; paymentAvailable?: boolean; testMode?: boolean; message: string; deadline: string }
const labels: Record<string, string> = { AWAITING_PROVIDER: 'Waiting for provider confirmation', AWAITING_PAYMENT: 'Provider confirmed — awaiting payment', CANCELLED: 'Booking cancelled', EXPIRED: 'Booking expired' }
export function DirectBookingPanel({ jobId, onChange }: { jobId: string; onChange: () => unknown }) {
    const [booking, setBooking] = useState<Booking | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false)
    const load = useCallback(async () => {
        try {
            const { data } = await apiClient<{ data: Booking }>(`/services/marketplace/bookings/${encodeURIComponent(jobId)}`)
            const service = data.supplierPricePence
            if (service !== undefined || data.customerServiceChargePence !== undefined) {
                if (service == null || !Number.isSafeInteger(service) || service < 0 || service > 2147483647 ||
                    data.customerServiceChargePence !== Math.floor((service * 3 + 50) / 100) ||
                    data.platformFeePence !== Math.floor((service * 9 + 50) / 100) ||
                    data.providerPence !== service - data.platformFeePence ||
                    data.grossPence !== service + data.customerServiceChargePence || data.grossPence > 2147483647 ||
                    data.paymentAvailable === true) {
                    setBooking(null)
                    throw new Error('Booking details could not be verified.')
                }
            }
            setBooking(data)
        }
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
    async function checkout() {
        setBusy(true); setError('')
        try {
            const result = await apiClient<{ data: { checkoutUrl: string; testMode: boolean } }>(`/services/marketplace/bookings/${encodeURIComponent(jobId)}/checkout`, { method: 'POST' })
            if (result.data.testMode !== true) throw new Error('Sandbox checkout could not be verified.')
            const url = new URL(result.data.checkoutUrl, window.location.origin)
            if (!(url.protocol === 'https:' && url.hostname === 'checkout.stripe.com') && url.origin !== window.location.origin)
                throw new Error('Checkout returned an unexpected destination.')
            window.location.assign(url.href)
        } catch (e) { setError(quotationErrorMessage(e)); setBusy(false) }
    }
    return <section className="my-5 rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] p-4 sm:p-5" aria-label="Direct booking">
        <p className="text-xs font-bold uppercase text-[var(--text-muted)]">Direct service booking</p>
        {booking ? <>
            <h2 className="mt-2 text-xl font-bold">{labels[booking.status] ?? booking.status.replaceAll('_', ' ')}</h2>
            <p className="mt-2 text-sm">{booking.message}</p>
            {booking.testMode && <p className="mt-2 rounded-lg bg-amber-50 p-3 text-sm font-semibold text-amber-950">Sandbox testing only. No real payment or service is authorised.</p>}
            <p className="my-3 text-2xl font-bold">{['CANCELLED', 'EXPIRED'].includes(booking.status) ? 'Original price ' : ''}{money(booking.grossPence)}</p>
            {booking.customerServiceChargePence != null && booking.supplierPricePence != null &&
                <p>Includes {money(booking.supplierPricePence)} for the service and {money(booking.customerServiceChargePence)} for the 3% customer service charge. Refunds include the same proportion of the charge.</p>}
            {booking.viewer === 'provider' && <p className="mb-3 text-sm">{['CANCELLED', 'EXPIRED'].includes(booking.status) ? 'Original allocation (for reference only)' : 'Provider allocation'}: {money(booking.providerPence)} · CarMazium commission: {money(booking.platformFeePence)}. Subject to approved tax and payment arrangements.</p>}
            {['AWAITING_PROVIDER', 'AWAITING_PAYMENT'].includes(booking.status) && <p className="mb-3 text-sm">Response/payment deadline: {new Date(booking.deadline).toLocaleString('en-GB', { timeZone: 'Europe/London' })} (UK time).</p>}
            <div className="flex flex-wrap gap-3">
                {booking.paymentAvailable && booking.testMode && <Button disabled={busy} onClick={() => void checkout()}>Continue to sandbox checkout</Button>}
                {booking.canConfirm && <Button disabled={busy} onClick={() => void act('CONFIRM')}>Confirm booking</Button>}
                {booking.canCancel && <Button variant="outline" disabled={busy} onClick={() => void act(booking.viewer === 'provider' ? 'DECLINE' : 'CANCEL')}>{booking.viewer === 'provider' ? 'Decline booking' : 'Cancel booking'}</Button>}
                <Button variant="outline" disabled={busy} onClick={() => { void load(); onChange() }}>Refresh status</Button>
            </div>
        </> : <p className="mt-2 text-sm">Loading direct booking…</p>}
        {error && <p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-300">{error}</p>}
    </section>
}
