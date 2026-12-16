"use client"

import * as React from "react"
import { CustomerPurchasePermissions } from "./CustomerPurchasePermissions"
import { Loader2, RefreshCw, Save, ShieldCheck, Truck, Wrench } from "lucide-react"
import { Button } from "@/components/ui/Button"
import { validatedTradeApplication, validatedTradePermission, validatedTradeTeam } from "@/lib/tradeTeamResponses"
import { apiClient } from "@/lib/apiClient"

type TeamPerson = {
    id: string
    email?: string
    user?: { email?: string; firstName?: string; lastName?: string }
}

type Permission = {
    id: string
    email: string
    deliveryEnabled: boolean
    inspectionEnabled: boolean
    canView: boolean
    canChat: boolean
    canQuote: boolean
    canManage: boolean
    canComplete: boolean
}

type Capability = {
    id: string
    serviceType: "DELIVERY" | "INSPECTION"
    status: "PENDING" | "APPROVED" | "REJECTED" | "SUSPENDED"
    reviewNote?: string | null
}

type TeamStatus = {
    dealerProfileId: string
    companyName: string
    stripeConnect: { connected: boolean; complete: boolean }
    capabilities: Capability[]
    permissions: Permission[]
    payoutPolicy: string
}

type Draft = Omit<Permission, "id">

const blankDraft = (email: string): Draft => ({
    email: email.trim().toLowerCase(),
    deliveryEnabled: false,
    inspectionEnabled: false,
    canView: false,
    canChat: false,
    canQuote: false,
    canManage: false,
    canComplete: false,
})

function statusClass(status?: string) {
    if (status === "APPROVED") return "text-emerald-800 dark:text-emerald-300 border-emerald-500/30 bg-emerald-500/10"
    if (status === "PENDING") return "text-amber-800 dark:text-amber-300 border-amber-500/30 bg-amber-500/10"
    if (status === "SUSPENDED" || status === "REJECTED") return "text-red-800 dark:text-red-300 border-red-500/30 bg-red-500/10"
    return "text-[var(--text-muted)] border-[var(--border-default)] bg-[var(--bg-input)]"
}

