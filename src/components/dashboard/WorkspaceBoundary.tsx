"use client"
import { useEffect } from "react"
import { usePathname } from "next/navigation"
import Link from "next/link"
import { useAuth } from "@/context/AuthContext"
import { chooseWorkspace, selectedWorkspace, availableWorkspaces, rememberWorkspace } from "@/lib/dashboardWorkspace"
import { WorkspaceSwitcher } from "./WorkspaceSwitcher"

export function WorkspaceBoundary({ children }: { children: React.ReactNode }) {
    const { profile } = useAuth()
    const path = usePathname()
    useEffect(() => {
        if (profile && /^\/dashboard\/(user|buyer|seller)(\/|$)/.test(path)) {
            try { rememberWorkspace(profile, 'personal') } catch { /* Route scope still remains personal. */ }
        }
    }, [profile, path])
    const workRoute = /^\/dashboard\/(dealer|service|partner)(\/|$)/.test(path)
    const workspace = profile ? selectedWorkspace(profile) : null
    const employeeWork = workspace?.id.startsWith('dealer:') && workspace.id !== 'dealer:' + profile?.dealerProfile?.id
    if (profile && employeeWork && /^\/dashboard\/partner(\/|$)/.test(path)) return (
        <section className="mx-auto min-h-[60vh] max-w-lg px-5 pb-12 pt-28 space-y-5">
            <h1 className="text-2xl font-bold">Business owner settings</h1>
            <p className="text-sm text-[var(--text-muted)]">Service setup, insurance and business payouts are managed by the owner of this workplace. Your personal account does not need separate dealer verification to work for them.</p>
            <WorkspaceSwitcher />
            <Link className="inline-flex min-h-11 items-center rounded-xl bg-primary px-5 font-semibold text-white" href="/dashboard/dealer">Back to Work dashboard</Link>
        </section>
    )
    if (!profile || profile.role === 'ADMIN' || !workRoute || selectedWorkspace(profile).id !== 'personal') return <>{children}</>
    return (
        <section className="mx-auto min-h-[60vh] max-w-lg px-5 pb-12 pt-28 space-y-5">
            <h1 className="text-2xl font-bold">Your Personal workspace</h1>
            <p className="text-sm text-[var(--text-muted)]">Buy, sell and manage your own cars without becoming a dealer. Choose Work to use an existing business or employee account.</p>
            <WorkspaceSwitcher />
            <button type="button" onClick={() => chooseWorkspace(profile, 'personal')}
                className="min-h-11 rounded-xl bg-primary px-5 font-semibold text-white">Open Personal</button>
            {availableWorkspaces(profile).length === 1 && <p className="text-sm"><Link className="underline" href="/profile?section=account">Optional business access</Link></p>}
        </section>
    )
}
