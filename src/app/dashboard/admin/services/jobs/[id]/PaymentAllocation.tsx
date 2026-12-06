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
type MoneyRow = { label: string; pence: number }
type ReceiptBalance = { reviewId: string; remainingPence: number; receipts: Receipt[] }
type ChargeReview = { bankOutcome?: "won" | "lost"; additionalRefund?: boolean; wholeFeeOnRefund?: boolean; refundCostReview?: "WHOLE_FEE" | "EARLIER_TERMS"; recovery?: ReceiptBalance; revisedTransferPence: number; heldPayment: boolean; executionReference: string | null; refundableServicePence: number; refundRows: MoneyRow[] | null; checkedAt: string; supplierRows: MoneyRow[]; platformRows: MoneyRow[] }
function validRows(value: unknown): value is MoneyRow[] {
    return Array.isArray(value) && value.length > 0 && value.every(row =>
        typeof row?.label === "string" && row.label.trim() && Number.isSafeInteger(row.pence))
}
function BalanceRows({ title, rows }: { title: string; rows: MoneyRow[] }) {
    return <section className="mt-4">
        <h4 className="font-bold">{title}</h4>
        <dl className="mt-2 space-y-2">{rows.map(({label,pence}) =>
            <div key={label} className="flex flex-wrap justify-between gap-2 last:border-t last:pt-2 last:font-bold">
                <dt>{label}</dt><dd className="tabular-nums">{pence < 0 ? "-" : ""}{formatPence(Math.abs(pence))}</dd>
            </div>)}</dl>
    </section>
}
type Field = keyof typeof labels
type Receipt = { id: string; reference: string | null; amountPence: number; cancelsId: string | null; recordedAt: string; actorId: string }
type Figures = Record<Field, number> & { sandbox?: boolean; reviewId: string; receipts: Receipt[] }
const fields = Object.keys(labels) as Field[]

