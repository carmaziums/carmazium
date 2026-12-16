"use client"

import * as React from "react"
import Link from "next/link"
import { Calculator, HelpCircle, Minus, Plus } from "lucide-react"
import { apiClient } from "@/lib/apiClient"

const gbp = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" })

interface FinanceCalculatorProps {
    vehiclePrice: number
    listingId: string
}

export function FinanceCalculator({ vehiclePrice, listingId }: FinanceCalculatorProps) {
    const validPrice = Number.isFinite(vehiclePrice) && vehiclePrice > 0
    const price = validPrice ? vehiclePrice : 0
    const [enabled, setEnabled] = React.useState(false)
    React.useEffect(() => {
        let active = true
        setEnabled(false)
        apiClient<{ data: { enabled: boolean } }>(`/finance/referrals/listing/${encodeURIComponent(listingId)}`).then(r => { if (active) setEnabled(r.data.enabled) }).catch(() => { if (active) setEnabled(false) })
        return () => { active = false }
    }, [listingId])
    const [deposit, setDeposit] = React.useState(price * 0.1)
    React.useEffect(() => {
        setDeposit(price * 0.1)
    }, [listingId, price])
    // Clamp during render as well, before a changed listing resets its deposit.
    const appliedDeposit = Math.min(Math.max(Number.isFinite(deposit) ? deposit : 0, 0), price * 0.5)
    const [term, setTerm] = React.useState(48)
    const [apr, setApr] = React.useState(19)

    const MIN_APR = 9
    const MAX_APR = 49

    const calculateMonthlyPayment = () => {
        const principal = price - appliedDeposit
        const monthlyRate = apr / 100 / 12
        if (monthlyRate === 0) return principal / term

        const x = Math.pow(1 + monthlyRate, term)
        const monthly = (principal * x * monthlyRate) / (x - 1)
        return monthly
    }

    const monthlyPayment = calculateMonthlyPayment()

    const aprPercent = ((apr - MIN_APR) / (MAX_APR - MIN_APR)) * 100

    if (!enabled) return null
    if (!validPrice) return null

    return (
        <div className="bg-[var(--bg-card)] backdrop-blur-md border border-[var(--border-default)] rounded-xl p-6 md:p-8">
            <div className="flex items-center gap-3 mb-6 pb-4 border-b border-[var(--border-default)]">
                <div className="bg-emerald-500/20 p-2 rounded-lg text-emerald-400">
                    <Calculator size={24} />
                </div>
                <div>
                    <h3 className="text-xl font-bold">Finance Calculator</h3>
                    <p className="text-xs text-[var(--text-muted)]">Estimate your monthly payments</p>
                </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                {/* Inputs */}
                <div className="space-y-6">
                    {/* Deposit */}
                    <div className="space-y-3">
                        <div className="flex justify-between text-sm">
                            <label className="text-[var(--text-secondary)] font-medium">Deposit Amount</label>
                            <span className="font-bold">{gbp.format(appliedDeposit)}</span>
                        </div>
                        <input
                            type="range"
                            min={0}
                            max={price * 0.5}
                            step={500}
                            value={appliedDeposit}
                            onChange={(e) => setDeposit(Number(e.target.value))}
                            className="w-full h-2 bg-[var(--bg-input)] rounded-lg appearance-none cursor-pointer accent-primary"
                        />
                        <div className="flex justify-between text-xs text-[var(--text-muted)]">
                            <span>{gbp.format(0)}</span>
                            <span>{gbp.format(price * 0.5)} (50%)</span>
                        </div>
                    </div>

                    {/* Term */}
                    <div className="space-y-3">
                        <div className="flex justify-between text-sm">
                            <label className="text-[var(--text-secondary)] font-medium">Finance Term</label>
                            <span className="font-bold">{term} Months</span>
                        </div>
                        <div className="flex gap-2">
                            {[12, 24, 36, 48, 60].map((m) => (
                                <button
                                    key={m}
                                    onClick={() => setTerm(m)}
                                    className={`flex-1 py-2 text-xs font-bold rounded border transition-all ${term === m ? 'bg-primary border-primary text-white' : 'border-[var(--border-default)] text-[var(--text-muted)] hover:bg-[var(--bg-card)]'}`}
                                >
                                    {m}m
                                </button>
                            ))}
                        </div>
                    </div>

                    {/* APR Slider */}
                    <div className="space-y-3">
                        <div className="flex justify-between items-center text-sm">
                            <label className="text-[var(--text-secondary)] font-medium flex items-center gap-1.5">
                                <HelpCircle size={13} className="text-[var(--text-muted)]" />
                                Illustrative APR
                            </label>
                            <span className="font-bold">{apr}%</span>
                        </div>
                        <div className="flex items-center gap-3">
                            <button
                                onClick={() => setApr(a => Math.max(MIN_APR, a - 1))}
                                className="w-8 h-8 rounded-lg border border-[var(--border-default)] bg-[var(--bg-card)] hover:bg-primary/10 dark:hover:bg-white/10 text-[var(--text-muted)] hover:text-primary dark:hover:text-white flex items-center justify-center transition-colors shrink-0"
                                aria-label="Decrease APR"
                            >
                                <Minus size={14} />
                            </button>
                            <div className="relative flex-1">
                                <input
                                    type="range"
                                    min={MIN_APR}
                                    max={MAX_APR}
                                    step={1}
                                    value={apr}
                                    onChange={(e) => setApr(Number(e.target.value))}
                                    className="w-full h-2 bg-[var(--bg-input)] rounded-lg appearance-none cursor-pointer accent-primary"
                                />
                                <div
                                    className="absolute top-1/2 -translate-y-1/2 w-3 h-3 rounded-full bg-primary pointer-events-none"
                                    style={{ left: `calc(${aprPercent}% - ${aprPercent * 0.12}px)` }}
                                />
                            </div>
                            <button
                                onClick={() => setApr(a => Math.min(MAX_APR, a + 1))}
                                className="w-8 h-8 rounded-lg border border-[var(--border-default)] bg-[var(--bg-card)] hover:bg-primary/10 dark:hover:bg-white/10 text-[var(--text-muted)] hover:text-primary dark:hover:text-white flex items-center justify-center transition-colors shrink-0"
                                aria-label="Increase APR"
                            >
                                <Plus size={14} />
                            </button>
                        </div>
                        <div className="flex justify-between text-xs text-[var(--text-muted)]">
                            <span>{MIN_APR}%</span>
                            <span>{MAX_APR}%</span>
                        </div>
                    </div>
                </div>

                {/* Result */}
                <div className="flex flex-col justify-center items-center bg-[var(--bg-input)] rounded-xl p-6 border border-[var(--border-default)] text-center relative overflow-hidden">
                    <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-emerald-500 to-primary"></div>

                    <p className="text-[var(--text-muted)] text-sm mb-1 uppercase tracking-wide">Monthly Payment</p>
                    <div className="text-4xl md:text-5xl font-heading font-bold mb-2">
                        {gbp.format(monthlyPayment)}
                    </div>
                    <p className="text-emerald-400 text-xs font-bold mb-6">Total Payable: {gbp.format(monthlyPayment * term + appliedDeposit)}</p>

                    <Link href={`/services/finance?listingId=${encodeURIComponent(listingId)}`} className="block w-full bg-primary hover:bg-primary/90 text-white font-bold rounded-lg py-3 transition-colors">
                        Apply for Finance
                    </Link>
                </div>
            </div>

            <p className="text-[10px] text-[var(--text-muted)] mt-6 text-center">
                Figures are illustrative estimates, not a finance quote or an offered APR. CarMazium does not provide finance. Applications continue with the selected finance provider, subject to status and lender approval.
            </p>
        </div>
    )
}
