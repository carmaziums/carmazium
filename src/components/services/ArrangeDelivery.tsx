"use client"

import * as React from "react"
import { marketplaceExperienceEnabled } from "@/lib/tradeMarketplace"
import { PurchaseServiceButton } from "@/components/tradexchange/marketplace/PurchaseServiceButton"
import { buttonVariants } from "@/components/ui/buttonVariants"
import { useRouter } from "next/navigation"
import { Truck, Loader2, ArrowRight } from "lucide-react"
import { createJobFromPurchase, type PurchaseDeliverySource } from "@/lib/servicesApi"
import { jobPostcodeValid } from "@/lib/serviceJobFormValidation"
import { deliveryServiceEnabled } from "@/lib/featureFlags"

/**
 * "Arrange delivery" for a car the user has just bought. Posts a pre-filled
 * Trade Exchange delivery job — pickup is the seller's postcode, the vehicle is
 * the listing — and takes them to it. The only thing asked for is where it is
 * going.
 *
 * Sits alongside, not instead of, the legacy ask-the-seller delivery request:
 * that one is the seller driving it over for a per-mile fee; this one is the
 * open market of approved transporters.
 */
export function ArrangeDelivery({ compact = false, ...source }: PurchaseDeliverySource & { compact?: boolean }) {
    const router = useRouter()
    const [open, setOpen] = React.useState(false)
    const [postcode, setPostcode] = React.useState("")
    const [busy, setBusy] = React.useState(false)
    const [error, setError] = React.useState<string | null>(null)

    const go = async (e: React.FormEvent) => {
        e.preventDefault()
        if (busy) return
        if (!jobPostcodeValid(postcode)) return setError("Enter a valid UK delivery postcode")
        setBusy(true); setError(null)
        try {
            const job = await createJobFromPurchase({ ...source, deliveryPostcode: postcode.trim() })
            router.push(`/services/jobs/${job.id}?posted=1`)
        } catch (err: any) {
            setError(err?.message || "Could not create the delivery job")
            setBusy(false)
        }
    }

    // Nothing to offer while the service is off. Placed after the hooks so the
    // hook order stays stable regardless of the flag.
    if (!deliveryServiceEnabled) return null
    if (marketplaceExperienceEnabled) return <PurchaseServiceButton category="delivery" source={source.auctionId ? { sourceAuctionId: source.auctionId } : { sourceOfferId: source.offerId }} />

    if (!open) {
        return (
            <button type="button" onClick={() => setOpen(true)}
                className={compact
                    ? "inline-flex items-center gap-1.5 text-xs font-bold text-primary hover:underline"
                    : "inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl border border-primary/40 text-primary text-sm font-black uppercase tracking-widest hover:bg-primary/10 transition-colors"}>
                <Truck size={compact ? 13 : 16} /> Get delivery quotes
            </button>
        )
    }

    return (
        <form onSubmit={go} className="flex flex-col sm:flex-row sm:items-center gap-2">
            <input
                autoFocus
                className="min-h-12 rounded-xl border px-3 py-2 text-sm font-mono uppercase outline-none focus:border-primary bg-[var(--bg-input)] border-[var(--border-default)] text-[var(--text-primary)] w-full sm:w-40"
                placeholder="Deliver to postcode"
                value={postcode}
                onChange={e => setPostcode(e.target.value)}
                maxLength={10}
                aria-label="Delivery postcode"
            />
            <button type="submit" disabled={busy}
                className="inline-flex min-h-12 items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-primary text-white text-xs font-black uppercase tracking-widest hover:bg-primary/90 disabled:opacity-60">
                {busy ? <Loader2 className="animate-spin" size={14} /> : <>Request quotes <ArrowRight size={13} /></>}
            </button>
            <button type="button" onClick={() => setOpen(false)} className={buttonVariants({ variant: "outline", size: "sm" })}>Cancel</button>
            {error && <span className="text-xs text-red-500">{error}</span>}
        </form>
    )
}