export function PaymentAllocation({ id, pending, reload }: {
    id: string
    pending?: { reference: string; note: string; writeUntil?: string | null }
    reload?: () => Promise<void>
}) {
    const [refundAmount,setRefundAmount] = React.useState("")
    const [refundWhole,refundFraction = ""] = refundAmount.split(".")
    const refundPence = /^\d{1,8}(?:\.\d{1,2})?$/.test(refundAmount)
        ? Number(refundWhole)*100 + Number(refundFraction.padEnd(2,"0")) : 0
    const deadline = Date.parse(pending?.writeUntil ?? "")
    const [now, setNow] = React.useState(Date.now)
    React.useEffect(() => {
        if (!Number.isFinite(deadline)) return
        const timer = setTimeout(() => setNow(Date.now()), Math.max(0,deadline-Date.now())+20)
        return () => clearTimeout(timer)
    }, [deadline])
    const [review, setReview] = React.useState<ChargeReview | null>(null)
    const [result, setResult] = React.useState<Figures | string | null>(null)
    const [busy, setBusy] = React.useState(false)
    const [history, setHistory] = React.useState<Receipt[] | null>(null)
    const [amount, setAmount] = React.useState("")
    const [reference, setReference] = React.useState("")
    const [notice, setNotice] = React.useState("")
    const endpoint = "/admin/services/operations/jobs/" + encodeURIComponent(id) + "/supplier-receipts"
    const [whole, fraction = ""] = amount.split(".")
    const pence = /^\d{1,8}(?:\.\d{1,2})?$/.test(amount) ? Number(whole) * 100 + Number(fraction.padEnd(2, "0")) : 0
    async function execute(reference: string, description: string, approveTransferPence?: number, reconcileOnly = false) {
        if (busy) return
        if (reconcileOnly) {
            if (!confirm("Check existing Stripe records and close the case if all amounts match? This cannot send money.")) return
        } else if (!confirm(description + "\nConfirm this sandbox resolution. It can refund the customer and release or reverse the supplier payment shown above.")) return
        setBusy(true)
        setReview(null)
        setResult(null)
        setHistory(null)
        setNotice("")
        try {
            const {data}=await apiClient<{data:{status:string;customerRefundPence:number;releasedPence:number}}>(
                "/admin/services/operations/jobs/"+encodeURIComponent(id)+"/sandbox-customer-refund",
                {method:"POST",body:JSON.stringify({reference,approveTransferPence,confirm:reconcileOnly ? "RECONCILE_EXISTING" : "SANDBOX_REFUND"})})
            if (data.status !== "SUCCEEDED" || !Number.isSafeInteger(data.customerRefundPence)) throw Error()
            setNotice("Sandbox refund confirmed for "+formatPence(data.customerRefundPence)+"."+
                (data.releasedPence>0 ? " Verified "+formatPence(data.releasedPence)+" in supplier transfers." : "")+
                (reconcileOnly ? " No new payment was requested." : ""))
        } catch {
            setNotice(reconcileOnly ? "The records could not be reconciled. No payment request was sent. Check the case history." : "Refund completion is unconfirmed. Refresh this case and check Stripe. If an operation exists, resume that same operation.")
        } finally {
            await reload?.()
            setBusy(false)
        }
    }
    async function save(body: object, question: string) {
        if (busy || !confirm(question)) return
        setBusy(true)
        setNotice("")
        try {
            await apiClient(endpoint, { method: "POST", body: JSON.stringify(body) })
            setAmount("")
            setReference("")
            await check()
            setNotice("Receipt history updated. No money moved.")
        } catch {
            await check()
            setNotice("Could not confirm the entry. Check the history, reference and outstanding amount before retrying.")
        }
    }
    async function check(refund?: number) {
        if (refund === undefined) setRefundAmount("")
        setNotice("")
        setHistory(null)
        setBusy(true)
        setReview(null)
        setResult(null)
        try {
            const { data } = await apiClient<{ data: Figures & Partial<ChargeReview> & { status: string; currency?: string; reason?: string } }>(
                "/admin/services/operations/jobs/" + encodeURIComponent(id) + "/payment-allocation" + (refund === undefined ? "" : "?serviceRefundPence=" + refund), { cache: "no-store" })
            if (data.status === "CUSTOMER_CHARGE_REVIEW") {
                if (data.sandbox !== true || data.currency !== "gbp" || !data.checkedAt ||
                    !Number.isFinite(Date.parse(data.checkedAt)) || !validRows(data.supplierRows) || !validRows(data.platformRows))
                    throw Error()
                if (!Number.isSafeInteger(data.refundableServicePence) || (data.refundableServicePence ?? -1) < 0 ||
                    (refund !== undefined && !validRows(data.refundRows))) throw Error()
                if (data.executionReference && (!Number.isSafeInteger(data.revisedTransferPence) || (data.revisedTransferPence ?? -1)<0)) throw Error()
                if (data.recovery) {
                    if (!Array.isArray(data.recovery.receipts) || !Number.isSafeInteger(data.recovery.remainingPence) ||
                        !/^[a-f0-9]{64}$/.test(data.recovery.reviewId)) throw Error()
                    setHistory(data.recovery.receipts)
                }
                setReview({bankOutcome:data.bankOutcome,additionalRefund:data.additionalRefund,wholeFeeOnRefund:data.wholeFeeOnRefund,refundCostReview:data.refundCostReview,recovery:data.recovery,revisedTransferPence:data.revisedTransferPence ?? 0,heldPayment:data.heldPayment===true,executionReference:typeof data.executionReference === "string" ? data.executionReference : null,refundableServicePence:data.refundableServicePence!,refundRows:data.refundRows ?? null,checkedAt:data.checkedAt,supplierRows:data.supplierRows,platformRows:data.platformRows})
                return
            }
            if (data.reason === "CUSTOMER_CHARGE_REVIEW_REQUIRED")
                setResult("The customer service charge and supplier balance need reconciliation. Check the payment, dispute and transfer records before acting.")
            else if (data.status === "NO_POLICY_PAYMENT") setResult("This payment has no new supplier fee agreement.")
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
        setReview(null)
        setResult(null)
        try {
            const { data } = await apiClient<{ data: Receipt[] }>(endpoint, { cache: "no-store" })
            if (!Array.isArray(data)) throw Error()
            setHistory(data)
        } catch { setNotice("Receipt history unavailable. Try again.") }
        finally { setBusy(false) }
    }
    const receiptBalance = review?.recovery ?? (typeof result === "object" ? result : null)
    return <div className="mt-4 border-t border-[var(--border-default)] pt-4 text-sm">
        <button type="button" disabled={busy} onClick={() => check()} className="min-h-11 rounded-lg border px-3 font-bold">
            {busy ? "Checking payment records…" : "Check supplier balance"}
        </button>
        <button type="button" disabled={busy} onClick={loadHistory} className="min-h-11 rounded-lg border px-3">View receipts only</button>
        <div aria-live="polite">
            {pending && <section className="mt-4 rounded-lg border p-4">
                <h3 className="font-bold">Unfinished sandbox refund</h3>
                <p>{pending.note}</p>
                <p className="mt-3">Check existing Stripe records first. If every movement matches, CarMazium closes the case without sending money.</p>
                <button type="button" className="mt-2 min-h-11 rounded border px-3 font-bold" disabled={busy}
                    onClick={()=>execute(pending.reference,pending.note,undefined,true)}>Reconcile existing payments</button>
                {deadline > now ? <>
                    <p className="mt-4">Resume only if a payment step is missing. This can send money using the original approval until {new Date(deadline).toLocaleString("en-GB")}.</p>
                    <button type="button" className="mt-2 min-h-11 rounded border px-3 font-bold" disabled={busy}
                        onClick={()=>execute(pending.reference,pending.note)}>Resume sandbox resolution</button>
                </> : <p className="mt-3">New payment requests are unavailable. Keep this case open if the records disagree.</p>}
            </section>}
            {notice && <p className="mt-3">{notice}</p>}
            {review && <div className="mt-4 rounded-xl border p-4">
                <h3 className="font-bold">Sandbox payment breakdown</h3>
                <p>Checked {new Date(review.checkedAt).toLocaleString("en-GB")}. These figures are for review only.</p>
                <BalanceRows title="Supplier statement" rows={review.supplierRows} />
                <BalanceRows title="CarMazium" rows={review.platformRows} />
                {review.bankOutcome && <p className="mt-3 font-semibold">The supplier {review.bankOutcome} the bank dispute after a partial refund. The balance includes earlier refunds, verified reversals, retained fees and recorded receipts. Further refund requests are blocked on this payment.</p>}
                {review.refundCostReview === "WHOLE_FEE" && <p className="mt-3">Review the whole retained processing fee once for this payment. Credits and recorded receipts are already included. The customer refund stays unchanged. No supplier debit is authorised here.</p>}
                {review.refundCostReview === "EARLIER_TERMS" && <p className="mt-3">The processing figures cover the whole payment. The earlier agreement requires individual review of this partial refund. No supplier deduction has been calculated.</p>}
                {review.recovery && review.recovery.remainingPence > 0 && <p role="alert" className="mt-3 font-bold">Receipts exceed the current shortfall by {formatPence(review.recovery.remainingPence)}. Review the credits and receipt history before taking further action.</p>}
                {!pending && review.refundableServicePence > 0 && <fieldset disabled={busy} className="mt-5 grid gap-3 border-t pt-4">
                    <legend className="font-bold">{review.additionalRefund ? "Calculate another refund" : "Calculate a full or partial refund"}</legend>
                    {review.additionalRefund && <p>Enter only the additional service amount. Earlier refunds and commission credits are already included in the calculation. No new supplier transfer will be made.</p>}
                    {review.heldPayment && <p>The supplier has not been paid. When you approve a partial refund, you also authorise the revised supplier payment. The transfer follows verification of the refund. A full refund leaves nothing to transfer.</p>}
                    <label>Service amount in GBP, excluding the customer charge (up to {formatPence(review.refundableServicePence)})
                        <input className="mt-1 block min-h-11 w-full rounded border bg-transparent px-3" inputMode="decimal"
                            value={refundAmount} onChange={e=>{setRefundAmount(e.target.value);setReview({...review,refundRows:null,executionReference:null})}} />
                    </label>
                    <div className="flex flex-wrap gap-2">
                        <button type="button" className="min-h-11 rounded border px-3 disabled:opacity-50"
                            disabled={!refundPence || refundPence > review.refundableServicePence}
                            onClick={()=>check(refundPence)}>Calculate refund</button>
                        <button type="button" className="min-h-11 rounded border px-3"
                            onClick={()=>{setRefundAmount((review.refundableServicePence/100).toFixed(2));void check(review.refundableServicePence)}}>{review.additionalRefund ? "Refund remaining amount (calculate)" : "Calculate full refund"}</button>
                    </div>
                    {review.refundRows && <BalanceRows title="Proposed refund" rows={review.refundRows} />}
                    {review.refundRows && review.wholeFeeOnRefund && <p>The supplier covers the whole processing fee Stripe retains, once per payment. The final cost is reviewed separately after credits. It does not change this refund or the transfer shown here.</p>}
                    {review.refundRows && review.executionReference &&
                        <button type="button" className="min-h-11 rounded border px-3 font-bold" disabled={busy}
                            onClick={()=>execute(review.executionReference!,review.refundRows!.map(row=>row.label+" "+formatPence(row.pence)).join("\n"),review.revisedTransferPence)}>
                            {review.revisedTransferPence > 0 ? "Approve refund and release "+formatPence(review.revisedTransferPence)+" to supplier" : review.additionalRefund ? "Approve additional sandbox refund" : "Issue this sandbox refund"}
                        </button>}
                    <p>The customer receives the proportional service charge back. Any retained processing costs need separate review. Calculating a refund does not send money or reverse a transfer.</p>
                </fieldset>}
                <p className="mt-4">Verified reversals are already included. Check any external receipts before acting on a shortfall. A balance check cannot collect money, confirm a bank payout or issue an invoice.</p>
            </div>}
            {typeof result === "string" ? <p className="mt-3">{result}</p> : result && <>
                <dl className="mt-3 space-y-2">{fields.map(k => <div key={k} className="flex flex-wrap justify-between gap-2">
                    <dt>{labels[k]}</dt><dd className="font-semibold tabular-nums">{formatPence(result[k])}</dd>
                </div>)}</dl>
                <p className="mt-3">A negative balance may be owed by the supplier. A positive balance may be due to the supplier. Verify all collections before acting. Commission figures are cumulative. This review does not issue an invoice or credit note.</p>
                {result.sandbox === true && <CommissionPreviews key={result.reviewId} id={id} reviewId={result.reviewId} />}
            </>}
            {receiptBalance && receiptBalance.remainingPence < 0 && <fieldset disabled={busy} className="mt-4 grid gap-3">
                <legend className="font-bold">Record money already received</legend>
                <p>Outstanding amount for review {formatPence(-receiptBalance.remainingPence)}</p>
                <p>In the sandbox, use synthetic receipts only. Record a cleared external bank receipt for this booking. Stripe reversals are already counted. Use a unique bank reference without personal or bank account details.</p>
                <label>Amount received (GBP)<input className="block w-full rounded border bg-transparent p-2" inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} /></label>
                <label>Bank reference (6 to 64 letters, digits or hyphens)<input className="block w-full rounded border bg-transparent p-2" maxLength={64} value={reference} onChange={e => setReference(e.target.value)} /></label>
                <button type="button" className="min-h-11 rounded border font-bold"
                    disabled={busy || !pence || pence > -receiptBalance.remainingPence || !/^[a-z0-9][a-z0-9-]{5,63}$/i.test(reference.trim())}
                    onClick={() => save({ amountPence: pence, reference: reference.trim(), reviewId: receiptBalance.reviewId },
                        "Confirm you received " + formatPence(pence) + " outside Stripe for this booking under " + reference.trim() + ". This records the receipt without collecting money.")}>Record cleared receipt</button>
            </fieldset>}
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
