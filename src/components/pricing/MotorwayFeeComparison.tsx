import { PRICING } from '@/lib/pricingConfig'
import { formatFeeMoney } from '@/lib/dealerFeeComparison'
import { motorwaySchedule, motorwayFeePence, feeDifferenceBasisPoints } from '@/lib/motorwayFeeSchedule'

/** Review-only until CarMazium invoice VAT and equivalent mandatory charges are signed off.
 * Enabling this in local development must never enable production publication. */
export function MotorwayFeeComparison() {
    if (process.env.NODE_ENV !== 'development' || process.env.DEALER_COMPARISON_REVIEW !== 'true') return null
    const ours = Math.round(PRICING.marketplace.auction.buyerFee*100)
    const rows = [2000,10000,20000,30000,50000].map(value=>{
        const net = motorwayFeePence(value*100)!
        const gross = net + Math.round(net*20/100)
        return {value,net,gross,saving:gross-ours,percentage:(feeDifferenceBasisPoints(gross,ours)!/100).toFixed(2)}
    })
    return <section aria-labelledby="motorway-comparison-title" className="rounded-2xl border border-amber-300 bg-[var(--bg-card)] p-4 sm:p-6">
        <p className="rounded-lg bg-amber-50 p-3 text-sm font-bold text-amber-950">Internal comparison review — not approved for publication. CarMazium invoice VAT treatment and equivalent mandatory charges require confirmation.</p>
        <h2 id="motorway-comparison-title" className="mt-4 text-2xl font-black">Motorway January 2027 fee comparison</h2>
        <p className="mt-2 text-sm leading-6">Future schedule: first auction on 1 January 2027 at 4:30 pm. Motorway published fees below have 20% VAT added under its general VAT terms. CarMazium uses the current {formatFeeMoney(ours)} checkout total pending invoice validation. This is a cash-fee comparison before VAT recovery, not equivalent profit or service value.</p>
        <div className="mt-4 hidden sm:block"><table className="w-full text-left text-sm"><thead><tr>{['Vehicle value','Motorway fee incl. VAT','CarMazium total*','Fee difference*','Difference %*'].map(x=><th key={x} className="border-b p-2">{x}</th>)}</tr></thead><tbody>{rows.map(r=><tr key={r.value}><th scope="row" className="border-b p-2">{formatFeeMoney(r.value*100)}</th><td className="border-b p-2">{formatFeeMoney(r.gross)}<small className="block">{formatFeeMoney(r.net)} + VAT</small></td><td className="border-b p-2">{formatFeeMoney(ours)}</td><td className="border-b p-2 font-bold text-emerald-800">{formatFeeMoney(r.saving)}</td><td className="border-b p-2">{r.percentage}%</td></tr>)}</tbody></table></div>
        <div className="mt-4 grid gap-3 sm:hidden">{rows.map(r=><article key={r.value} className="rounded-xl bg-[var(--bg-input)] p-3"><h3 className="font-bold">Vehicle value {formatFeeMoney(r.value*100)}</h3><dl className="mt-2 grid grid-cols-2 gap-2 text-sm"><dt>Motorway incl. VAT</dt><dd className="text-right">{formatFeeMoney(r.gross)}</dd><dt>CarMazium total*</dt><dd className="text-right">{formatFeeMoney(ours)}</dd><dt>Fee difference*</dt><dd className="text-right font-bold">{formatFeeMoney(r.saving)} ({r.percentage}%)</dd></dl></article>)}</div>
        <p className="mt-3 text-xs leading-5">*Provisional comparison basis; not an advertised saving. Percentage = fee difference ÷ Motorway fee × 100. Standard fees only; account grants excluded. Transport, Motorway Protect and other services are separately charged. Motorway Pay uses final purchase price; otherwise Motorway uses winning bid. Its invoicing/payment terms differ from CarMazium’s 72-hour winning-fee payment and seller-direct vehicle payment. We do not claim identical service bundles or guaranteed savings.</p>
        <p className="mt-3 text-sm"><a className="underline" href={motorwaySchedule.source} target="_blank" rel="noreferrer">Official January 2027 rate card</a> · <a className="underline" href={motorwaySchedule.terms} target="_blank" rel="noreferrer">Motorway terms, section 6</a> · Checked 2 December 2026.</p>
    </section>
}
