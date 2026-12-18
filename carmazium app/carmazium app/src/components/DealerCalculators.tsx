import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Button } from './Button';
import { FormField, pageStyles } from './NativePage';
import { Colors } from '../constants/colors';
import { PRICING } from '../constants/pricing';
import { Radius, Spacing } from '../constants/spacing';
import { FontFamily, TextPresets, Type } from '../constants/typography';
import { compareDealerFees, formatFeeMoney, parseFeePence, parsePurchaseCount } from '../lib/dealerFeeComparison';
import { calculateDealerBreakEven, type DealerBreakEvenField, type DealerBreakEvenInput } from '../lib/dealerBreakEven';

function Result({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return <View accessible accessibilityLabel={`${label}: ${value}${detail ? `. ${detail}` : ''}`} style={styles.result}>
    <Text style={pageStyles.label}>{label}</Text>
    <Text style={styles.figure}>{value}</Text>
    {!!detail && <Text style={styles.note}>{detail}</Text>}
  </View>;
}

export function DealerSavingsCalculator() {
  const [fee, setFee] = useState('450.00');
  const [volume, setVolume] = useState('20');
  const [illustrative, setIllustrative] = useState(true);
  const pence = parseFeePence(fee);
  const count = parsePurchaseCount(volume);
  const ourPence = Math.round(PRICING.marketplace.auction.buyerFee * 100);
  const result = pence !== null && count !== null ? compareDealerFees(pence, count, ourPence) : null;
  const direction = result && result.monthlyDifference < 0 ? 'additional cost' : 'potential savings';
  const feeError = fee !== '' && pence === null ? 'Enter £0 to £100,000 with up to two decimal places, without commas.' : undefined;
  const volumeError = volume !== '' && count === null ? 'Enter a whole number from 0 to 10,000.' : undefined;

  return <View style={pageStyles.panel}>
    <Text style={styles.eyebrow}>Your dealership. Your numbers.</Text>
    <Text accessibilityRole="header" style={styles.heading}>How much could you save in buyer fees?</Text>
    <Text style={pageStyles.body}>Compare the total buyer fee you pay per vehicle with our standard {formatFeeMoney(ourPence)} fee. Use amounts payable including any VAT and equivalent mandatory buyer charges. This compares cash fees, not costs after VAT recovery.</Text>
    <FormField label="Your total buyer fee (£)" value={fee} inputMode="decimal" keyboardType="decimal-pad" autoCorrect={false}
      accessibilityHint={feeError ?? 'Include any VAT and equivalent mandatory buyer charges.'}
      onChangeText={value => { setFee(value); setIllustrative(false); }} />
    {!!feeError && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={pageStyles.error}>{feeError}</Text>}
    <FormField label="Vehicles purchased per month" value={volume} inputMode="numeric" keyboardType="number-pad" autoCorrect={false}
      accessibilityHint={volumeError ?? 'Enter a whole number from 0 to 10,000.'}
      onChangeText={value => { setVolume(value); setIllustrative(false); }} />
    {!!volumeError && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={pageStyles.error}>{volumeError}</Text>}
    <Text style={styles.note}>{illustrative
      ? 'Illustrative example: £450 total buyer fee × 20 purchases/month. Not Motorway rates. Edit either figure to compare your own fees.'
      : 'Your fee-only estimate. Include any VAT and equivalent mandatory buyer charges; exclude optional delivery from both amounts.'}</Text>
    <View accessibilityLiveRegion="polite" style={styles.results}>
      {result ? <>
        <Result label="Your entered fee × monthly purchases" value={formatFeeMoney(result.currentMonthly)} />
        <Result label="CarMazium × monthly purchases" value={formatFeeMoney(result.carmaziumMonthly)} />
        <Result label={`Monthly ${direction}`} value={formatFeeMoney(Math.abs(result.monthlyDifference))} />
        <Result label={`Annual ${direction}`} value={formatFeeMoney(Math.abs(result.annualDifference))} />
        {result.monthlyDifference === 0 && <Text style={pageStyles.body}>No fee difference for these inputs.</Text>}
        {result.monthlyDifference < 0 && <Text style={pageStyles.body}>Your entered fee is lower. CarMazium would cost more in buyer fees for these purchases.</Text>}
      </> : <Text style={pageStyles.body}>Enter a valid fee and whole monthly purchase volume to see your estimate.</Text>}
    </View>
    <Text style={styles.note}>Illustrative fee-only estimate using your inputs and the current standard fee. Annual figures assume the same monthly volume for 12 months. No guarantee of stock, purchase volume, savings or profit. Account-specific grants are not modelled. Check invoice VAT treatment before relying on a comparison.</Text>
    <Text accessibilityRole="header" style={pageStyles.label}>Flat at every purchase value</Text>
    {[2000, 10000, 30000, 50000].map(price => <Result key={price} label={`Vehicle price ${formatFeeMoney(price * 100)}`} value={`${formatFeeMoney(ourPence)} buyer fee`} />)}
    <Text style={styles.note}>Illustrative vehicle values, not available stock. The fee is separate from the vehicle purchase price.</Text>
  </View>;
}

const EXAMPLE: DealerBreakEvenInput = { monthlyFixedCosts: '6000', contributionPerSale: '750', targetMonthlySurplus: '3000' };
const fields: { name: DealerBreakEvenField; label: string; help: string }[] = [
  { name: 'monthlyFixedCosts', label: 'Monthly fixed costs (£)', help: 'Premises, staff and other monthly overhead. Exclude costs already counted against each car.' },
  { name: 'contributionPerSale', label: 'Contribution per completed sale (£)', help: 'Achieved sale price less the vehicle, variable costs and applicable tax, before fixed overhead.' },
  { name: 'targetMonthlySurplus', label: 'Target monthly surplus (£)', help: 'Enter 0 if you only want to cover your fixed costs.' },
];
const currency = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' });
const wholeNumber = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 });

