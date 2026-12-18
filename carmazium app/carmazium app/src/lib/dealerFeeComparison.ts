/** Cash-fee comparison only; no VAT-recovery or profit calculation. */
export function parseFeePence(value: string): number | null {
    const input = value.trim()
    if (!/^(0|[1-9]\d{0,5})(\.\d{1,2})?$/.test(input)) return null
    const [pounds, pennies = ''] = input.split('.')
    const total = Number(pounds) * 100 + Number(pennies.padEnd(2, '0'))
    return total <= 10_000_000 ? total : null
}
export function parsePurchaseCount(value: string): number | null {
    if (!/^(0|[1-9]\d{0,4})$/.test(value.trim())) return null
    const count = Number(value.trim())
    return count <= 10_000 ? count : null
}
export function compareDealerFees(otherPence: number, count: number, ourPence: number) {
    if (![otherPence, count, ourPence].every(n => Number.isSafeInteger(n) && n >= 0)
        || otherPence > 10_000_000 || ourPence > 10_000_000 || count > 10_000) return null
    const currentMonthly = otherPence * count
    const carmaziumMonthly = ourPence * count
    const monthlyDifference = currentMonthly - carmaziumMonthly
    return { currentMonthly, carmaziumMonthly, monthlyDifference, annualDifference: monthlyDifference * 12 }
}
export const formatFeeMoney = (pence: number) => new Intl.NumberFormat('en-GB', {
    style: 'currency', currency: 'GBP', minimumFractionDigits: pence % 100 === 0 ? 0 : 2,
}).format(pence / 100)
