"use client"

import { VehicleShareDialog } from "@/components/listing/VehicleShareDialog"

import { SellerServiceBadges } from "@/components/listing/SellerServiceBadges"
import * as React from "react"
import Image from "next/image"
import Link from "next/link"
import { buttonVariants } from "@/components/ui/buttonVariants"
import dynamic from "next/dynamic"
import { io, Socket } from "socket.io-client"
import { motion, AnimatePresence } from "framer-motion"
import { Button } from "@/components/ui/Button"
import { Input } from "@/components/ui/Input"
import {
    ArrowLeft, Share2, Gavel, Users, AlertCircle, CheckCircle,
    ShieldCheck, Info, Zap, Trophy, Clock, WifiOff,
    MessageSquare, Timer, Flame, TrendingUp, RefreshCw,
    Ban, CalendarClock, CreditCard, Handshake,
    Gauge, Fuel, Car, Cog, Palette, DoorOpen, Star,
    FileText, Wrench, Leaf, TriangleAlert, MapPin, Globe, Lock,
} from "lucide-react"
import { BlurredPhone } from "@/components/shared/BlurredPhone"
import { BlurredEmail } from "@/components/shared/BlurredEmail"
import { CountdownTimer } from "@/components/features/CountdownTimer"
import { WishlistButton } from "@/components/features/WishlistButton"
import { BuyerFeeCountdown } from "@/components/auctions/BuyerFeeCountdown"
import { CardImageCarousel } from "@/components/features/CardImageCarousel"
import { ImageLightbox } from "@/components/features/ImageLightbox"
import { ThreeDErrorBoundary } from "@/components/listing/ThreeDErrorBoundary"
import { HpiReportModal } from "@/components/hpi/HpiReportModal"
import { useAuth } from "@/context/AuthContext"
import { useRouter, useSearchParams } from "next/navigation"
import { getAuction, acceptBidEarly, declineProvisionalOffer, triggerBuyItNow, confirmBuyItNow, declineBuyItNow, cancelBid, type Auction, type BidBroadcastPayload, type AuctionEndPayload } from "@/lib/auctionApi"
import { placeBid, type Listing } from "@/lib/listingApi"
import { getAuctionDamageReport } from "@/lib/damageApi"
import { damageSchemaKind } from "@/lib/damageModelContract"
import { presentBuyerDamage } from "@/lib/buyerDamagePresentation"
import { getSellerDraftWorkspace as getAuctionViewerWorkspace } from "@/lib/sellerDraftWorkspace"
import { BuyerVehicleInformation } from "@/components/listing/BuyerVehicleInformation"
import { getWebSocketUrl, createChatRoom, getAccessToken } from "@/lib/chatApi"
import { getSessionStatus, applyHpiEmailFee } from "@/lib/paymentApi"
import { RequireAuth } from "@/components/auth/RequireAuth"
import { TRADE_EXCHANGE_ROLES } from "@/lib/tradeAccess"
import { DealerAccess, getDealerAccess } from "@/lib/dealerAccess"
import { auctionWorkspacePermissions } from "@/lib/auctionWorkspacePermissions"
import { getMinimumAuctionBid } from "@/lib/auctionPricing"

const ThreeDVehicleViewer = dynamic(
    () => import("@/components/listing/ThreeDVehicleViewer").then(m => m.ThreeDVehicleViewer),
    { ssr: false }
)

// ─── Types ────────────────────────────────────────────────────────────────────

interface BidEntry {
    initials: string
    amount: number
    time: string
    bidId?: string
    bidderId?: string
    isNew?: boolean
}