export function TradeExchangeTeamAccess({
    staff,
    pendingInvites,
}: {
    staff: TeamPerson[]
    pendingInvites: TeamPerson[]
}) {
    const scope = React.useRef({ active: true, read: 0, busy: false, ready: false })
    const [team, setTeam] = React.useState<TeamStatus | null>(null)
    const [drafts, setDrafts] = React.useState<Record<string, Draft>>({})
    const [loading, setLoading] = React.useState(true)
    const [saving, setSaving] = React.useState<string | null>(null)
    const [applying, setApplying] = React.useState<string | null>(null)
    const [error, setError] = React.useState("")
    const [message, setMessage] = React.useState("")

    const people = React.useMemo(() => {
        const active = staff
            .map((member) => ({
                id: member.id,
                email: member.user?.email?.trim().toLowerCase() || "",
                name: [member.user?.firstName, member.user?.lastName].filter(Boolean).join(" ") || member.user?.email || "Team member",
                pending: false,
            }))
            .filter((person) => person.email)
        const pending = pendingInvites
            .map((invite) => ({
                id: invite.id,
                email: invite.email?.trim().toLowerCase() || "",
                name: invite.email || "Pending invite",
                pending: true,
            }))
            .filter((person) => person.email)
        return [...active, ...pending]
    }, [staff, pendingInvites])

    const load = React.useCallback(async (afterWrite = false) => {
        const current = scope.current
        if (!current.active || (current.busy && !afterWrite)) return
        const read = ++current.read
        current.ready = false
        setLoading(true)
        setError("")
        try {
            const res = await apiClient<{ data: TeamStatus }>("/services/team")
            if (!current.active || read !== current.read) return
            const next = validatedTradeTeam(res?.data)
            setTeam(next)
            const byEmail = new Map((next?.permissions ?? []).map((permission) => [permission.email.toLowerCase(), permission]))
            const nextDrafts: Record<string, Draft> = {}
            for (const person of people) {
                const current = byEmail.get(person.email)
                nextDrafts[person.email] = current
                    ? {
                        email: person.email,
                        deliveryEnabled: current.deliveryEnabled,
                        inspectionEnabled: current.inspectionEnabled,
                        canView: current.canView,
                        canChat: current.canChat,
                        canQuote: current.canQuote,
                        canManage: current.canManage,
                        canComplete: current.canComplete,
                    }
                    : blankDraft(person.email)
            }
            setDrafts(nextDrafts)
            current.ready = true
        } catch (err: any) {
            if (!current.active || read !== current.read) return
            setTeam(null); setDrafts({})
            setError(err?.message || "Unable to load TradeXchange team permissions.")
        } finally {
            if (current.active && read === current.read) setLoading(false)
        }
    }, [people])

    React.useEffect(() => {
        const current = { active: true, read: 0, busy: false, ready: false }
        scope.current = current
        setSaving(null); setApplying(null)
        void load()
        return () => { current.active = false; current.read++ }
    }, [load])

    function update(email: string, field: keyof Omit<Draft, "email">, value: boolean) {
        if (!scope.current.active || scope.current.busy || !scope.current.ready) return
        setDrafts((current) => {
            const base = current[email] ?? blankDraft(email)
            const next = { ...base, [field]: value }
            if (!next.deliveryEnabled && !next.inspectionEnabled) {
                next.canView = false
                next.canChat = false
                next.canQuote = false
                next.canManage = false
                next.canComplete = false
            }
            if (field === "canView" && !value) {
                next.canChat = false
                next.canQuote = false
                next.canManage = false
                next.canComplete = false
            }
            if (["canChat", "canQuote", "canManage", "canComplete"].includes(field) && value) {
                next.canView = true
            }
            return { ...current, [email]: next }
        })
    }

    async function save(email: string) {
        const current = scope.current, draft = drafts[email]
        if (!current.active || current.busy || !current.ready || !draft || !team) return
        current.busy = true; current.read++
        setSaving(email); setError(""); setMessage("")
        try {
            const response = await apiClient<{ data: Permission & { dealerProfileId: string } }>("/services/team/permissions", {
                method: "PUT", body: JSON.stringify(draft),
            })
            if (!current.active) return
            validatedTradePermission(response?.data, draft, team.dealerProfileId)
            setMessage(`TradeXchange permissions saved for ${email}.`)
            await load(true)
        } catch (err: any) {
            if (current.active) { current.ready = false; setTeam(null); setMessage(""); setError(err?.message || "Unable to save TradeXchange permissions. Refresh to verify the saved state.") }
        } finally {
            current.busy = false
            if (current.active) setSaving(null)
        }
    }

    async function apply(serviceType: "DELIVERY" | "INSPECTION") {
        const current = scope.current
        if (!current.active || current.busy || !current.ready || !team) return
        current.busy = true; current.read++
        setApplying(serviceType); setError(""); setMessage("")
        try {
            const response = await apiClient<{ data: Capability }>(`/services/team/capabilities/${serviceType}`, { method: "POST" })
            if (!current.active) return
            const capability = validatedTradeApplication(response?.data, serviceType)
            setMessage(capability.status === "APPROVED" ? "This service is already approved." : `${serviceType === "DELIVERY" ? "Delivery & Recovery" : "Vehicle Inspection"} application submitted for admin approval.`)
            await load(true)
        } catch (err: any) {
            if (current.active) { current.ready = false; setTeam(null); setMessage(""); setError(err?.message || "Unable to submit the business service application. Refresh to verify its state.") }
        } finally {
            current.busy = false
            if (current.active) setApplying(null)
        }
    }

    const locked = loading || saving !== null || applying !== null || !team

    const capabilityFor = (serviceType: "DELIVERY" | "INSPECTION") =>
        team?.capabilities.find((capability) => capability.serviceType === serviceType)

    if (loading && !team) {
        return (
            <div className="dealer-glass-card bg-[var(--bg-card)] border-[var(--border-default)] p-6 flex items-center justify-center min-h-32">
                <Loader2 className="h-6 w-6 animate-spin text-primary" />
            </div>
        )
    }

    if (!team) return (
        <section className="dealer-glass-card bg-[var(--bg-card)] border-[var(--border-default)] p-6 space-y-4">
            <h2 className="font-black text-lg">TradeXchange Team Access</h2>
            <div role="alert" className="text-sm text-red-800 dark:text-red-300">{error || "Service setup is unavailable. Refresh to verify its current state."}</div>
            <Button onClick={() => void load()} disabled={saving !== null || applying !== null} className="min-h-12 h-auto disabled:opacity-100">Refresh</Button>
        </section>
    )

    return (
        <section className="dealer-glass-card bg-[var(--bg-card)] border-[var(--border-default)] p-6 md:p-8 space-y-6">
            <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4">
                <div>
                    <div className="flex items-center gap-2 mb-2">
                        <ShieldCheck className="h-5 w-5 text-primary" />
                        <h2 className="font-black text-lg tracking-tight">TradeXchange Team Access</h2>
                    </div>
                    <p className="text-sm text-[var(--text-muted)] max-w-3xl">
                        Give selected staff precise Delivery & Recovery or Vehicle Inspection rights on behalf of {team?.companyName || "your business"}. Viewing jobs, customer chat, management and completion are controlled separately. Staff can never become the payout recipient.
                    </p>
                </div>
                <Button variant="ghost" size="sm" onClick={() => void load()} disabled={loading || saving !== null || applying !== null} className="gap-2 self-start disabled:opacity-100">
                    <RefreshCw size={14} className={loading ? "animate-spin" : ""} /> Refresh
                </Button>
            </div>

            <div className="rounded-2xl border border-primary/20 bg-primary/5 p-4">
                <p className="text-sm font-bold">Payment rule</p>
                <p className="text-xs md:text-sm text-[var(--text-muted)] mt-1">
                    {team?.payoutPolicy || "Customers pay CarMazium. CarMazium deducts 9%; the remaining 91% is paid only to the business Stripe Connect account."}
                </p>
                <p className="text-xs mt-2 font-bold">
                    Business Stripe Connect: {team?.stripeConnect.complete ? "Ready for payouts" : team?.stripeConnect.connected ? "Onboarding incomplete" : "Not connected"}
                </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {(["DELIVERY", "INSPECTION"] as const).map((serviceType) => {
                    const capability = capabilityFor(serviceType)
                    const approved = capability?.status === "APPROVED"
                    return (
                        <div key={serviceType} className="rounded-2xl border border-[var(--border-default)] bg-[var(--bg-input)] p-5">
                            <div className="flex flex-wrap items-start justify-between gap-3">
                                <div className="flex gap-3">
                                    <div className="p-2 rounded-xl bg-[var(--bg-card)] border border-[var(--border-default)]">
                                        {serviceType === "DELIVERY" ? <Truck size={18} /> : <Wrench size={18} />}
                                    </div>
                                    <div>
                                        <p className="font-black text-sm">{serviceType === "DELIVERY" ? "Delivery & Recovery" : "Vehicle Inspection"}</p>
                                        <p className="text-xs text-[var(--text-muted)] mt-1">Business-level approval required before staff can see these jobs.</p>
                                    </div>
                                </div>
                                <span className={`px-2 py-1 rounded-lg border text-xs font-black uppercase tracking-wider ${statusClass(capability?.status)}`}>
                                    {capability?.status || "Not applied"}
                                </span>
                            </div>
                            {!approved && capability?.status !== "PENDING" && capability?.status !== "SUSPENDED" && (
                                <Button
                                    onClick={() => apply(serviceType)}
                                    disabled={locked}
                                    className="mt-4 min-h-12 h-auto text-sm bg-[#b91c1c] border-[#b91c1c] hover:bg-[#991b1b] disabled:opacity-100"
                                >
                                    {applying === serviceType && <Loader2 size={14} className="mr-2 animate-spin" />}
                                    Apply for approval
                                </Button>
                            )}
                            {capability?.reviewNote && <p className="text-xs text-[var(--text-muted)] mt-3">Admin note: {capability.reviewNote}</p>}
                        </div>
                    )
                })}
            </div>

            {error && <div role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-800 dark:text-red-300">{error}</div>}
            {message && <div role="status" className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-emerald-800 dark:text-emerald-300">{message}</div>}

            {people.length > 0 && <p className="text-sm text-[var(--text-muted)]">Choose a service to enable job access. Enable View jobs before granting chat, management or completion permissions. Legacy quotes applies only to older quote-based requests.</p>}

            {!people.length ? (
                <div className="rounded-2xl border border-dashed border-[var(--border-default)] p-6 text-center text-sm text-[var(--text-muted)]">
                    Invite a team member above first. TradeXchange permissions can then be assigned here.
                </div>
            ) : (
                <div className="space-y-4">
                    {people.map((person) => {
                        const draft = drafts[person.email] ?? blankDraft(person.email)
                        const hasService = !locked && (draft.deliveryEnabled || draft.inspectionEnabled)
                        return (
                            <div key={`${person.pending ? "pending" : "active"}-${person.id}`} className="rounded-2xl border border-[var(--border-default)] p-5">
                                <div className="flex flex-col xl:flex-row xl:items-center gap-5">
                                    <div className="xl:w-64 min-w-0">
                                        <div className="flex items-center gap-2">
                                            <p className="font-black text-sm truncate">{person.name}</p>
                                            {person.pending && <span className="text-xs uppercase tracking-wider font-black text-amber-800 dark:text-amber-300">Pending</span>}
                                        </div>
                                        <p className="text-xs text-[var(--text-muted)] truncate mt-1">{person.email}</p>
                                        {person.pending && <p className="text-xs text-[var(--text-muted)] mt-1">Permissions activate only after this invitation is accepted.</p>}
                                    </div>

                                    <div className="flex-1 grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-7 gap-2">
                                        <PermissionToggle label="Delivery" disabled={locked} checked={draft.deliveryEnabled} onChange={(value) => update(person.email, "deliveryEnabled", value)} />
                                        <PermissionToggle label="Inspection" disabled={locked} checked={draft.inspectionEnabled} onChange={(value) => update(person.email, "inspectionEnabled", value)} />
                                        <PermissionToggle label="View jobs" checked={draft.canView} disabled={!hasService} onChange={(value) => update(person.email, "canView", value)} />
                                        <PermissionToggle label="Job chat" checked={draft.canChat} disabled={!hasService || !draft.canView} onChange={(value) => update(person.email, "canChat", value)} />
                                        <PermissionToggle label="Legacy quotes" checked={draft.canQuote} disabled={!hasService || !draft.canView} onChange={(value) => update(person.email, "canQuote", value)} />
                                        <PermissionToggle label="Manage job" checked={draft.canManage} disabled={!hasService || !draft.canView} onChange={(value) => update(person.email, "canManage", value)} />
                                        <PermissionToggle label="Complete job" checked={draft.canComplete} disabled={!hasService || !draft.canView} onChange={(value) => update(person.email, "canComplete", value)} />
                                    </div>

                                    <Button onClick={() => save(person.email)} disabled={locked} className="min-h-12 h-auto gap-2 xl:w-28 bg-[#b91c1c] border-[#b91c1c] hover:bg-[#991b1b] disabled:opacity-100">
                                        {saving === person.email ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                                        Save
                                    </Button>
                                </div>
                            </div>
                        )
                    })}
                </div>
            )}
            <CustomerPurchasePermissions key={team.dealerProfileId} businessId={team.dealerProfileId} />
        </section>
    )
}

function PermissionToggle({
    label,
    checked,
    disabled = false,
    onChange,
}: {
    label: string
    checked: boolean
    disabled?: boolean
    onChange: (checked: boolean) => void
}) {
    return (
        <label className={`rounded-xl border min-h-12 p-3 flex items-center gap-2 text-sm font-bold cursor-pointer ${disabled ? "border-[var(--border-default)] bg-[var(--bg-input)] text-[var(--text-muted)] cursor-not-allowed" : "border-[var(--border-default)] hover:border-primary/30"}`}>
            <input
                type="checkbox"
                checked={checked}
                disabled={disabled}
                onChange={(event) => onChange(event.target.checked)}
                className="h-4 w-4 shrink-0 accent-red-700"
            />
            <span>{label}</span>
        </label>
    )
}
