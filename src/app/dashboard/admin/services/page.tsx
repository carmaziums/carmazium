"use client"

import { ContributionPlanner } from './ContributionPlanner'
import * as React from "react"
import { apiClient } from "@/lib/apiClient"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { Loader2, CheckCircle, XCircle, AlertCircle, CreditCard, Ban, Scale, FileSearch } from "lucide-react"
import { DashboardSidebar } from "@/components/dashboard/DashboardSidebar"
import { useAuth } from "@/context/AuthContext"
import { Button } from "@/components/ui/Button"
import {
    adminGetCapabilities, adminReviewCapability, adminGetJobs, adminGetDisputes, adminGetServiceLeads,
    formatPence, SERVICE_LABELS,
    type ContractorCapability, type ServiceJob, type CapabilityStatus, type ServiceLead, type ServiceType,
} from "@/lib/servicesApi"
import { JobListCard } from "@/components/services/JobBits"

type Tab = "queue" | "providers" | "jobs" | "leads" | "disputes"

function AdminServices() {
    const { user, profile } = useAuth()
    const params = useSearchParams()
    const [tab, setTab] = React.useState<Tab>((params.get("tab") as Tab) || "queue")
    const [caps, setCaps] = React.useState<ContractorCapability[] | null>(null)
    const [jobs, setJobs] = React.useState<ServiceJob[] | null>(null)
    const [disputes, setDisputes] = React.useState<ServiceJob[] | null>(null)
    const [leads, setLeads] = React.useState<ServiceLead[] | null>(null)
    const [query, setQuery] = React.useState("")
    const [serviceFilter, setServiceFilter] = React.useState<"ALL" | ServiceType>(() => {
        const requested = params.get("serviceType")
        return requested && ["DELIVERY", "INSPECTION", "FINANCE", "WARRANTY"].includes(requested) ? requested as ServiceType : "ALL"
    })
    const requestedService = params.get("serviceType")
    const requestedTab = params.get("tab")
    React.useEffect(() => {
        setServiceFilter(requestedService && ["DELIVERY", "INSPECTION", "FINANCE", "WARRANTY"].includes(requestedService) ? requestedService as ServiceType : "ALL")
        setTab(requestedTab && ["queue", "providers", "jobs", "leads", "disputes"].includes(requestedTab) ? requestedTab as Tab : "queue")
    }, [requestedService, requestedTab])
    const [jobPage, setJobPage] = React.useState(1)
    const [disputePage, setDisputePage] = React.useState(1)
    const [loading, setLoading] = React.useState(false)
    const loadVersion = React.useRef(0)
    const pageSize = 50
    const [partnerEmail, setPartnerEmail] = React.useState("")
    const [partnerName, setPartnerName] = React.useState("")
    const [busy, setBusy] = React.useState<string | null>(null)
    const [error, setError] = React.useState<string | null>(null)

    const load = React.useCallback(async () => {
        const version = ++loadVersion.current
        setLoading(true)
        setError(null)
        const q = query.trim() || undefined
        const capabilityService = serviceFilter === "ALL" ? undefined : serviceFilter
        const paidService = serviceFilter === "DELIVERY" || serviceFilter === "INSPECTION" ? serviceFilter : undefined
        const leadService = serviceFilter === "FINANCE" || serviceFilter === "WARRANTY" ? serviceFilter : undefined
        try {
            const paidOnlyMismatch = serviceFilter === "FINANCE" || serviceFilter === "WARRANTY"
            const leadOnlyMismatch = serviceFilter === "DELIVERY" || serviceFilter === "INSPECTION"
            const [nextCaps, nextJobs, nextDisputes, nextLeads] = await Promise.all([
                adminGetCapabilities({ serviceType: capabilityService, q }),
                paidOnlyMismatch ? Promise.resolve([] as ServiceJob[]) : adminGetJobs({ serviceType: paidService, q, page: jobPage, limit: pageSize }),
                paidOnlyMismatch ? Promise.resolve([] as ServiceJob[]) : adminGetDisputes({ serviceType: paidService, q, page: disputePage, limit: pageSize }),
                leadOnlyMismatch ? Promise.resolve([] as ServiceLead[]) : adminGetServiceLeads(leadService, undefined, q),
            ])
            if (version !== loadVersion.current) return
            setCaps(nextCaps)
            setJobs(nextJobs)
            setDisputes(nextDisputes)
            setLeads(nextLeads)
        } catch (e: any) {
            if (version === loadVersion.current) setError(e?.message || "Could not load TradeXchange operations.")
        } finally {
            if (version === loadVersion.current) setLoading(false)
        }
    }, [query, serviceFilter, jobPage, disputePage])
    React.useEffect(() => {
        if (!user) return
        const timer = window.setTimeout(() => { void load() }, 250)
        return () => { window.clearTimeout(timer); loadVersion.current++ }
    }, [user, load])

    const review = async (id: string, status: CapabilityStatus) => {
        const reviewNote = status === "APPROVED" ? undefined : (prompt("Note to the provider:") ?? undefined)
        if (status !== "APPROVED" && reviewNote === undefined) return
        setBusy(id); setError(null)
        try { await adminReviewCapability(id, { status, reviewNote }); load() }
        catch (e: any) { setError(e?.message) } finally { setBusy(null) }
    }

    const userName = profile?.firstName ? `${profile.firstName} ${profile.lastName || ""}`.trim() : user?.email || "Admin"
    const pending = caps?.filter(c => c.status === "PENDING") ?? []
    const others = caps?.filter(c => c.status !== "PENDING") ?? []
    const activeDisputes = disputes ?? []
    const TABS: [Tab, string][] = [
        ["queue", `Applications${pending.length ? ` (${pending.length})` : ""}`],
        ["providers", "Providers"], ["jobs", "Jobs"],
        ["leads", `Finance / Warranty${leads ? ` (${leads.length})` : ""}`],
        ["disputes", "Disputes"],
    ]

    return <div className="min-h-screen pt-20 pb-12"><div className="container mx-auto px-5 flex flex-col lg:flex-row gap-8">
        <DashboardSidebar role="admin" userName={userName} userType="Super Admin" />
        <div className="flex-1 space-y-6">
            <div><h1 className="text-3xl font-bold font-heading mb-1">Trade Exchange services</h1><p className="text-sm text-[var(--text-muted)]">Provider approvals, paid jobs, Finance/Warranty enquiries and disputes.</p></div>
            <ContributionPlanner />
            <div className="flex items-center gap-1 bg-[var(--bg-input)] border border-[var(--border-default)] rounded-xl p-1 w-fit flex-wrap">{TABS.map(([k,label]) => <button key={k} type="button" onClick={() => setTab(k)} className={`px-4 py-2 rounded-lg text-xs font-bold uppercase tracking-widest transition-colors ${tab===k?"bg-primary text-white":"text-[var(--text-muted)] hover:text-[var(--text-primary)]"}`}>{label}</button>)}</div>
            <div className="grid md:grid-cols-[minmax(0,1fr)_220px] gap-3">
                <input value={query} aria-label="Search TradeXchange" onChange={e => { setQuery(e.target.value); setJobPage(1); setDisputePage(1) }} placeholder="Search jobs, providers, customers, emails or vehicles…" className="w-full rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] px-4 py-3 text-sm outline-none focus:border-primary" />
                <select value={serviceFilter} aria-label="Service type" onChange={e => { setServiceFilter(e.target.value as "ALL" | ServiceType); setJobPage(1); setDisputePage(1) }} className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] px-4 py-3 text-sm outline-none focus:border-primary">
                    <option value="ALL">All services</option>
                    <option value="DELIVERY">Delivery & Recovery</option>
                    <option value="INSPECTION">Vehicle Inspections</option>
                    <option value="FINANCE">Vehicle Finance</option>
                    <option value="WARRANTY">Warranty</option>
                </select>
            </div>
            {serviceFilter === "WARRANTY" && <form className="rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] p-5 space-y-3 mb-6" onSubmit={async event => {
                event.preventDefault(); setBusy("add-warranty-partner"); setError(null)
                try {
                    await apiClient("/admin/services/warranty-partners", { method: "POST", body: JSON.stringify({ email: partnerEmail, businessName: partnerName }) })
                    setPartnerEmail(""); setPartnerName(""); setTab("providers"); await load()
                } catch (error: any) { setError(error.message || "Could not appoint warranty partner.") }
                finally { setBusy(null) }
            }}>
                <h2 className="font-bold text-lg">Add warranty partner</h2>
                <p className="text-sm text-[var(--text-muted)]">Appoint a partner using its existing account email. Admin reviews the agreement and verification documents before approval. Adding a partner does not activate warranty sales.</p>
                <label className="block text-sm">Partner account email<input className="block w-full mt-1 p-3 rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)]" type="email" required maxLength={254} value={partnerEmail} onChange={e => setPartnerEmail(e.target.value)} /></label>
                <label className="block text-sm">Business name<input className="block w-full mt-1 p-3 rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)]" required minLength={2} maxLength={160} value={partnerName} onChange={e => setPartnerName(e.target.value)} /></label>
                <button className="rounded-xl bg-primary text-white px-4 py-2 font-bold disabled:opacity-50" disabled={Boolean(busy)}>{busy === "add-warranty-partner" ? "Adding…" : "Add for admin review"}</button>
            </form>}
            {error && <div className="p-4 rounded-xl border border-red-500/40 bg-red-500/10 text-red-600 dark:text-red-300 text-sm flex items-start gap-3"><AlertCircle size={18} className="shrink-0 mt-0.5" /> {error}</div>}
            {(!caps || !jobs || !disputes || !leads) && !error && <div className="flex justify-center py-16"><Loader2 className="animate-spin text-primary" /></div>}

            {caps && (tab === "queue" || tab === "providers") && <div className="space-y-3">
                {(tab === "queue" ? pending : others).length === 0 && <p className="text-sm text-[var(--text-muted)] py-10 text-center">{tab === "queue" ? "No applications waiting." : "No reviewed providers yet."}</p>}
                {(tab === "queue" ? pending : others).map(c => {
                    const u = c.contractor?.user
                    const connectOk = !!u?.stripeConnectAccountId && !!u?.stripeConnectOnboardingComplete
                    const paidJobService = c.serviceType === "DELIVERY" || c.serviceType === "INSPECTION"
                    const approvalReady = !paidJobService || connectOk
                    return <div key={c.id} className="rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] p-5"><div className="flex flex-col md:flex-row md:items-center gap-4">
                        <div className="flex-1 min-w-0"><div className="flex items-center gap-2 flex-wrap mb-1"><h3 className="font-heading font-bold">{c.contractor?.businessName || `${u?.firstName ?? ""} ${u?.lastName ?? ""}`.trim() || "Unnamed"}</h3><span className="rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider border bg-primary/10 border-primary/25 text-primary">{SERVICE_LABELS[c.serviceType]}</span><StatusPill status={c.status}/></div><p className="text-xs text-[var(--text-muted)]">{u?.email}{c.contractor?.phone ? ` · ${c.contractor.phone}` : ""}{c.contractor?.serviceArea ? ` · ${c.contractor.serviceArea}` : ""}</p>
                        {paidJobService ? <p className={`text-xs mt-2 inline-flex items-center gap-1.5 font-bold ${connectOk ? "text-emerald-800 dark:text-emerald-400" : "text-amber-800 dark:text-amber-400"}`}><CreditCard size={13}/>{connectOk ? "Stripe Connect complete" : "Stripe Connect required before approval"}</p> : <p className="text-xs mt-2 text-emerald-800 dark:text-emerald-400 font-bold">Lead service — no Stripe payout required</p>}
                        {c.reviewNote && <p className="text-xs text-[var(--text-muted)] mt-2">Note: {c.reviewNote}</p>}
                        <Link href={`/dashboard/admin/services/providers/${c.id}`} className="inline-flex items-center gap-1.5 text-xs font-bold text-primary hover:underline mt-3"><FileSearch size={13}/> Review details & documents</Link></div>
                        <div className="flex gap-2 shrink-0">{c.status !== "APPROVED" && <Button size="sm" disabled={busy===c.id || !approvalReady} title={!approvalReady ? "Provider must complete Stripe Connect first" : undefined} onClick={() => review(c.id,"APPROVED")}>{busy===c.id?<Loader2 className="animate-spin" size={14}/>:<><CheckCircle size={14} className="mr-1"/>Approve</>}</Button>}{c.status === "PENDING" && <Button size="sm" variant="outline" disabled={busy===c.id} onClick={() => review(c.id,"REJECTED")}><XCircle size={14} className="mr-1"/>Reject</Button>}{c.status === "APPROVED" && <Button size="sm" variant="outline" disabled={busy===c.id} onClick={() => review(c.id,"SUSPENDED")}><Ban size={14} className="mr-1"/>Suspend</Button>}</div>
                    </div></div>
                })}
            </div>}

            {jobs && tab === "jobs" && <div className="space-y-3">{jobs.length===0 && <p className="text-sm text-[var(--text-muted)] py-10 text-center">No jobs yet.</p>}{jobs.map(j => <JobListCard key={j.id} job={j} href={`/dashboard/admin/services/jobs/${j.id}`} trailing={<span className="text-xs text-[var(--text-muted)]">{j.customer?.firstName} {j.customer?.lastName}{j.contractor ? ` → ${j.contractor.businessName || j.contractor.user.firstName}` : ""}{j.agreedAmountPence != null ? ` · ${formatPence(j.agreedAmountPence)}` : ""}</span>} />)}</div>}

            {(tab === "jobs" || tab === "disputes") && <div className="flex items-center justify-between gap-3 text-sm" aria-label="Job pagination">
                <Button variant="outline" disabled={loading || (tab === "jobs" ? jobPage : disputePage) === 1} onClick={() => tab === "jobs" ? setJobPage(p => p - 1) : setDisputePage(p => p - 1)}>Previous page</Button>
                <span role="status">{loading ? "Loading…" : `Page ${tab === "jobs" ? jobPage : disputePage} · ${(tab === "jobs" ? jobs : disputes)?.length ?? 0} jobs`}</span>
                <Button variant="outline" disabled={loading || ((tab === "jobs" ? jobs : disputes)?.length ?? 0) < pageSize} onClick={() => tab === "jobs" ? setJobPage(p => p + 1) : setDisputePage(p => p + 1)}>Next page</Button>
            </div>}

            {leads && tab === "leads" && <div className="space-y-3">{leads.length===0 && <p className="text-sm text-[var(--text-muted)] py-10 text-center">No Finance or Warranty enquiries yet.</p>}{leads.map(l => <div key={l.id} className="rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] p-5"><div className="flex items-start justify-between gap-4"><div><div className="flex gap-2 items-center flex-wrap"><h3 className="font-heading font-bold">{[l.vehicleRegistration,l.vehicleMake,l.vehicleModel].filter(Boolean).join(" · ") || "Vehicle enquiry"}</h3><span className="text-[10px] font-black uppercase tracking-widest text-primary">{SERVICE_LABELS[l.serviceType]}</span></div><p className="text-xs text-[var(--text-muted)] mt-2">Customer: {l.fullName} · {l.email}{l.phone ? ` · ${l.phone}` : ""}</p><p className="text-xs text-[var(--text-muted)] mt-1">Matched providers: {l.recipientCount ?? 0} · Responses: {l.responseCount ?? 0} · Created {new Date(l.createdAt).toLocaleDateString("en-GB")}</p>{l.status === "OPEN" && !l.recipientCount && <p className="text-sm text-amber-600 mt-2">Historical enquiry: the admin team should contact this customer directly. Provider inbox matching has been retired.</p>}<Link href={`/dashboard/admin/services/leads/${l.id}`} className="inline-flex items-center gap-1.5 text-xs font-bold text-primary hover:underline mt-3"><FileSearch size={13}/> Open enquiry & provider responses</Link></div><span className="text-[10px] font-black uppercase tracking-widest border border-[var(--border-default)] rounded-full px-2.5 py-1">{l.status}</span></div></div>)}</div>}

            {user && tab === "disputes" && <PendingRefundCases key={user.id} />}
            {disputes && tab === "disputes" && <div className="space-y-3">{activeDisputes.length===0 && <p className="text-sm text-[var(--text-muted)] py-10 text-center">No open disputes on this page.</p>}{activeDisputes.map(j => <div key={j.id} className="rounded-2xl border border-red-500/30 bg-[var(--bg-card)] p-5"><div className="flex items-start justify-between gap-4"><div><h3 className="font-heading font-bold">{j.title}</h3><p className="text-xs text-[var(--text-muted)]">Original payment {j.payment ? formatPence(j.payment.grossPence) : "—"} · original provider share {j.payment ? formatPence(j.payment.contractorPence) : "—"}</p>{j.cancelReason && <p className="text-sm mt-2">{j.cancelReason}</p>}<p className="text-xs text-[var(--text-muted)] mt-2">Settlement is available only inside the full dispute case so evidence and the audit trail remain in one operational workflow.</p><Link href={`/dashboard/admin/services/jobs/${j.id}`} className="inline-flex items-center gap-1.5 text-xs font-bold text-primary hover:underline mt-3"><FileSearch size={13}/> Open dispute case</Link></div><Scale size={20} className="text-red-800 dark:text-red-400 shrink-0"/></div></div>)}</div>}
        </div>
    </div></div>
}

