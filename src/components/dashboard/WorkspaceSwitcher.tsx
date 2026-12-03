"use client"

import { useAuth } from "@/context/AuthContext"
import { availableWorkspaces, chooseWorkspace, selectedWorkspace } from "@/lib/dashboardWorkspace"
import { usePathname } from "next/navigation"

export function WorkspaceSwitcher() {
    const { profile } = useAuth()
    const pathname = usePathname()
    if (!profile || profile.role === 'ADMIN') return null
    const choices = availableWorkspaces(profile)
    if (choices.length < 2) return null
    const current = /^\/dashboard\/(user|buyer|seller)(\/|$)/.test(pathname)
        ? 'personal' : selectedWorkspace(profile).id
    return (
        <label className="block min-w-0 text-xs font-semibold text-[var(--text-muted)]">
            Workspace
            <select aria-label="Choose Personal or Work workspace" value={current}
                onChange={event => chooseWorkspace(profile, event.target.value)}
                className="mt-1 block min-h-11 w-full max-w-full rounded-xl border border-[var(--border-default)] bg-[var(--bg-card)] px-3 py-2 text-sm font-semibold text-[var(--text-primary)]">
                {choices.map(choice => <option key={choice.id} value={choice.id}>{choice.label}</option>)}
            </select>
        </label>
    )
}