export function DealerBreakEvenCalculator() {
  const [input, setInput] = useState<DealerBreakEvenInput>({ ...EXAMPLE });
  const result = calculateDealerBreakEven(input);
  return <View style={pageStyles.panel}>
    <Text style={styles.eyebrow}>Dealer planning tool</Text>
    <Text accessibilityRole="header" style={styles.heading}>Calculate your monthly sales target</Text>
    <Text style={pageStyles.body}>Start with the example below, then enter your own figures. Results update as you type and round up to completed cars.</Text>
    {fields.map(field => {
      const error = result.valid ? undefined : result.errors[field.name];
      return <View key={field.name} style={styles.field}>
        <FormField label={field.label} value={input[field.name]} inputMode="decimal" keyboardType="decimal-pad" autoCorrect={false}
          accessibilityHint={error ? `Check this figure: ${error} ${field.help}` : field.help}
          onChangeText={value => setInput(previous => ({ ...previous, [field.name]: value }))} />
        <Text style={styles.note}>{field.help}</Text>
        {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={pageStyles.error}>Check this figure: {error}</Text>}
      </View>;
    })}
    <View accessibilityLiveRegion="polite" style={styles.results}>
      {result.valid ? <>
        <Result label="Break-even sales per month" value={`${wholeNumber.format(result.breakEvenSales)} ${result.breakEvenSales === 1 ? 'car' : 'cars'}`}
          detail={`${currency.format(result.fixedCostsPence / 100)} ÷ ${currency.format(result.contributionPence / 100)}, rounded up.`} />
        <Result label="Sales to reach your surplus target" value={`${wholeNumber.format(result.targetSales)} ${result.targetSales === 1 ? 'car' : 'cars'}`}
          detail={`(${currency.format(result.fixedCostsPence / 100)} + ${currency.format(result.targetSurplusPence / 100)}) ÷ ${currency.format(result.contributionPence / 100)}, rounded up.`} />
      </> : <Text style={pageStyles.body}>Check the highlighted figures to calculate a sales target.</Text>}
    </View>
    <Text style={styles.note}>Use a realistic average contribution from completed sales. Count each expense once, and apply tax consistently. This model assumes contribution stays the same as sales increase.</Text>
    <Text style={styles.note}>These are planning targets, not a sales forecast or take-home profit. Check stock capacity, demand and cash flow separately; any costs or taxes omitted from your figures remain outside the result.</Text>
    <Button label="Reset example" variant="outline" onPress={() => setInput({ ...EXAMPLE })} />
  </View>;
}

const styles = StyleSheet.create({
  eyebrow: { fontFamily: FontFamily.semiBold, fontSize: Type.label, color: Colors.accent },
  heading: { fontFamily: FontFamily.bold, fontSize: Type.h3, color: Colors.textPrimary },
  note: { fontFamily: FontFamily.regular, fontSize: Type.body, lineHeight: Type.h4, color: Colors.textSecondary },
  figure: { ...TextPresets.monoFigure, color: Colors.textPrimary },
  results: { gap: Spacing.itemGap },
  result: { borderWidth: 1, borderColor: Colors.border, borderRadius: Radius.inline, padding: Spacing.cardPadSm, gap: Spacing.itemGap },
  field: { gap: Spacing.itemGap },
});
