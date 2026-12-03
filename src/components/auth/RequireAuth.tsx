"use client"

import * as React from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { Lock, LogIn, UserPlus, Loader2, ShieldOff, BadgeCheck, Clock } from "lucide-react"
import { WorkspaceSwitcher } from "@/components/dashboard/WorkspaceSwitcher"
import { isUnverifiedDealer, canAccessTradeStock } from "@/lib/tradeAccess"
import { useAuth } from "@/context/AuthContext"

interface Props {
    children: React.ReactNode
    returnTo?: string
    helpHref?: string
    helpLabel?: string
    /** Shown above the buttons — say what signing in unlocks, not just that it's required. */
    message?: string
    title?: string
    /**
     * Pre-selects a role on the signup form via ?role=. Trade Exchange passes
     * DEALER because that is who the room is for — bidding is verified-dealers
     * only, so landing a trade buyer on an empty role picker asks them to guess
     * at something we already know.
     *
     * It is a default, not a lock: the picker stays visible and changeable, so
     * a retail visitor who wandered in can still correct it.
     */
    signupRole?: string
    /**
     * When set, being signed in is not enough — the account's role must appear
     * in this list. A signed-in user whose role is not allowed gets the
     * unauthorized panel (not the signup prompt: they already have an account,
     * so inviting them to make another is nonsense).
     *
     * Roles come from `profile.role`, which is fetched from the backend, not
     * from anything the client sets — but this is still a UI gate. The API is
     * the real boundary and must enforce the same rule independently.
     */
    allowedRoles?: readonly string[]
    /** Copy for the wrong-role panel. Defaults to Trade Exchange wording. */
    unauthorizedTitle?: string
    unauthorizedMessage?: string
    /**
     * Where the wrong-role panel sends someone who wants trade access. Defaults
     * to the profile role switcher.
     *
     * Deliberately NOT a signup link: everyone who reaches this branch is
     * already signed in, so pointing them at signup asks them to create a
     * second account for a role their existing one can hold.
     */
    upgradeHref?: string
    /**
     * Require an APPROVED dealer KYC, not just the DEALER role.
     *
     * Set this on anything showing live trade prices. Role DEALER is self-serve
     * — a buyer can switch their own account over from the profile page — so
     * the role alone is not evidence of anything. A dealer mid-application gets
     * the "verification pending" panel, which points at KYC rather than telling
     * them to sign up again.
     */
    requireVerifiedDealer?: boolean
}

/**
 * Route-level authentication and role gate.
 *
 * WHY NOT MIDDLEWARE: the Supabase session is held in localStorage
 * (`sb-<ref>-auth-token`, see lib/supabase.ts), not a cookie. Next.js
 * middleware runs on the server and can only read cookies, so it would find no
 * session for ANYONE and bounce signed-in users too. The backend's `sid` cookie
 * is no help either — it belongs to the API origin, not this one. Protecting
 * routes server-side would mean migrating to @supabase/ssr cookie auth, which
 * touches every auth surface in the app; that is a deliberate decision, not
 * something to smuggle in behind a route guard.
 *
 * THE LOADING STATE IS NOT COSMETIC. `loading` stays true until AuthContext has
 * read localStorage, bridged the session and settled the profile. Rendering the
 * prompt during that window would flash "please sign in" at users who are in
 * fact signed in, on every hard refresh — and rendering `children` would flash
 * the protected content at guests, which is the whole thing being prevented.
 * The same applies to `allowedRoles`: the role lives on `profile`, which is not
 * populated until loading settles, so no branch may run until it has.
 *
 * Deliberately an in-place prompt rather than a redirect to /auth/login: the
 * visitor keeps the URL they asked for, sees what they'd be signing in FOR,
 * and lands back here afterwards via ?redirect=.
 */
