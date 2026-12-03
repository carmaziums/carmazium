"use client"
import * as React from "react"
import Link from "next/link"
import { apiClient } from "@/lib/apiClient"
import { updateAuction, type Auction } from "@/lib/auctionApi"
import { AccessibleModal } from "@/components/ui/AccessibleModal"

type Props = {
    auction: Auction
    workspace: "dealer" | "personal"
    canManage?: boolean
    onChanged: () => void | Promise<void>
    onRelist?: () => void
}
export function AuctionManagementActions({ auction, workspace, canManage = true, onChanged, onRelist }: Props) {
    const policy = auction.sellerManagement
    const [editing, setEditing] = React.useState(false)
    const [pending, setPending] = React.useState(false)
    const [error, setError] = React.useState("")
    const [reserve, setReserve] = React.useState(String(auction.reservePrice))
    const [increment, setIncrement] = React.useState(String(auction.minIncrement))
    const [bin, setBin] = React.useState(auction.buyItNowPrice == null ? "" : String(auction.buyItNowPrice))
    const [start, setStart] = React.useState(() => {
        const date = new Date(auction.startTime)
        return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
    })
    if (!canManage || !policy) return null
    const button = "inline-flex min-h-10 items-center justify-center rounded-lg border border-[var(--border-default)] px-3 py-2 text-xs font-semibold disabled:opacity-50"
    const manager = workspace === "dealer" ? "/dashboard/dealer" : "/dashboard/seller"
    async function archive() {
        const archived = !policy!.archived
        if (archived && !window.confirm("Archive this auction from your working list? Its results and records will remain available in Archived.")) return
        setPending(true); setError("")
        try {
            await apiClient(`/auctions/${auction.id}/archive`, { method: "PATCH", body: JSON.stringify({ archived }) })
            await onChanged()
        } catch (err: any) { setError(err.message || "Could not update the archive. Please retry.") }
        finally { setPending(false) }
    }
    async function save(event: React.FormEvent) {
        event.preventDefault(); setError("")
        const reservePrice = Number(reserve), minIncrement = Number(increment)
        const buyItNowPrice = bin.trim() ? Number(bin) : null
        const startTime = new Date(start)
        if (!Number.isFinite(reservePrice) || reservePrice <= 0 || !Number.isFinite(minIncrement) || minIncrement <= 0
            || !Number.isFinite(startTime.getTime()) || startTime.getTime() < Date.now()) {
            setError("Enter a future start time and positive reserve and bid increment."); return
        }
        if (buyItNowPrice !== null && (!Number.isFinite(buyItNowPrice) || buyItNowPrice < reservePrice)) {
            setError("Buy It Now must be at least the reserve price."); return
        }
        setPending(true)
        try {
            await updateAuction(auction.id, { startTime: startTime.toISOString(), reservePrice, minIncrement, buyItNowPrice })
            await onChanged(); setEditing(false)
        } catch (err: any) { setError(err.message || "Could not save. Refresh the auction and retry.") }
        finally { setPending(false) }
    }
    return <div className="space-y-2">
        <div className="flex flex-wrap gap-2">
            {policy.canEditVehicle && <Link className={button} href={`${manager}/add-listing?editId=${encodeURIComponent(auction.listingId)}&editSlug=${encodeURIComponent(auction.listing.slug || "")}`}>Edit vehicle</Link>}
            {policy.canEditAuction && <button type="button" className={button} onClick={() => setEditing(true)}>Edit auction</button>}
            {policy.canRelist && (onRelist
                ? <button type="button" className={button} onClick={onRelist}>Relist vehicle</button>
                : <Link className={button} href={`${manager}/auctions?manage=1&listingId=${encodeURIComponent(auction.listingId)}`}>Relist vehicle</Link>)}
            {(policy.canArchive || policy.archived) && <button type="button" className={button} onClick={archive} disabled={pending}>{pending ? "Saving…" : policy.archived ? "Restore to list" : "Archive from list"}</button>}
        </div>
        {["ENDED", "CANCELLED"].includes(auction.status) && !policy.canRelist && policy.relistReason && !auction.winnerId
            && <p className="max-w-md text-xs text-[var(--text-muted)]">{policy.relistReason}</p>}
        {error && !editing && <p role="alert" className="text-xs text-red-600">{error}</p>}
        {editing && <AccessibleModal label="Edit scheduled auction" canClose={!pending} onClose={() => !pending && setEditing(false)}
            className="m-auto max-h-[95dvh] w-[calc(100%_-_2rem)] max-w-lg overflow-y-auto rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] p-5 text-[var(--text-primary)] backdrop:bg-black/70 backdrop:backdrop-blur-sm">
            <form onSubmit={save} className="space-y-4">
                <h2 className="text-lg font-bold">Edit scheduled auction</h2>
                <p className="text-sm text-[var(--text-muted)]">{auction.listing.title}</p>
                <label className="block text-sm">Start time<input required type="datetime-local" value={start} onChange={e => setStart(e.target.value)} className="mt-1 block w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] p-3" /></label>
                <label className="block text-sm">Reserve price (£)<input required type="number" min="0.01" step="0.01" value={reserve} onChange={e => setReserve(e.target.value)} className="mt-1 block w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] p-3" /></label>
                <label className="block text-sm">Bid increment (£)<input required type="number" min="0.01" step="0.01" value={increment} onChange={e => setIncrement(e.target.value)} className="mt-1 block w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] p-3" /></label>
                <label className="block text-sm">Buy It Now (£, optional)<input type="number" min="0.01" step="0.01" value={bin} onChange={e => setBin(e.target.value)} className="mt-1 block w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] p-3" /></label>
                <p className="text-xs text-[var(--text-muted)]">The opening bid follows the platform valuation rule. Live auctions cannot be edited here.</p>
                {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
                <div className="flex gap-2"><button className={button} disabled={pending} type="submit">{pending ? "Saving…" : "Save auction"}</button><button className={button} disabled={pending} type="button" onClick={() => setEditing(false)}>Cancel</button></div>
            </form>
        </AccessibleModal>}
    </div>
}

export function AuctionHistoryFilter({ value, onChange, archivedCount }: {
    value: "working" | "archived"; onChange: (value: "working" | "archived") => void; archivedCount: number
}) {
    return <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Auction history view">
        <button type="button" aria-pressed={value === "working"} onClick={() => onChange("working")}
            className={`min-h-10 rounded-xl border px-4 text-sm font-semibold ${value === "working" ? "border-primary bg-primary text-white" : "border-[var(--border-default)]"}`}>Working list</button>
        <button type="button" aria-pressed={value === "archived"} onClick={() => onChange("archived")}
            className={`min-h-10 rounded-xl border px-4 text-sm font-semibold ${value === "archived" ? "border-primary bg-primary text-white" : "border-[var(--border-default)]"}`}>Archived ({archivedCount})</button>
        <span className="text-xs text-[var(--text-muted)]">Archiving keeps results and sale records.</span>
    </div>
}
