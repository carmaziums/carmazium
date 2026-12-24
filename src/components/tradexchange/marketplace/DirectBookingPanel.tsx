"use client"
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { apiClient } from '@/lib/apiClient'
import { money } from '@/lib/tradeMarketplace'
import { classifyServiceCheckoutTarget } from '@/lib/servicesApi'
type Booking = { jobId: string; status: string; grossPence: number; supplierPricePence?: number; customerServiceChargePence?: number; providerPence: number; platformFeePence: number; viewer: string; canConfirm: boolean; canCancel: boolean; paymentAvailable?: boolean; testMode?: boolean; message: string; deadline: string }
const labels: Record<string, string> = { AWAITING_PROVIDER: 'Waiting for provider confirmation', AWAITING_PAYMENT: 'Provider confirmed — awaiting payment', CANCELLED: 'Booking cancelled', EXPIRED: 'Booking expired' }
export function DirectBookingPanel({ jobId, onChange }: { jobId: string; onChange: () => unknown }) {
    return <BookingDetails key={jobId} jobId={jobId} onChange={onChange} />
}

function BookingDetails({ jobId, onChange }: { jobId: string; onChange: () => unknown }) {
    const revision = useRef(0)
    const pending = useRef(false)
    const [booking, setBooking] = useState<Booking | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false)
    const load = useCallback(async (notice = '') => {
        const ticket = ++revision.current
        pending.current = true
        setBooking(null); setBusy(true); setError(notice)
        try {
            const { data } = await apiClient<{ data: Booking }>(`/services/marketplace/bookings/${encodeURIComponent(jobId)}`)
            if (revision.current !== ticket) return
            if (data.jobId !== jobId || !['customer', 'provider'].includes(data.viewer) ||
                !Number.isFinite(Date.parse(data.deadline)) || !Number.isSafeInteger(data.grossPence) ||
                data.grossPence < 0 || !Number.isSafeInteger(data.platformFeePence) || data.platformFeePence < 0 ||
                !Number.isSafeInteger(data.providerPence) || data.providerPence < 0 ||
                (data.supplierPricePence === undefined && data.providerPence + data.platformFeePence !== data.grossPence))
                throw new Error('Booking details could not be verified.')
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
        catch {
            if (ticket === revision.current) setError(notice || 'Booking status is unavailable. Refresh to check before continuing.')
        } finally {
            if (ticket === revision.current) { pending.current = false; setBusy(false) }
        }
    }, [jobId])
    useEffect(() => {
        void load()
        return () => { revision.current++ }
    }, [load])
    const canPay = booking?.paymentAvailable === true && booking.testMode === true &&
        booking.viewer === 'customer' && booking.status === 'AWAITING_PAYMENT'
    async function act(action: string) {
        if (pending.current || !booking) return
        const ticket = ++revision.current
        pending.current = true
        setBusy(true); setError('')
        try {
            await apiClient(`/services/marketplace/bookings/${encodeURIComponent(jobId)}/action`, { method: 'POST', body: JSON.stringify({ action }) })
        } catch {
            if (ticket === revision.current) await load('The booking change could not be confirmed. Check the latest status before retrying.')
            return
        }
        if (ticket === revision.current) { void load(); onChange() }
    }
    async function checkout() {
        if (pending.current || !canPay || !booking) return
        if (Date.now() >= Date.parse(booking.deadline)) { void load('The payment deadline has passed. Check the latest booking status.'); return }
        const ticket = ++revision.current
        pending.current = true
        setBusy(true); setError('')
        try {
            const result = await apiClient<{ data: { checkoutUrl: string; testMode: boolean } }>(`/services/marketplace/bookings/${encodeURIComponent(jobId)}/checkout`, { method: 'POST' })
            if (revision.current !== ticket) return
            if (result.data.testMode !== true) throw new Error()
            const target = classifyServiceCheckoutTarget(result.data.checkoutUrl, jobId)
            if (target === 'JOB_RETURN') { void load(); onChange(); return }
            if (target !== 'STRIPE_CHECKOUT' || Date.now() >= Date.parse(booking.deadline)) throw new Error()
            window.location.assign(result.data.checkoutUrl)
        } catch {
            if (ticket === revision.current) await load('Checkout could not be confirmed. Check payment status before retrying. Do not create another booking.')
        }
    }
    return <section className="my-5 rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] p-4 sm:p-5" aria-label="Direct booking">
        <div className="rounded-xl border-l-4 border-[#e6323a] bg-[#111c31] p-4 text-white sm:p-5">
            <p className="text-xs font-bold uppercase tracking-wider text-[#f1f5f9]">Direct service booking</p>
            {booking ? <>
                <h2 className="mt-2 break-words text-xl font-bold">{labels[booking.status] ?? booking.status.replaceAll('_', ' ')}</h2>
                <p className="mt-3 text-xs font-semibold uppercase tracking-wide text-[#f1f5f9]">{['CANCELLED', 'EXPIRED'].includes(booking.status) ? 'Historical booking total' : 'Agreed booking total'}</p>
                <p className="mt-1 break-words text-2xl font-bold">{['CANCELLED', 'EXPIRED'].includes(booking.status) ? 'Original price ' : ''}{money(booking.grossPence)}</p>
            </> : <p className="mt-2 text-sm text-[#f1f5f9]">Check the current booking status before taking action.</p>}
        </div>
        {booking ? <>
            <p className="mt-2 text-sm">{booking.message}</p>
            {booking.testMode && <p className="mt-2 rounded-lg bg-amber-50 p-3 text-sm font-semibold text-amber-950">Sandbox testing only. No real payment or service is authorised.</p>}
            {booking.customerServiceChargePence != null && booking.supplierPricePence != null &&
                <div className="my-3 space-y-2 rounded-xl border border-[var(--border-default)] p-3 text-sm">
                    <p className="font-semibold">Price breakdown</p>
                    <p className="flex flex-wrap justify-between gap-2"><span>Service price</span><strong>{money(booking.supplierPricePence)}</strong></p>
                    <p className="flex flex-wrap justify-between gap-2"><span>3% customer service charge</span><strong>{money(booking.customerServiceChargePence)}</strong></p>
                    <p>Refunds include the same proportion of the charge.</p>
                </div>}
            {booking.viewer === 'provider' && <p className="mb-3 text-sm">{['CANCELLED', 'EXPIRED'].includes(booking.status) ? 'Original allocation (for reference only)' : 'Provider allocation'}: {money(booking.providerPence)} · CarMazium commission: {money(booking.platformFeePence)}. Subject to approved tax and payment arrangements.</p>}
            {['AWAITING_PROVIDER', 'AWAITING_PAYMENT'].includes(booking.status) && <p className="mb-3 text-sm">Response/payment deadline: {new Date(booking.deadline).toLocaleString('en-GB', { timeZone: 'Europe/London' })} (UK time).</p>}
            <div className="flex flex-wrap gap-3">
                {canPay && <Button disabled={busy} onClick={() => void checkout()}>Continue to sandbox checkout</Button>}
                {booking.canConfirm && <Button disabled={busy} onClick={() => void act('CONFIRM')}>Confirm booking</Button>}
                {booking.canCancel && <Button variant="outline" disabled={busy} onClick={() => void act(booking.viewer === 'provider' ? 'DECLINE' : 'CANCEL')}>{booking.viewer === 'provider' ? 'Decline booking' : 'Cancel booking'}</Button>}
                <Button variant="outline" disabled={busy} onClick={() => { void load(); onChange() }}>Refresh status</Button>
            </div>
        </> : busy ? <p role="status">Loading direct booking...</p> :
            <Button variant="outline" onClick={() => void load()}>Refresh status</Button>}
        {error && <p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-300">{error}</p>}
    </section>
}
