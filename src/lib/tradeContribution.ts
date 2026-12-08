// Planning only. Never use these public rate assumptions to settle a booking.
export const initialPlan = {
    alreadyPaid: false, received: '0', price: '100', bookings: '1', batch: '1', refund: '0', credit: '0',
    cardRate: '1.50', cardFixed: '0.20', payoutRate: '0.25', payoutFixed: '0.10', monthly: '2',
}
export type Plan = typeof initialPlan

function hundredths(raw: string) {
    if (!/^\d{1,6}(?:\.\d{1,2})?$/.test(raw)) return NaN
    const [whole, fraction = ''] = raw.split('.')
    return Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
}
function count(raw: string) {
    return /^[1-9]\d{0,3}$/.test(raw) ? Number(raw) : NaN
}
function rounded(amount: number, numerator: number, denominator = 10000) {
    return Number((BigInt(amount) * BigInt(numerator) + BigInt(Math.floor(denominator / 2))) / BigInt(denominator))
}

export function planContribution(p: Plan) {
    const bookings = count(p.bookings), batch = count(p.batch)
    const price = hundredths(p.price), refund = hundredths(p.refund), credit = hundredths(p.credit)
    const cardRate = hundredths(p.cardRate), payoutRate = hundredths(p.payoutRate)
    const fixed = hundredths(p.cardFixed), payoutFixed = hundredths(p.payoutFixed), monthly = hundredths(p.monthly)
    if (![bookings,batch].every(Number.isFinite)) return { error: 'Enter whole booking counts from 1 to 9,999.' } as const
    if (![price,refund,credit,cardRate,payoutRate,fixed,payoutFixed,monthly].every(Number.isFinite) || !price)
        return { error: 'Enter a positive price and non-negative amounts with up to two decimal places.' } as const
    if (cardRate > 10000 || payoutRate > 10000) return { error: 'Percentages cannot exceed 100.' } as const
    if (refund > price) return { error: 'The service refund exceeds the original service price.' } as const
    const charge = rounded(price,300), paid = price + charge
    if (paid < 30) return { error: 'The customer total must be at least 30p.' } as const
    const card = rounded(paid,cardRate) + fixed
    if (credit > card || (!refund && credit)) return { error: 'A processing credit requires a refund and cannot exceed the card fee.' } as const
    const chargeRefund = rounded(charge,refund,price)
    const returned = refund + chargeRefund
    const commission = rounded(price-refund,900)
    const share = price-refund-commission
    const retained = card-credit
    const originalShare = price-rounded(price,900)
    const liability = refund ? retained : 0
    const withheld = p.alreadyPaid ? 0 : Math.min(share,liability)
    const due = p.alreadyPaid ? originalShare-share+liability : liability-withheld
    const received = hundredths(p.received)
    if (!Number.isFinite(received) || received > due)
        return { error: 'Enter a cleared recovery from GBP 0 to GBP '+(due/100).toFixed(2)+' per booking.' } as const
    const outstanding = due-received
    // A later recovery does not undo a completed bank payout or its fee.
    const supplier = p.alreadyPaid ? originalShare : share-withheld
    const recovered = withheld+received
    const full = Math.floor(bookings/batch), remainder = bookings % batch
    const payoutCost = (size:number) => size && supplier ? rounded(size*supplier,payoutRate)+payoutFixed : 0
    const payouts = supplier ? Math.ceil(bookings/batch) : 0
    const payoutFees = full*payoutCost(batch)+payoutCost(remainder)
    const activeFee = payouts ? monthly : 0
    const costs = retained*bookings+payoutFees+activeFee
    const contribution = (paid-returned-supplier+received)*bookings-costs
    const chargeBalance = contribution-commission*bookings
    return { bookings, paid, charge, returned, chargeRefund, commission, share, retained, recovered, outstanding,
        supplier, withheld, due, received, payouts, payoutFees, activeFee, costs, chargeBalance, contribution,
        average: Math.sign(contribution)*rounded(Math.abs(contribution),1,bookings) } as const
}
