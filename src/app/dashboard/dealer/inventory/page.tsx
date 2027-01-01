"use client"

import * as React from "react"
import Link from "next/link"
import Image from "next/image"
import { useRouter, useSearchParams } from "next/navigation"
import { Button } from "@/components/ui/Button"
import { Input } from "@/components/ui/Input"
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/AsyncState"
import {
    Car, Search, PlusCircle, MoreVertical,
    Loader2, Upload, TrendingUp, Trash2, Eye, RefreshCcw, Pencil,
    X, XCircle, CheckCircle2, ChevronRight, Gavel, Tag, MapPin, ChevronDown
} from "lucide-react"
import { DashboardSidebar } from "@/components/dashboard/DashboardSidebar"
import { useAuth } from "@/context/AuthContext"
import { apiClient } from "@/lib/apiClient"
import { getCompletePrivateListings } from "@/lib/privateCarsListings"
import { alsoListRetail } from "@/lib/listingApi"
import { useDealerAccess } from "@/context/DealerAccessContext"
import { PageHeader } from "@/components/dashboard/PageHeader"
import { getDealerRoute } from "@/config/dealerRouteConfig"
import { BulkImportModal } from "@/components/dealer/BulkImportModal"
import { ImportListingModal } from "@/components/features/ImportListingModal"
import { SaleCancellationModal } from "@/components/sales/SaleCancellationModal"
import { ExternalLink } from "lucide-react"

// ─── Status colours ─────────────────────────────────────────────────────────

const STATUS_COLORS: Record<string, string> = {
    ACTIVE:         "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
    DRAFT:          "bg-gray-500/10 text-[var(--text-muted)] border-gray-500/20",
    SOLD:           "bg-blue-500/10 text-blue-400 border-blue-500/20",
    IN_PREP:        "bg-amber-500/10 text-amber-400 border-amber-500/20",
    PENDING_REVIEW: "bg-amber-500/10 text-amber-400 border-amber-500/20",
    REJECTED:       "bg-red-500/10 text-red-400 border-red-500/20",
}

const STATUS_LABELS: Record<string, string> = {
    ACTIVE: "Live",
    DRAFT: "Draft",
    SOLD: "Sold",
    PENDING_REVIEW: "Under Review",
    REJECTED: "Rejected",
    // Same buckets as the app's "Sale pending" and "Other" filters.
    OFFER_ACCEPTED: "Sale pending",
    WITHDRAWN: "Withdrawn",
}

const INVENTORY_STATUSES = ["ALL", "ACTIVE", "PENDING_REVIEW", "REJECTED", "DRAFT", "SOLD"] as const
// Less common lifecycle states, listed after the six main ones (the app has
// the same two as "Sale pending" and "Other"). Previously only under ALL.
const EXTRA_INVENTORY_STATUSES = ["OFFER_ACCEPTED", "WITHDRAWN"] as const
const ALL_INVENTORY_STATUSES: readonly string[] = [...INVENTORY_STATUSES, ...EXTRA_INVENTORY_STATUSES]

// Sorting only reorders what is already loaded; it never filters anything out.
// Same three orders as the app's Stock screen.
const INVENTORY_SORTS = [
    { value: "newest", label: "Newest first" },
    { value: "price_desc", label: "Price: high to low" },
    { value: "price_asc", label: "Price: low to high" },
] as const
type InventorySort = typeof INVENTORY_SORTS[number]["value"]

function sortInventory<T extends { createdAt?: string; price?: number | null }>(rows: T[], sort: InventorySort): T[] {
    // The API orders by most offers, then newest; "Newest first" sorts by the
    // listing date explicitly so the label is true.
    const time = (r: T) => (r.createdAt ? Date.parse(r.createdAt) || 0 : 0)
    const num = (v: number | null | undefined, missing: number) => (typeof v === "number" ? v : missing)
    return [...rows].sort((a, b) => sort === "price_desc"
        ? num(b.price, -Infinity) - num(a.price, -Infinity)
        : sort === "price_asc"
            ? num(a.price, Infinity) - num(b.price, Infinity)
            : time(b) - time(a))
}

// ─── Component ───────────────────────────────────────────────────────────────

