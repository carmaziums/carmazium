"use client"

import * as React from "react"
import { apiClient } from "@/lib/apiClient"
import { formatPence } from "@/lib/servicesApi"

const labels = {
    grossPence: "Original payment",
    refundedPence: "Customer refunds",
    lostPrincipalPence: "Unrecovered chargeback",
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
}
type Field = keyof typeof labels
type Figures = Record<Field, number>
const fields = Object.keys(labels) as Field[]

export function PaymentAllocation({ id }: { id: string }) {
    const [result, setResult] = React.useState<Figures | string | null>(null)
    const [busy, setBusy] = React.useState(false)
    async function check() {
        setBusy(true)
        setResult(null)
        try {
            const { data } = await apiClient<{ data: Figures & { status: string; currency?: string; reason?: string } }>(
                "/admin/services/operations/jobs/" + encodeURIComponent(id) + "/payment-allocation", { cache: "no-store" })
            if (data.status === "NO_POLICY_PAYMENT") setResult("This payment has no new supplier fee agreement.")
            else if (data.status === "ALLOCATION_ONLY" && data.currency === "gbp" && fields.every(k => Number.isSafeInteger(data[k]))) setResult(data)
            else if (data.reason === "DISPUTE_OPEN") setResult("The bank dispute is still open. No final loss has been assigned.")
            else if (data.reason === "REFUND_DISPUTE_OVERLAP") setResult("Check the refund and chargeback together to avoid recovering the same loss twice.")
            else setResult("The payment history needs reconciliation before a balance can be shown.")
        } catch { setResult("Could not verify the payment records. Check the fee evidence and try again.") }
        finally { setBusy(false) }
    }
    return <div className="mt-4 border-t border-[var(--border-default)] pt-4 text-sm">
        <button type="button" disabled={busy} onClick={check} className="min-h-11 rounded-lg border px-3 font-bold">
            {busy ? "Checking payment records…" : "Check supplier balance"}
        </button>
        <div aria-live="polite">
            {typeof result === "string" ? <p className="mt-3">{result}</p> : result && <>
                <dl className="mt-3 space-y-2">{fields.map(k => <div key={k} className="flex flex-wrap justify-between gap-2">
                    <dt>{labels[k]}</dt><dd className="font-semibold tabular-nums">{formatPence(result[k])}</dd>
                </div>)}</dl>
                <p className="mt-3">A negative difference indicates possible recovery from the supplier. A positive difference indicates a remaining supplier share. Check any other collections and refresh before acting. This review moves no money.</p>
            </>}
        </div>
    </div>
}