function StatusPill({ status }: { status: CapabilityStatus }) {
    const cls = status === "APPROVED" ? "text-emerald-800 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/25" : status === "PENDING" ? "text-amber-800 dark:text-amber-400 bg-amber-500/10 border-amber-500/25" : "text-red-800 dark:text-red-400 bg-red-500/10 border-red-500/25"
    return <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider border ${cls}`}>{status.toLowerCase()}</span>
}

export default function AdminServicesPage() {
    return <React.Suspense fallback={<div className="flex justify-center py-32"><Loader2 className="animate-spin text-primary" /></div>}><AdminServices /></React.Suspense>
}

type PendingRefund = {
    id: string
    jobId: string
    title: string
    createdAt: string
    writeDeadline: string | null
    attemptCount: number
    note: string | null
    error: string | null
}

function PendingRefundCases() {
    const [pages, setPages] = React.useState<string[]>([""])
    const [revision, refresh] = React.useReducer((n: number) => n + 1, 0)
    const after = pages[pages.length - 1]
    const [result, setResult] = React.useState<{ items: PendingRefund[]; next: string | null } | null>(null)
    const [failed, setFailed] = React.useState(false)
    const [now, setNow] = React.useState(Date.now)
    React.useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 30000)
        return () => clearInterval(timer)
    }, [])
    React.useEffect(() => {
        let current = true
        setFailed(false)
        setResult(null)
        const path = "/admin/services/operations/pending-refunds" + (after ? "?after=" + encodeURIComponent(after) : "")
        void apiClient<{ data: { items: PendingRefund[]; next: string | null } }>(path, { cache: "no-store" })
            .then(({data}) => {
                if (!Array.isArray(data?.items)) throw Error()
                if (current) setResult(data)
            })
            .catch(() => { if (current) setFailed(true) })
        return () => { current = false }
    }, [after, revision])
    if (result && !after && !result.items.length) return null
    return <section className="mb-6 space-y-3 rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] p-5" aria-label="Unfinished sandbox refunds">
        <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-bold">Unfinished sandbox refunds</h2>
            <button type="button" className="min-h-11 rounded-lg border px-3" onClick={() => { setPages([""]); refresh() }}>Refresh refunds</button>
        </div>
        {failed ? <p role="alert">Refund records could not be loaded. Refresh before resolving a case.</p> :
            !result ? <p role="status">Loading refunds…</p> : <>
                <p className="text-sm">All service types, oldest first. The job filters do not change this list. Open a case to check existing Stripe records before resuming any payment.</p>
                {!result.items.length && <p role="status">No more unfinished refunds on this page.</p>}
                {result.items.map(row => {
                    const deadline = Date.parse(row.writeDeadline ?? "")
                    return <article key={row.id} className="space-y-2 border-t border-[var(--border-default)] pt-4 text-sm">
                        <h3 className="text-base font-bold">{row.title}</h3>
                        <p>Opened {new Date(row.createdAt).toLocaleString("en-GB")} · Attempts {row.attemptCount}</p>
                        <p>{row.note}</p>
                        {row.error && <p>{row.error}</p>}
                        <p className="font-semibold">{deadline > now
                            ? "Stripe request deadline " + new Date(deadline).toLocaleString("en-GB")
                            : "Reconciliation only. New payment requests are disabled or the deadline has passed."}</p>
                        <Link className="inline-flex min-h-11 items-center font-bold text-primary underline" href={"/dashboard/admin/services/jobs/" + encodeURIComponent(row.jobId)}>Open refund case</Link>
                    </article>
                })}
                <nav className="flex flex-wrap gap-3" aria-label="Refund pages">
                    {after && <button className="min-h-11 rounded-lg border px-3" onClick={() => setPages(p => p.slice(0,-1))}>Previous refunds</button>}
                    {result.next && <button className="min-h-11 rounded-lg border px-3" onClick={() => setPages(p => [...p,result.next!])}>Next refunds</button>}
                </nav>
            </>}
    </section>
}
