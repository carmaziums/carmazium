"use client"
import { useState } from 'react'
import { money, type PriceRule } from '@/lib/tradeMarketplace'
import { previewSimplePrice } from '@/lib/tradeMarketplaceEditing'
export function ServiceEarningsPreview({ rule }: { rule: PriceRule | null }) {
    const [miles, setMiles] = useState(2)
    if (!rule) return null
    const preview = previewSimplePrice(rule, miles)
    return <section className="rounded-2xl bg-slate-950 p-5 text-white space-y-4"><h4 className="text-xl font-bold">Preview your earnings</h4>{rule.model.kind === 'MILEAGE' && <label className="block text-sm font-semibold">Example billable miles<input className="mt-2 block w-full max-w-48 rounded-xl bg-white text-slate-950 p-3" type="number" min={0} max={10000} step={1} value={miles} onChange={e => setMiles(Number(e.target.value))} /></label>}{preview ? <dl className="grid gap-5 sm:grid-cols-3"><div><dt className="text-slate-300 text-sm">Customer service price</dt><dd className="mt-1 text-2xl font-bold">{money(preview.grossPence)}</dd></div><div><dt className="text-slate-300 text-sm">Your amount before processing fees</dt><dd className="mt-1 text-3xl font-bold">{money(preview.contractorPence)}</dd></div><div><dt className="text-slate-300 text-sm">CarMazium (9%)</dt><dd className="mt-1 text-2xl font-bold">{money(preview.platformFeePence)}</dd></div></dl> : <p>A simple preview is unavailable for these advanced rules.</p>}<p className="text-sm text-slate-300">Illustration using your configured price, minimum, call-out charge and VAT treatment. The provider pays payment processing fees in addition to CarMazium’s 9% commission. Processing fees are not included in this illustration, so the displayed provider amount is not a final net payout or customer quotation. Applicable fees and tax terms must be confirmed before live payments.</p></section>
}
