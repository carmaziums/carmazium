import React, { useEffect, useRef, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { marketStyles as s, MarketButton } from '../marketplace/MarketplaceFields';
import { parsePounds, type PriceRule } from '../../lib/tradeMarketplace';
import { NativePriceAdjustments } from './NativePriceAdjustments';
import { NativeVatEditor } from './NativeVatEditor';
import { editableNativePrice } from '../../lib/providerPricingEditing';
import { NativeMileageSummary, NativeNewPrice, NativePricingMethodReplacement } from './NativeMileagePricing';

function MoneyField({ label, value, onChange, invalid, disabled }: { label: string; value: number; onChange: (value: number) => void; invalid: (invalid: boolean) => void; disabled: boolean }) {
    const [text, setText] = useState((value / 100).toFixed(2)), [error, setError] = useState(false);
    const emitted = useRef(value), report = useRef(invalid); report.current = invalid;
    useEffect(() => { if (value !== emitted.current) { emitted.current = value; setText((value / 100).toFixed(2)); setError(false); report.current(false); } }, [value]);
    useEffect(() => () => report.current(false), []);
    return <View style={{ gap: 8 }}><Text style={s.body}>{label}</Text><TextInput accessibilityLabel={label} keyboardType="decimal-pad" value={text} editable={!disabled} maxLength={15} style={s.input} onChangeText={next => {
        if (disabled) return;
        setText(next); try { const amount = parsePounds(next); emitted.current = amount; setError(false); invalid(false); onChange(amount); } catch { setError(true); invalid(true); }
    }}/>{error && <Text accessibilityRole="alert" style={s.body}>Enter pounds with up to two decimal places.</Text>}</View>;
}
export function NativePriceRuleEditor({ value, onChange, onInvalid, disabled = false, inspection = false }: { value: PriceRule | null; onChange: (value: PriceRule) => void; onInvalid: (field: string, invalid: boolean) => void; disabled?: boolean; inspection?: boolean }) {
    const [replacing, setReplacing] = useState(false);
    const invalid = (field: string) => (state: boolean) => onInvalid(field, state);
    if (!value) return <NativeNewPrice inspection={inspection} disabled={disabled} onChange={onChange} onInvalid={onInvalid}/>;
    if (!editableNativePrice(value) || (inspection && value.model.kind !== 'FIXED')) return <View style={s.card}><Text style={s.body}>This price uses settings that cannot be edited here. Your existing settings are preserved.</Text></View>;
    const fieldsDisabled = disabled || replacing;
    const updateAmount = (field: string, next: number) => onChange({ ...value, [field]: next });
    return <View style={{ gap: 16 }}>
        {value.model.kind === 'FIXED' && <MoneyField label="Fixed service price (£)" value={value.model.pricePence} disabled={fieldsDisabled} invalid={invalid('rate')} onChange={amount => onChange({ ...value, model: { kind: 'FIXED', pricePence: amount } })}/>}
        {value.model.kind === 'MILEAGE' && <MoneyField label="Price per road mile (£)" value={value.model.pencePerMile} disabled={fieldsDisabled} invalid={invalid('rate')} onChange={amount => onChange({ ...value, model: { kind: 'MILEAGE', pencePerMile: amount } })}/>}
        {(value.model.kind === 'TIERED_MILEAGE' || value.model.kind === 'BANDED_MILEAGE') && <NativeMileageSummary model={value.model}/>}
        {replacing ? <NativePricingMethodReplacement value={value} inspection={inspection} disabled={disabled} onInvalid={onInvalid} onCancel={() => setReplacing(false)} onApply={model => { onChange({ ...value, model, billableLegs: model.kind === 'FIXED' ? [] : ['COLLECTION_TO_DESTINATION'] }); setReplacing(false); }}/> : !inspection && <MarketButton label="Change pricing method or distance rates" outline disabled={disabled} onPress={() => { onInvalid('modelDraft', true); setReplacing(true); }}/>}
        <MoneyField label="Minimum booking charge (£)" value={value.minimumPence} disabled={fieldsDisabled} invalid={invalid('minimum')} onChange={amount => updateAmount('minimumPence', amount)}/>
        <MoneyField label="Additional base / call-out (£)" value={value.basePence} disabled={fieldsDisabled} invalid={invalid('base')} onChange={amount => updateAmount('basePence', amount)}/>
        <Text style={s.body}>The minimum is a price floor, not an extra fee.</Text>
        <NativeVatEditor value={value} disabled={fieldsDisabled} onChange={onChange} onInvalid={onInvalid}/>
        <NativePriceAdjustments value={value} disabled={fieldsDisabled} inspection={inspection} onChange={onChange} onInvalid={onInvalid}/>
    </View>;
}