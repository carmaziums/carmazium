"use client"

import * as React from "react"
import { apiClient } from "@/lib/apiClient"
import { formatPence } from "@/lib/servicesApi"

const labels = {
    grossPence: "Original payment",
    refundedPence: "Customer refunds",
    lostPrincipalPence: "Unrecovered chargeback",
    remainingServicePence: "Service value after refunds and losses",
    originalCommissionPence: "Original commission (9%)",
    reversedCommissionPence: "Commission reversed to date",
    commissionPence: "Commission after reversals",
    commissionVatPence: "VAT on commission",
    processingFeePence: "Original processing fee",
    processingFeeReturnedPence: "Processing fee credited",
    retainedProcessingFeePence: "Processing fee retained",
    disputeFeePence: "Net dispute fees",
    supplierNetBeforeTransfersPence: "Supplier share after fees",
    transferredPence: "Already transferred",
    reversedPence: "Transfers reversed",
    differenceBeforeOtherRecoveriesPence: "Difference before other recoveries",
    recoveredPence: "Net external receipts",
    remainingPence: "Remaining supplier balance",
}
type Field = keyof typeof labels
type Receipt = { id: string; reference: string | null; amountPence: number; cancelsId: string | null; recordedAt: string; actorId: string }
type Figures = Record<Field, number> & { sandbox?: boolean; reviewId: string; receipts: Receipt[] }
const fields = Object.keys(labels) as Field[]

export function PaymentAllocation({ id }: { id: string }) {
    const [result, setResult] = React.useState<Figures | string | null>(null)
    const [busy, setBusy] = React.useState(false)
    const [history, setHistory] = React.useState<Receipt[] | null>(null)
    const [amount, setAmount] = React.useState("")
    const [reference, setReference] = React.useState("")
    const [notice, setNotice] = React.useState("")
    const endpoint = "/admin/services/operations/jobs/" + encodeURIComponent(id) + "/supplier-receipts"
    const [whole, fraction = ""] = amount.split(".")
    const pence = /^\d{1,8}(?:\.\d{1,2})?$/.test(amount) ? Number(whole) * 100 + Number(fraction.padEnd(2, "0")) : 0
    async function save(body: object, question: string) {
        if (busy || !confirm(question)) return
        setBusy(true)
        setNotice("")
        try {
            await apiClient(endpoint, { method: "POST", body: JSON.stringify(body) })
            setAmount("")
            setReference("")
            setNotice("Receipt history updated. No money moved.")
        } catch {
            setNotice("Could not confirm the entry. Check the history, reference and outstanding amount before retrying.")
        }
        await check()
    }
    async function check() {
        setHistory(null)
        setBusy(true)
        setResult(null)
        try {
            const { data } = await apiClient<{ data: Figures & { status: string; currency?: string; reason?: string } }>(
                "/admin/services/operations/jobs/" + encodeURIComponent(id) + "/payment-allocation", { cache: "no-store" })
            if (data.status === "NO_POLICY_PAYMENT") setResult("This payment has no new supplier fee agreement.")
            else if (data.status === "ALLOCATION_ONLY" && data.currency === "gbp" && fields.every(k => Number.isSafeInteger(data[k])) && Array.isArray(data.receipts) && data.reviewId) { setResult(data); setHistory(data.receipts); return }
            else if (data.reason === "MOVEMENT_PENDING") setResult("Stripe is still settling a refund or dispute. Check again when the balance transaction becomes available.")
            else if (data.reason === "WON_FEE_REVIEW") setResult("The dispute was won but Stripe retained a fee. Review who bears that cost before recording any recovery.")
            else if (data.reason === "DISPUTE_OPEN") setResult("The bank dispute is still open. No final loss has been assigned.")
            else if (data.reason === "REFUND_DISPUTE_OVERLAP") setResult("Check the refund and chargeback together to avoid recovering the same loss twice.")
            else setResult("The payment history needs reconciliation before a balance can be shown.")
        } catch { setResult("Could not verify the payment records. Check the fee evidence and try again.") }
        finally { setBusy(false) }
    }
    async function loadHistory() {
        setBusy(true)
        setNotice("")
        setHistory(null)
        setResult(null)
        try {
            const { data } = await apiClient<{ data: Receipt[] }>(endpoint, { cache: "no-store" })
            if (!Array.isArray(data)) throw Error()
            setHistory(data)
        } catch { setNotice("Receipt history unavailable. Try again.") }
        finally { setBusy(false) }
    }
    return <div className="mt-4 border-t border-[var(--border-default)] pt-4 text-sm">
        <button type="button" disabled={busy} onClick={check} className="min-h-11 rounded-lg border px-3 font-bold">
            {busy ? "Checking payment records…" : "Check supplier balance"}
        </button>
        <button type="button" disabled={busy} onClick={loadHistory} className="min-h-11 rounded-lg border px-3">View receipts only</button>
        <div aria-live="polite">
            {notice && <p className="mt-3">{notice}</p>}
            {typeof result === "string" ? <p className="mt-3">{result}</p> : result && <>
                <dl className="mt-3 space-y-2">{fields.map(k => <div key={k} className="flex flex-wrap justify-between gap-2">
                    <dt>{labels[k]}</dt><dd className="font-semibold tabular-nums">{formatPence(result[k])}</dd>
                </div>)}</dl>
                <p className="mt-3">A negative balance may be owed by the supplier. A positive balance may be due to the supplier. Verify all collections before acting. Commission figures are cumulative. This review does not issue an invoice or credit note.</p>
                {result.sandbox === true && <CommissionPreviews key={result.reviewId} id={id} reviewId={result.reviewId} />}
                {result.remainingPence < 0 && <fieldset disabled={busy} className="mt-4 grid gap-3">
                    <legend className="font-bold">Record money already received</legend>
                    <p>Only enter cleared external bank receipts for this booking. Stripe reversals are already counted. Use a unique bank reference without personal or bank account details.</p>
                    <label>Amount received (GBP)<input className="block w-full rounded border bg-transparent p-2" inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} /></label>
                    <label>Bank reference (6 to 64 letters, digits or hyphens)<input className="block w-full rounded border bg-transparent p-2" maxLength={64} value={reference} onChange={e => setReference(e.target.value)} /></label>
                    <button type="button" className="min-h-11 rounded border font-bold"
                        disabled={busy || !pence || pence > -result.remainingPence || !/^[a-z0-9][a-z0-9-]{5,63}$/i.test(reference.trim())}
                        onClick={() => save({ amountPence: pence, reference: reference.trim(), reviewId: result.reviewId },
                            "Confirm you received " + formatPence(pence) + " outside Stripe for this booking under " + reference.trim() + ". This records the receipt without collecting money.")}>Record cleared receipt</button>
                </fieldset>}
            </>}
            {history && <section className="mt-4">
                <h3 className="font-bold">External receipt history</h3>
                {!history.length && <p>No external receipts recorded.</p>}
                {history.map(row => <div key={row.id} className="mt-2 break-all border-t py-2">
                    <p>{row.reference ?? ("Correction of " + history.find(r => r.id === row.cancelsId)?.reference)} · {formatPence(row.amountPence)}</p>
                    <p>{new Date(row.recordedAt).toLocaleString("en-GB")} · Administrator {row.actorId}</p>
                    {!row.cancelsId && !history.some(r => r.cancelsId === row.id) &&
                        <button type="button" className="min-h-11 underline" disabled={busy}
                            onClick={() => save({ cancelsId: row.id }, "Cancel the record for " + row.reference + " only if entered in error. The original remains visible. This does not return money.")}>Correct mistaken receipt</button>}
                </div>)}
            </section>}
        </div>
    </div>
}