export function RequireAuth({
    children,
    returnTo,
    helpHref = "/auctions/how-it-works",
    helpLabel = "See how auctions work",
    title = "Sign up to enter the Trade Exchange",
    message = "The Trade Exchange is open to registered dealers. Signing up takes a minute.",
    signupRole,
    allowedRoles,
    unauthorizedTitle = "Dealer bidding is optional",
    unauthorizedMessage = "Personal accounts can sell cars, buy retail vehicles and request delivery or inspections. Only bidding in trade auctions requires verified dealer access.",
    upgradeHref = "/profile?section=account",
    requireVerifiedDealer,
}: Props) {
    const { user, profile, loading } = useAuth()
    const pathname = usePathname()
    const safeReturn = returnTo && pathname && (returnTo === pathname || returnTo.startsWith(pathname + "?")) ? returnTo : pathname || "/auctions"
    const redirect = encodeURIComponent(safeReturn)

    if (loading) {
        return (
            <div className="min-h-[60vh] flex items-center justify-center">
                <Loader2 className="animate-spin text-primary" size={32} />
            </div>
        )
    }

    // A dealer whose KYC has not been approved. Checked BEFORE the role branch
    // below, which would otherwise wave them through — their role is DEALER,
    // it is the verification they are missing.
    //
    // Its own panel rather than the upgrade one: they already have the right
    // account and a half-finished application, so the useful thing to show is
    // the way back into it.
    if (user && requireVerifiedDealer && isUnverifiedDealer(profile)) {
        return (
            <div className="min-h-[70vh] flex items-center justify-center px-5 py-20">
                <div className="w-full max-w-md text-center">
                    <div className="w-16 h-16 mx-auto rounded-2xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center mb-6">
                        <Clock size={26} className="text-amber-500" />
                    </div>
                    <h1 className="text-2xl sm:text-3xl font-black font-heading tracking-tight mb-3">
                        Verification pending
                    </h1>
                    <p className="text-[var(--text-muted)] leading-relaxed mb-8">
                        Dealer bidding opens once the selected business is verified. Personal buying, selling and service requests remain available.
                    </p>
                    <div className="mb-5 text-left"><WorkspaceSwitcher /></div>
                    <div className="mb-4"><Link href="/dashboard/user" className="text-sm font-semibold underline">Open Personal</Link></div>
                    <div className="flex flex-col sm:flex-row gap-3 justify-center">
                        <Link
                            href="/dashboard/dealer"
                            className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-primary text-white text-sm font-black uppercase tracking-widest hover:bg-primary/90 transition-colors"
                        >
                            <BadgeCheck size={16} /> Finish verification
                        </Link>
                        <Link
                            href="/search"
                            className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl border border-[var(--border-default)] bg-[var(--bg-body)]/60 text-sm font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-primary/40 transition-colors"
                        >
                            Browse cars for sale
                        </Link>
                    </div>
                    <p className="text-xs text-[var(--text-muted)] mt-8">
                        Already submitted?{" "}
                        <Link href="/contact" className="text-primary font-semibold hover:underline">
                            Chase it up with us
                        </Link>
                    </p>
                </div>
            </div>
        )
    }

    if (user && allowedRoles && (
        (!allowedRoles.includes(profile?.role ?? "") && !(requireVerifiedDealer && canAccessTradeStock(profile)))
        || (requireVerifiedDealer && !canAccessTradeStock(profile))
    )) {
        return (
            <div className="min-h-[65vh] flex items-center justify-center px-5 py-16">
                <div className="w-full max-w-lg space-y-5">
                    <h1 className="text-2xl font-bold">{unauthorizedTitle}</h1>
                    <p className="text-sm leading-relaxed text-[var(--text-muted)]">{unauthorizedMessage}</p>
                    <WorkspaceSwitcher />
                    <div className="flex flex-wrap gap-3">
                        <Link href="/dashboard/user" className="inline-flex min-h-11 items-center rounded-xl bg-primary px-5 text-sm font-bold text-white">Open Personal</Link>
                        <Link href="/search" className="inline-flex min-h-11 items-center rounded-xl border border-[var(--border-default)] px-5 text-sm font-semibold">Browse cars for sale</Link>
                        <Link href="/services/jobs" className="inline-flex min-h-11 items-center rounded-xl border border-[var(--border-default)] px-5 text-sm font-semibold">My service requests</Link>
                    </div>
                    <Link href={upgradeHref} className="inline-block text-sm text-[var(--text-muted)] underline">Explore dealer access (optional)</Link>
                </div>
            </div>
        )
    }

    if (user) return <>{children}</>

    const signupHref = `/auth/signup?redirect=${redirect}${signupRole ? `&role=${encodeURIComponent(signupRole)}` : ""}`

    return (
        <div className="min-h-[70vh] flex items-center justify-center px-5 py-20">
            <div className="w-full max-w-md text-center">
                <div className="w-16 h-16 mx-auto rounded-2xl bg-primary/10 border border-primary/20 flex items-center justify-center mb-6 backdrop-blur-sm">
                    <Lock size={26} className="text-primary" />
                </div>

                <h1 className="text-2xl sm:text-3xl font-black font-heading tracking-tight mb-3">
                    {title}
                </h1>
                <p className="text-[var(--text-muted)] leading-relaxed mb-8">
                    {message}
                </p>

                <div className="flex flex-col sm:flex-row gap-3 justify-center">
                    <Link
                        href={signupHref}
                        className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-primary text-white text-sm font-black uppercase tracking-widest hover:bg-primary/90 transition-colors"
                    >
                        <UserPlus size={16} /> Sign up
                    </Link>
                    <Link
                        href={`/auth/login?redirect=${redirect}`}
                        className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl border border-[var(--border-default)] bg-[var(--bg-body)]/60 text-sm font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-primary/40 transition-colors"
                    >
                        <LogIn size={16} /> Sign in
                    </Link>
                </div>

                <p className="text-xs text-[var(--text-muted)] mt-8">
                    Need more information?{" "}
                    <Link href={helpHref} className="text-primary font-semibold hover:underline">
                        {helpLabel}
                    </Link>
                </p>
            </div>
        </div>
    )
}
