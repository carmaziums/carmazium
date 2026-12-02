"use client"

import { ArrowRight } from "lucide-react"
import Link from "next/link"
import { useAuth } from "@/context/AuthContext"
import { Button } from "@/components/ui/Button"

export function DealerCtaButton() {
    const { user, profile, loading } = useAuth()
    const establishedDealer = profile?.role === "DEALER" || profile?.role === "ADMIN"
    const href = user ? establishedDealer ? "/dashboard/dealer" : "/profile?section=account#upgrade-role" : "/auth/signup?role=dealer"
    if (loading) return <Button size="lg" disabled>Checking your account…</Button>

    return (
        <Button asChild size="lg">
            <Link href={href} className="whitespace-normal text-center">
                {user ? establishedDealer ? "Open Dealer Dashboard" : "Activate Dealer Access" : "Join as a Dealer"} <ArrowRight size={16} />
            </Link>
        </Button>
    )
}
