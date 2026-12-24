/**
 * SellerBadge — compact account rating indicator for use on listing cards.
 *
 * Displays a star icon, overall account rating, and a colour-coded
 * trust tier label. Designed to sit inline inside CarCard without
 * disrupting the existing layout.
 *
 * Props
 * ─────
 *  score        — 0–5 float (reliabilityScore from SellerProfile)
 *  sellerUserId — User ID to link to /seller/[id]
 *  size         — "sm" (card use) | "md" (profile page use)
 *  showLabel    — whether to render the tier label text
 *  asLink       — set false when already nested inside a Link/anchor
 *                 pointing at the same seller profile (e.g. a seller info
 *                 card) — renders a plain span instead, since nesting an
 *                 <a> inside another <a> is invalid HTML and breaks
 *                 hydration. Defaults to true (standalone, independently
 *                 clickable — e.g. on CarCard, which isn't itself a link).
 */

import Link from "next/link"
import { Star } from "lucide-react"

// ─── Types ───────────────────────────────────────────────────────────────────

interface SellerBadgeProps {
    score: number
    sellerUserId: string
    size?: "sm" | "md" | "lg"
    showLabel?: boolean
    asLink?: boolean
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function getTier(score: number): { label: string; color: string; bg: string } {
    if (score >= 4.5) return { label: "Top Seller", color: "text-emerald-400", bg: "bg-emerald-500/10 border-emerald-500/20" }
    if (score >= 3.5) return { label: "Trusted", color: "text-blue-400", bg: "bg-blue-500/10 border-blue-500/20" }
    if (score >= 2.5) return { label: "Good", color: "text-yellow-400", bg: "bg-yellow-500/10 border-yellow-500/20" }
    if (score > 0) return { label: "New", color: "text-slate-500 dark:text-[var(--text-muted)]", bg: "bg-slate-500/10 border-slate-500/20 dark:bg-[var(--bg-card)] dark:border-[var(--border-default)]" }
    return { label: "No reviews", color: "text-slate-400 dark:text-[var(--text-muted)]", bg: "bg-slate-500/10 border-slate-500/20 dark:bg-[var(--bg-card)] dark:border-[var(--border-default)]" }
}

// ─── Component ────────────────────────────────────────────────────────────────

export function SellerBadge({ score, sellerUserId, size = "sm", showLabel = false, asLink = true }: SellerBadgeProps) {
    const tier = getTier(score)
    const iconSize = size === "sm" ? 10 : size === "md" ? 13 : 16
    const textSize = size === "sm" ? "text-[10px]" : size === "md" ? "text-xs" : "text-sm px-3 py-1"
    const className = `inline-flex items-center gap-1 border rounded-md px-2 py-0.5 transition-opacity hover:opacity-80 ${tier.bg} ${textSize}`

    const content = (
        <>
            <Star size={iconSize} className={`fill-current ${tier.color}`} />
            <span className={`font-bold ${tier.color}`}>{score > 0 ? score.toFixed(1) : 'No reviews'}</span>
            {showLabel && score > 0 && (
                <span className={`font-medium ${tier.color} ml-0.5`}>{tier.label}</span>
            )}
        </>
    )

    if (!asLink) {
        return (
            <span className={className} title={`Overall account rating: ${score.toFixed(1)} / 5.0`}>
                {content}
            </span>
        )
    }

    return (
        <Link
            href={`/seller/${sellerUserId}`}
            onClick={(e) => e.stopPropagation()}
            className={className}
            title={`Overall account rating: ${score.toFixed(1)} / 5.0`}
        >
            {content}
        </Link>
    )
}
