"use client"
import { useState } from 'react'
import { money, type PriceRule } from '@/lib/tradeMarketplace'
import { previewCustomerPricing } from '@/lib/tradeMarketplaceEditing'
export function ServiceEarningsPreview({ rule }: { rule: PriceRule | null }) {
    const [miles, setMiles] = useState(2)
    if (!rule) return null
    const preview = previewCustomerPricing(rule, miles)
    return <section className="rounded-2xl bg-slate-950 p-5 text-white space-y-4">
        <h4 className="text-xl font-bold">Preview your earnings</h4>
        <p className="text-sm text-slate-300">Illustration for future bookings. Existing jobs keep their agreed terms.</p>
        {rule.model.kind === 'MILEAGE' && <label className="block text-sm font-semibold">Example billable miles
            <input className="mt-2 block w-full max-w-48 rounded-xl bg-white text-slate-950 p-3" type="number" min={0} max={10000} step={1} value={miles} onChange={e => setMiles(Number(e.target.value))} />
        </label>}
        {preview ? <dl aria-live="polite" className="space-y-3">
            <div className="flex flex-wrap justify-between gap-2"><dt>Service price including any VAT</dt><dd>{money(preview.grossPence)}</dd></div>
            <div className="flex flex-wrap justify-between gap-2"><dt>Customer service charge (3%)</dt><dd>{money(preview.customerServiceChargePence)}</dd></div>
            <div className="flex flex-wrap justify-between gap-2 font-bold"><dt>Customer pays</dt><dd>{money(preview.customerTotalPence)}</dd></div>
            <div className="flex flex-wrap justify-between gap-2 border-t border-slate-600 pt-3"><dt>Commission on the service price (9%)</dt><dd>{money(preview.platformFeePence)}</dd></div>
            <div className="flex flex-wrap justify-between gap-2 text-xl font-bold"><dt>Your share</dt><dd>{money(preview.contractorPence)}</dd></div>
        </dl> : <p>Check the mileage and pricing rules. Advanced prices need a full quotation.</p>}
        <p className="text-sm text-slate-300">Your share is the service price less commission. We do not deduct ordinary processing fees again. Refunds return the corresponding customer charge. Retained refund costs and lost disputes can affect your final balance.</p>
    </section>
}