export default function DealerInventoryPage() {
    const { user, profile, loading: authLoading } = useAuth()
    const router = useRouter()
    const searchParams = useSearchParams()
    const { hasPermission } = useDealerAccess()
    const canManageInventory = hasPermission('MANAGE_INVENTORY')
    // Featured Boost checkout redirects here with ?boost=success — the payment
    // itself already activates via webhook, but nothing ever confirmed it to
    // the user, who previously bounced through a dead redirect stub that
    // dropped this query param before they even got back here.
    const [showBoostSuccess, setShowBoostSuccess] = React.useState(false)
    const [cancelListing, setCancelListing] = React.useState<{ id: string; title: string } | null>(null)
    React.useEffect(() => {
        if (searchParams.get('boost') === 'success') {
            setShowBoostSuccess(true)
            const params = new URLSearchParams(searchParams.toString())
            params.delete('boost')
            router.replace(`?${params.toString()}`)
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])
    const [listings,          setListings]          = React.useState<any[]>([])
    const [loading,           setLoading]           = React.useState(true)
    const [loadError,         setLoadError]         = React.useState<string | null>(null)
    const [searchQuery,       setSearchQuery]       = React.useState("")
    const [statusFilter,      setStatusFilter]      = React.useState(() => {
        const requested = searchParams.get('status')
        return requested && ALL_INVENTORY_STATUSES.includes(requested) ? requested : "ALL"
    })
    React.useEffect(() => {
        const requested = searchParams.get('status')
        setStatusFilter(requested && ALL_INVENTORY_STATUSES.includes(requested) ? requested : "ALL")
    }, [searchParams])
    const [sortBy,            setSortBy]            = React.useState<InventorySort>("newest")
    const [isBulkImportOpen,  setIsBulkImportOpen]  = React.useState(false)
    const [isImportModalOpen, setIsImportModalOpen] = React.useState(false)
    const [activeDropdown,    setActiveDropdown]    = React.useState<string | null>(null)
    // The row-actions menu always opened downward regardless of how close the
    // row was to the bottom of the viewport, so opening it on any of the last
    // few rows in a long list pushed the menu off-screen — the only way to see
    // or click any of its items was to scroll the whole page down first. Now
    // computed at click time from the button's actual position.
    const [dropdownOpensUp, setDropdownOpensUp] = React.useState(false)
    // Also-list-retail modal (for AUCTION listings)
    const [alsoRetailListing, setAlsoRetailListing] = React.useState<any | null>(null)
    const [alsoRetailPrice,   setAlsoRetailPrice]   = React.useState("")
    const [alsoRetailTier,    setAlsoRetailTier]    = React.useState<'BASIC' | 'STANDARD' | 'PREMIUM'>('BASIC')
    const [alsoRetailLoading, setAlsoRetailLoading] = React.useState(false)
    const [alsoRetailError,   setAlsoRetailError]   = React.useState<string | null>(null)
    // Mark-as-sold modal
    const [soldModal,            setSoldModal]            = React.useState<any | null>(null)
    const [soldModalPostcode,    setSoldModalPostcode]    = React.useState("")
    const [soldModalBuyerName, setSoldModalBuyerName] = React.useState("")
    const [soldModalBuyerEmail, setSoldModalBuyerEmail] = React.useState("")
    const [soldModalError, setSoldModalError] = React.useState<string | null>(null)
    const [soldModalLoading,     setSoldModalLoading]     = React.useState(false)

    React.useEffect(() => {
        if (!authLoading && user) fetchListings()
    }, [user, authLoading])

    async function fetchListings() {
        setLoading(true)
        setLoadError(null)
        try {
            // Search, status counts and sorting must cover every owner-scoped
            // page, including sold stock, rather than the API's first 20 rows.
            setListings(await getCompletePrivateListings())
        } catch (err: any) {
            console.error('Failed to load listings:', err)
            setListings([])
            setLoadError(err?.message || 'We could not load your inventory. Check your connection and try again.')
        } finally {
            setLoading(false)
        }
    }

    // Dealer drafts use the same full ListingWizard as every other seller flow.
    // Do not duplicate completeness/HPI/payment decisions in inventory: the
    // wizard and authoritative backend readiness gate own those decisions.
    function handlePublish(listing: any) {
        const slug = listing.slug ? `&editSlug=${encodeURIComponent(listing.slug)}` : ''
        router.push(`/dashboard/dealer/add-listing?editId=${listing.id}${slug}`)
    }

    async function deleteListing(id: string) {
        if (!window.confirm("Are you sure you want to delete this listing?")) return
        try {
            await apiClient(`/listings/${id}`, { method: 'DELETE' })
            fetchListings()
        } catch (err) {
            console.error('Failed to delete listing:', err)
            alert('Failed to delete listing. Please try again.')
        }
    }

    function openSoldModal(listing: any) {
        setSoldModalPostcode("")
        setSoldModalBuyerName("")
        setSoldModalBuyerEmail("")
        setSoldModalError(null)
        setSoldModal(listing)
        setActiveDropdown(null)
    }

    function closeSoldModal() {
        setSoldModal(null)
        setSoldModalPostcode("")
        setSoldModalBuyerName("")
        setSoldModalBuyerEmail("")
        setSoldModalError(null)
    }

    async function confirmMarkSold() {
        if (!soldModal) return
        const postcode = soldModalPostcode.trim().toUpperCase()
        const acceptedBuyer = soldModal.status === 'OFFER_ACCEPTED'
        const buyerEmail = acceptedBuyer ? undefined : soldModalBuyerEmail.trim() || undefined
        setSoldModalError(null)
        if (buyerEmail && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(buyerEmail)) {
            setSoldModalError("Enter a valid buyer email address or leave it blank.")
            return
        }
        setSoldModalLoading(true)
        try {
            await apiClient(`/listings/${soldModal.id}/status`, {
                method: 'PATCH',
                body: JSON.stringify({
                    status: 'SOLD', buyerPostcode: postcode || undefined,
                    buyerName: acceptedBuyer ? undefined : soldModalBuyerName.trim() || undefined,
                    buyerEmail,
                }),
            })
            closeSoldModal()
            fetchListings()
        } catch (err: any) {
            console.error('Failed to mark sold:', err)
            setSoldModalError(err?.message || 'We could not mark this vehicle as sold. Please try again.')
        } finally {
            setSoldModalLoading(false)
        }
    }

    async function handleAlsoRetailSubmit() {
        if (!alsoRetailListing || !alsoRetailPrice) return
        setAlsoRetailLoading(true)
        setAlsoRetailError(null)
        try {
            const { linkedListingId } = await alsoListRetail(
                alsoRetailListing.id,
                parseFloat(alsoRetailPrice),
                alsoRetailTier,
            )
            // The linked retail record is intentionally only a DRAFT here.
            // Continue in ListingWizard so photos, declarations, HPI, tier and
            // payment all pass through the same submission architecture.
            setAlsoRetailListing(null)
            router.push(`/dashboard/dealer/add-listing?editId=${linkedListingId}`)
        } catch (err: any) {
            setAlsoRetailError(err.message ?? 'Failed to create retail listing')
        } finally {
            setAlsoRetailLoading(false)
        }
    }

    const userName = profile?.firstName
        ? `${profile.firstName} ${profile.lastName || ""}`
        : (user?.email?.split('@')[0] || "Dealer")

    const filteredListings = React.useMemo(() => {
        const q = searchQuery.trim().toLowerCase()
        const rows = listings.filter(listing => {
            const matchesStatus = statusFilter === "ALL" ? true : listing.status === statusFilter
            const haystack = `${listing.title || ""} ${listing.make || ""} ${listing.model || ""} ${listing.vrm || ""}`.toLowerCase()
            const matchesSearch = !q || haystack.includes(q)
            return matchesStatus && matchesSearch
        })
        return sortInventory(rows, sortBy)
    }, [listings, searchQuery, statusFilter, sortBy])
    const statusCount = (s: string) => s === "ALL" ? listings.length : listings.filter(l => l.status === s).length

    return (
        <div className="min-h-screen pt-20 pb-12">
            <div className="container mx-auto px-5 flex flex-col lg:flex-row gap-8">
                <DashboardSidebar role="dealer" userName={userName} userType="Dealer Account" />

                <div className="flex-1 space-y-4 md:space-y-6 min-w-0">
                    {/* Header */}
                    <PageHeader
                        title={getDealerRoute("/dashboard/dealer/inventory").title}
                        subHeader={getDealerRoute("/dashboard/dealer/inventory").subHeader}
                        compact
                    >
                        {canManageInventory && (
                        <>
                        {/* Phones: Add Vehicle plus one small Import menu, so the
                            secondary imports stay reachable without taking over. */}
                        <details className="relative sm:hidden">
                            <summary className="flex h-11 cursor-pointer list-none items-center gap-1.5 rounded-xl border border-[var(--border-default)] bg-[var(--bg-card)] px-4 text-sm font-semibold text-[var(--text-secondary)] [&::-webkit-details-marker]:hidden">
                                <Upload size={15} /> Import <ChevronDown size={14} aria-hidden />
                            </summary>
                            <div className="absolute left-0 z-30 mt-2 w-52 rounded-xl border border-[var(--border-default)] bg-[var(--bg-card)] p-1.5 shadow-2xl">
                                <button type="button" onClick={e => { (e.currentTarget.closest("details") as HTMLDetailsElement | null)?.removeAttribute("open"); setIsImportModalOpen(true) }} className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm font-semibold hover:bg-white/10">
                                    <ExternalLink size={15} /> Import Listing
                                </button>
                                <button type="button" onClick={e => { (e.currentTarget.closest("details") as HTMLDetailsElement | null)?.removeAttribute("open"); setIsBulkImportOpen(true) }} className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm font-semibold hover:bg-white/10">
                                    <Upload size={15} /> Bulk Import
                                </button>
                            </div>
                        </details>
                        <Button
                            variant="outline"
                            className="hidden sm:inline-flex border-[var(--border-default)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:bg-white/10 gap-2 h-11 px-5 rounded-xl transition-all"
                            onClick={() => setIsImportModalOpen(true)}
                        >
                            <ExternalLink size={16} /> Import Listing
                        </Button>
                        <Button
                            variant="outline"
                            className="hidden sm:inline-flex border-[var(--border-default)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:bg-white/10 gap-2 h-11 px-5 rounded-xl transition-all"
                            onClick={() => setIsBulkImportOpen(true)}
                        >
                            <Upload size={16} /> Bulk Import
                        </Button>
                        <Link href="/dashboard/dealer/add-listing" className="flex-1 sm:flex-none">
                            <Button className="w-full gap-2 h-11 px-5 rounded-xl shadow-[0_0_20px_rgba(237,28,36,0.3)] bg-gradient-to-r from-red-600 to-red-700 hover:scale-105 transition-transform">
                                <PlusCircle size={18} /> Add Vehicle
                            </Button>
                        </Link>
                        </>
                        )}
                    </PageHeader>

                    {showBoostSuccess && (
                        <div className="flex items-center gap-3 p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400">
                            <CheckCircle2 size={18} className="shrink-0" />
                            <span className="flex-1 text-sm font-bold">Your listing is now Featured for the next 28 days!</span>
                            <button onClick={() => setShowBoostSuccess(false)}><X size={16} /></button>
                        </div>
                    )}

                    {/* Filters — sticky so search/filter stay reachable without scrolling
                        back to the top of a long inventory list. Add Vehicle already lives
                        in the page header above — no need to repeat it here. */}
                    <div className="sticky top-20 z-20 bg-[var(--bg-body)]/95 backdrop-blur-md pt-2 -mt-2 flex flex-col lg:flex-row lg:flex-wrap gap-2 lg:gap-4 lg:items-center">
                        <div className="relative flex-1 w-full lg:min-w-[200px] lg:max-w-md">
                            <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" size={18} />
                            <Input
                                aria-label="Search stock by make, model or registration"
                                placeholder="Search by make, model, VRM..."
                                value={searchQuery}
                                onChange={e => setSearchQuery(e.target.value)}
                                className="pl-12 bg-[var(--bg-input)] border-[var(--border-default)]  placeholder:text-[var(--text-muted)] h-11 lg:h-12 rounded-xl focus:ring-1 focus:ring-primary/50"
                            />
                        </div>
                        {/* Phones and tablets: Status and Sort as two dropdowns that
                            list every status with its count, instead of a strip
                            that runs off the right-hand edge. */}
                        <div className="grid grid-cols-2 gap-2 lg:hidden">
                            <label className="block min-w-0">
                                <span className="sr-only">Status</span>
                                <select
                                    value={statusFilter}
                                    onChange={e => setStatusFilter(e.target.value)}
                                    className="h-11 w-full min-w-0 rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] px-3 text-sm font-semibold focus:border-primary focus:outline-none"
                                >
                                    {ALL_INVENTORY_STATUSES.map(s => (
                                        <option key={s} value={s}>
                                            {s === "ALL" ? "All statuses" : (STATUS_LABELS[s] || s)} ({statusCount(s)})
                                        </option>
                                    ))}
                                </select>
                            </label>
                            <label className="block min-w-0">
                                <span className="sr-only">Sort</span>
                                <select
                                    value={sortBy}
                                    onChange={e => setSortBy(e.target.value as InventorySort)}
                                    className="h-11 w-full min-w-0 rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] px-3 text-sm font-semibold focus:border-primary focus:outline-none"
                                >
                                    {INVENTORY_SORTS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                                </select>
                            </label>
                        </div>
                        {/* Desktop: every status fits, so keep the one-click strip. */}
                        <div className="hidden lg:flex lg:flex-wrap gap-2 p-1 bg-[var(--bg-input)] border border-[var(--border-default)] rounded-xl">
                            {ALL_INVENTORY_STATUSES.filter(s => (INVENTORY_STATUSES as readonly string[]).includes(s) || statusFilter === s || statusCount(s) > 0).map(s => (
                                <button
                                    key={s}
                                    onClick={() => setStatusFilter(s)}
                                    aria-pressed={statusFilter === s}
                                    className={`px-5 py-2.5 rounded-lg text-xs font-black uppercase tracking-widest transition-all whitespace-nowrap ${
                                        statusFilter === s ? 'vip-tab-active' : 'text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
                                    }`}
                                >
                                    {s === 'ALL' ? s : (STATUS_LABELS[s] || s).toUpperCase()}
                                </button>
                            ))}
                        </div>
                        <label className="hidden lg:block">
                            <span className="sr-only">Sort</span>
                            <select
                                value={sortBy}
                                onChange={e => setSortBy(e.target.value as InventorySort)}
                                className="h-12 rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] px-3 text-sm font-semibold focus:border-primary focus:outline-none"
                            >
                                {INVENTORY_SORTS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                            </select>
                        </label>
                    </div>

                    {!loading && !loadError && <p role="status" className="text-sm text-[var(--text-muted)]">
                        Showing {filteredListings.length} of {listings.length} vehicles
                    </p>}

                    {/* Table */}
                    <div className="dealer-glass-card overflow-hidden">

                        {/* ── Mobile cards (< sm) ── */}
                        <div className="sm:hidden divide-y divide-white/[0.03]">
                            {loading ? (
                                <LoadingState label="Loading inventory…" className="py-12" />
                            ) : loadError ? (
                                <ErrorState message={loadError} onRetry={() => fetchListings()} className="m-4" />
                            ) : !filteredListings.length ? (
                                <EmptyState
                                    icon={Car}
                                    title="No vehicles found"
                                    description={searchQuery || statusFilter !== 'ALL'
                                        ? 'Try adjusting your search or filters.'
                                        : 'Add your first vehicle to start building your dealership inventory.'}
                                    actionLabel={canManageInventory && !searchQuery && statusFilter === 'ALL' ? 'Add vehicle' : undefined}
                                    onAction={canManageInventory && !searchQuery && statusFilter === 'ALL'
                                        ? () => router.push('/dashboard/dealer/add-listing')
                                        : undefined}
                                />
                            ) : filteredListings.map((listing: any) => {
                                const isMenuOpen = activeDropdown === listing.id
                                return (
                                    <div key={listing.id} className="p-4">
                                        <div className="flex gap-3">
                                            {/* Thumbnail */}
                                            <div className="w-20 h-16 bg-black/40 rounded-xl overflow-hidden border border-[var(--border-default)] shrink-0 relative">
                                                {listing.images?.[0] ? (
                                                    <Image src={listing.images[0]} alt="" fill sizes="80px" className={`object-cover ${listing.status === 'SOLD' ? 'opacity-40' : 'opacity-80'}`} />
                                                ) : (
                                                    <div className="w-full h-full flex items-center justify-center text-gray-700"><Car size={18} /></div>
                                                )}
                                            </div>

                                            {/* Info — mirror the desktop vehicle showcase on mobile. */}
                                            <div className="flex-1 min-w-0">
                                                <p className="font-black text-base leading-snug">{listing.title}</p>
                                                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1">
                                                    <span className="text-xs font-bold text-[var(--text-muted)] uppercase tracking-widest px-2 py-0.5 bg-[var(--bg-card)] rounded border border-[var(--border-default)]">
                                                        {listing.vrm || 'PRIVATE'}
                                                    </span>
                                                    {listing.make && (
                                                        <span className="text-xs font-bold text-primary italic uppercase tracking-widest">{listing.make}</span>
                                                    )}
                                                    {typeof listing.mileage === 'number' && (
                                                        <span className="text-xs text-[var(--text-muted)] font-bold">• {listing.mileage.toLocaleString()} mi</span>
                                                    )}
                                                </div>
                                            </div>
                                        </div>

                                        {/* Mobile parity grid: same information as desktop columns, adapted to a narrow screen. */}
                                        <div className="grid grid-cols-2 gap-2 mt-4">
                                            <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-card)] p-3 min-w-0">
                                                <p className="text-[10px] font-black uppercase tracking-widest text-[var(--text-muted)]">Price</p>
                                                <p className="text-xl font-black mt-1">£{listing.price?.toLocaleString()}</p>
                                                <p className="text-[10px] text-emerald-400 font-black uppercase tracking-widest inline-flex items-center gap-1 mt-0.5">
                                                    <TrendingUp size={9} /> {listing.type === "AUCTION" ? "Auction estimate" : "Asking price"}
                                                </p>
                                            </div>

                                            <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-card)] p-3 min-w-0">
                                                <p className="text-[10px] font-black uppercase tracking-widest text-[var(--text-muted)]">Status</p>
                                                <span className={`inline-flex mt-2 px-2.5 py-1 rounded-lg text-[11px] font-black tracking-widest border ${STATUS_COLORS[listing.status] || STATUS_COLORS.DRAFT}`}>
                                                    {STATUS_LABELS[listing.status] || listing.status}
                                                </span>
                                                {listing.status === 'REJECTED' && listing.rejectionReason && (
                                                    <p className="text-[10px] text-red-400 mt-1.5 leading-snug">{listing.rejectionReason}</p>
                                                )}
                                            </div>

                                            <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-card)] p-3 min-w-0">
                                                <p className="text-[10px] font-black uppercase tracking-widest text-[var(--text-muted)]">Engagement</p>
                                                <p className="text-base font-black mt-1">{listing.viewCount || 0}</p>
                                                <div className="w-full h-1 bg-[var(--bg-input)] rounded-full overflow-hidden mt-1.5">
                                                    <div className="h-full bg-blue-500/50" style={{ width: `${Math.min((listing.viewCount || 0) / 10, 100)}%` }} />
                                                </div>
                                            </div>

                                            <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-card)] p-3 min-w-0">
                                                <p className="text-[10px] font-black uppercase tracking-widest text-[var(--text-muted)]">Hot Leads</p>
                                                <p className="text-base text-red-400 font-black mt-1">0</p>
                                                <div className="w-full h-1 bg-[var(--bg-input)] rounded-full overflow-hidden mt-1.5">
                                                    <div className="h-full bg-red-500/50 pulse-glow" style={{ width: '0%' }} />
                                                </div>
                                            </div>
                                        </div>

                                        {canManageInventory && (
                                        <div className="grid grid-cols-2 gap-2 mt-3">
                                            {listing.status === 'DRAFT' ? (
                                                <button
                                                    onClick={() => handlePublish(listing)}
                                                    className="min-h-[48px] flex items-center justify-center gap-2 rounded-xl bg-emerald-500 text-white font-bold text-sm"
                                                >
                                                    <Upload size={16} />
                                                    Complete & Publish
                                                </button>
                                            ) : listing.status === 'SOLD' ? (
                                                <button
                                                    onClick={() => setCancelListing({ id: listing.id, title: listing.title })}
                                                    className="min-h-[48px] flex items-center justify-center gap-2 rounded-xl border border-red-500/30 bg-red-500/10 text-red-400 font-bold text-sm"
                                                >
                                                    <XCircle size={16} /> Cancel sale
                                                </button>
                                            ) : (
                                                <button
                                                    onClick={() => openSoldModal(listing)}
                                                    className="min-h-[48px] flex items-center justify-center gap-2 rounded-xl bg-emerald-500 text-white font-bold text-sm"
                                                >
                                                    <CheckCircle2 size={16} /> Mark sold
                                                </button>
                                            )}
                                            <Link
                                                href={`/dashboard/dealer/add-listing?editId=${listing.id}&editSlug=${encodeURIComponent(listing.slug)}`}
                                                className="min-h-[48px] flex items-center justify-center gap-2 rounded-xl border border-[var(--border-default)] font-bold text-sm hover:bg-white/5"
                                            >
                                                <Pencil size={16} /> Edit
                                            </Link>
                                        </div>
                                        )}

                                        <button
                                            onClick={() => setActiveDropdown(isMenuOpen ? null : listing.id)}
                                            className="w-full min-h-[44px] flex items-center justify-center gap-1.5 mt-2 text-sm font-bold text-[var(--text-muted)]"
                                        >
                                            {isMenuOpen ? 'Hide more options' : 'More options'}
                                            <ChevronRight size={15} className={`transition-transform ${isMenuOpen ? 'rotate-90' : ''}`} />
                                        </button>

                                        {isMenuOpen && (
                                            <div className="mt-1 space-y-1.5 border-t border-[var(--border-default)] pt-3">
                                                <Link href={`/buy-cars/${listing.slug}`} className="min-h-[46px] flex items-center gap-2.5 px-3 rounded-xl bg-[var(--bg-card)] font-bold text-sm">
                                                    <Eye size={16} /> View listing
                                                </Link>
                                                {canManageInventory && (
                                                <>
                                                {listing.status === 'ACTIVE' && (
                                                    <button
                                                        onClick={async () => {
                                                            try {
                                                                const res = await apiClient<{ data: { url: string } }>(`/featured-boost/${listing.id}`, { method: 'POST' })
                                                                if (res.data.url) window.location.href = res.data.url
                                                            } catch { alert('Failed to start boost payment.') }
                                                        }}
                                                        className="w-full min-h-[46px] flex items-center gap-2.5 px-3 rounded-xl text-amber-400 bg-amber-500/5 font-bold text-sm"
                                                    >
                                                        <TrendingUp size={16} /> Boost to featured
                                                    </button>
                                                )}
                                                {listing.type === 'CLASSIFIED' && listing.status === 'ACTIVE' && !listing.linkedListingId && (
                                                    <button
                                                        onClick={() => router.push(`/dashboard/dealer/put-on-auction?listingId=${listing.id}`)}
                                                        className="w-full min-h-[46px] flex items-center gap-2.5 px-3 rounded-xl text-orange-400 bg-orange-500/5 font-bold text-sm"
                                                    >
                                                        <Gavel size={16} /> Put to auction
                                                    </button>
                                                )}
                                                {listing.type === 'AUCTION' && listing.status === 'ACTIVE' && !(listing as any).linkedListing && (
                                                    <button
                                                        onClick={() => { setAlsoRetailListing(listing); setAlsoRetailPrice(""); setAlsoRetailTier('BASIC'); setAlsoRetailError(null) }}
                                                        className="w-full min-h-[46px] flex items-center gap-2.5 px-3 rounded-xl text-blue-400 bg-blue-500/5 font-bold text-sm"
                                                    >
                                                        <Tag size={16} /> Also list for retail
                                                    </button>
                                                )}
                                                {listing.type === 'AUCTION' && listing.status === 'ACTIVE' && (listing as any).linkedListing?.status === 'DRAFT' && (
                                                    <button
                                                        onClick={() => {
                                                            const linked = (listing as any).linkedListing
                                                            router.push(`/dashboard/dealer/add-listing?editId=${linked.id}`)
                                                        }}
                                                        className="w-full min-h-[46px] flex items-center gap-2.5 px-3 rounded-xl text-amber-400 bg-amber-500/5 font-bold text-sm"
                                                    >
                                                        <Tag size={16} /> Complete linked retail listing
                                                    </button>
                                                )}
                                                <button
                                                    onClick={() => deleteListing(listing.id)}
                                                    className="w-full min-h-[46px] flex items-center gap-2.5 px-3 rounded-xl text-red-400 bg-red-500/5 font-bold text-sm"
                                                >
                                                    <Trash2 size={16} /> Delete listing
                                                </button>
                                                </>
                                                )}
                                            </div>
                                        )}
                                    </div>
                                )
                            })}
                        </div>

                        {/* ── Desktop table (≥ sm) ── */}
                        <div className="hidden sm:block overflow-x-auto border-t border-[var(--border-default)]">
                            <table className="w-full text-left border-collapse">
                                <thead className="vip-table-header">
                                    <tr>
                                        <th className="px-8 py-5">Vehicle Showcase</th>
                                        <th className="px-6 py-5">Price</th>
                                        <th className="px-6 py-5 text-center">Status</th>
                                        <th className="px-6 py-5 text-center">Engagement</th>
                                        <th className="px-6 py-5 text-center">Hot Leads</th>
                                        <th className="px-8 py-5 text-right">Actions</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-white/[0.03]">
                                    {loading ? (
                                        <tr>
                                            <td colSpan={6}><LoadingState label="Loading inventory…" /></td>
                                        </tr>
                                    ) : loadError ? (
                                        <tr>
                                            <td colSpan={6} className="p-4">
                                                <ErrorState message={loadError} onRetry={() => fetchListings()} />
                                            </td>
                                        </tr>
                                    ) : !filteredListings.length ? (
                                        <tr>
                                            <td colSpan={6}>
                                                <EmptyState
                                                    icon={Car}
                                                    title="No vehicles found"
                                                    description={searchQuery || statusFilter !== 'ALL'
                                                        ? 'Try adjusting your search or filters.'
                                                        : 'Add your first vehicle to start building your dealership inventory.'}
                                                    actionLabel={canManageInventory && !searchQuery && statusFilter === 'ALL' ? 'Add vehicle' : undefined}
                                                    onAction={canManageInventory && !searchQuery && statusFilter === 'ALL'
                                                        ? () => router.push('/dashboard/dealer/add-listing')
                                                        : undefined}
                                                />
                                            </td>
                                        </tr>
                                    ) : (
                                        filteredListings.map((listing: any) => {
                                            return (
                                                <tr key={listing.id} className="group hover:bg-white/[0.02] transition-colors relative">
                                                    {/* Vehicle Showcase */}
                                                    <td className="px-8 py-6">
                                                        <div className="flex items-center gap-5">
                                                            <div className="w-20 h-14 bg-black/40 rounded-xl overflow-hidden border border-[var(--border-default)] flex-shrink-0 group-hover:scale-105 transition-transform duration-500 shadow-2xl relative">
                                                                {listing.images?.[0] ? (
                                                                    <Image src={listing.images[0]} alt="" fill sizes="80px" className={`object-cover transition-opacity ${listing.status === 'SOLD' ? 'opacity-40' : 'opacity-80 group-hover:opacity-100'}`} />
                                                                ) : (
                                                                    <div className="w-full h-full flex items-center justify-center text-gray-700">
                                                                        <Car size={20} />
                                                                    </div>
                                                                )}
                                                                <div className="absolute inset-0 bg-gradient-to-t from-black/60 to-transparent opacity-0 group-hover:opacity-100 transition-opacity" />
                                                                {listing.status === 'SOLD' && (
                                                                    <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                                                                        <span className="bg-red-600/90 text-white text-[8px] font-black uppercase tracking-widest px-2 py-0.5 rotate-[-20deg] shadow-lg border border-red-400/40">SOLD</span>
                                                                    </div>
                                                                )}
                                                            </div>
                                                            <div>
                                                                <p className="font-black text-base tracking-tight group-hover:text-primary transition-colors">{listing.title}</p>
                                                                <div className="flex items-center gap-2 mt-1">
                                                                    <span className="text-xs font-bold text-[var(--text-muted)] uppercase tracking-widest px-2 py-0.5 bg-[var(--bg-card)] rounded border border-[var(--border-default)]">{listing.vrm || "PRIVATE"}</span>
                                                                    <span className="text-xs font-bold text-primary italic uppercase tracking-widest">{listing.make}</span>
                                                                    <span className="text-xs text-gray-600 font-bold">• {listing.mileage?.toLocaleString()} mi</span>
                                                                </div>
                                                            </div>
                                                        </div>
                                                    </td>

                                                    {/* Price */}
                                                    <td className="px-6 py-6">
                                                        <div className="flex flex-col">
                                                            <span className="font-black text-lg tracking-tight">£{listing.price?.toLocaleString()}</span>
                                                            <span className="text-xs text-emerald-400 font-black uppercase tracking-widest inline-flex items-center gap-1">
                                                                <TrendingUp size={8} /> {listing.type === "AUCTION" ? "Auction estimate" : "Asking price"}
                                                            </span>
                                                        </div>
                                                    </td>

                                                    {/* Status */}
                                                    <td className="px-6 py-6 text-center">
                                                        <div className="flex flex-col items-center gap-1.5">
                                                            <span className={`inline-flex px-3 py-1.5 rounded-lg text-xs font-black tracking-widest border shadow-sm ${STATUS_COLORS[listing.status] || STATUS_COLORS.DRAFT}`}>
                                                                {STATUS_LABELS[listing.status] || listing.status}
                                                            </span>
                                                            {listing.status === 'REJECTED' && listing.rejectionReason && (
                                                                <p className="text-[10px] text-red-400 max-w-[160px] text-center">{listing.rejectionReason}</p>
                                                            )}
                                                        </div>
                                                    </td>

                                                    {/* Engagement */}
                                                    <td className="px-6 py-6 text-center">
                                                        <div className="flex flex-col items-center gap-1">
                                                            <span className="font-black text-sm">{listing.viewCount || 0}</span>
                                                            <div className="w-16 h-1 bg-[var(--bg-card)] rounded-full overflow-hidden">
                                                                <div className="h-full bg-blue-500/50" style={{ width: `${Math.min((listing.viewCount || 0) / 10, 100)}%` }} />
                                                            </div>
                                                        </div>
                                                    </td>

                                                    {/* Hot leads */}
                                                    <td className="px-6 py-6 text-center">
                                                        <div className="flex flex-col items-center gap-1">
                                                            <span className="text-red-400 font-black text-sm">0</span>
                                                            <div className="w-16 h-1 bg-[var(--bg-card)] rounded-full overflow-hidden">
                                                                <div className="h-full bg-red-500/50 pulse-glow" style={{ width: '0%' }} />
                                                            </div>
                                                        </div>
                                                    </td>

                                                    {/* Actions */}
                                                    <td className="px-8 py-6 text-right">
                                                        <div className="flex items-center justify-end gap-2 transition-opacity">
                                                            {listing.status === 'DRAFT' && (
                                                                <Button
                                                                    variant="ghost"
                                                                    size="sm"
                                                                    title="Complete & publish in full listing wizard"
                                                                    onClick={() => handlePublish(listing)}
                                                                    className="bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 border border-emerald-500/20"
                                                                >
                                                                    <CheckCircle2 size={16} />
                                                                </Button>
                                                            )}

                                                            <div className="relative">
                                                                <Button
                                                                    variant="ghost"
                                                                    size="sm"
                                                                    aria-label={`Actions for ${listing.title || listing.vrm || "vehicle"}`}
                                                                    aria-expanded={activeDropdown === listing.id}
                                                                    onClick={(e) => {
                                                                        e.preventDefault(); e.stopPropagation()
                                                                        const rect = e.currentTarget.getBoundingClientRect()
                                                                        setDropdownOpensUp(rect.bottom > window.innerHeight - 260)
                                                                        setActiveDropdown(activeDropdown === listing.id ? null : listing.id)
                                                                    }}
                                                                    className="bg-[var(--bg-card)] hover:bg-white/10 text-[var(--text-muted)] hover:text-primary dark:hover:text-white border border-[var(--border-default)]"
                                                                >
                                                                    <MoreVertical size={16} aria-hidden="true" />
                                                                </Button>

                                                                {activeDropdown === listing.id && (
                                                                <>
                                                                <div className="fixed inset-0 z-10" onClick={() => setActiveDropdown(null)} />
                                                                <div
                                                                    onClick={() => setActiveDropdown(null)}
                                                                    className={`absolute right-0 w-36 bg-[var(--bg-input)] border border-[var(--border-default)] rounded-lg shadow-xl transition-all z-20 flex flex-col py-1 ${dropdownOpensUp ? 'bottom-full mb-1' : 'top-full mt-1'}`}>
                                                                    <Link href={`/buy-cars/${listing.slug}`} className="flex items-center gap-2 px-3 py-2 text-sm text-[var(--text-secondary)] hover:bg-[var(--bg-card)] hover:text-primary dark:hover:text-white transition-colors">
                                                                        <Eye size={14} /> View
                                                                    </Link>
                                                                    {canManageInventory && (
                                                                    <>
                                                                    <Link href={`/dashboard/dealer/add-listing?editId=${listing.id}&editSlug=${encodeURIComponent(listing.slug)}`} className="flex items-center gap-2 px-3 py-2 text-sm text-[var(--text-secondary)] hover:bg-[var(--bg-card)] hover:text-primary dark:hover:text-white transition-colors">
                                                                        <Pencil size={14} /> Edit
                                                                    </Link>
                                                                    {/* Dual-channel: AUCTION listing → add retail listing */}
                                                                    {listing.type === 'AUCTION' && listing.status === 'ACTIVE' && !(listing as any).linkedListing && (
                                                                        <button
                                                                            onClick={(e) => { e.preventDefault(); e.stopPropagation(); setAlsoRetailListing(listing); setAlsoRetailPrice(""); setAlsoRetailTier('BASIC'); setAlsoRetailError(null) }}
                                                                            className="flex items-center gap-2 px-3 py-2 text-sm text-blue-400 hover:bg-blue-500/10 transition-colors w-full text-left"
                                                                        >
                                                                            <Tag size={14} /> Also List for Retail
                                                                        </button>
                                                                    )}
                                                                    {/* A linked retail DRAFT must complete the full wizard before payment. */}
                                                                    {listing.type === 'AUCTION' && listing.status === 'ACTIVE' && (listing as any).linkedListing?.status === 'DRAFT' && (
                                                                        <button
                                                                            onClick={(e) => {
                                                                                e.preventDefault(); e.stopPropagation()
                                                                                const linked = (listing as any).linkedListing
                                                                                router.push(`/dashboard/dealer/add-listing?editId=${linked.id}`)
                                                                            }}
                                                                            className="flex items-center gap-2 px-3 py-2 text-sm text-amber-400 hover:bg-amber-500/10 transition-colors w-full text-left"
                                                                        >
                                                                            <Tag size={14} /> Complete Linked Retail
                                                                        </button>
                                                                    )}
                                                                    {/* Dual-channel: CLASSIFIED listing → create auction */}
                                                                    {listing.type === 'CLASSIFIED' && listing.status === 'ACTIVE' && !listing.linkedListingId && (
                                                                        <button
                                                                            onClick={(e) => { e.preventDefault(); e.stopPropagation(); router.push(`/dashboard/dealer/put-on-auction?listingId=${listing.id}`) }}
                                                                            className="flex items-center gap-2 px-3 py-2 text-sm text-emerald-400 hover:bg-emerald-500/10 transition-colors w-full text-left"
                                                                        >
                                                                            <Gavel size={14} /> Put on Auction
                                                                        </button>
                                                                    )}
                                                                    {listing.status === 'ACTIVE' && (
                                                                        <button
                                                                            onClick={async (e) => {
                                                                                e.preventDefault()
                                                                                try {
                                                                                    const res = await apiClient<{ data: { url: string } }>(`/featured-boost/${listing.id}`, { method: 'POST' })
                                                                                    if (res.data.url) window.location.href = res.data.url
                                                                                } catch {
                                                                                    alert("Failed to start boost payment.")
                                                                                }
                                                                            }}
                                                                            className="flex items-center gap-2 px-3 py-2 text-sm text-amber-400 hover:bg-amber-500/10 transition-colors w-full text-left"
                                                                        >
                                                                            <TrendingUp size={14} /> Boost to Featured
                                                                        </button>
                                                                    )}
                                                                    {listing.status !== 'SOLD' && (
                                                                        <button
                                                                            onClick={(e) => { e.preventDefault(); e.stopPropagation(); openSoldModal(listing) }}
                                                                            className="flex items-center gap-2 px-3 py-2 text-sm text-[var(--text-secondary)] hover:bg-emerald-500/10 hover:text-emerald-400 transition-colors w-full text-left"
                                                                        >
                                                                            <CheckCircle2 size={14} /> Mark Sold
                                                                        </button>
                                                                    )}
                                                                    {listing.status === 'SOLD' && (
                                                                        <button
                                                                            onClick={(e) => {
                                                                                e.preventDefault(); e.stopPropagation()
                                                                                setCancelListing({ id: listing.id, title: listing.title })
                                                                            }}
                                                                            className="flex items-center gap-2 px-3 py-2 text-sm text-red-400 hover:bg-red-500/10 transition-colors w-full text-left"
                                                                        >
                                                                            <XCircle size={14} /> Cancel sale
                                                                        </button>
                                                                    )}
                                                                    <button
                                                                        onClick={(e) => { e.preventDefault(); e.stopPropagation(); deleteListing(listing.id) }}
                                                                        className="flex items-center gap-2 px-3 py-2 text-sm text-[var(--text-secondary)] hover:bg-red-500/10 hover:text-red-400 transition-colors w-full text-left"
                                                                    >
                                                                        <Trash2 size={14} /> Delete
                                                                    </button>
                                                                    </>
                                                                    )}
                                                                </div>
                                                                </>
                                                                )}
                                                            </div>
                                                        </div>
                                                    </td>
                                                </tr>
                                            )
                                        })
                                    )}
                                </tbody>
                            </table>
                        </div>{/* end hidden sm:block */}
                    </div>
                </div>
            </div>

            {/* ── Mark as Sold modal ─────────────────────────────────── */}
            {canManageInventory && soldModal && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
                    <div className="bg-[var(--bg-input)] border border-[var(--border-default)] rounded-2xl w-full max-w-sm max-h-[90dvh] overflow-y-auto p-6 space-y-5 shadow-2xl">
                        <div className="flex items-center justify-between">
                            <div className="flex items-center gap-3">
                                <div className="w-9 h-9 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center">
                                    <CheckCircle2 size={16} className="text-emerald-400" />
                                </div>
                                <div>
                                    <p className="font-bold text-sm">Mark as Sold</p>
                                    <p className="text-[var(--text-muted)] text-xs truncate max-w-[180px]">{soldModal.title}</p>
                                </div>
                            </div>
                            <button onClick={closeSoldModal} disabled={soldModalLoading} className="text-[var(--text-muted)] hover:text-primary dark:hover:text-white transition-colors">
                                <X size={18} />
                            </button>
                        </div>

                        <div>
                            <label className="text-xs font-bold text-[var(--text-muted)] uppercase tracking-wider flex items-center gap-1.5 mb-1.5">
                                <MapPin size={11} className="text-rose-400" /> Buyer Postcode
                                <span className="text-[var(--text-muted)] normal-case font-medium tracking-normal ml-1">(optional)</span>
                            </label>
                            <input
                                type="text"
                                placeholder="e.g. SW1A 1AA"
                                maxLength={8}
                                value={soldModalPostcode}
                                onChange={e => setSoldModalPostcode(e.target.value.toUpperCase())}
                                className="w-full bg-[var(--bg-input)] border border-[var(--border-default)] rounded-xl px-3 py-2 text-sm font-bold placeholder:text-[var(--text-muted)] focus:outline-none focus:border-emerald-500 transition-colors uppercase placeholder:normal-case"
                            />
                            <p className="text-xs text-[var(--text-muted)] mt-1.5 font-medium">
                                UK postcode recorded for buyer area analytics. Leave blank if not available.
                            </p>
                        </div>

                        {soldModal.status === 'OFFER_ACCEPTED' ? (
                            <p className="text-xs text-[var(--text-muted)]">
                                The buyer from the accepted offer is already recorded for this sale.
                            </p>
                        ) : (
                            <div className="space-y-3">
                                <div>
                                    <label htmlFor="sold-buyer-name" className="block text-xs font-bold text-[var(--text-muted)] mb-1.5">
                                        Buyer name (optional)
                                    </label>
                                    <input id="sold-buyer-name" type="text" maxLength={120}
                                        value={soldModalBuyerName} onChange={e => setSoldModalBuyerName(e.target.value)}
                                        className="w-full bg-[var(--bg-input)] border border-[var(--border-default)] rounded-xl px-3 py-2 text-sm focus:outline-none focus:border-emerald-500"
                                    />
                                </div>
                                <div>
                                    <label htmlFor="sold-buyer-email" className="block text-xs font-bold text-[var(--text-muted)] mb-1.5">
                                        Buyer email (optional)
                                    </label>
                                    <input id="sold-buyer-email" type="email" maxLength={254}
                                        value={soldModalBuyerEmail} onChange={e => setSoldModalBuyerEmail(e.target.value)}
                                        className="w-full bg-[var(--bg-input)] border border-[var(--border-default)] rounded-xl px-3 py-2 text-sm focus:outline-none focus:border-emerald-500"
                                    />
                                    <p className="text-xs text-[var(--text-muted)] mt-1.5">
                                        The buyer can receive a review invitation after this completed sale. Leave blank if their email is unavailable.
                                    </p>
                                </div>
                            </div>
                        )}
                        {soldModalError && <p role="alert" className="text-xs text-red-400">{soldModalError}</p>}
                        <div className="flex gap-3 pt-1">
                            <Button variant="outline" className="flex-1 border-[var(--border-default)] text-[var(--text-muted)] hover:text-primary dark:hover:text-white h-10"
                                onClick={closeSoldModal} disabled={soldModalLoading}>
                                Cancel
                            </Button>
                            <Button className="flex-1 bg-emerald-600 hover:bg-emerald-500 text-white font-bold h-10 gap-2"
                                onClick={confirmMarkSold} disabled={soldModalLoading}>
                                {soldModalLoading ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
                                Confirm Sold
                            </Button>
                        </div>
                    </div>
                </div>
            )}

            {cancelListing && (
                <SaleCancellationModal
                    listingId={cancelListing.id}
                    vehicleTitle={cancelListing.title}
                    onClose={() => setCancelListing(null)}
                    onCreated={() => void fetchListings()}
                />
            )}

            {canManageInventory && (
            <BulkImportModal
                isOpen={isBulkImportOpen}
                onClose={() => setIsBulkImportOpen(false)}
                onComplete={() => fetchListings()}
            />
            )}

            {canManageInventory && isImportModalOpen && (
                <ImportListingModal
                    onClose={() => setIsImportModalOpen(false)}
                    onImported={() => { setIsImportModalOpen(false); fetchListings() }}
                />
            )}

            {/* ── Also List for Retail modal ──────────────────────────────── */}
            {canManageInventory && alsoRetailListing && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
                    <div className="bg-[var(--bg-input)] border border-[var(--border-default)] rounded-2xl w-full max-w-sm p-6 space-y-5 shadow-2xl">
                        <div className="flex items-center justify-between">
                            <div className="flex items-center gap-3">
                                <div className="w-9 h-9 rounded-xl bg-blue-500/10 border border-blue-500/20 flex items-center justify-center">
                                    <Tag size={16} className="text-blue-400" />
                                </div>
                                <div>
                                    <p className="font-bold text-sm">Also List for Retail</p>
                                    <p className="text-[var(--text-muted)] text-xs truncate max-w-[160px]">{alsoRetailListing.title}</p>
                                </div>
                            </div>
                            <button onClick={() => setAlsoRetailListing(null)} className="text-[var(--text-muted)] hover:text-primary dark:hover:text-white transition-colors"><X size={18} /></button>
                        </div>

                        <div className="space-y-3">
                            <div>
                                <label className="text-xs font-bold text-[var(--text-muted)] uppercase tracking-wider block mb-1.5">Retail Price (£)</label>
                                <Input
                                    type="number"
                                    placeholder="e.g. 18500"
                                    value={alsoRetailPrice}
                                    onChange={e => setAlsoRetailPrice(e.target.value)}
                                    className="bg-[var(--bg-input)] border-[var(--border-default)] h-10"
                                />
                            </div>
                            <div>
                                <label className="text-xs font-bold text-[var(--text-muted)] uppercase tracking-wider block mb-1.5">Listing Plan</label>
                                <div className="grid grid-cols-3 gap-2">
                                    {([['BASIC', '£1'], ['STANDARD', '£10'], ['PREMIUM', '£25']] as const).map(([tier, price]) => (
                                        <button
                                            key={tier}
                                            onClick={() => setAlsoRetailTier(tier)}
                                            className={`py-2.5 rounded-xl border text-xs font-bold transition-all ${alsoRetailTier === tier ? 'bg-primary/15 border-primary/40 text-primary' : 'bg-[var(--bg-input)] border-[var(--border-default)] text-[var(--text-muted)] hover:border-primary/30'}`}
                                        >
                                            {tier}<br /><span className="text-xs font-normal">{price}</span>
                                        </button>
                                    ))}
                                </div>
                            </div>
                        </div>

                        {alsoRetailError && <p className="text-red-400 text-xs">{alsoRetailError}</p>}

                        <button
                            onClick={handleAlsoRetailSubmit}
                            disabled={alsoRetailLoading || !alsoRetailPrice}
                            className="w-full h-10 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-bold transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
                        >
                            {alsoRetailLoading ? <><Loader2 size={14} className="animate-spin" /> Creating…</> : <><Tag size={14} /> Create Draft & Complete</>}
                        </button>
                    </div>
                </div>
            )}

        </div>
    )
}
