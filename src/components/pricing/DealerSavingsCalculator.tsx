'use client'

import { useState } from 'react'
import { PRICING } from '@/lib/pricingConfig'
import { compareDealerFees, formatFeeMoney, parseFeePence, parsePurchaseCount } from '@/lib/dealerFeeComparison'

const field = 'mt-2 min-h-12 w-full rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] px-4 py-3 text-lg text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'
export function DealerSavingsCalculator() {
    const [fee, setFee] = useState('450.00')
    const [volume, setVolume] = useState('20')
    const [illustrative, setIllustrative] = useState(true)
    const pence = parseFeePence(fee)
    const count = parsePurchaseCount(volume)
    const ourPence = Math.round(PRICING.marketplace.auction.buyerFee * 100)
    const result = pence !== null && count !== null ? compareDealerFees(pence, count, ourPence) : null
    const direction = result && result.monthlyDifference < 0 ? 'additional cost' : 'potential savings'
    const invalidFee = fee !== '' && pence === null
    const invalidVolume = volume !== '' && count === null
    return <section id="compare-fees" aria-labelledby="fee-calculator-title" className="scroll-mt-24 rounded-3xl border border-[var(--border-default)] bg-[var(--bg-card)] p-4 shadow-[var(--shadow-card)] sm:p-6">
        <p className="text-xs font-bold uppercase tracking-widest text-primary">Your dealership. Your numbers.</p>
        <h2 id="fee-calculator-title" className="mt-3 text-2xl font-black sm:text-3xl">How much could you save in buyer fees?</h2>
        <p id="comparison-basis" className="mt-3 max-w-3xl text-sm leading-6 text-[var(--text-secondary)]">Compare the total buyer fee you pay per vehicle with our standard {formatFeeMoney(ourPence)} fee. Use amounts payable including any VAT and equivalent mandatory buyer charges. This compares cash fees, not costs after VAT recovery.</p>
        <div className="mt-5 grid gap-5 lg:grid-cols-[1.8fr_1fr]">
            <div className="min-w-0">
                <div className="grid gap-5 sm:grid-cols-2">
                    <div><label htmlFor="dealer-current-fee" className="font-bold">Your total buyer fee (£)</label><input id="dealer-current-fee" className={field} inputMode="decimal" autoComplete="off" placeholder="e.g. 450.00" value={fee} onChange={e => {setFee(e.target.value);setIllustrative(false)}} aria-invalid={invalidFee} aria-describedby={`comparison-basis${invalidFee ? ' fee-error' : ''}`} />{invalidFee && <p id="fee-error" className="mt-2 text-sm text-red-700 dark:text-red-300">Enter £0 to £100,000 with up to two decimal places, without commas.</p>}</div>
                    <div><label htmlFor="dealer-purchase-count" className="font-bold">Vehicles purchased per month</label><input id="dealer-purchase-count" className={field} inputMode="numeric" autoComplete="off" placeholder="e.g. 20" value={volume} onChange={e => {setVolume(e.target.value);setIllustrative(false)}} aria-invalid={invalidVolume} aria-describedby={invalidVolume ? 'count-error' : undefined} />{invalidVolume && <p id="count-error" className="mt-2 text-sm text-red-700 dark:text-red-300">Enter a whole number from 0 to 10,000.</p>}</div>
                </div>
                <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-950">{illustrative ? 'Illustrative example: £450 total buyer fee × 20 purchases/month. Not Motorway rates. Edit either figure to compare your own fees.' : 'Your fee-only estimate. Include any VAT and equivalent mandatory buyer charges; exclude optional delivery from both amounts.'}</p>
                <div role="status" aria-live="polite" aria-atomic="true" className="mt-4">
                    {result ? <>
                        <dl className="space-y-4">
                            {([['Your entered fee × monthly purchases', result.currentMonthly], ['CarMazium × monthly purchases', result.carmaziumMonthly]] as const).map(([label, amount], i) => <div key={label}><div className="flex flex-wrap justify-between gap-2 font-semibold"><dt>{label}</dt><dd>{formatFeeMoney(amount)}</dd></div><div aria-hidden="true" className="mt-2 h-3 overflow-hidden rounded-full bg-slate-100"><div className={`h-full rounded-full ${i ? 'bg-gradient-to-r from-rose-500 to-red-600' : 'bg-gradient-to-r from-indigo-500 to-violet-500'}`} style={{ width: `${amount / Math.max(result.currentMonthly, result.carmaziumMonthly, 1) * 100}%` }} /></div></div>)}
                        </dl>
                        <div className="mt-4 grid gap-3 sm:grid-cols-2">
                            <div className={`rounded-2xl p-4 ${result.monthlyDifference < 0 ? 'bg-amber-50 text-amber-950' : 'bg-emerald-50 text-emerald-900'}`}><p className="text-sm font-semibold">Monthly {direction}</p><p className="mt-2 break-words text-3xl font-black">{formatFeeMoney(Math.abs(result.monthlyDifference))}</p></div>
                            <div className="rounded-2xl bg-blue-50 p-4 text-blue-950"><p className="text-sm font-semibold">Annual {direction}</p><p className="mt-2 break-words text-3xl font-black">{formatFeeMoney(Math.abs(result.annualDifference))}</p></div>
                        </div>
                        {result.monthlyDifference === 0 && <p className="mt-4 font-semibold">No fee difference for these inputs.</p>}
                        {result.monthlyDifference < 0 && <p className="mt-4 font-semibold">Your entered fee is lower. CarMazium would cost more in buyer fees for these purchases.</p>}
                    </> : <p className="rounded-xl border border-dashed border-[var(--border-default)] p-5 text-[var(--text-secondary)]">Enter a valid fee and whole monthly purchase volume to see your estimate.</p>}
                </div>
                <p className="mt-4 text-xs leading-5 text-[var(--text-muted)]">Illustrative fee-only estimate using your inputs and the current standard fee. Annual figures assume the same monthly volume for 12 months. No guarantee of stock, purchase volume, savings or profit. Account-specific grants are not modelled. Check invoice VAT treatment before relying on a comparison.</p>
            </div>
            <div className="min-w-0 rounded-2xl bg-[var(--bg-input)] p-5">
                <h3 className="text-lg font-bold">Flat at every purchase value</h3>
                <table className="mt-4 w-full text-left text-sm"><caption className="sr-only">Illustrative vehicle purchase prices and the current standard CarMazium auction buyer fee</caption><thead><tr className="border-b border-[var(--border-default)]"><th scope="col" className="py-3 pr-2">Vehicle price</th><th scope="col" className="py-3 text-right">Buyer fee</th></tr></thead><tbody>{[2000, 10000, 30000, 50000].map(price => <tr key={price} className="border-b border-[var(--border-default)] last:border-0"><th scope="row" className="py-3 pr-2 font-medium">{formatFeeMoney(price * 100)}</th><td className="py-3 text-right font-bold text-primary">{formatFeeMoney(ourPence)}</td></tr>)}</tbody></table>
                <p className="mt-4 text-sm leading-6 text-[var(--text-muted)]">Illustrative vehicle values, not available stock. The fee is separate from the vehicle purchase price.</p>
            </div>
        </div>
    </section>
}
