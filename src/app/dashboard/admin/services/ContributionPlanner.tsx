"use client"

import { useState } from 'react'
import { initialPlan, planContribution, type Plan } from '@/lib/tradeContribution'

const gbp = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' })
const money = (pence: number) => gbp.format(pence / 100)
function breakdown(title: string, rows: [string, number][]) {
    return <section><h3 className="font-bold">{title}</h3><dl className="divide-y divide-[var(--border-default)]">
        {rows.map(([label, amount]) => <div key={label} className="flex flex-wrap justify-between gap-2 py-2">
            <dt>{label}</dt><dd className="font-semibold tabular-nums">{money(amount)}</dd>
        </div>)}
    </dl></section>
}

export function ContributionPlanner() {
    const [plan,setPlan] = useState<Plan>(initialPlan)
    const r = planContribution(plan)
    function field(key: keyof Plan, label: string) {
        return <label className="block font-medium">{label}
            <input value={plan[key]} inputMode={key === 'bookings' || key === 'batch' ? 'numeric' : 'decimal'}
                onChange={e => setPlan({...plan,[key]:e.target.value})}
                className="mt-1 block min-h-12 w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-3"/>
        </label>
    }
    return <details className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-card)] p-4 text-[var(--text-primary)]">
        <summary className="cursor-pointer py-2 text-lg font-bold">Estimate CarMazium earnings and Stripe costs</summary>
        <div className="mt-3 space-y-5">
            <p>Plan one month for one supplier with identical bookings. Customers pay a 3% service charge. CarMazium earns 9% commission on the service price. Changing these estimates has no effect on bookings or payments.</p>
            <div className="grid gap-4 sm:grid-cols-3">
                {field('price','Service price (GBP)')}{field('bookings','Monthly bookings')}{field('batch','Bookings per bank payout')}
            </div>
            <details><summary className="cursor-pointer py-3 font-semibold">Model a refund before supplier payment{Number(plan.refund)>0 ? ' (applied to every booking)' : ''}</summary>
                <p>Apply the same refund to each booking. Enter the total service amount refunded so far. The calculator returns the proportional customer charge and deducts the whole retained processing fee once from the supplier balance.</p>
                <div className="mt-3 grid gap-4 sm:grid-cols-2">{field('refund','Service refund per booking (GBP)')}{field('credit','Stripe processing credit per booking (GBP)')}</div>
            </details>
            <details><summary className="cursor-pointer py-3 font-semibold">Adjust estimated Stripe rates{(['cardRate','cardFixed','payoutRate','payoutFixed','monthly'] as const).some(key=>plan[key]!==initialPlan[key]) ? ' (custom rates)' : ''}</summary>
                <div className="grid gap-4 sm:grid-cols-2">
                    {field('cardRate','Card rate (%)')}{field('cardFixed','Fixed card fee (GBP)')}
                    {field('payoutRate','Bank payout rate (%)')}{field('payoutFixed','Fixed payout fee (GBP)')}
                    {field('monthly','Active supplier fee per month (GBP)')}
                </div>
            </details>
            <p>Defaults use public UK standard card and platform-managed Connect prices reviewed on 7 December 2026. Actual fees may differ. The estimate excludes tax, disputes, currency conversion and overheads.</p>
            <button type="button" className="min-h-11 rounded-lg border px-4 font-semibold" onClick={()=>setPlan(initialPlan)}>Reset estimates</button>
            {'error' in r ? <p role="alert">{r.error}</p> : <>
                <div role="status" aria-atomic="true" className="rounded-xl bg-slate-900 p-5 text-white">
                    <p>Estimated amount left for CarMazium after fees</p>
                    <p className="my-2 break-words text-2xl font-bold">{money(r.contribution)} per month</p>
                    <p>{money(r.average)} per booking on average</p>
                    <p className="mt-3">{r.chargeBalance < 0
                        ? 'After supplier deductions, the customer service charges fall short of monthly fees by '+money(-r.chargeBalance)+'.'
                        : 'After supplier deductions, the customer service charges cover monthly fees with '+money(r.chargeBalance)+' left.'}</p>
                </div>
                <div className="grid gap-6 lg:grid-cols-2">
                    {breakdown('Per booking',[
                        ['Original customer payment',r.paid],['Customer refund',r.returned],['Service charge included in refund',r.chargeRefund],
                        ['Customer pays after refund',r.paid-r.returned],['Remaining service charge',r.charge-r.chargeRefund],['Remaining commission',r.commission],
                        ['Supplier share before deductions',r.share],['Retained fee deducted once',r.recovered],['Supplier receives',r.supplier],
                        ['Supplier amount still to recover',r.outstanding],
                    ])}
                    {breakdown('Monthly costs across '+r.payouts+' bank payout'+(r.payouts===1?'':'s'),[
                        ['Card fees after credits',r.retained*r.bookings],['Payout fees',r.payoutFees],['Active supplier fee',r.activeFee],
                        ['Total estimated fees',r.costs],['Covered by supplier deductions',r.recovered*r.bookings],
                        ['Cost to CarMazium',r.costs-r.recovered*r.bookings],
                    ])}
                </div>
                {r.outstanding>0 && <p className="font-semibold">The supplier balance cannot cover the full retained fee. The estimate excludes any future recovery.</p>}
            </>}
        </div>
    </details>
}