type Party = { name: string; companyNumber: string; address: string; contact?: string }
type Preview = {
    number: string; originalNumber: string | null; kind: "INVOICE" | "CREDIT" | "ADDITIONAL_CHARGE"
    recordedAt: string; amountPence: number; balancePence: number
    snapshot: {
        parties: { issuer: Party; customer: Party; service: string; confirmedAt: string; completedAt: string; jobId: string }
        description: string; excludedCosts: { retainedProcessingFeePence: number; disputeFeePence: number }
    }
}
const titles = { INVOICE: "Commission invoice", CREDIT: "Commission credit note", ADDITIONAL_CHARGE: "Additional commission" }
const date = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { timeZone: "Europe/London" })

function CommissionPreviews({ id, reviewId }: { id: string; reviewId: string }) {
    const [rows, setRows] = React.useState<Preview[]>([])
    const [busy, setBusy] = React.useState(false)
    const [message, setMessage] = React.useState("")
    async function load(prepare: boolean) {
        if (busy) return
        setBusy(true)
        setRows([])
        setMessage("")
        try {
            const { data } = await apiClient<{ data: Preview[] }>(
                "/admin/services/operations/jobs/" + encodeURIComponent(id) + "/commission-previews",
                prepare ? { method: "POST", body: JSON.stringify({ reviewId }) } : { cache: "no-store" })
            if (!Array.isArray(data)) throw Error()
            setRows(data)
            if (!data.length) setMessage("No saved test documents for this booking.")
        } catch {
            setMessage(prepare ? "Could not prepare previews. Refresh the balance and check confirmed completion and the verified company billing details." : "Could not load saved previews.")
        } finally { setBusy(false) }
    }
    return <section className="mt-4 rounded-lg border p-3">
        <h3 className="font-bold">Sandbox commission documents</h3>
        <p>Save a private test invoice and any new adjustment. No document is issued or sent. No money moves.</p>
        <div className="my-2 flex flex-wrap gap-2">
            <button type="button" className="min-h-11 rounded border px-3" disabled={busy} onClick={() => load(false)}>View saved previews</button>
            <button type="button" className="min-h-11 rounded border px-3 font-bold" disabled={busy} onClick={() => load(true)}>Prepare test documents</button>
        </div>
        {message && <p>{message}</p>}
        {rows.map(row => {
            const { parties, excludedCosts } = row.snapshot
            return <article key={row.number} className="mt-4 space-y-2 break-words border-t pt-3">
                <h4 className="font-bold">TEST ONLY · {titles[row.kind]} · Nothing payable</h4>
                <p>{row.number} · Prepared {date(row.recordedAt)}</p>
                {row.originalNumber && <p>Original test invoice {row.originalNumber}</p>}
                <p>From {parties.issuer.name} ({parties.issuer.companyNumber}), {parties.issuer.address}, {parties.issuer.contact}</p>
                <p>To {parties.customer.name} ({parties.customer.companyNumber}), {parties.customer.address}</p>
                <p>{parties.service} booking {parties.jobId} · Completed {date(parties.completedAt)} · Confirmed {date(parties.confirmedAt)}</p>
                <p>{row.snapshot.description} at 9%. CarMazium is not VAT registered under the recorded policy. No VAT added.</p>
                <p className="font-bold">Document total {formatPence(row.amountPence)}</p>
                <p>Commission after this document {formatPence(row.balancePence)}</p>
                <p>Excluded from this total · Retained processing {formatPence(excludedCosts.retainedProcessingFeePence)} · Dispute fees {formatPence(excludedCosts.disputeFeePence)}. These figures reflect the review when this preview was saved.</p>
            </article>
        })}
    </section>
}
