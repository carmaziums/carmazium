export interface DealerBreakEvenInput {
    monthlyFixedCosts: string
    contributionPerSale: string
    targetMonthlySurplus: string
}

export type DealerBreakEvenField = keyof DealerBreakEvenInput

export type DealerBreakEvenResult =
    | {
        valid: true
        breakEvenSales: number
        targetSales: number
        fixedCostsPence: number
        contributionPence: number
        targetSurplusPence: number
    }
    | {
        valid: false
        errors: Partial<Record<DealerBreakEvenField, string>>
    }

// Work in whole pennies: floating-point pounds can round an exact number
// of sales up incorrectly (for example, 0.07 / 0.01).
function amountInPence(value: string): number | null {
    const text = value.trim()
    if (!/^-?(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/.test(text)) return null

    const negative = text.startsWith("-")
    const [whole, fraction = ""] = text.replace(/^-/, "").split(".")
    const pence = Number(whole || "0") * 100 + Number(fraction.padEnd(2, "0"))
    if (!Number.isSafeInteger(pence)) return null
    return negative ? -pence : pence
}

export function calculateDealerBreakEven(input: DealerBreakEvenInput): DealerBreakEvenResult {
    const errors: Partial<Record<DealerBreakEvenField, string>> = {}
    const fixedCosts = amountInPence(input.monthlyFixedCosts)
    const contribution = amountInPence(input.contributionPerSale)
    const surplus = amountInPence(input.targetMonthlySurplus)

    if (fixedCosts === null) {
        errors.monthlyFixedCosts = "Enter your monthly fixed costs as an amount with up to two decimal places."
    } else if (fixedCosts < 0) {
        errors.monthlyFixedCosts = "Monthly fixed costs cannot be negative."
    }

    if (contribution === null) {
        errors.contributionPerSale = "Enter an amount with up to two decimal places for each completed sale."
    } else if (contribution <= 0) {
        errors.contributionPerSale = "Contribution must be above £0. Extra sales with zero or negative contribution will not cover fixed costs."
    }

    if (surplus === null) {
        errors.targetMonthlySurplus = "Enter a surplus target, or enter 0 if you only want to cover your fixed costs."
    } else if (surplus < 0) {
        errors.targetMonthlySurplus = "The target surplus cannot be negative. Enter 0 for break-even only."
    }

    if (fixedCosts !== null && surplus !== null && !Number.isSafeInteger(fixedCosts + surplus)) {
        errors.targetMonthlySurplus = "The combined costs and surplus are too large to calculate accurately. Use smaller amounts."
    }

    if (Object.keys(errors).length || fixedCosts === null || contribution === null || surplus === null) {
        return { valid: false, errors }
    }

    return {
        valid: true,
        breakEvenSales: Math.ceil(fixedCosts / contribution),
        targetSales: Math.ceil((fixedCosts + surplus) / contribution),
        fixedCostsPence: fixedCosts,
        contributionPence: contribution,
        targetSurplusPence: surplus,
    }
}
