"use client"

import { useId, useState } from "react"
import { calculateDealerBreakEven, type DealerBreakEvenField, type DealerBreakEvenInput } from "@/lib/dealerBreakEven"

const EXAMPLE: DealerBreakEvenInput = {
    monthlyFixedCosts: "6000",
    contributionPerSale: "750",
    targetMonthlySurplus: "3000",
}

const fields: { name: DealerBreakEvenField; label: string; help: string; min?: number }[] = [
    {
        name: "monthlyFixedCosts",
        label: "Monthly fixed costs (£)",
        help: "Premises, staff and other monthly overhead. Exclude costs already counted against each car.",
        min: 0,
    },
    {
        name: "contributionPerSale",
        label: "Contribution per completed sale (£)",
        help: "Achieved sale price less the vehicle, variable costs and applicable tax, before fixed overhead.",
    },
    {
        name: "targetMonthlySurplus",
        label: "Target monthly surplus (£)",
        help: "Enter 0 if you only want to cover your fixed costs.",
        min: 0,
    },
]

const currency = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" })
const wholeNumber = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 0 })

export function DealerBreakEvenCalculator() {
    const id = useId()
    const [input, setInput] = useState<DealerBreakEvenInput>({ ...EXAMPLE })
    const result = calculateDealerBreakEven(input)

    return (
        <section
            aria-labelledby={id + "-title"}
            className="mb-10 rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] p-5 sm:p-7"
        >
            <p className="text-xs font-bold uppercase tracking-wider text-primary">Dealer planning tool</p>
            <h2 id={id + "-title"} className="mt-2 text-2xl font-bold leading-tight text-[var(--text-primary)]">
                Calculate your monthly sales target
            </h2>
            <p className="mt-3 text-sm leading-6 text-[var(--text-secondary)]">
                Start with the example below, then enter your own figures. Results update as you type and round up to completed cars.
            </p>

            <div className="mt-6 grid gap-5 sm:grid-cols-2">
                {fields.map((field) => {
                    const fieldId = id + "-" + field.name
                    const error = result.valid ? undefined : result.errors[field.name]
                    return (
                        <div key={field.name} className="min-w-0">
                            <label htmlFor={fieldId} className="block text-sm font-bold leading-6 text-[var(--text-primary)]">
                                {field.label}
                            </label>
                            <input
                                id={fieldId}
                                name={field.name}
                                type="number"
                                inputMode="decimal"
                                step="0.01"
                                min={field.min}
                                value={input[field.name]}
                                onChange={(event) => setInput((previous) => ({ ...previous, [field.name]: event.target.value }))}
                                aria-invalid={Boolean(error)}
                                aria-describedby={fieldId + "-help" + (error ? " " + fieldId + "-error" : "")}
                                className="mt-2 min-h-12 w-full rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] px-3 py-2 text-base text-[var(--text-primary)] focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
                            />
                            <p id={fieldId + "-help"} className="mt-2 text-xs leading-5 text-[var(--text-secondary)]">{field.help}</p>
                            {error && <p id={fieldId + "-error"} className="mt-2 text-sm font-semibold leading-5 text-[var(--text-primary)]">Check this figure: {error}</p>}
                        </div>
                    )
                })}
            </div>

            <div aria-live="polite" aria-atomic="true" className="mt-6">
                {result.valid ? (
                    <div className="grid gap-4 sm:grid-cols-2">
                        <div className="rounded-xl border border-primary/25 bg-primary/10 p-5">
                            <h3 className="text-sm font-bold text-[var(--text-primary)]">Break-even sales per month</h3>
                            <p className="mt-2 text-3xl font-black text-[var(--text-primary)]">
                                {wholeNumber.format(result.breakEvenSales)} <span className="text-base font-semibold">{result.breakEvenSales === 1 ? "car" : "cars"}</span>
                            </p>
                            <p className="mt-2 text-xs leading-5 text-[var(--text-secondary)]">
                                {currency.format(result.fixedCostsPence / 100)} ÷ {currency.format(result.contributionPence / 100)}, rounded up.
                            </p>
                        </div>
                        <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] p-5">
                            <h3 className="text-sm font-bold text-[var(--text-primary)]">Sales to reach your surplus target</h3>
                            <p className="mt-2 text-3xl font-black text-[var(--text-primary)]">
                                {wholeNumber.format(result.targetSales)} <span className="text-base font-semibold">{result.targetSales === 1 ? "car" : "cars"}</span>
                            </p>
                            <p className="mt-2 text-xs leading-5 text-[var(--text-secondary)]">
                                ({currency.format(result.fixedCostsPence / 100)} + {currency.format(result.targetSurplusPence / 100)}) ÷ {currency.format(result.contributionPence / 100)}, rounded up.
                            </p>
                        </div>
                    </div>
                ) : (
                    <p className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] p-4 text-sm leading-6 text-[var(--text-primary)]">
                        Check the highlighted figures to calculate a sales target.
                    </p>
                )}
            </div>

            <div className="mt-5 space-y-3 text-xs leading-5 text-[var(--text-secondary)]">
                <p>
                    Use a realistic average contribution from completed sales. Count each expense once, and apply tax consistently. This model assumes contribution stays the same as sales increase.
                </p>
                <p>
                    These are planning targets, not a sales forecast or take-home profit. Check stock capacity, demand and cash flow separately; any costs or taxes omitted from your figures remain outside the result.
                </p>
            </div>
            <button
                type="button"
                onClick={() => setInput({ ...EXAMPLE })}
                className="mt-5 min-h-11 rounded-lg border border-[var(--border-default)] px-4 py-2 text-sm font-semibold text-[var(--text-primary)] hover:border-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
                Reset example
            </button>
        </section>
    )
}
