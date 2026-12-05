import React from 'react';
import { Text, View } from 'react-native';
import { money, type PriceBreakdown } from '../../lib/tradeMarketplace';
import { marketStyles as s } from './MarketplaceFields';

/** Render the immutable server amounts in the same order as the pricing engine. */
export function NativePriceBreakdown({ price, serviceLabel = 'Mileage / service charge', showTotal = true }: {
    price: PriceBreakdown; serviceLabel?: string; showTotal?: boolean;
}) {
    const charges = price.charges || [], discounts = price.discounts || [];
    const discountRows = discounts.length ? discounts.map(d => ({ id: d.id, label: 'Discount: ' + d.label, amountPence: d.amountPence }))
        : price.discountPence ? [{ id: 'total', label: 'Discount', amountPence: price.discountPence }] : [];
    const row = (id: string, label: string, amount: number, subtract = false) =>
        <Text key={id} style={s.body}>{label}: {subtract ? '−' : ''}{money(amount)}</Text>;
    const renderedDiscounts = discountRows.map(d => row('discount-' + d.id, d.label, d.amountPence, true));
    return <View style={{ gap: 8 }}>
        {price.minimumPence !== undefined && row('floor', 'Minimum booking charge (price floor)', price.minimumPence)}
        {price.customerChargePolicy === 'CUSTOMER_SERVICE_3_V1' && <Text style={s.body}>If your service is refunded, we refund the same proportion of the 3% service charge. A full refund includes the whole charge.</Text>}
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
            {showTotal && <Text style={[s.body, { fontWeight: '700' }]}>Total: {money(price.grossPence)}</Text>}
    </View>;
}