interface AuctionDamageLoad {
    auctionId: string
    viewerScope: string
    status: 'loading' | 'success' | 'error'
    value?: Awaited<ReturnType<typeof getAuctionDamageReport>>
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function getSellerInitials(auction: Auction): string {
    const s = auction.listing.seller
    if (!s) return "??"
    if (s.dealerProfile?.companyName) return s.dealerProfile.companyName.slice(0, 2).toUpperCase()
    return `${s.firstName?.[0] ?? "?"}${s.lastName?.[0] ?? ""}`.toUpperCase()
}

function getSellerName(auction: Auction): string {
    const s = auction.listing.seller
    if (!s) return "Private Seller"
    if (s.dealerProfile?.companyName) return s.dealerProfile.companyName
    return `${s.firstName ?? ""} ${s.lastName ?? ""}`.trim() || "Private Seller"
}

function triggerNotificationRefresh() {
    window.dispatchEvent(new CustomEvent("auction:refresh-notifications"))
}

const BID_CANCEL_WINDOW_MS = 24 * 60 * 60 * 1000

function formatCancelCountdown(ms: number): string {
    if (ms <= 0) return "0m"
    const totalMinutes = Math.ceil(ms / 60000)
    const hours = Math.floor(totalMinutes / 60)
    const minutes = totalMinutes % 60
    if (hours > 0) return `${hours}h ${minutes}m`
    return `${minutes}m`
}

function formatBinCountdown(ms: number): string {
    if (ms <= 0) return "Expired"
    const totalSeconds = Math.ceil(ms / 1000)
    const hours = Math.floor(totalSeconds / 3600)
    const minutes = Math.floor((totalSeconds % 3600) / 60)
    const seconds = totalSeconds % 60
    if (hours > 0) return `${hours}h ${minutes}m ${seconds}s`
    return `${minutes}m ${seconds}s`
}

// ─── Page ────────────────────────────────────────────────────────────────────

export default function LiveAuctionPage({ params: paramsPromise }: { params: Promise<{ id: string }> }) {
    const params = React.use(paramsPromise)
    const { user, loading: authLoading } = useAuth()
    const ownerId = user?.id ?? ''
    const workspace = getAuctionViewerWorkspace(ownerId)
    const viewerScope = JSON.stringify([params.id, ownerId, workspace])
    const activeScopeRef = React.useRef<string | null>(viewerScope)
    React.useLayoutEffect(() => {
        activeScopeRef.current = authLoading ? null : viewerScope
        return () => { activeScopeRef.current = null }
    }, [authLoading, viewerScope])
    const isScopeCurrent = React.useCallback(() => !authLoading && activeScopeRef.current === viewerScope
        && getAuctionViewerWorkspace(ownerId) === workspace, [authLoading, viewerScope, ownerId, workspace])

    // Remount every private auction surface before a different account or
    // workspace can see it. The shared ref also invalidates pending callbacks.
    if (authLoading) return <div role="status" className="min-h-screen flex items-center justify-center text-[var(--text-muted)]">Loading your auction session…</div>
    return <LiveAuctionContent key={viewerScope} params={params} viewerScope={viewerScope} isScopeCurrent={isScopeCurrent} />
}

function LiveAuctionContent({ params, viewerScope, isScopeCurrent }: {
    params: { id: string }; viewerScope: string; isScopeCurrent: () => boolean
}) {
    const { user, profile } = useAuth()
    const router = useRouter()
    const searchParams = useSearchParams()

    const [auction, setAuction] = React.useState<Auction | null>(null)
    const [dealerAccess, setDealerAccess] = React.useState<DealerAccess | null>(null)
    const { isDealerWorkspace, businessUserId, canPlaceBid, canPayAuctionFee, canManageDealerInventory } = auctionWorkspacePermissions(profile, dealerAccess)
    const [loading, setLoading] = React.useState(true)
    const [loadError, setLoadError] = React.useState<string | null>(null)

    const [currentBid, setCurrentBid] = React.useState(0)
    const [bidAmount, setBidAmount] = React.useState("")
    const [bidHistory, setBidHistory] = React.useState<BidEntry[]>([])
    const [isWinning, setIsWinning] = React.useState(false)
    const [bidError, setBidError] = React.useState<string | null>(null)
    const [bidLoading, setBidLoading] = React.useState(false)

    const [endedPayload, setEndedPayload] = React.useState<AuctionEndPayload | null>(null)
    const [watchers, setWatchers] = React.useState(0)
    const [activeTab, setActiveTab] = React.useState<"details" | "bids" | "seller">("details")
    const [connected, setConnected] = React.useState(false)
    const [antiSnipeActive, setAntiSnipeActive] = React.useState(false)
    const [showAllBids, setShowAllBids] = React.useState(false)
    const [antiSnipeToast, setAntiSnipeToast] = React.useState(false)
    const [endTime, setEndTime] = React.useState<Date | null>(null)
    const [startTime, setStartTime] = React.useState<Date | null>(null)
    const [auctionClockExpired, setAuctionClockExpired] = React.useState(false)
    const [shareOpen, setShareOpen] = React.useState(false)
    const [connectingChat, setConnectingChat] = React.useState(false)
    const [auctionDamage, setAuctionDamage] = React.useState<AuctionDamageLoad | null>(null)
    const [damageRetryCount, setDamageRetryCount] = React.useState(0)
    const currentDamageAuctionRef = React.useRef(params.id)
    currentDamageAuctionRef.current = params.id
    const currentDamageListingRef = React.useRef(auction?.listing)
    currentDamageListingRef.current = auction?.listing
    const damageRequestRef = React.useRef(0)
    const [selectedDamageId, setSelectedDamageId] = React.useState<string | null>(null)
    const [showHpiModal, setShowHpiModal] = React.useState(false)

    React.useEffect(() => {
        if (auction?.status !== "ACTIVE" || !endTime) {
            setAuctionClockExpired(false)
            return
        }

        const remaining = endTime.getTime() - Date.now()
        if (remaining <= 0) {
            setAuctionClockExpired(true)
            return
        }

        setAuctionClockExpired(false)
        const timeout = window.setTimeout(() => setAuctionClockExpired(true), remaining + 50)
        return () => window.clearTimeout(timeout)
    }, [auction?.status, endTime])

    React.useEffect(() => {
        if (!user || !isDealerWorkspace) {
            setDealerAccess(null)
            return
        }

        let mounted = true
        getDealerAccess()
            .then(access => { if (mounted) setDealerAccess(access) })
            .catch(() => { if (mounted) setDealerAccess(null) })
        return () => { mounted = false }
    }, [user?.id, isDealerWorkspace])


    // Returning from Stripe after paying to have the HPI report emailed —
    // verify the session actually completed, apply the fallback in case the
    // webhook was delayed, then reopen the modal so the buyer sees it registered.
    React.useEffect(() => {
        const hpiEmailSuccess = searchParams.get('hpi_email_success') === 'true'
        const sessionId = searchParams.get('session_id')
        if (!hpiEmailSuccess) return

        if (sessionId) {
            getSessionStatus(sessionId)
                .then(status => status.paymentStatus === 'paid' ? applyHpiEmailFee(sessionId) : undefined)
                .catch(() => {})
                .finally(() => setShowHpiModal(true))
        } else {
            setShowHpiModal(true)
        }

        const url = new URL(window.location.href)
        url.searchParams.delete('hpi_email_success')
        url.searchParams.delete('hpi_email_cancel')
        url.searchParams.delete('session_id')
        router.replace(url.pathname + url.search, { scroll: false })
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])

    const [damageLightboxOpen, setDamageLightboxOpen] = React.useState(false)
    const [damageLightboxIndex, setDamageLightboxIndex] = React.useState(0)
    // A previous route's report is never evidence for the auction now requested.
    const currentAuctionDamage = auction?.id === params.id && auctionDamage?.auctionId === params.id
        && auctionDamage.viewerScope === viewerScope
        ? auctionDamage : null
    const damagePresentation = React.useMemo(() => presentBuyerDamage({
        source: 'listing',
        snapshot: auction?.id === params.id ? auction.listing : undefined,
        report: {
            status: currentAuctionDamage?.status ?? 'loading',
            value: currentAuctionDamage?.value,
            stale: Boolean(currentAuctionDamage?.value && currentAuctionDamage.status !== 'success'),
        },
    }), [auction?.id, auction?.listing, params.id, currentAuctionDamage])
    const damageRecords = damagePresentation.records
    const damageImages = damagePresentation.photoUrls
    const buyerDamagePins = damagePresentation.pins
    React.useEffect(() => {
        setSelectedDamageId(null)
        setDamageLightboxOpen(false)
        setDamageLightboxIndex(0)
    }, [params.id])
    const [acceptingBid, setAcceptingBid] = React.useState<BidEntry | null>(null)
    const [acceptLoading, setAcceptLoading] = React.useState(false)
    const [acceptError, setAcceptError] = React.useState<string | null>(null)

    // Buy It Now state
    const [binPending, setBinPending] = React.useState(false)
    const [binResponseDeadline, setBinResponseDeadline] = React.useState<string | null>(null)
    const [binNowTick, setBinNowTick] = React.useState(() => Date.now())
    const [showBinModal, setShowBinModal] = React.useState(false)
    const [binLoading, setBinLoading] = React.useState(false)
    // Cancel bid state — map of bidId -> expiresAt (epoch ms), since a 24h window
    // means the user can have more than one of their own bids cancellable at once
    const [cancelableBids, setCancelableBids] = React.useState<Map<string, number>>(new Map())
    const [cancelNowTick, setCancelNowTick] = React.useState(() => Date.now())
    const [cancellingBidId, setCancellingBidId] = React.useState<string | null>(null)
    const [cancelError, setCancelError] = React.useState<string | null>(null)

    React.useEffect(() => {
        if (!auctionClockExpired) return
        setAcceptingBid(null)
        setShowBinModal(false)
    }, [auctionClockExpired])

    React.useEffect(() => {
        if (!binPending || !binResponseDeadline) return
        const tick = () => {
            const now = Date.now()
            setBinNowTick(now)
            if (now >= new Date(binResponseDeadline).getTime()) {
                setBinPending(false)
                setBinResponseDeadline(null)
            }
        }
        tick()
        const id = window.setInterval(tick, 1000)
        return () => window.clearInterval(id)
    }, [binPending, binResponseDeadline])

    const feedRef = React.useRef<HTMLDivElement>(null)
    const socketRef = React.useRef<Socket | null>(null)
    const isWinningRef = React.useRef(false)

    React.useEffect(() => {
        isWinningRef.current = isWinning
    }, [isWinning])

    // ── Load ──────────────────────────────────────────────────────────────────
    const loadAuction = React.useCallback((options?: { silent?: boolean }) => {
        if (!options?.silent) {
            setLoadError(null)
            setLoading(true)
        }
        return getAuction(params.id)
            .then(data => {
                if (!isScopeCurrent() || currentDamageAuctionRef.current !== params.id) return
                if (data.id !== params.id) throw new Error('The loaded auction does not match this page.')
                setAuction(data)
                setEndTime(new Date(data.endTime))
                setStartTime(new Date(data.startTime))
                const bids = data.listing.bids ?? []
                const top = bids[0] ? Number(bids[0].amount) : 0
                setCurrentBid(top)
                const nextWinning = !!businessUserId && bids[0]?.bidderId === businessUserId
                isWinningRef.current = nextWinning
                setIsWinning(nextWinning)
                setBidHistory(bids.map(b => ({
                    initials: `${b.bidder?.firstName?.[0] ?? "?"}${b.bidder?.lastName?.[0] ?? ""}`.toUpperCase(),
                    amount: Number(b.amount),
                    time: new Date(b.timestamp).toLocaleTimeString("en-GB"),
                    bidId: b.id,
                    bidderId: b.bidderId,
                })))
                setAntiSnipeActive(new Date(data.endTime).getTime() - Date.now() <= 3 * 60 * 1000)
                setBinPending(!!data.buyItNowPendingBuyerId)
                setBinResponseDeadline(data.buyItNowResponseDeadline ?? null)
                // Rehydrate cancel eligibility from real bid data (survives refresh/navigation)
                if (businessUserId) {
                    const now = Date.now()
                    const ownCancelable = new Map<string, number>()
                    for (const b of bids) {
                        if (b.bidderId !== businessUserId) continue
                        const expiresAt = new Date(b.createdAt).getTime() + BID_CANCEL_WINDOW_MS
                        if (expiresAt > now) ownCancelable.set(b.id, expiresAt)
                    }
                    setCancelableBids(ownCancelable)
                }
                // If auction already ended, synthesize endedPayload from DB data so banner renders on page load
                if (data.status === "ENDED") {
                    const winningBid = bids[0] ? Number(bids[0].amount) : null
                    setEndedPayload({
                        auctionId: data.id,
                        winnerId: data.winnerId,
                        winningBidAmount: data.winningBidAmount ? Number(data.winningBidAmount) : winningBid,
                        reserveMet: !!data.winnerId && data.winningBidAmount != null
                            ? true
                            : winningBid !== null && winningBid >= Number(data.reservePrice),
                    })
                }
            })
            .catch((error: unknown) => {
                if (!isScopeCurrent() || currentDamageAuctionRef.current !== params.id) return
                if (!options?.silent) {
                    // Display only recognised access-denial messages. Do not expose
                    // arbitrary server errors, and preserve seller access to owned auctions.
                    const message = error instanceof Error ? error.message : ''
                    const accessMessages = [
                        'Please sign in to access the Trade Exchange.',
                        'The Trade Exchange is restricted to verified dealer accounts.',
                        'Your dealer account is awaiting verification. Complete your KYC to access the Trade Exchange.',
                        'Your dealership role does not include Trade Exchange access.',
                    ]
                    setLoadError(accessMessages.includes(message) ? message : "Failed to load auction. Please refresh.")
                }
            })
            .finally(() => {
                if (isScopeCurrent() && currentDamageAuctionRef.current === params.id && !options?.silent) setLoading(false)
            })
    }, [params.id, businessUserId, isScopeCurrent])

    React.useEffect(() => { loadAuction() }, [loadAuction])

    // A status refresh retains the last report for this auction. Its loading or
    // failed status remains explicit; retained evidence never becomes a clean report.
    React.useEffect(() => {
        if (!auction?.id || auction.id !== params.id || !isScopeCurrent()) return
        const auctionId = auction.id
        const request = ++damageRequestRef.current
        let cancelled = false
        const isCurrent = () => !cancelled && isScopeCurrent() && currentDamageAuctionRef.current === auctionId
            && damageRequestRef.current === request
        setAuctionDamage(previous => ({
            auctionId, viewerScope, status: 'loading',
            ...(previous?.auctionId === auctionId && previous.viewerScope === viewerScope && previous.value ? { value: previous.value } : {}),
        }))
        getAuctionDamageReport(auctionId)
            .then(value => {
                if (!isCurrent()) return
                const incoming = presentBuyerDamage({ source: 'listing', snapshot: currentDamageListingRef.current,
                    report: { status: 'success', value } })
                setAuctionDamage(previous => {
                    if (!isCurrent()) return previous
                    // A parsed but incompatible response is not a verified empty
                    // report. Keep this auction's prior evidence visibly stale.
                    const retainPrevious = previous?.auctionId === auctionId && previous.viewerScope === viewerScope
                        && previous.value && ['unsupported', 'mismatch', 'malformed', 'unavailable'].includes(incoming.availability)
                    return { auctionId, viewerScope, status: retainPrevious ? 'error' : 'success',
                        value: retainPrevious ? previous.value : value }
                })
            })
            .catch(() => {
                if (isCurrent()) setAuctionDamage(previous => ({
                    auctionId, viewerScope, status: 'error',
                    ...(previous?.auctionId === auctionId && previous.viewerScope === viewerScope && previous.value ? { value: previous.value } : {}),
                }))
            })
        return () => { cancelled = true }
    }, [auction?.id, auction?.status, params.id, damageRetryCount, viewerScope, isScopeCurrent])

    // ── Socket ────────────────────────────────────────────────────────────────
    React.useEffect(() => {
        if (!auction) return
        const socket = io(`${getWebSocketUrl()}/auctions`, {
            auth: (cb) => {
                getAccessToken().then(token => cb(token ? { token } : {})).catch(() => cb({}))
            },
            withCredentials: true,
            transports: ["websocket"],
            // A Fly deploy/restart can exceed five short reconnect attempts.
            // Keep trying while the user remains on the live auction; the
            // canonical GET resync below repairs anything missed meanwhile.
            reconnectionAttempts: Infinity,
            reconnectionDelay: 1000,
            reconnectionDelayMax: 10000,
            randomizationFactor: 0.5,
            timeout: 10000,
        })
        socketRef.current = socket

        socket.on("connect", () => {
            setConnected(true)
            socket.emit("auction:join", { auctionId: auction.id })
            // Socket.IO fires "connect" after both the initial connection and
            // successful reconnections. Re-read canonical state every time so a
            // bid/cancel/end event missed while offline cannot leave stale UI.
            loadAuction({ silent: true })
        })
        socket.on("disconnect", () => setConnected(false))
        socket.on("connect_error", () => setConnected(false))
        socket.on("auction:viewers", ({ count }: { count: number }) => setWatchers(count))

        socket.on("bid:new", (payload: BidBroadcastPayload) => {
            const nextWinning = !!businessUserId && payload.bidderId === businessUserId
            const wasWinning = !!businessUserId && isWinningRef.current && !nextWinning
            setCurrentBid(payload.amount)
            isWinningRef.current = nextWinning
            setIsWinning(nextWinning)
            setBidHistory(prev => [
                { initials: payload.bidderInitials, amount: payload.amount, time: new Date(payload.timestamp).toLocaleTimeString("en-GB"), bidId: payload.bidId, bidderId: payload.bidderId, isNew: true },
                ...prev.map(b => ({ ...b, isNew: false })),
            ])
            if (payload.newEndTime) {
                setEndTime(new Date(payload.newEndTime))
                setAuction(p => p ? { ...p, endTime: payload.newEndTime! } : p)
                setAntiSnipeActive(true)
                setAntiSnipeToast(true)
                setTimeout(() => setAntiSnipeToast(false), 5000)
            }
            setBidError(null)
            // If user was winning and got outbid, refresh notification bell
            if (wasWinning) triggerNotificationRefresh()
            // Track cancel window for own bids — being outbid does NOT remove
            // cancel eligibility, since the 24h window no longer requires being
            // the current highest bidder to cancel
            if (payload.bidderId === businessUserId) {
                const expiresAt = new Date(payload.timestamp).getTime() + BID_CANCEL_WINDOW_MS
                setCancelableBids(prev => new Map(prev).set(payload.bidId, expiresAt))
            }
            // Backend clears an outstanding BIN request atomically
            // when this bid reaches reserve. Apply that committed state
            // immediately instead of waiting for a later refetch.
            if (payload.buyItNowCancelled) {
                setBinPending(false)
                setBinResponseDeadline(null)
            } else {
                if (payload.buyItNowResponseDeadline) {
                    setBinResponseDeadline(payload.buyItNowResponseDeadline)
                }
                setAuction(p => {
                    if (p?.reservePrice && Number(payload.amount) >= Number(p.reservePrice)) {
                        setBinPending(false)
                    }
                    return p
                })
            }
        })

        socket.on("bin:pending", ({ auctionId: evtId, responseDeadline }: { auctionId: string; buyerId: string; responseDeadline: string }) => {
            if (evtId === auction.id) {
                setBinPending(true)
                setBinResponseDeadline(responseDeadline)
            }
        })

        socket.on("bid:cancelled", (payload: {
            auctionId: string
            bidId: string
            highestActiveBid: number | null
            highestActiveBidId: string | null
            highestActiveBidderId: string | null
            activeBidCount: number
            reserveMet: boolean
            firstOfferFloor: number | null
        }) => {
            if (payload.auctionId !== auction.id) return

            setBidHistory(prev => {
                const filtered = prev.filter(b => b.bidId !== payload.bidId)
                // If the backend says there are no active bids, force a clean
                // zero-bid state even if this client missed an earlier cancel.
                if (payload.activeBidCount === 0) return []
                return filtered
            })
            setCurrentBid(payload.highestActiveBid ?? 0)
            const nextWinning = !!businessUserId
                && payload.highestActiveBidderId === businessUserId
            isWinningRef.current = nextWinning
            setIsWinning(nextWinning)
            setCancelableBids(prev => {
                if (!prev.has(payload.bidId)) return prev
                const next = new Map(prev)
                next.delete(payload.bidId)
                return next
            })

            // Re-read the canonical active bid list in the background. The
            // event contains enough data for immediate UI recovery, while this
            // resync fixes any local history gap from a missed websocket event.
            loadAuction({ silent: true })
        })

        socket.on("auction:ended", (payload: AuctionEndPayload) => {
            setEndedPayload(payload)
            setAuction(p => p ? { ...p, status: "ENDED", winnerId: payload.winnerId, winningBidAmount: payload.winningBidAmount } : p)
            setBinPending(false)
            setBinResponseDeadline(null)
            // Hydrate the server-owned wonAt+72h payment deadline; do not approximate from socket delivery time.
            void loadAuction({ silent: true })
            // Refresh notifications — backend creates AUCTION_WON / AUCTION_ENDED notifications
            triggerNotificationRefresh()
        })

        socket.on("auction:started", () => {
            setAuction(p => p ? { ...p, status: "ACTIVE" } : p)
            triggerNotificationRefresh()
        })

        socket.on("auction:price-updated", ({ auctionId: evtId, reservePrice }: { auctionId: string; reservePrice: number }) => {
            if (evtId !== auction.id) return

            // Apply the committed reserve immediately so zero-bid viewers see
            // the recalculated first-offer floor without waiting for a round
            // trip, then refetch the canonical auction as a consistency check.
            setAuction(p => p ? { ...p, reservePrice } : p)

            loadAuction({ silent: true })
        })

        return () => { socket.disconnect() }
    }, [auction?.id, businessUserId, loadAuction])

    // WebSocket is the fast path, not the only path. If Fly is deploying or a
    // proxy/socket route is temporarily unavailable, poll canonical auction
    // state until the socket reconnects. This prevents a live page from
    // freezing after Socket.IO exhausts/loses a connection.
    React.useEffect(() => {
        if (!auction?.id || connected || auction.status === "ENDED" || auction.status === "CANCELLED") return

        let cancelled = false
        let timerId: number | null = null

        const poll = async () => {
            await loadAuction({ silent: true })
            if (!cancelled) timerId = window.setTimeout(poll, 5000)
        }

        void poll()
        return () => {
            cancelled = true
            if (timerId !== null) window.clearTimeout(timerId)
        }
    }, [auction?.id, auction?.status, connected, loadAuction])

    // ── Anti-snipe activation ─────────────────────────────────────────────────
    // Schedule a single timeout to fire exactly when we enter the anti-snipe window,
    // instead of polling every 10 seconds.
    React.useEffect(() => {
        if (!endTime || auction?.status !== "ACTIVE") return
        const msUntilWindow = endTime.getTime() - Date.now() - 3 * 60 * 1000
        if (msUntilWindow <= 0) {
            setAntiSnipeActive(true)
            return
        }
        const t = setTimeout(() => setAntiSnipeActive(true), msUntilWindow)
        return () => clearTimeout(t)
    }, [endTime, auction?.status])

    // ── Cancel countdown (24h window after own bid) ────────────────────────────
    React.useEffect(() => {
        if (cancelableBids.size === 0) return
        const intervalId = setInterval(() => {
            const now = Date.now()
            setCancelNowTick(now)
            setCancelableBids(prev => {
                let changed = false
                const next = new Map(prev)
                for (const [bidId, expiresAt] of prev) {
                    if (expiresAt <= now) { next.delete(bidId); changed = true }
                }
                return changed ? next : prev
            })
        }, 1000)
        return () => clearInterval(intervalId)
    }, [cancelableBids])

    // ── Auto-scroll bid feed ──────────────────────────────────────────────────
    React.useEffect(() => {
        if (feedRef.current) feedRef.current.scrollTop = 0
    }, [bidHistory])

    // ── Handle bid ────────────────────────────────────────────────────────────
    const handleBid = React.useCallback(async (amount: number) => {
        if (!auction || !user || !canPlaceBid) {
            setBidError("Your dealership role does not allow auction bidding.")
            return
        }

        if (endTime && Date.now() >= endTime.getTime()) {
            setBidError("This auction has ended and is being finalised.")
            return
        }

        // Validate
        const parsed = Number(amount)
        if (isNaN(parsed) || parsed <= 0) {
            setBidError("Please enter a valid bid amount.")
            return
        }
        const highestRealBid = bidHistory[0]?.amount ?? null
        const minAllowed = getMinimumAuctionBid({
            startingBid: Number(auction.startingBid),
            reservePrice: Number(auction.reservePrice),
            minIncrement: Number(auction.minIncrement),
            highestActiveBid: highestRealBid,
        })
        if (minAllowed <= 0) {
            setBidError("This auction does not have valid bidding prices.")
            return
        }
        if (parsed < minAllowed) {
            if (highestRealBid != null) {
                setBidError(`Minimum next bid is £${minAllowed.toLocaleString()}.`)
            } else {
                setBidError(`First offers are accepted from £${minAllowed.toLocaleString()}.`)
            }
            return
        }

        setBidLoading(true)
        setBidError(null)
        try {
            await placeBid(auction.listingId, parsed)
            setBidAmount("")
        } catch (err: any) {
            setBidError(err.message ?? "Failed to place bid. Please try again.")
        } finally {
            setBidLoading(false)
        }
    }, [auction, user, bidHistory, canPlaceBid, endTime])

    // ── Accept bid (seller) ───────────────────────────────────────────────────
    const handleConfirmAccept = React.useCallback(async () => {
        if (!auction || !acceptingBid?.bidId) return
        if (auction.status === "ACTIVE" && endTime && Date.now() >= endTime.getTime()) {
            setAcceptError("This auction has ended and is being finalised. Refresh for the seller decision.")
            return
        }
        setAcceptLoading(true)
        setAcceptError(null)
        try {
            await acceptBidEarly(auction.id, acceptingBid.bidId)
            setAcceptingBid(null)
            const refreshed = await getAuction(auction.id)
            setAuction(refreshed)
        } catch (err: any) {
            setAcceptError(err.message ?? "Failed to accept bid. Please try again.")
        } finally {
            setAcceptLoading(false)
        }
    }, [auction, acceptingBid, endTime])

    // ── Share ─────────────────────────────────────────────────────────────────
    const handleShare = () => setShareOpen(true)

    // ── Buy It Now ────────────────────────────────────────────────────────────
    async function handleBinTrigger() {
        if (!auction?.id || !canPlaceBid) return
        if (endTime && Date.now() >= endTime.getTime()) {
            setBidError("This auction has ended and Buy It Now is no longer available.")
            return
        }
        setBinLoading(true)
        try {
            const result = await triggerBuyItNow(auction.id)
            setBinPending(true)
            setBinResponseDeadline(result.responseDeadline)
            setShowBinModal(false)
        } catch {
            // BIN trigger failed — modal stays open, no action needed
        } finally {
            setBinLoading(false)
        }
    }

    // ── Cancel Bid ────────────────────────────────────────────────────────────
    async function handleCancelBid(bidId: string) {
        if (!auction) return
        if (!canPlaceBid) {
            setCancelError("Your dealership role does not allow auction bidding.")
            return
        }
        if (endTime && Date.now() >= endTime.getTime()) {
            setCancelError("This auction has ended. Bids can no longer be cancelled while the result is being finalised.")
            return
        }
        setCancellingBidId(bidId)
        setCancelError(null)
        try {
            await cancelBid(bidId)
            setCancelableBids(prev => {
                if (!prev.has(bidId)) return prev
                const next = new Map(prev)
                next.delete(bidId)
                return next
            })
            setBidHistory(prev => {
                const next = prev.filter(b => b.bidId !== bidId)
                const nextHighest = next[0] ?? null
                setCurrentBid(nextHighest?.amount ?? 0)
                setIsWinning(!!businessUserId && nextHighest?.bidderId === businessUserId)
                return next
            })

            // Do not depend on the websocket echo to repair our own screen.
            // A successful HTTP cancellation must recover correctly even when
            // the socket is temporarily disconnected.
            getAuction(auction.id)
                .then(fresh => {
                    setAuction(fresh)
                    const bids = fresh.listing.bids ?? []
                    setBidHistory(bids.map(b => ({
                        initials: `${b.bidder?.firstName?.[0] ?? "?"}${b.bidder?.lastName?.[0] ?? ""}`.toUpperCase(),
                        amount: Number(b.amount),
                        time: new Date(b.timestamp).toLocaleTimeString("en-GB"),
                        bidId: b.id,
                        bidderId: b.bidderId,
                    })))
                    setCurrentBid(bids[0] ? Number(bids[0].amount) : 0)
                    setIsWinning(!!businessUserId && bids[0]?.bidderId === businessUserId)
                })
                .catch(() => { /* local recalculation above is already safe */ })
        } catch (err: any) {
            setCancelError(err.message ?? "Failed to cancel bid. Please try again.")
        } finally {
            setCancellingBidId(null)
        }
    }

    // ── Seller BIN Confirm / Decline ──────────────────────────────────────────
    const handleBinConfirm = React.useCallback(async () => {
        if (!auction) return
        if (binResponseDeadline && Date.now() >= new Date(binResponseDeadline).getTime()) {
            setBinPending(false)
            setBinResponseDeadline(null)
            return
        }
        setBinLoading(true)
        try {
            await confirmBuyItNow(auction.id)
            setBinPending(false)
            setBinResponseDeadline(null)
        } catch {
            // Auction room will update via socket auction:ended event
        } finally {
            setBinLoading(false)
        }
    }, [auction, binResponseDeadline])

    const handleBinDecline = React.useCallback(async () => {
        if (!auction) return
        setBinLoading(true)
        try {
            await declineBuyItNow(auction.id)
            setBinPending(false)
            setBinResponseDeadline(null)
        } catch {
            setBinPending(false)
            setBinResponseDeadline(null)
        } finally {
            setBinLoading(false)
        }
    }, [auction])

    const minIncrement = auction ? Number(auction.minIncrement) : 100
    const hasRealBids = bidHistory.length > 0
    const startingBidAmount = auction ? Number(auction.startingBid) : 0
    const reservePriceAmount = auction ? Number(auction.reservePrice) : 0
    const minimumAllowedBid = auction
        ? getMinimumAuctionBid({
            startingBid: startingBidAmount,
            reservePrice: reservePriceAmount,
            minIncrement,
            highestActiveBid: hasRealBids ? currentBid : null,
        })
        : 0
    const displayBidAmount = hasRealBids ? currentBid : startingBidAmount
    const quickBidAmounts = hasRealBids
        ? [minIncrement, minIncrement * 2, minIncrement * 5, minIncrement * 10].map(inc => currentBid + inc)
        : [0, minIncrement, minIncrement * 2, minIncrement * 5].map(inc => minimumAllowedBid + inc)

    // ── Loading / Error ───────────────────────────────────────────────────────
    if (loading || (auction && auction.id !== params.id && !loadError)) return (
        <div className="min-h-screen flex items-center justify-center" style={{ background: 'var(--bg-body)' }}>
            <div className="flex flex-col items-center gap-3">
                <div className="w-10 h-10 border-2 border-primary border-t-transparent rounded-full animate-spin" />
                <p className="text-[var(--text-muted)] text-xs font-bold uppercase tracking-widest">Loading auction…</p>
            </div>
        </div>
    )

    if (loadError || !auction) return (
        <div className="min-h-screen flex flex-col items-center justify-center gap-4" style={{ background: 'var(--bg-body)' }}>
            <div className="w-16 h-16 rounded-2xl bg-[var(--bg-input)] border border-[var(--border-default)] flex items-center justify-center">
                <Gavel size={24} className="text-[var(--text-muted)]" />
            </div>
            <p className="text-[var(--text-muted)] text-sm">{loadError ?? "Auction not found."}</p>
            <div className="flex items-center gap-3">
                {!loadError?.includes('Trade Exchange') && <button
                    onClick={() => { void loadAuction() }}
                    className="flex items-center gap-2 px-4 py-2 bg-primary hover:bg-red-600 text-white text-xs font-bold rounded-xl transition-colors"
                >
                    <RefreshCw size={13} /> Try Again
                </button>}
                {loadError?.includes('Trade Exchange') && (
                    <Link href="/search" className="text-primary text-sm font-bold">Browse retail vehicles</Link>
                )}
                <Link href="/auctions/browse" className="text-[var(--text-muted)] text-xs font-bold hover:text-primary dark:hover:text-white transition-colors flex items-center gap-1">
                    <ArrowLeft size={13} /> All Auctions
                </Link>
            </div>
        </div>
    )

    const isScheduled = auction.status === "SCHEDULED"
    const isLive = auction.status === "ACTIVE"
    const isBiddingOpen = isLive && !auctionClockExpired
    const isEnded = auction.status === "ENDED"
    const isCancelled = auction.status === "CANCELLED"
    const isSeller = !!businessUserId && auction.listing.sellerId === businessUserId
    const canManageSellerAuction =
        isSeller
        && (!isDealerWorkspace || canManageDealerInventory)
    // Compare with the canonical dealership buyer identity so staff see the
    // same winner state as backend bids, sales and buyer-fee records.
    const userWon = isEnded && !!(
        endedPayload?.winnerId === businessUserId
        || (auction.winnerId && auction.winnerId === businessUserId)
    )
    const topBidAmount = bidHistory[0]?.amount ?? (auction.listing.bids?.[0] ? Number(auction.listing.bids[0].amount) : null)
    const reserveMet = !!(topBidAmount !== null && topBidAmount >= Number(auction.reservePrice))
    // BIN card visibility: live + buyer + BIN price set + reserve not met + no pending BIN
    const showBin = isBiddingOpen && !isSeller && canPlaceBid && !!auction.buyItNowPrice && !reserveMet && !binPending
    const images = auction.listing.images?.length ? auction.listing.images : ["/assets/images/featured-sports.webp"]
    const bidCount = bidHistory.length
    const provisionalOfferAgeMs = auction.provisionalOfferedAt
        ? Date.now() - new Date(auction.provisionalOfferedAt).getTime() : 0;
    const provisionalOfferOlderThan72h = provisionalOfferAgeMs >= 72 * 60 * 60 * 1000;
    const provisionalOfferPending = isEnded && !auction.winnerId && !provisionalOfferOlderThan72h
        && !!auction.provisionalOfferBidId && auction.provisionalOfferBidId === bidHistory[0]?.bidId
        && (auction.listing.status === 'DRAFT' || (auction.listing.status === 'ACTIVE' && auction.listing.type === 'CLASSIFIED')) && topBidAmount !== null
        && topBidAmount > 0 && !reserveMet

    // ─────────────────────────────────────────────────────────────────────────

    return (
        <RequireAuth
            title="Sign up to enter the Trade Exchange"
            signupRole="DEALER"
            /* Dealers and admins only — except the seller of this very car, who
               must be able to watch their own auction and accept a bid from it.
               Locking a private seller out of their own sale would be a bug, not
               a trade restriction. */
            allowedRoles={isSeller ? undefined : TRADE_EXCHANGE_ROLES}
            /* Same exemption for verification: the seller's own auction room is
               theirs regardless of KYC, which is a dealer-side requirement. */
            requireVerifiedDealer={!isSeller}
            message="Sign up as a dealer to view this vehicle and bid in the live auction room."
        >
        <div data-copyable-listing className="min-h-screen flex flex-col" style={{ background: 'var(--bg-body)' }}>
            {shareOpen && <VehicleShareDialog vehicle={auction.listing} auctionId={auction.id} onClose={() => setShareOpen(false)} />}

            {/* ── Accept Bid Confirmation Modal ─────────────────────────────── */}
            <AnimatePresence>
                {acceptingBid && (
                    <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm px-4"
                    >
                        <motion.div
                            initial={{ scale: 0.93, y: 16 }}
                            animate={{ scale: 1, y: 0 }}
                            exit={{ scale: 0.93, y: 16 }}
                            className="bg-[var(--bg-dropdown)] border border-[var(--border-default)] rounded-2xl w-full max-w-sm p-6 shadow-2xl space-y-5"
                        >
                            <div className="flex items-center gap-3">
                                <div className="w-10 h-10 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center shrink-0">
                                    <Gavel size={18} className="text-emerald-400" />
                                </div>
                                <div>
                                    <p className="font-bold text-sm">Accept this bid?</p>
                                    <p className="text-[var(--text-muted)] text-xs">{isEnded ? 'This confirms the provisional sale' : 'This will end the auction immediately'}</p>
                                </div>
                            </div>

                            <div className="bg-emerald-500/5 border border-emerald-500/20 rounded-xl px-4 py-3 text-center">
                                <p className="text-[10px] text-[var(--text-muted)] uppercase tracking-widest font-bold mb-1">Offer You Are Accepting</p>
                                <p className="text-2xl font-black text-emerald-300 font-mono">£{acceptingBid.amount.toLocaleString()}</p>
                                <p className="text-[10px] text-[var(--text-muted)] mt-1">from {acceptingBid.initials}</p>
                            </div>

                            <p className="text-[var(--text-muted)] text-xs leading-relaxed text-center">
                                {isEnded
                                    ? 'Accepting this provisional offer makes the dealer the auction winner and starts the normal buyer-fee and handover process. This cannot be undone.'
                                    : 'Accepting the current highest offer will end the auction immediately, even if it is below your reserve. The bidder becomes the winner and this cannot be undone.'}
                            </p>

                            {isEnded && (provisionalOfferOlderThan72h || auction.provisionalExpiredAt) && (
                                <p role="status" className="text-amber-300 text-xs leading-relaxed">
                                    This provisional bid expired after 72 hours. It can no longer be accepted and no sale has occurred.
                                </p>
                            )}

                            {acceptError && (
                                <p className="text-red-400 text-xs text-center">{acceptError}</p>
                            )}

                            <div className="flex gap-3">
                                <button
                                    onClick={() => { setAcceptingBid(null); setAcceptError(null) }}
                                    disabled={acceptLoading}
                                    className="flex-1 h-10 rounded-xl border border-[var(--border-default)] text-[var(--text-muted)] text-xs font-bold hover:bg-[var(--bg-card)] transition-colors disabled:opacity-50"
                                >
                                    Cancel
                                </button>
                                <button
                                    onClick={handleConfirmAccept}
                                    disabled={acceptLoading}
                                    className="flex-1 h-10 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
                                >
                                    {acceptLoading ? (
                                        <><span className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" /> Accepting…</>
                                    ) : (
                                        <><CheckCircle size={13} /> Yes, Accept & End</>
                                    )}
                                </button>
                            </div>
                        </motion.div>
                    </motion.div>
                )}
            </AnimatePresence>

            {/* ── BIN Confirmation Modal ────────────────────────────────────── */}
            <AnimatePresence>
                {showBinModal && (
                    <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm px-4"
                    >
                        <motion.div
                            initial={{ scale: 0.95, opacity: 0 }}
                            animate={{ scale: 1, opacity: 1 }}
                            exit={{ scale: 0.95, opacity: 0 }}
                            className="rounded-2xl bg-[var(--bg-dropdown)] border border-[var(--border-default)] p-6 w-80 shadow-xl"
                        >
                            <h3 className="text-lg font-semibold mb-2">Confirm Buy It Now</h3>
                            <p className="text-[var(--text-muted)] text-sm mb-4">
                                Buy this vehicle now for{' '}
                                <span className="font-mono text-[var(--text-primary)]">
                                    £{Number(auction?.buyItNowPrice).toLocaleString('en-GB')}
                                </span>
                                ? The seller can respond for up to 24 hours, but never after this auction closes.
                            </p>
                            <div className="flex gap-3">
                                <button
                                    onClick={() => setShowBinModal(false)}
                                    className="flex-1 rounded-lg border border-[var(--border-default)] py-2 text-sm text-[var(--text-muted)] hover:text-primary dark:hover:text-white transition-colors"
                                >
                                    Cancel
                                </button>
                                <button
                                    onClick={handleBinTrigger}
                                    disabled={binLoading}
                                    className="flex-1 rounded-lg bg-primary py-2 text-sm font-semibold text-white disabled:opacity-50 hover:bg-red-600 transition-colors"
                                >
                                    {binLoading ? 'Sending…' : 'Confirm'}
                                </button>
                            </div>
                        </motion.div>
                    </motion.div>
                )}
            </AnimatePresence>

            {/* ── Anti-Snipe Toast ──────────────────────────────────────────── */}
            <AnimatePresence>
                {antiSnipeToast && (
                    <motion.div
                        initial={{ opacity: 0, y: -40, scale: 0.95 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: -40, scale: 0.95 }}
                        className="fixed top-24 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 bg-amber-500 text-black text-sm font-black px-6 py-3 rounded-full shadow-2xl"
                    >
                        <Zap size={14} /> Anti-Snipe — Auction extended 3 min!
                    </motion.div>
                )}
            </AnimatePresence>

            {/* ── Sub-header ────────────────────────────────────────────────── */}
            <div className="sticky top-[80px] z-30 backdrop-blur-xl border-b" style={{ background: 'var(--bg-header)', borderColor: 'var(--border-default)' }}>
                <div className="container mx-auto px-6 h-14 flex items-center justify-between">
                    <div className="flex items-center gap-3 min-w-0">
                        <Link href="/auctions/browse" className="text-[var(--text-muted)] hover:text-primary dark:hover:text-white transition-colors shrink-0">
                            <ArrowLeft size={16} />
                        </Link>
                        <div className="w-px h-4 bg-white/10 shrink-0" />
                        <div className="flex items-center gap-2 min-w-0">
                            {isLive && (
                                <span className="flex items-center gap-1.5 bg-primary text-white text-[9px] font-black px-2.5 py-1 rounded-full tracking-widest shadow-[0_0_10px_rgba(237,28,36,0.4)] shrink-0">
                                    <span className="w-1 h-1 bg-white rounded-full animate-pulse" /> LIVE
                                </span>
                            )}
                            {isScheduled && (
                                <span className="flex items-center gap-1 bg-blue-500/20 text-blue-400 text-[9px] font-black px-2.5 py-1 rounded-full shrink-0">
                                    <CalendarClock size={9} /> Scheduled
                                </span>
                            )}
                            {isEnded && (
                                <span className="bg-slate-700 text-[var(--text-muted)] text-[9px] font-black px-2.5 py-1 rounded-full tracking-widest uppercase shrink-0">Ended</span>
                            )}
                            {isCancelled && (
                                <span className="flex items-center gap-1 bg-red-500/20 text-red-400 text-[9px] font-black px-2.5 py-1 rounded-full shrink-0">
                                    <Ban size={9} /> Cancelled
                                </span>
                            )}
                            {antiSnipeActive && isLive && (
                                <span className="flex items-center gap-1 bg-amber-500/20 text-amber-400 text-[9px] font-black px-2 py-0.5 rounded-full animate-pulse shrink-0">
                                    <Zap size={8} /> Anti-Snipe
                                </span>
                            )}
                            <h1 className="text-[var(--text-primary)] font-bold text-sm truncate">
                                {auction.listing.title}
                            </h1>
                        </div>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                        {isLive && endTime && (
                            <div className="hidden sm:flex flex-col items-end">
                                <p className="text-[9px] text-[var(--text-muted)] uppercase tracking-widest font-bold">Ends In</p>
                                <CountdownTimer targetDate={endTime} minimal />
                            </div>
                        )}
                        {isScheduled && startTime && (
                            <div className="hidden sm:flex flex-col items-end">
                                <p className="text-[9px] text-[var(--text-muted)] uppercase tracking-widest font-bold">Starts In</p>
                                <CountdownTimer targetDate={startTime} minimal />
                            </div>
                        )}
                        {/* Watcher count removed: nobody sees how many people are in an auction. */}
                        <div className="flex items-center gap-1.5">
                            <span className={`w-1.5 h-1.5 rounded-full ${connected ? "bg-emerald-500" : "bg-red-500"}`} />
                            <span className="text-[9px] text-[var(--text-muted)] hidden sm:inline">{connected ? "Live" : "Offline"}</span>
                        </div>
                        <button
                            onClick={handleShare}
                            className="flex min-h-11 items-center gap-1.5 rounded-lg px-2 text-sm font-bold text-[var(--text-muted)] hover:text-primary dark:hover:text-white transition-colors"
                            title="Share this vehicle" aria-label="Share this vehicle"
                        >
                            <Share2 size={15} />
                            <span className="hidden sm:inline">Share</span>
                        </button>
                    </div>
                </div>
            </div>

            {!isSeller && (isDealerWorkspace || profile?.role === "ADMIN") && (
                <div className="container mx-auto px-6 py-2 flex flex-wrap items-center gap-3">
                    <WishlistButton listingId={auction.listing.id} variant="shortlist" />
                    <Link
                        href="/dashboard/dealer/auctions/shortlisted"
                        className={buttonVariants({ variant: "outline", size: "sm" })}
                    >
                        View my shortlist →
                    </Link>
                </div>
            )}

            {/* ── Cancelled Banner ──────────────────────────────────────────── */}
            {isCancelled && (
                <div className="bg-red-500/10 border-b border-red-500/20">
                    <div className="container mx-auto px-6 py-4 flex items-center gap-3">
                        <Ban size={16} className="text-red-400 shrink-0" />
                        <div>
                            <p className="text-red-400 font-bold text-sm">This auction has been cancelled</p>
                            <p className="text-[var(--text-muted)] text-xs">The seller has cancelled this auction before it started.</p>
                        </div>
                        <Link href="/auctions/browse" className={buttonVariants({ variant: "outline", size: "sm", className: "ml-auto shrink-0" })}>
                            Browse Auctions →
                        </Link>
                    </div>
                </div>
            )}

            {/* ── Seller Banner ─────────────────────────────────────────────── */}
            {isSeller && !isCancelled && (
                <div className="bg-blue-500/10 border-b border-blue-500/20">
                    <div className="container mx-auto px-6 py-3 flex items-center gap-3">
                        <Info size={15} className="text-blue-400 shrink-0" />
                        <p className="text-blue-300 text-sm">
                            <strong>This is your auction.</strong>{" "}
                            {isLive ? "Your auction is live — bids appear in real time." : isScheduled ? "Your auction is scheduled and will start automatically." : "Your auction has ended."}
                        </p>
                        <Link href="/dashboard/seller/auctions" className={buttonVariants({ variant: "outline", size: "sm", className: "ml-auto shrink-0" })}>
                            Manage →
                        </Link>
                    </div>
                </div>
            )}

            {/* ── Scheduled Banner ──────────────────────────────────────────── */}
            {isScheduled && !isSeller && (
                <div className="bg-blue-500/10 border-b border-blue-500/20">
                    <div className="container mx-auto px-6 py-3 flex items-center gap-3">
                        <CalendarClock size={15} className="text-blue-400 shrink-0" />
                        <p className="text-blue-300 text-sm">
                            This auction hasn't started yet — it opens automatically at{" "}
                            <strong>{startTime ? startTime.toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—"}</strong>.
                        </p>
                    </div>
                </div>
            )}

            {/* ── Winner / End Banner ───────────────────────────────────────── */}
            <AnimatePresence>
                {isEnded && (
                    <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: "auto", opacity: 1 }}
                        className={`border-b ${userWon ? "bg-emerald-500/10 border-emerald-500/20" : "bg-[var(--bg-input)] border-[var(--border-default)]"}`}
                    >
                        <div className="container mx-auto px-6 py-4 flex flex-col sm:flex-row items-center justify-between gap-3">
                            {userWon ? (
                                <>
                                    <div className="flex items-center gap-3 flex-1">
                                        <div className="w-10 h-10 rounded-full bg-emerald-500/20 flex items-center justify-center shrink-0">
                                            <Trophy size={18} className="text-emerald-400" />
                                        </div>
                                        <div className="min-w-0">
                                            <p className="text-emerald-400 font-black text-sm uppercase tracking-wider">You won this auction!</p>
                                            <p className="text-[var(--text-muted)] text-xs">Winning bid: <span className="text-[var(--text-primary)] font-bold">£{Number(endedPayload?.winningBidAmount).toLocaleString()}</span></p>
                                        </div>
                                    </div>
                                    {/* Buyer fee + chat — one clear action at a time: pay first, then message */}
                                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
                                        {!auction.buyerFeePaid && (
                                            <div className="rounded-lg bg-amber-500/10 border border-amber-500/20 px-3 py-2 text-xs">
                                                <p className="text-amber-400 font-black text-[10px] uppercase tracking-widest mb-0.5">Buyer Fee Due</p>
                                                <div className="flex items-baseline gap-1">
                                                    <span className="text-[var(--text-primary)] font-black text-base">£125</span>
                                                    <BuyerFeeCountdown deadline={auction.buyerFeeDeadlineAt} />
                                                </div>
                                            </div>
                                        )}
                                        {!auction.buyerFeePaid ? (
                                            canPayAuctionFee ? (
                                                <Link href={`/checkout?listing_id=${auction.listingId}&mode=auction_fee`}>
                                                    <Button className="w-full bg-amber-500 hover:bg-amber-400 text-black font-black text-sm h-11 flex items-center gap-1.5">
                                                        <CreditCard size={14} /> Pay the £125 fee
                                                    </Button>
                                                </Link>
                                            ) : (
                                                <div className="rounded-lg bg-blue-500/10 border border-blue-500/20 px-3 py-2 text-xs text-blue-200 max-w-xs">
                                                    The £125 buyer fee must be paid by the dealership Owner, Admin or Finance Manager.
                                                </div>
                                            )
                                        ) : (
                                            <Button
                                                className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-black text-sm h-11 flex items-center gap-1.5"
                                                disabled={connectingChat}
                                                onClick={async () => {
                                                    const sellerId = auction.listing.sellerId
                                                    if (!sellerId) return
                                                    setConnectingChat(true)
                                                    try {
                                                        const room = await createChatRoom(sellerId, auction.listingId)
                                                        window.location.href = `/dashboard/dealer/messages?room=${room.id}`
                                                    } catch {
                                                        window.location.href = "/dashboard/dealer/messages"
                                                    } finally {
                                                        setConnectingChat(false)
                                                    }
                                                }}
                                            >
                                                <MessageSquare size={14} /> Message seller
                                            </Button>
                                        )}
                                    </div>
                                </>
                            ) : provisionalOfferPending ? (
                                <div className="flex items-center gap-2 text-amber-300 text-sm">
                                    <Handshake size={15} className="shrink-0" />
                                    <p>Provisionally sold — the highest below-reserve offer awaits your decision. No completed sale yet.</p>
                                </div>
                            ) : endedPayload?.reserveMet === false ? (
                                <div className="flex items-center gap-2 text-[var(--text-muted)] text-sm">
                                    <AlertCircle size={15} className="text-amber-400 shrink-0" />
                                    <p>Auction ended — the vehicle didn't reach the seller's minimum. <span className="text-[var(--text-muted)] text-xs">No sale was completed.</span></p>
                                </div>
                            ) : endedPayload?.winnerId ? (
                                <div className="flex items-center gap-2 text-[var(--text-muted)] text-sm">
                                    <Gavel size={15} className="shrink-0" />
                                    <p>Auction ended. Winning bid: <span className="text-[var(--text-primary)] font-bold">£{Number(endedPayload?.winningBidAmount ?? 0).toLocaleString()}</span></p>
                                </div>
                            ) : (
                                <div className="flex items-center gap-2 text-[var(--text-muted)] text-sm">
                                    <Gavel size={15} className="shrink-0" />
                                    <p>Auction ended with no bids placed.</p>
                                </div>
                            )}
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>

            {/* ── Offline Reconnect Banner ──────────────────────────────────── */}
            <AnimatePresence>
                {!connected && isLive && (
                    <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: "auto", opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        className="bg-amber-500/10 border-b border-amber-500/20"
                    >
                        <div className="container mx-auto px-6 py-2 flex items-center gap-2 text-amber-400 text-xs font-bold">
                            <WifiOff size={13} className="shrink-0" />
                            Connection lost — attempting to reconnect. Bids may not update in real time.
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>

            {/* ── Mobile Sticky Bid Bar ─────────────────────────────────────── */}
            {isBiddingOpen && !isSeller && user && canPlaceBid && !isEnded && (
                <div className="lg:hidden sticky top-[80px] z-40 bg-[var(--bg-dropdown)] backdrop-blur-md border-b border-[var(--border-default)] px-4 py-2.5 flex items-center gap-3">
                    <div className="flex-1 min-w-0">
                        <p className="text-[9px] text-[var(--text-muted)] uppercase tracking-widest font-bold">{hasRealBids ? "Current Bid" : "Starting Bid"}</p>
                        <p className="text-xl font-black text-[var(--text-primary)] font-mono leading-none">£{displayBidAmount.toLocaleString()}</p>
                        {!hasRealBids && minimumAllowedBid > 0 && (
                            <p className="text-[9px] text-amber-400 font-bold mt-1">First offer from £{minimumAllowedBid.toLocaleString()}</p>
                        )}
                    </div>
                    {isWinning ? (
                        <span className="flex items-center gap-1 bg-emerald-500/20 border border-emerald-500/30 text-emerald-400 text-xs font-black px-3 py-1.5 rounded-full">
                            <CheckCircle size={11} /> Winning
                        </span>
                    ) : (
                        <button
                            onClick={() => handleBid(minimumAllowedBid)}
                            disabled={bidLoading}
                            className="flex items-center gap-1.5 bg-primary hover:bg-red-600 disabled:opacity-50 text-white text-xs font-black px-4 py-2.5 rounded-xl transition-colors shadow-neon"
                        >
                            <Gavel size={13} /> {hasRealBids ? `+£${minIncrement >= 1000 ? `${minIncrement / 1000}k` : minIncrement}` : `Offer £${minimumAllowedBid.toLocaleString()}`}
                        </button>
                    )}
                    {endTime && (
                        <div className="text-right shrink-0">
                            <p className="text-[9px] text-[var(--text-muted)] uppercase tracking-widest font-bold">Ends In</p>
                            <CountdownTimer targetDate={endTime} minimal />
                        </div>
                    )}
                </div>
            )}

            {/* ── Main Layout ───────────────────────────────────────────────── */}
            <div className="flex-1 container mx-auto px-4 md:px-6 py-6 grid grid-cols-1 lg:grid-cols-[1fr_380px] gap-6">

                {/* ── Left Column ───────────────────────────────────────────── */}
                <div className="space-y-5 min-w-0">

                    {/* Vehicle image */}
                    <div className="group relative aspect-video rounded-2xl overflow-hidden bg-[var(--bg-input)] border border-[var(--border-default)] shadow-xl">
                        <CardImageCarousel
                            images={images}
                            alt={auction.listing.title}
                            imageClassName="object-cover"
                            sizes="(max-width: 1024px) 100vw, 800px"
                            lightboxOnTap
                        >
                            <div className="absolute inset-0 bg-gradient-to-t from-slate-900/90 via-slate-900/20 to-transparent pointer-events-none" />

                            {isLive && (
                                <div className="absolute top-4 left-4 flex items-center gap-1.5 bg-primary text-white text-[10px] font-black px-3 py-1.5 rounded-full shadow-[0_0_20px_rgba(237,28,36,0.5)] tracking-widest z-10 pointer-events-none">
                                    <span className="w-1.5 h-1.5 bg-white rounded-full animate-pulse" /> LIVE
                                </div>
                            )}
                            {isScheduled && (
                                <div className="absolute top-4 left-4 flex items-center gap-1.5 bg-blue-600/90 text-white text-[10px] font-black px-3 py-1.5 rounded-full z-10 pointer-events-none">
                                    <CalendarClock size={11} /> Upcoming
                                </div>
                            )}
                            {isCancelled && (
                                <div className="absolute top-4 left-4 flex items-center gap-1.5 bg-slate-700 text-[var(--text-secondary)] text-[10px] font-black px-3 py-1.5 rounded-full z-10 pointer-events-none">
                                    <Ban size={11} /> Cancelled
                                </div>
                            )}

                            {auction.listing.isImported && (
                                <div className="absolute top-4 right-4 flex items-center gap-1.5 bg-amber-400/95 text-slate-950 text-[10px] font-black px-3 py-1.5 rounded-full border border-amber-100/70 shadow-lg z-20 pointer-events-none uppercase tracking-wider">
                                    <Globe size={11} /> Imported Vehicle
                                </div>
                            )}

                            {/* Bottom overlay */}
                            <div className="absolute bottom-0 left-0 right-0 p-5 flex items-end justify-between z-10 pointer-events-none">
                                <div>
                                    <p className="text-white/50 text-[10px] uppercase tracking-widest font-bold mb-1">
                                        {isEnded ? (hasRealBids ? "Final Bid" : "No Bids") : isScheduled || !hasRealBids ? "Starting Bid" : "Current Bid"}
                                    </p>
                                    <p className="text-4xl md:text-5xl font-black text-white font-mono leading-none drop-shadow-2xl">
                                        {isEnded && !hasRealBids ? "—" : `£${displayBidAmount.toLocaleString()}`}
                                    </p>
                                </div>

                                <div className="flex flex-col items-end gap-2">
                                    {isLive && isWinning && !isSeller && (
                                        <div className="flex items-center gap-1.5 bg-emerald-500/20 border border-emerald-500/30 text-emerald-400 text-[10px] font-black px-3 py-1.5 rounded-full backdrop-blur">
                                            <CheckCircle size={10} /> Winning
                                        </div>
                                    )}
                                    {isLive && !isWinning && user && !isSeller && bidCount > 0 && (
                                        <div className="flex items-center gap-1.5 bg-red-500/20 border border-red-500/30 text-red-400 text-[10px] font-black px-3 py-1.5 rounded-full backdrop-blur">
                                            <AlertCircle size={10} /> Outbid
                                        </div>
                                    )}
                                    {isLive && endTime && (
                                        <div className="bg-[var(--bg-card)] backdrop-blur border border-[var(--border-default)] rounded-xl px-3 py-2 text-center">
                                            <p className="text-[8px] text-[var(--text-muted)] uppercase tracking-widest font-bold mb-0.5">Ends In</p>
                                            <div className="text-[var(--text-primary)] font-mono font-black text-lg leading-none">
                                                <CountdownTimer targetDate={endTime} minimal />
                                            </div>
                                        </div>
                                    )}
                                    {isScheduled && startTime && (
                                        <div className="bg-blue-900/60 backdrop-blur border border-blue-500/20 rounded-xl px-3 py-2 text-center">
                                            <p className="text-[8px] text-blue-300/60 uppercase tracking-widest font-bold mb-0.5">Starts In</p>
                                            <div className="text-blue-300 font-mono font-black text-lg leading-none">
                                                <CountdownTimer targetDate={startTime} minimal />
                                            </div>
                                        </div>
                                    )}
                                </div>
                            </div>
                        </CardImageCarousel>
                    </div>

                    {/* Anti-snipe alert */}
                    <AnimatePresence>
                        {antiSnipeActive && isLive && (
                            <motion.div
                                initial={{ opacity: 0, y: -6 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={{ opacity: 0 }}
                                className="flex items-center gap-3 bg-amber-500/10 border border-amber-500/25 rounded-xl px-4 py-3 text-amber-400 text-xs font-bold"
                            >
                                <Zap size={14} className="animate-pulse shrink-0" />
                                Anti-Snipe Active — any bid in the final 3 minutes extends the auction by 3 minutes
                            </motion.div>
                        )}
                    </AnimatePresence>

                    {/* Tabs */}
                    <div className="bg-[var(--bg-input)] border border-[var(--border-default)] rounded-2xl overflow-hidden">
                        <div className="flex border-b border-[var(--border-default)]">
                            {[
                                { id: "details", label: "Details", icon: Info },
                                { id: "bids", label: "Bids", icon: Timer },
                                { id: "seller", label: "Seller", icon: Users },
                            ].map(tab => (
                                <button
                                    key={tab.id}
                                    onClick={() => setActiveTab(tab.id as typeof activeTab)}
                                    className={`relative flex-1 sm:flex-none px-5 py-3.5 text-[10px] font-black uppercase tracking-widest flex items-center justify-center sm:justify-start gap-1.5 transition-colors ${activeTab === tab.id ? "text-primary" : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"}`}
                                >
                                    <tab.icon size={11} /> {tab.label}
                                    {activeTab === tab.id && (
                                        <motion.div layoutId="tab-line" className="absolute bottom-0 left-0 w-full h-0.5 bg-primary" />
                                    )}
                                </button>
                            ))}
                        </div>
                        <div className="p-5">
                            <AnimatePresence mode="wait">
                                {activeTab === "details" && (
                                    <motion.div key="details" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-5">

                                        {/* ── 4 hero stats ──────────────────────────────── */}
                                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                                            {[
                                                { label: "Year",    value: auction.listing.year ?? "—" },
                                                { label: "Mileage", value: auction.listing.mileage ? `${auction.listing.mileage.toLocaleString()} mi` : "—" },
                                                { label: "Fuel",    value: auction.listing.fuelType?.replace(/_/g, " ") ?? "—" },
                                                { label: "Gearbox", value: auction.listing.transmission?.replace(/_/g, " ") ?? "—" },
                                            ].map(s => (
                                                <div key={s.label} className="bg-[var(--bg-card)] border border-[var(--border-default)] rounded-xl p-3 text-center">
                                                    <p className="text-[9px] text-[var(--text-muted)] uppercase tracking-widest mb-1">{s.label}</p>
                                                    <p className="text-sm font-bold text-[var(--text-primary)] capitalize leading-tight">{s.value}</p>
                                                </div>
                                            ))}
                                        </div>

                                        {/* ── Digest: seller's custom tags + self-rating ──── */}
                                        {((auction.customTags && auction.customTags.length > 0) || auction.sellerSelfRating) && (
                                            <div className="flex flex-wrap items-center gap-2">
                                                {auction.sellerSelfRating && (
                                                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-amber-500/10 text-amber-400 border border-amber-500/20">
                                                        {"★".repeat(auction.sellerSelfRating)}{"☆".repeat(5 - auction.sellerSelfRating)}
                                                        <span className="ml-1 text-[10px] text-[var(--text-muted)]">Seller self-rating</span>
                                                    </span>
                                                )}
                                                {auction.customTags?.map((tag, i) => (
                                                    <span key={i} className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-bold bg-violet-500/10 text-violet-400 border border-violet-500/20">
                                                        {tag}
                                                    </span>
                                                ))}
                                            </div>
                                        )}

                                        {/* ── Description ─────────────────────────────────── */}
                                        {auction.listing.description && (
                                            <div>
                                                <h4 className="text-xs font-bold text-[var(--text-primary)] uppercase tracking-wider mb-2 border-l-2 border-primary pl-2.5">Description</h4>
                                                <p className="text-sm text-[var(--text-muted)] leading-relaxed whitespace-pre-line">{auction.listing.description}</p>
                                            </div>
                                        )}

                                        {/* ── Video Links ──────────────────────────────────── */}
                                        {(auction.listing as any).videoUrls?.length > 0 && (
                                            <div>
                                                <h4 className="text-xs font-bold text-[var(--text-primary)] uppercase tracking-wider mb-3 border-l-2 border-primary pl-2.5">Videos</h4>
                                                <div className="space-y-3">
                                                    {((auction.listing as any).videoUrls as string[]).map((url: string, i: number) => {
                                                        let ytEmbedUrl = ""
                                                        const shortMatch = url.match(/youtu\.be\/([^?&]+)/)
                                                        if (shortMatch) ytEmbedUrl = `https://www.youtube.com/embed/${shortMatch[1]}`
                                                        if (!ytEmbedUrl) {
                                                            try {
                                                                const u = new URL(url)
                                                                const v = u.searchParams.get('v')
                                                                if (v) ytEmbedUrl = `https://www.youtube.com/embed/${v}`
                                                                const shortsMatch = url.match(/\/shorts\/([^?&]+)/)
                                                                if (shortsMatch) ytEmbedUrl = `https://www.youtube.com/embed/${shortsMatch[1]}`
                                                            } catch { /* invalid URL */ }
                                                        }
                                                        const platform = url.includes('youtube.com') || url.includes('youtu.be') ? 'YouTube'
                                                            : url.includes('instagram.com') ? 'Instagram'
                                                            : url.includes('facebook.com') || url.includes('fb.watch') ? 'Facebook'
                                                            : 'X'
                                                        if (ytEmbedUrl) {
                                                            return (
                                                                <div key={i} className="rounded-xl overflow-hidden border border-[var(--border-default)] bg-black">
                                                                    <div className="relative w-full" style={{ paddingBottom: '56.25%' }}>
                                                                        <iframe
                                                                            src={ytEmbedUrl}
                                                                            title={`Video ${i + 1}`}
                                                                            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                                                                            allowFullScreen
                                                                            className="absolute inset-0 w-full h-full"
                                                                        />
                                                                    </div>
                                                                </div>
                                                            )
                                                        }
                                                        return (
                                                            <a key={i} href={url} target="_blank" rel="noopener noreferrer"
                                                                className="flex items-center gap-2 p-3 rounded-lg bg-[var(--bg-input)] border border-[var(--border-default)] hover:border-primary/30 transition-colors">
                                                                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-orange-500/20 text-orange-300 border border-orange-500/20 shrink-0">{platform}</span>
                                                                <span className="text-xs text-blue-400 truncate flex-1 hover:text-blue-300">{url}</span>
                                                            </a>
                                                        )
                                                    })}
                                                </div>
                                            </div>
                                        )}

                                        {/* ── Import disclosure ───────────────────────────── */}
                                        {auction.listing.isImported && (
                                            <div className="flex items-start gap-2.5 p-3 bg-amber-500/8 border border-amber-500/25 rounded-xl text-amber-300 text-xs">
                                                <Globe size={13} className="shrink-0 mt-0.5" />
                                                <p><span className="font-bold">Imported vehicle</span> — This listing is marked as an import so buyers can take that into account before bidding.</p>
                                            </div>
                                        )}

                                        {/* ── Write-off warning ────────────────────────────── */}
                                        {auction.listing.writeOffCategory && auction.listing.writeOffCategory !== "NONE" && (
                                            <div className="flex items-start gap-2.5 p-3 bg-amber-500/8 border border-amber-500/25 rounded-xl text-amber-400 text-xs">
                                                <TriangleAlert size={13} className="shrink-0 mt-0.5" />
                                                <p><span className="font-bold">{auction.listing.writeOffCategory.replace(/_/g, " ")} Write-off</span> — Please review condition carefully before bidding.</p>
                                            </div>
                                        )}

                                        {/* ── Specifications: 2-column sub-section grid ─────── */}
                                        <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] p-4">
                                            <h4 className="text-xs font-bold text-[var(--text-primary)] uppercase tracking-wider mb-4 border-l-2 border-primary pl-2.5">Specifications</h4>
                                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-5">

                                                {/* Overview */}
                                                <div>
                                                    <p className="text-[10px] font-bold text-[var(--text-muted)] uppercase tracking-widest mb-2 pb-1.5 border-b border-[var(--border-default)]">Overview</p>
                                                    <div className="space-y-1.5">
                                                        {[
                                                            ["Make",        auction.listing.make],
                                                            ["Model",       auction.listing.model],
                                                            ["Year",        auction.listing.year],
                                                            ["Body Type",   auction.listing.bodyType?.replace(/_/g, " ")],
                                                            ["Colour",      auction.listing.color],
                                                            ["Mileage",     auction.listing.mileage ? `${auction.listing.mileage.toLocaleString()} mi` : null],
                                                            ["Condition",   auction.listing.condition?.replace(/_/g, " ")],
                                                            ["Registration",auction.listing.vrm],
                                                            ["Reg. Date",   auction.listing.monthOfFirstRegistration],
                                                            ["Location",    auction.listing.location],
                                                            ["Vehicle origin", auction.listing.isImported ? "Imported vehicle" : null],
                                                        ].filter(([, v]) => v != null && v !== "").map(([k, v]) => (
                                                            <div key={k as string} className="flex justify-between gap-2 text-xs">
                                                                <span className="text-[var(--text-muted)] shrink-0">{k}</span>
                                                                <span className="text-[var(--text-primary)] font-semibold text-right capitalize">{String(v)}</span>
                                                            </div>
                                                        ))}
                                                    </div>
                                                </div>

                                                {/* Performance */}
                                                <div>
                                                    <p className="text-[10px] font-bold text-[var(--text-muted)] uppercase tracking-widest mb-2 pb-1.5 border-b border-[var(--border-default)]">Performance</p>
                                                    <div className="space-y-1.5">
                                                        {[
                                                            ["Fuel Type",    auction.listing.fuelType?.replace(/_/g, " ")],
                                                            ["Transmission", auction.listing.transmission?.replace(/_/g, " ")],
                                                            ["Engine",       auction.listing.engineSize ? `${(auction.listing.engineSize / 1000).toFixed(1)}L (${auction.listing.engineSize} cc)` : null],
                                                            ["Power",        auction.listing.bhp ? `${auction.listing.bhp} bhp` : null],
                                                            ["Doors",        auction.listing.doors],
                                                            ["Seats",        auction.listing.seats],
                                                        ].filter(([, v]) => v != null && v !== "").map(([k, v]) => (
                                                            <div key={k as string} className="flex justify-between gap-2 text-xs">
                                                                <span className="text-[var(--text-muted)] shrink-0">{k}</span>
                                                                <span className="text-[var(--text-primary)] font-semibold text-right capitalize">{String(v)}</span>
                                                            </div>
                                                        ))}
                                                    </div>

                                                    {/* Compliance inline */}
                                                    {(auction.listing.ulezCompliant != null || auction.listing.euroStandard || auction.listing.co2Emissions) && (
                                                        <>
                                                            <p className="text-[10px] font-bold text-[var(--text-muted)] uppercase tracking-widest mt-4 mb-2 pb-1.5 border-b border-[var(--border-default)]">Compliance</p>
                                                            <div className="space-y-1.5">
                                                                {[
                                                                    ["ULEZ / CAZ", auction.listing.ulezCompliant == null ? null : auction.listing.ulezCompliant ? "Compliant" : "Non-compliant"],
                                                                    ["Euro Std",   auction.listing.euroStandard?.replace(/_/g, " ")],
                                                                    ["CO₂",        auction.listing.co2Emissions ? `${auction.listing.co2Emissions} g/km` : null],
                                                                ].filter(([, v]) => v != null).map(([k, v]) => (
                                                                    <div key={k as string} className="flex justify-between gap-2 text-xs">
                                                                        <span className="text-[var(--text-muted)] shrink-0">{k}</span>
                                                                        <span className={`font-semibold ${String(v) === "Compliant" ? "text-emerald-400" : String(v) === "Non-compliant" ? "text-red-400" : "text-[var(--text-primary)]"}`}>{String(v)}</span>
                                                                    </div>
                                                                ))}
                                                            </div>
                                                        </>
                                                    )}

                                                    {/* MOT & Tax inline */}
                                                    {auction.listing.bodyType !== 'CARAVAN' && (auction.listing.motStatus || auction.listing.taxStatus) && (
                                                        <>
                                                            <p className="text-[10px] font-bold text-[var(--text-muted)] uppercase tracking-widest mt-4 mb-2 pb-1.5 border-b border-[var(--border-default)]">MOT &amp; Tax</p>
                                                            <div className="space-y-1.5">
                                                                {[
                                                                    ["MOT Status", auction.listing.motStatus],
                                                                    ["MOT Expiry", auction.listing.motExpiryDate],
                                                                    ["Tax Status", auction.listing.taxStatus],
                                                                    ["Tax Due",    auction.listing.taxDueDate],
                                                                ].filter(([, v]) => v != null && v !== "").map(([k, v]) => (
                                                                    <div key={k as string} className="flex justify-between gap-2 text-xs">
                                                                        <span className="text-[var(--text-muted)] shrink-0">{k}</span>
                                                                        <span className={`font-semibold ${String(v) === "Valid" || String(v) === "Taxed" ? "text-emerald-400" : "text-[var(--text-primary)]"}`}>{String(v)}</span>
                                                                    </div>
                                                                ))}
                                                            </div>
                                                        </>
                                                    )}
                                                </div>
                                            </div>
                                        </div>

                                        {/* Auction API returns the complete Listing row; share the same
                                            vetted buyer facts and full MOT defects timeline as retail.
                                            Do not show seller contacts, VIN, reserve or internal prices. */}
                                        <BuyerVehicleInformation listing={auction.listing as unknown as Listing} />

                                        {/* ── Features ────────────────────────────────────── */}
                                        {auction.listing.features && Array.isArray(auction.listing.features) && (auction.listing.features as string[]).length > 0 && (
                                            <div>
                                                <h4 className="text-xs font-bold text-[var(--text-primary)] uppercase tracking-wider mb-2.5 border-l-2 border-primary pl-2.5">Features &amp; Options</h4>
                                                <div className="flex flex-wrap gap-2">
                                                    {(auction.listing.features as string[]).map((f: string) => (
                                                        <span key={f} className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2 py-1 rounded-full">
                                                            <CheckCircle size={9} /> {f}
                                                        </span>
                                                    ))}
                                                </div>
                                            </div>
                                        )}

                                        {/* ── Condition & Damage — always shown, even with zero reported damage ── */}
                                        {(!['CARAVAN', 'CAMPERVAN'].includes(auction.listing.bodyType || '')
                                            || damageSchemaKind(auction.listing.damageSchemaVersion) !== 'legacy') && (() => {
                                            // exteriorGrade is computed server-side from the seller's marked
                                            // damage zones. Same value shown as a chip on cards + the /vehicle
                                            // and /buy-cars detail pages, so grade only appears in one place per
                                            // page (this pill) rather than duplicated in the spec grid too.
                                            // No grade on record must not be shown as "Grade 1 — Excellent".
                                            const versionedDamage = auction.listing.damageSchemaVersion === 2
                                            const grade = damagePresentation.canGrade ? damagePresentation.grade : null
                                            const gradeColor = ['', 'text-emerald-400', 'text-green-400', 'text-yellow-400', 'text-orange-400', 'text-red-400'][grade ?? 0]
                                            const gradeBg = ['', 'bg-emerald-500/10 border-emerald-500/20', 'bg-green-500/10 border-green-500/20', 'bg-yellow-500/10 border-yellow-500/20', 'bg-orange-500/10 border-orange-500/20', 'bg-red-500/10 border-red-500/20'][grade ?? 0]
                                            return (
                                        <div className="rounded-xl border border-amber-500/20 bg-[var(--bg-input)] p-4">
                                            <div className="flex items-start justify-between gap-3 mb-1">
                                                <h4 className="text-xs font-bold text-[var(--text-primary)] uppercase tracking-wider border-l-2 border-amber-500 pl-2.5">
                                                    {versionedDamage ? 'Seller-reported damage' : 'Seller-reported exterior damage'}
                                                </h4>
                                                {grade !== null && (
                                                    <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[10px] font-bold shrink-0 ${gradeBg} ${gradeColor}`}>
                                                        {versionedDamage ? 'Reported damage grade' : 'Exterior grade'} {grade}
                                                    </span>
                                                )}
                                            </div>
                                            <p className="text-sm text-[var(--text-secondary)] my-3">{versionedDamage
                                                ? 'Any reported damage grade shown reflects the count of seller-reported damage entries. It is not an inspection or a mechanical condition assessment. Read the seller’s declared faults separately.'
                                                : 'Any exterior grade shown reflects damage reported by the seller. It is not an inspection or a mechanical condition assessment. Read the seller’s declared faults separately.'}</p>
                                            {damagePresentation.reason && (
                                                <div role="status" className="mb-4 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm text-[var(--text-secondary)]">
                                                    <p>{damagePresentation.reason}</p>
                                                    {currentAuctionDamage?.status === 'error' && (
                                                        <button type="button" onClick={() => setDamageRetryCount(value => value + 1)}
                                                            className="mt-2 min-h-11 rounded-lg border border-amber-500/30 px-3 font-semibold">
                                                            Retry damage details
                                                        </button>
                                                    )}
                                                </div>
                                            )}
                                            {damageRecords.length > 0 && <p className="text-sm text-[var(--text-muted)] mb-4">
                                                {damageRecords.length} saved damage entr{damageRecords.length === 1 ? 'y' : 'ies'}
                                                {buyerDamagePins.length > 0 ? ` · ${buyerDamagePins.length} 3D marker${buyerDamagePins.length === 1 ? '' : 's'}` : ''}. Select a detail below.
                                            </p>}
                                            {damagePresentation.canSayNoDamage && <p className="text-sm text-[var(--text-muted)] mb-4">No damage reported by the seller.</p>}
                                            {damagePresentation.canRenderModel && <ThreeDErrorBoundary
                                                key={`${params.id}:${damagePresentation.viewerProvenance.damageSchemaVersion}:${damagePresentation.viewerProvenance.damageModelId}`}
                                                fallback={
                                                    <div className="w-full rounded-xl border border-[var(--border-default)] bg-slate-950/80 flex flex-col items-center justify-center gap-2 text-center px-6 py-10">
                                                        <TriangleAlert className="text-amber-400" size={20} />
                                                        <p className="text-sm font-bold text-white">3D preview unavailable on this device</p>
                                                        {damageRecords.length > 0 && <p className="text-xs text-[var(--text-muted)]">Damage details are listed below.</p>}
                                                    </div>
                                                }
                                            >
                                                <ThreeDVehicleViewer
                                                    bodyType={auction.listing.bodyType ?? undefined}
                                                    damageSchemaVersion={damagePresentation.viewerProvenance.damageSchemaVersion}
                                                    damageModelId={damagePresentation.viewerProvenance.damageModelId}
                                                    damagePins={buyerDamagePins}
                                                    selectedDamageId={selectedDamageId}
                                                    onDamagePinPress={id => setSelectedDamageId(prev => prev === id ? null : id)}
                                                />
                                            </ThreeDErrorBoundary>}
                                            {damageRecords.length > 0 && (
                                                <div className="mt-4 space-y-2">
                                                    {damageRecords.map(record => (
                                                        <div
                                                            key={record.key}
                                                            className={`w-full flex items-start gap-3 p-3 rounded-lg border transition-colors ${record.id && selectedDamageId === record.id ? "bg-amber-500/10 border-amber-500/30" : "bg-[var(--bg-input)] border-[var(--border-default)] hover:border-[var(--border-default)]"}`}
                                                        >
                                                            {record.imageUrl && (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => {
                                                                        setDamageLightboxIndex(Math.max(0, damageImages.indexOf(record.imageUrl!)))
                                                                        setDamageLightboxOpen(true)
                                                                    }}
                                                                    aria-label={`View photo of ${record.part} damage`}
                                                                    className="relative w-12 h-12 rounded-md overflow-hidden shrink-0 border border-[var(--border-default)] cursor-zoom-in hover:border-primary/40 transition-colors"
                                                                >
                                                                    <Image src={record.imageUrl} alt={record.part} fill className="object-cover" sizes="48px" />
                                                                </button>
                                                            )}
                                                            <button
                                                                type="button"
                                                                disabled={!record.id}
                                                                onClick={() => setSelectedDamageId(prev => prev === record.id ? null : record.id)}
                                                                className="min-h-11 min-w-0 flex-1 text-left disabled:cursor-default"
                                                            >
                                                                <p className="text-sm font-semibold text-[var(--text-primary)] capitalize">
                                                                    {buyerDamagePins.find(pin => pin.id === record.id)?.number ? `${buyerDamagePins.find(pin => pin.id === record.id)!.number}. ` : ''}
                                                                    {record.part}
                                                                </p>
                                                                <p className="text-xs text-[var(--text-muted)]">
                                                                    {record.type}{record.size ? ` — ${record.size}` : ""}
                                                                </p>
                                                                {record.description && record.description !== record.type && <p className="mt-1 whitespace-pre-wrap text-xs text-[var(--text-secondary)]">{record.description}</p>}
                                                                {record.issue && <p className="mt-1 text-xs text-amber-500">{record.issue}</p>}
                                                            </button>
                                                        </div>
                                                    ))}
                                                </div>
                                            )}

                                            {(auction.listing.mechanicalIssues || auction.listing.electricalIssues) && (
                                                <div className="mt-5 grid gap-3 md:grid-cols-2">
                                                    {auction.listing.mechanicalIssues && (
                                                        <div className="rounded-xl border border-amber-500/20 bg-amber-500/[0.06] p-4">
                                                            <p className="text-[10px] font-black uppercase tracking-wider text-amber-500">Known Mechanical Problems</p>
                                                            <p className="mt-2 whitespace-pre-wrap text-xs leading-5 text-[var(--text-secondary)]">
                                                                {auction.listing.mechanicalIssues}
                                                            </p>
                                                        </div>
                                                    )}
                                                    {auction.listing.electricalIssues && (
                                                        <div className="rounded-xl border border-blue-500/20 bg-blue-500/[0.06] p-4">
                                                            <p className="text-[10px] font-black uppercase tracking-wider text-blue-500">Known Electrical Problems</p>
                                                            <p className="mt-2 whitespace-pre-wrap text-xs leading-5 text-[var(--text-secondary)]">
                                                                {auction.listing.electricalIssues}
                                                            </p>
                                                        </div>
                                                    )}
                                                </div>
                                            )}
                                        </div>
                                            )
                                        })()}

                                        {/* HPI report — visible before bidding, not just to the
                                            winner, so it can actually inform the bid.

                                            An auction can now run with its report still
                                            outstanding, so the pending case is styled amber
                                            rather than wearing a green shield it hasn't earned. */}
                                        {auction.listing.bodyType !== 'CARAVAN' && auction.listing.hpiReport && (() => {
                                            const hpiReady = auction.listing.hpiReport.status === 'COMPLETED'
                                            return (
                                                <div className={`rounded-xl border bg-[var(--bg-input)] p-4 flex items-center justify-between gap-3 ${hpiReady ? 'border-emerald-500/20' : 'border-amber-500/20'}`}>
                                                    <div className="flex items-center gap-3 min-w-0">
                                                        <div className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 ${hpiReady
                                                            ? 'bg-emerald-500/10 border-emerald-500/20'
                                                            : 'bg-amber-500/10 border-amber-500/20'}`}>
                                                            {hpiReady
                                                                ? <ShieldCheck size={16} className="text-emerald-400" />
                                                                : <Clock size={16} className="text-amber-400" />}
                                                        </div>
                                                        <div className="min-w-0">
                                                            <p className="text-xs font-bold text-[var(--text-primary)]">Vehicle History Check</p>
                                                            <p className="text-[10px] text-[var(--text-muted)] truncate">
                                                                {hpiReady
                                                                    ? 'Vehicle history report — stolen, finance, write-off & more'
                                                                    : 'Report requested — being prepared by our team'}
                                                            </p>
                                                        </div>
                                                    </div>
                                                    <button
                                                        type="button"
                                                        onClick={() => setShowHpiModal(true)}
                                                        className={`shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-[11px] font-bold transition-colors ${hpiReady
                                                            ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400 hover:bg-emerald-500/20'
                                                            : 'bg-amber-500/10 border-amber-500/20 text-amber-400 hover:bg-amber-500/20'}`}
                                                    >
                                                        {hpiReady ? <><ShieldCheck size={12} /> View</> : <><Clock size={12} /> Status</>}
                                                    </button>
                                                </div>
                                            )
                                        })()}

                                        {/* ── Auction parameters ───────────────────────────── */}
                                        <div className="rounded-xl border border-primary/20 bg-primary/5 p-4">
                                            <h4 className="text-xs font-bold text-primary uppercase tracking-wider mb-3 flex items-center gap-1.5"><Gavel size={11} /> Auction Details</h4>
                                            <div className="grid grid-cols-2 gap-x-6 gap-y-2">
                                                {([
                                                    ["Starting Bid",  `£${Number(auction.startingBid).toLocaleString()}`],
                                                    auction.buyItNowPrice
                                                        ? ["Buy it now",  `£${Number(auction.buyItNowPrice).toLocaleString()}`]
                                                        : null,
                                                    ["Min Increment", `£${Number(auction.minIncrement).toLocaleString()}`],
                                                    ["Starts",        startTime ? startTime.toLocaleString("en-GB") : "—"],
                                                    ["Ends",          endTime   ? endTime.toLocaleString("en-GB")   : "—"],
                                                ].filter(Boolean) as [string, string][]).map(([k, v]) => (
                                                    <div key={k} className="text-xs">
                                                        <p className="text-[var(--text-muted)] mb-0.5">{k}</p>
                                                        <p className="text-[var(--text-primary)] font-bold font-mono">{v}</p>
                                                    </div>
                                                ))}
                                            </div>
                                        </div>

                                        {/* ── Trust note ──────────────────────────────────── */}
                                        <div className="flex items-start gap-2 text-[var(--text-muted)] text-xs leading-relaxed">
                                            <Info size={11} className="shrink-0 mt-0.5" />
                                            <p>All transactions are arranged directly between buyer and seller. A chat opens automatically when the auction ends with the winner.</p>
                                        </div>
                                    </motion.div>
                                )}
                                {activeTab === "bids" && (
                                    <motion.div key="bids" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-1">
                                        {bidHistory.length === 0 ? (
                                            <div className="py-12 text-center">
                                                <Gavel size={24} className="text-[var(--text-muted)] mx-auto mb-2" />
                                                <p className="text-[var(--text-muted)] text-xs">No bids yet — be the first.</p>
                                            </div>
                                        ) : (
                                            <>
                                                <div className="flex justify-between text-[9px] text-[var(--text-muted)] uppercase tracking-widest px-2 pb-2">
                                                    <span>Bidder</span><span>Amount</span>
                                                </div>
                                                {(showAllBids ? bidHistory : bidHistory.slice(0, 20)).map((bid, i) => (
                                                    <motion.div
                                                        key={i}
                                                        initial={bid.isNew ? { opacity: 0, x: -8 } : false}
                                                        animate={{ opacity: 1, x: 0 }}
                                                        className={`flex justify-between items-center px-3 py-2.5 rounded-xl transition-colors ${i === 0 ? "bg-primary/5 border border-primary/20" : "hover:bg-[var(--bg-card)]"}`}
                                                    >
                                                        <div className="flex items-center gap-2.5">
                                                            <div className="w-7 h-7 rounded-full bg-[var(--bg-card)] flex items-center justify-center text-[9px] font-black text-[var(--text-muted)]">
                                                                {bid.initials}
                                                            </div>
                                                            <span className="text-xs font-bold text-[var(--text-muted)]">{bid.initials}</span>
                                                            {i === 0 && <span className="text-[9px] bg-primary/20 text-primary px-1.5 py-0.5 rounded-full font-black uppercase">Leader</span>}
                                                        </div>
                                                        <div className="text-right">
                                                            <p className="font-mono font-black text-[var(--text-primary)] text-sm">£{bid.amount.toLocaleString()}</p>
                                                            <p className="text-[9px] text-[var(--text-muted)]">{bid.time}</p>
                                                        </div>
                                                    </motion.div>
                                                ))}
                                                {!showAllBids && bidHistory.length > 20 && (
                                                    <button
                                                        onClick={() => setShowAllBids(true)}
                                                        className="w-full py-2 text-[10px] font-bold text-[var(--text-muted)] hover:text-[var(--text-secondary)] transition-colors"
                                                    >
                                                        Show all bids
                                                    </button>
                                                )}
                                            </>
                                        )}
                                    </motion.div>
                                )}
                                {activeTab === "seller" && (() => {
                                    const seller = auction.listing.seller
                                    const isDealer = seller?.dealerProfile != null
                                    const sellerPhone = isDealer ? seller?.dealerProfile?.phone : seller?.phone
                                    const sellerPhoneAvailable = isDealer ? !!seller?.dealerProfile?.phoneAvailable : !!seller?.phoneAvailable
                                    const location = auction.listing.location
                                    const businessAddress = seller?.dealerProfile?.businessAddress
                                    const businessAddressAvailable = !!seller?.dealerProfile?.businessAddressAvailable
                                    const website = seller?.dealerProfile?.website
                                    const websiteAvailable = !!seller?.dealerProfile?.websiteAvailable
                                    const lockedMessage = user ? "Unlocks after you win & pay the buyer fee" : undefined
                                    return (
                                    <motion.div key="seller" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-3">
                                        <div className="flex items-center gap-4 p-4 bg-[var(--bg-input)] border border-[var(--border-default)] rounded-xl">
                                            <div className="w-14 h-14 rounded-full bg-primary/10 border border-primary/20 flex items-center justify-center text-primary font-black shrink-0">
                                                {getSellerInitials(auction)}
                                            </div>
                                            <div>
                                                <h3 className="font-bold text-[var(--text-primary)] text-sm">{getSellerName(auction)}</h3>
                                                <SellerServiceBadges seller={seller?.dealerProfile} />
                                                <div className="flex items-center gap-1 text-emerald-400 text-xs font-bold mt-0.5">
                                                    <ShieldCheck size={11} /> Verified Seller
                                                </div>
                                                <p className="text-[var(--text-muted)] text-xs mt-2 leading-relaxed">
                                                    Win the auction and a direct chat with this seller opens automatically to arrange the deal.
                                                </p>
                                            </div>
                                        </div>

                                        {/* Contact/business details — all withheld (blurred) until this viewer
                                            has won the auction and paid the buyer fee. Only general vehicle
                                            location (shown publicly elsewhere on this page) is exempt. */}
                                        {(sellerPhoneAvailable || seller?.emailAvailable || location || businessAddressAvailable || websiteAvailable) && (
                                            <div className="flex flex-col gap-2">
                                                <BlurredPhone
                                                    phone={sellerPhone ?? null}
                                                    phoneAvailable={sellerPhoneAvailable}
                                                    lockedMessage={lockedMessage}
                                                />
                                                <BlurredEmail
                                                    email={seller?.email ?? null}
                                                    emailAvailable={!!seller?.emailAvailable}
                                                    lockedMessage={lockedMessage}
                                                />
                                                {location && (
                                                    <div className="flex items-center gap-3 bg-[var(--bg-input)] p-2.5 rounded-lg border border-[var(--border-default)]">
                                                        <div className="bg-[var(--bg-card)] p-1.5 rounded-md"><MapPin size={14} className="text-[var(--text-muted)]" /></div>
                                                        <span className="text-sm font-medium text-[var(--text-secondary)]">{location}</span>
                                                    </div>
                                                )}
                                                {businessAddressAvailable && (
                                                    businessAddress ? (
                                                        <div className="flex items-start gap-3 bg-[var(--bg-input)] p-2.5 rounded-lg border border-[var(--border-default)]">
                                                            <div className="bg-[var(--bg-card)] p-1.5 rounded-md shrink-0"><MapPin size={14} className="text-[var(--text-muted)]" /></div>
                                                            <span className="text-sm font-medium text-[var(--text-secondary)]">{businessAddress}</span>
                                                        </div>
                                                    ) : (
                                                        <div className="flex items-center gap-3 bg-[var(--bg-input)] p-2.5 rounded-lg border border-[var(--border-default)]">
                                                            <div className="bg-[var(--bg-card)] p-1.5 rounded-md"><Lock size={14} className="text-[var(--text-muted)] shrink-0" /></div>
                                                            <span className="blur-[4px] select-none text-[var(--text-muted)] text-sm">2090 Pacific Avenue</span>
                                                            {lockedMessage && <span className="text-[var(--text-muted)] text-xs font-bold whitespace-nowrap">{lockedMessage}</span>}
                                                        </div>
                                                    )
                                                )}
                                                {websiteAvailable && (
                                                    website ? (
                                                        <a href={website} target="_blank" rel="noreferrer" className="flex items-center gap-3 hover:text-primary dark:hover:text-white transition-colors bg-[var(--bg-input)] p-2.5 rounded-lg border border-[var(--border-default)] group">
                                                            <div className="bg-[var(--bg-card)] p-1.5 rounded-md group-hover:bg-primary/20 transition-colors"><Globe size={14} className="text-[var(--text-muted)] group-hover:text-primary transition-colors" /></div>
                                                            <span className="font-medium">Visit Website</span>
                                                        </a>
                                                    ) : (
                                                        <div className="flex items-center gap-3 bg-[var(--bg-input)] p-2.5 rounded-lg border border-[var(--border-default)]">
                                                            <div className="bg-[var(--bg-card)] p-1.5 rounded-md"><Lock size={14} className="text-[var(--text-muted)] shrink-0" /></div>
                                                            <span className="blur-[4px] select-none text-[var(--text-muted)] text-sm">website.com</span>
                                                            {lockedMessage && <span className="text-[var(--text-muted)] text-xs font-bold whitespace-nowrap">{lockedMessage}</span>}
                                                        </div>
                                                    )
                                                )}
                                            </div>
                                        )}
                                    </motion.div>
                                    )
                                })()}
                            </AnimatePresence>
                        </div>
                    </div>
                </div>

                {/* ── Right Column ──────────────────────────────────────────── */}
                <aside className="flex flex-col gap-4">

                    {/* Live feed */}
                    <div className="bg-[var(--bg-input)] border border-[var(--border-default)] rounded-2xl overflow-hidden flex flex-col" style={{ height: 380 }}>
                        <div className="px-4 py-3 border-b border-[var(--border-default)] flex items-center justify-between bg-[var(--bg-input)] shrink-0">
                            <div className="flex items-center gap-2 text-xs font-black uppercase tracking-widest text-[var(--text-muted)]">
                                <Flame size={12} className="text-primary" /> Live Feed
                            </div>
                            <div className="flex items-center gap-1.5">
                                {connected
                                    ? <><span className="w-1.5 h-1.5 bg-emerald-500 rounded-full animate-pulse" /><span className="text-[9px] text-[var(--text-muted)]">Live</span></>
                                    : <><WifiOff size={10} className="text-red-500" /><span className="text-[9px] text-red-500">Offline</span></>
                                }
                            </div>
                        </div>

                        <div ref={feedRef} className="flex-1 overflow-y-auto px-3 py-3 space-y-1.5">
                            {!user ? (
                                // Signed-out visitors don't see bidding activity.
                                <div className="h-full flex flex-col items-center justify-center gap-3 text-[var(--text-muted)]">
                                    <Gavel size={20} />
                                    <p className="text-xs text-center leading-relaxed">Sign in to follow live bidding.</p>
                                    <Link href="/auth/login" className={buttonVariants({ size: "sm" })}>Sign in</Link>
                                </div>
                            ) : bidHistory.length === 0 ? (
                                <div className="h-full flex flex-col items-center justify-center gap-2 text-[var(--text-muted)]">
                                    <Gavel size={20} />
                                    <p className="text-xs text-center leading-relaxed">
                                        {isScheduled ? "Bidding opens when the auction starts." : "Waiting for first bid…"}
                                    </p>
                                </div>
                            ) : (
                                bidHistory.map((bid, i) => (
                                    <div key={i}>
                                        <motion.div
                                            initial={bid.isNew ? { opacity: 0, y: -8 } : false}
                                            animate={{ opacity: 1, y: 0 }}
                                            className={`group relative flex items-center gap-2 px-3 py-2 rounded-xl transition-colors ${i === 0 ? "bg-primary/5 border border-primary/15" : "hover:bg-[var(--bg-card)]"} ${canManageSellerAuction && isBiddingOpen && !reserveMet && i === 0 && bid.bidId ? "cursor-pointer" : ""}`}
                                            onClick={canManageSellerAuction && isBiddingOpen && !reserveMet && i === 0 && bid.bidId ? () => { setAcceptingBid(bid); setAcceptError(null) } : undefined}
                                        >
                                            <div className="w-6 h-6 rounded-full bg-[var(--bg-card)] flex items-center justify-center shrink-0">
                                                <span className="text-[9px] font-black text-[var(--text-muted)]">{bid.initials}</span>
                                            </div>
                                            <span className="text-[var(--text-muted)] text-[10px]">bid</span>
                                            <span className="font-mono font-black text-[var(--text-primary)] text-xs">£{bid.amount.toLocaleString()}</span>
                                            {i === 0 && <TrendingUp size={10} className="text-emerald-400 shrink-0" />}
                                            <span className="ml-auto text-[9px] text-[var(--text-muted)] shrink-0">{bid.time}</span>
                                            {canManageSellerAuction && isBiddingOpen && !reserveMet && i === 0 && bid.bidId && (
                                                <span className="hidden group-hover:flex items-center gap-1 absolute right-2 top-1/2 -translate-y-1/2 bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-[9px] font-black px-1.5 py-0.5 rounded-lg pointer-events-none">
                                                    <CheckCircle size={9} /> Accept
                                                </span>
                                            )}
                                        </motion.div>
                                        {/* Cancel countdown — only visible to the bid owner, not sellers */}
                                        {isBiddingOpen && canPlaceBid && bid.bidId && cancelableBids.has(bid.bidId) && !isSeller && (() => {
                                            const expiresAt = cancelableBids.get(bid.bidId)!
                                            const remainingMs = Math.max(0, expiresAt - cancelNowTick)
                                            const isCancelling = cancellingBidId === bid.bidId
                                            return (
                                                <div className="flex items-center gap-2 mt-1 ml-2">
                                                    <svg width="24" height="24" viewBox="0 0 24 24" className="-rotate-90">
                                                        <circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" strokeWidth="2" className="text-[var(--border-default)]" />
                                                        <circle
                                                            cx="12" cy="12" r="10"
                                                            fill="none"
                                                            stroke="currentColor"
                                                            strokeWidth="2"
                                                            strokeDasharray={`${2 * Math.PI * 10}`}
                                                            strokeDashoffset={`${2 * Math.PI * 10 * (1 - remainingMs / BID_CANCEL_WINDOW_MS)}`}
                                                            className="text-primary"
                                                            style={{ transition: 'none' }}
                                                        />
                                                    </svg>
                                                    <button
                                                        onClick={() => handleCancelBid(bid.bidId!)}
                                                        disabled={isCancelling || remainingMs <= 0}
                                                        className="text-xs text-red-400 hover:text-red-300 disabled:opacity-40"
                                                    >
                                                        {isCancelling ? 'Cancelling…' : `Cancel bid (${formatCancelCountdown(remainingMs)} left)`}
                                                    </button>
                                                </div>
                                            )
                                        })()}
                                    </div>
                                ))
                            )}
                        </div>
                        {cancelError && (
                            <div className="flex items-start gap-2 mt-2 p-2.5 bg-red-500/10 border border-red-500/20 rounded-lg">
                                <AlertCircle size={13} className="text-red-400 shrink-0 mt-0.5" />
                                <p className="text-red-400 text-xs leading-relaxed">{cancelError}</p>
                            </div>
                        )}
                    </div>

                    {/* Bid controls */}
                    <div className="bg-[var(--bg-input)] border border-[var(--border-default)] rounded-2xl p-5 space-y-4">
                        {isCancelled ? (
                            <div className="text-center py-4 space-y-2">
                                <Ban size={20} className="text-[var(--text-muted)] mx-auto" />
                                <p className="text-[var(--text-muted)] text-xs font-bold uppercase tracking-widest">Auction Cancelled</p>
                            </div>
                        ) : isEnded ? (
                            <div className="text-center py-4 space-y-2">
                                <Gavel size={20} className="text-[var(--text-muted)] mx-auto" />
                                <p className="text-[var(--text-muted)] text-xs font-bold uppercase tracking-widest">
                                    {userWon ? "You won! 🏆" : "Auction Ended"}
                                </p>
                                {userWon && (
                                    <Link href="/dashboard/dealer/auctions/won">
                                        <Button className="w-full mt-2 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs h-10 flex items-center gap-2">
                                            <Trophy size={13} /> View in My Bids
                                        </Button>
                                    </Link>
                                )}
                            </div>
                        ) : isScheduled ? (
                            <div className="text-center py-4 space-y-2">
                                <CalendarClock size={20} className="text-blue-400 mx-auto" />
                                <p className="text-blue-300 text-xs font-bold uppercase tracking-widest">Bidding Opens Soon</p>
                                {startTime && (
                                    <p className="text-[var(--text-muted)] text-xs">
                                        {startTime.toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}
                                    </p>
                                )}
                            </div>
                        ) : auctionClockExpired ? (
                            <div className="text-center py-4 space-y-2">
                                <Clock size={20} className="text-amber-400 mx-auto" />
                                <p className="text-amber-300 text-xs font-bold uppercase tracking-widest">Auction time ended</p>
                                <p className="text-[var(--text-muted)] text-xs leading-relaxed">
                                    Bidding is closed. CarMazium is finalising the auction result.
                                </p>
                            </div>
                        ) : isSeller ? (
                            <div className="text-center py-4 space-y-2">
                                <Info size={20} className="text-blue-400 mx-auto" />
                                <p className="text-blue-300 text-xs font-bold">This is your auction</p>
                                <p className="text-[var(--text-muted)] text-xs leading-relaxed">You cannot bid on your own listing. Watchers and bids appear in real time.</p>
                                {isLive && (
                                    <p className="text-emerald-400/70 text-[10px] leading-relaxed">
                                        You can accept the current highest offer and end the auction immediately, even before the reserve is met.
                                    </p>
                                )}
                                {canManageSellerAuction ? (
                                    <Link href={isDealerWorkspace ? "/dashboard/dealer/auctions" : "/dashboard/seller/auctions?manage=1"}>
                                        <Button variant="outline" className="w-full mt-2 text-xs h-9 border-[var(--border-default)] text-[var(--text-muted)]">
                                            Manage Auction
                                        </Button>
                                    </Link>
                                ) : (
                                    <p className="text-[var(--text-muted)] text-[10px]">
                                        Your dealership role can monitor this auction but cannot change it.
                                    </p>
                                )}
                            </div>
                        ) : !user ? (
                            <div className="space-y-3">
                                <p className="text-[var(--text-muted)] text-xs text-center leading-relaxed">
                                    Sign in to place bids and participate in live auctions.
                                </p>
                                <Link href={`/auth/login?redirect=/auctions/live/${params.id}`}>
                                    <Button className="w-full bg-gradient-to-br from-primary to-red-700 hover:from-red-500 hover:to-primary text-white font-black text-sm h-11 shadow-neon">
                                        Sign In to Bid
                                    </Button>
                                </Link>
                                <Link href="/auth/signup" className="block text-center text-xs text-[var(--text-muted)] hover:text-[var(--text-secondary)] transition-colors">
                                    Don't have an account? <span className="text-primary underline">Sign up free</span>
                                </Link>
                            </div>
                        ) : !isDealerWorkspace ? (
                            <div className="text-center py-4 space-y-2">
                                <Ban size={20} className="text-amber-400 mx-auto" />
                                <p className="text-amber-300 text-xs font-bold">Dealer accounts only</p>
                                <p className="text-[var(--text-muted)] text-xs leading-relaxed">Bidding requires a verified business and permission to bid. Personal buying and selling remain available without dealer access.</p>
                            </div>
                        ) : !canPlaceBid ? (
                            <div className="text-center py-4 space-y-2">
                                <Lock size={20} className="text-blue-400 mx-auto" />
                                <p className="text-blue-300 text-xs font-bold">View-only auction access</p>
                                <p className="text-[var(--text-muted)] text-xs leading-relaxed">
                                    Your dealership role can follow Trade Exchange auctions, but it cannot place or cancel bids.
                                </p>
                            </div>
                        ) : (
                            <>
                                {/* Status */}
                                <div className="text-center pb-3 border-b border-[var(--border-default)]">
                                    <p className="text-[10px] text-[var(--text-muted)] uppercase tracking-widest font-bold mb-1">
                                        {hasRealBids ? "Current Bid" : "No bids yet"}
                                    </p>
                                    <p className="text-2xl font-black text-[var(--text-primary)] font-mono">
                                        {hasRealBids ? `£${currentBid.toLocaleString()}` : `Starting £${startingBidAmount.toLocaleString()}`}
                                    </p>
                                    <p className={`text-[10px] mt-1 ${hasRealBids ? "text-[var(--text-muted)]" : "text-amber-400"}`}>
                                        {hasRealBids ? (
                                            <>Min next bid: <span className="text-[var(--text-primary)] font-bold">£{minimumAllowedBid.toLocaleString()}</span></>
                                        ) : (
                                            <>Be the first to make an offer · <span className="font-black">Offers from £{minimumAllowedBid.toLocaleString()}</span></>
                                        )}
                                    </p>
                                </div>

                                {/* Quick bids */}
                                <div className="grid grid-cols-2 gap-2">
                                    {quickBidAmounts.map((amount, index) => (
                                        <button
                                            key={amount}
                                            onClick={() => handleBid(amount)}
                                            disabled={bidLoading || amount < minimumAllowedBid}
                                            className="bg-[var(--bg-input)] hover:bg-primary/10 hover:border-primary/30 border border-[var(--border-default)] rounded-xl py-3 flex flex-col items-center gap-0.5 transition-all active:scale-95 disabled:opacity-40 group"
                                        >
                                            <span className="text-[9px] text-[var(--text-muted)] group-hover:text-[var(--text-muted)] font-bold transition-colors">
                                                {!hasRealBids && index === 0
                                                    ? "Minimum offer"
                                                    : hasRealBids
                                                        ? `+£${(amount - currentBid) >= 1000 ? `${(amount - currentBid) / 1000}k` : amount - currentBid}`
                                                        : `+£${(amount - minimumAllowedBid) >= 1000 ? `${(amount - minimumAllowedBid) / 1000}k` : amount - minimumAllowedBid}`}
                                            </span>
                                            <span className="text-sm text-[var(--text-primary)] font-black font-mono">£{amount.toLocaleString()}</span>
                                        </button>
                                    ))}
                                </div>

                                {/* Custom bid */}
                                <div className="flex gap-2">
                                    <div className="relative flex-1">
                                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] text-xs font-black">£</span>
                                        <Input
                                            type="number"
                                            placeholder="Custom amount"
                                            className="bg-[var(--bg-input)] border-[var(--border-default)] focus:border-primary/50 text-[var(--text-primary)] pl-6 h-11 text-sm font-mono"
                                            value={bidAmount}
                                            onChange={e => { setBidAmount(e.target.value); setBidError(null) }}
                                            onKeyDown={e => { if (e.key === "Enter" && bidAmount) handleBid(Number(bidAmount)) }}
                                            min={minimumAllowedBid}
                                        />
                                    </div>
                                    <Button
                                        onClick={() => handleBid(Number(bidAmount) || minimumAllowedBid)}
                                        disabled={bidLoading}
                                        className="h-11 px-5 bg-gradient-to-br from-primary to-red-700 hover:from-red-500 hover:to-primary disabled:opacity-50 text-white font-black text-xs uppercase tracking-widest shadow-neon transition-all"
                                    >
                                        {bidLoading ? (
                                            <span className="flex items-center gap-1.5">
                                                <span className="w-3 h-3 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                                            </span>
                                        ) : (
                                            <><Gavel size={14} /> Bid</>
                                        )}
                                    </Button>
                                </div>

                                {bidError && (
                                    <div className="flex items-start gap-2 p-2.5 bg-red-500/10 border border-red-500/20 rounded-lg">
                                        <AlertCircle size={13} className="text-red-400 shrink-0 mt-0.5" />
                                        <p className="text-red-400 text-xs leading-relaxed">{bidError}</p>
                                    </div>
                                )}

                                {!reserveMet && bidCount > 0 && (
                                    <div className="flex items-start gap-2 p-2.5 bg-amber-500/10 border border-amber-500/20 rounded-lg">
                                        <Info size={13} className="text-amber-400 shrink-0 mt-0.5" />
                                        <p className="text-amber-300 text-xs leading-relaxed">
                                            The reserve has not been met. Your bid is still a genuine offer: the seller can accept the current highest offer at any time, or leave the auction running for more bids.
                                        </p>
                                    </div>
                                )}
                            </>
                        )}
                    </div>

                    {/* Highest below-reserve bid is a live offer the seller can accept */}
                    {canManageSellerAuction && (isBiddingOpen || provisionalOfferPending) && !reserveMet && bidHistory[0]?.bidId && (
                        <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-4 space-y-3">
                            <div className="flex items-start gap-3">
                                <div className="w-9 h-9 rounded-lg bg-emerald-500/15 border border-emerald-500/25 flex items-center justify-center shrink-0">
                                    <Handshake size={16} className="text-emerald-400" />
                                </div>
                                <div className="min-w-0">
                                    <p className="text-sm font-black text-emerald-300">{provisionalOfferPending ? 'Provisionally sold — seller decision needed' : 'Highest offer received'}</p>
                                    <p className="text-2xl font-black font-mono text-[var(--text-primary)] mt-0.5">£{bidHistory[0].amount.toLocaleString("en-GB")}</p>
                                    <p className="text-[10px] text-[var(--text-muted)] mt-1">
                                        Reserve: £{Number(auction.reservePrice).toLocaleString("en-GB")} · {provisionalOfferPending ? 'Accept this offer or choose where to re-list.' : 'You can accept now or keep the auction running.'}
                                    </p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => { setAcceptingBid(bidHistory[0]); setAcceptError(null) }}
                                className="w-full rounded-lg bg-emerald-600 hover:bg-emerald-500 py-2.5 text-sm font-black text-white transition-colors"
                            >
                                {provisionalOfferPending ? 'Accept £' + bidHistory[0].amount.toLocaleString('en-GB') + ' & Confirm Sale' : 'Accept £' + bidHistory[0].amount.toLocaleString('en-GB') + ' & End Auction'}
                            </button>
                            <p className="text-[10px] text-emerald-300/70 text-center">
                                {provisionalOfferPending
                                    ? 'This is not a completed sale until you accept. Your vehicle remains yours to re-list.'
                                    : 'If you wait, other verified dealers can continue increasing the bid normally.'}
                            </p>
                            {provisionalOfferPending && (
                                <button type="button" className="w-full rounded-lg border border-red-500/30 bg-red-500/10 py-2 text-red-400 text-xs font-bold"
                                    onClick={async () => {
                                        if (!window.confirm('Decline this provisional bid? The buyer will be notified.')) return
                                        try {
                                            await declineProvisionalOffer(auction.id)
                                            setAuction(await getAuction(auction.id))
                                            setAcceptError(null)
                                            triggerNotificationRefresh()
                                        } catch (error: any) {
                                            setAcceptError(error?.message || 'Could not decline the offer')
                                        }
                                    }}>Decline provisional offer</button>
                            )}
                            {acceptError && <p role="alert" className="text-xs text-red-400">{acceptError}</p>}
                            {provisionalOfferPending && (
                                <div className="grid grid-cols-2 gap-2">
                                    <Link href={auction.listing.type === 'CLASSIFIED' && auction.listing.status === 'ACTIVE'
                                        ? '/dashboard/seller/listings' : '/dashboard/seller/auctions?listingId=' + auction.listingId}
                                        className="text-center rounded-lg border border-[var(--border-default)] py-2 text-xs font-bold">
                                        {auction.listing.type === 'CLASSIFIED' && auction.listing.status === 'ACTIVE' ? 'Manage Retail / Put to Auction' : 'Re-list in Auction'}</Link>
                                    <Link href={auction.listing.linkedListingId || (auction.listing.type === 'CLASSIFIED' && auction.listing.status === 'ACTIVE')
                                        ? '/dashboard/seller/listings'
                                        : '/sell?editId=' + auction.listingId + '&sellMode=retail'}
                                        className="text-center rounded-lg border border-[var(--border-default)] py-2 text-xs font-bold">{auction.listing.linkedListingId || (auction.listing.type === 'CLASSIFIED' && auction.listing.status === 'ACTIVE') ? 'Manage Live Retail' : 'List on Retail (£1)'}</Link>
                                </div>
                            )}
                        </div>
                    )}

                    {/* Buy It Now card */}
                    {showBin && (
                        <div className="rounded-xl border border-primary/40 bg-[var(--bg-input)] p-4">
                            <p className="text-sm text-[var(--text-muted)] mb-1">Buy It Now</p>
                            <p className="text-2xl font-mono font-bold text-[var(--text-primary)] mb-3">
                                £{Number(auction.buyItNowPrice!).toLocaleString('en-GB')}
                            </p>
                            <button
                                onClick={() => setShowBinModal(true)}
                                className="w-full rounded-lg bg-primary py-2 text-sm font-semibold text-white hover:bg-red-600 transition-colors"
                            >
                                Buy Now
                            </button>
                        </div>
                    )}

                    {/* BIN pending banner */}
                    {binPending && !isSeller && (
                        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-300">
                            <p>Buy It Now pending — awaiting seller confirmation</p>
                            {binResponseDeadline && (
                                <p className="mt-1 text-xs font-mono text-amber-200">
                                    Response time left: {formatBinCountdown(new Date(binResponseDeadline).getTime() - binNowTick)}
                                </p>
                            )}
                        </div>
                    )}
                    {binPending && canManageSellerAuction && (
                        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 space-y-3">
                            <p className="text-sm font-semibold text-amber-300">Buy It Now Request</p>
                            <p className="text-xs text-amber-300/80">
                                A buyer has requested to purchase this vehicle at the Buy It Now price. Accept to end the auction now, or decline to continue bidding.
                            </p>
                            {binResponseDeadline && (
                                <p className="text-xs font-mono font-bold text-amber-200">
                                    Respond within {formatBinCountdown(new Date(binResponseDeadline).getTime() - binNowTick)}
                                </p>
                            )}
                            <div className="flex gap-2">
                                <button
                                    onClick={handleBinConfirm}
                                    disabled={binLoading}
                                    className="flex-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 py-2 text-sm font-semibold text-white transition-colors"
                                >
                                    {binLoading ? 'Processing…' : 'Accept Buy It Now'}
                                </button>
                                <button
                                    onClick={handleBinDecline}
                                    disabled={binLoading}
                                    className="flex-1 rounded-lg bg-[var(--bg-card)] hover:bg-[var(--bg-card-hover)] disabled:opacity-50 py-2 text-sm font-semibold transition-colors"
                                >
                                    Decline
                                </button>
                            </div>
                        </div>
                    )}

                    {/* Trust note */}
                    {!isCancelled && !isSeller && (
                        <div className="flex items-start gap-2.5 px-3 py-2.5 bg-[var(--bg-input)] border border-[var(--border-default)] rounded-xl text-xs text-[var(--text-muted)]">
                            <ShieldCheck size={13} className="shrink-0 mt-0.5 text-emerald-500" />
                            All deals are arranged directly between buyer and seller via CarMazium secure chat.
                        </div>
                    )}

                    {/* Buyer fee notice */}
                    {!isCancelled && !isSeller && isBiddingOpen && (
                        <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-3 space-y-2">
                            <p className="text-[10px] font-black uppercase tracking-widest text-amber-400 flex items-center gap-1.5">
                                <CreditCard size={11} /> Buyer Fee
                            </p>
                            <div className="flex items-center justify-between text-xs">
                                <span className="text-[var(--text-muted)]">Fee on winning</span>
                                <span className="text-[var(--text-primary)] font-black text-base">£125</span>
                            </div>
                            <p className="text-[10px] text-[var(--text-muted)]">One-time fee payable after the auction closes if you win.</p>
                        </div>
                    )}
                </aside>
            </div>

            <ImageLightbox
                images={damageImages}
                alt="Damage photo"
                startIndex={damageLightboxIndex}
                open={damageLightboxOpen && Boolean(currentAuctionDamage)}
                onClose={() => setDamageLightboxOpen(false)}
            />

            {auction.listing.bodyType !== 'CARAVAN' && showHpiModal && (
                <HpiReportModal listingId={auction.listing.id} onClose={() => setShowHpiModal(false)} />
            )}
        </div>
        </RequireAuth>
    )
}
