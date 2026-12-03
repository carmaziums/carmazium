"use client"

import { selectedWorkspace } from "@/lib/dashboardWorkspace"
import { useEffect } from "react"
import { useRouter } from "next/navigation"
import { useAuth } from "@/context/AuthContext"
import { Loader2 } from "lucide-react"

export default function DashboardPage() {
    const { user, profile, loading } = useAuth()
    const router = useRouter()

    useEffect(() => {
        if (loading) return

        if (!user) {
            router.replace('/auth/login')
            return
        }

        // The database still keeps the legacy DEALER / CONTRACTOR values for
        // compatibility with existing marketplace rules. Both are now surfaced
        // to the customer as one Partner Account, where business capabilities
        // are additive rather than mutually-exclusive account types.
        // Route by the backend profile only: user_metadata can be stale
        // or self-chosen and must never decide ADMIN access.
        if (!profile) return
        const role = String(profile.role || "BUYER").toUpperCase()

        if (role === 'ADMIN') {
            router.replace('/dashboard/admin')
        } else if (role === 'BUYER' || role === 'SELLER') {
            router.replace(selectedWorkspace(profile).href)
        } else if (role === 'DEALER') {
            // Verified motor-trade users land in the Dealer Command Centre.
            // Partner services remain one tap away from that dashboard.
            router.replace(selectedWorkspace(profile).href)
        } else if (role === 'CONTRACTOR') {
            router.replace(selectedWorkspace(profile).href)
        } else if (role === 'FINANCE_PARTNER') {
            router.push('/dashboard/finance')
        } else if (role === 'INSURANCE_PARTNER') {
            router.push('/dashboard/insurance')
        } else {
            router.push('/dashboard/user')
        }
    }, [user, profile, loading, router])

    return (
        <div className="min-h-screen flex flex-col items-center justify-center">
            <Loader2 className="h-12 w-12 animate-spin text-primary mb-4" />
            <p className="text-[var(--text-muted)] font-medium">Loading your dashboard...</p>
        </div>
    )
}
