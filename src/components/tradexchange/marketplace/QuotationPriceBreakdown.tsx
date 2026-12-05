import { money, type PriceBreakdown } from '@/lib/tradeMarketplace'

/** Display the server's itemisation; never calculate a new payable amount here. */
export function QuotationPriceBreakdown({ price, serviceLabel = 'Mileage / service charge', showTotal = true }: {
    price: PriceBreakdown; serviceLabel?: string; showTotal?: boolean
}) {
    const charges = price.charges || [], discounts = price.discounts || []
    const discountRows = discounts.length ? discounts.map(d => ({ id: d.id, label: 'Discount: ' + d.label, amountPence: d.amountPence }))
        : price.discountPence ? [{ id: 'total', label: 'Discount', amountPence: price.discountPence }] : []
    const row = (id: string, label: string, amount: number, subtract = false) =>
        <div key={id} className="flex justify-between gap-4"><dt className="min-w-0 break-words">{label}</dt><dd className="shrink-0 whitespace-nowrap">{subtract ? '−' : ''}{money(amount)}</dd></div>
    const renderedDiscounts = discountRows.map(d => row('discount-' + d.id, d.label, d.amountPence, true))
    return <div className="space-y-2 text-base text-[var(--text-primary)]">
        {price.minimumPence !== undefined && <p>Minimum booking charge (price floor): {money(price.minimumPence)}</p>}
        <dl className="space-y-2">
            {row('service', serviceLabel, price.servicePence)}
            {row('base', 'Base / call-out', price.basePence)}
            {charges.filter(c => c.minimumIncludes).map(c => row('charge-' + c.id, c.label + ' (counts towards minimum)', c.amountPence))}
            {price.discountTiming === 'BEFORE_MINIMUM' && renderedDiscounts}
            {row('minimum', 'Minimum charge adjustment', price.minimumAdjustmentPence)}
            {charges.filter(c => !c.minimumIncludes).map(c => row('charge-' + c.id, c.label + ' (added after minimum)', c.amountPence))}
            {price.discountTiming !== 'BEFORE_MINIMUM' && renderedDiscounts}
            {row('subtotal', price.tax.mode === 'INCLUSIVE' ? 'Subtotal (VAT included)' : 'Subtotal before VAT', price.subtotalPence)}
            {row('tax', price.tax.mode === 'INCLUSIVE' ? 'VAT included in subtotal' : 'VAT', price.taxPence)}
            {price.customerChargePolicy === 'CUSTOMER_SERVICE_3_V1' && row('supplier-total', 'Service price including any VAT', price.supplierPricePence!)}
            {price.customerChargePolicy === 'CUSTOMER_SERVICE_3_V1' && row('customer-charge', 'Customer service charge (3%)', price.customerServiceChargePence!)}
            {showTotal && <div className="flex justify-between gap-4 font-bold"><dt>Total</dt><dd className="whitespace-nowrap">{money(price.grossPence)}</dd></div>}
        </dl>
        {price.customerChargePolicy === "CUSTOMER_SERVICE_3_V1" && <p className="mt-2 text-sm">If your service is refunded, we refund the same proportion of the 3% service charge. A full refund includes the whole charge.</p>}
    </div>
}
