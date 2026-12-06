import React, { useEffect, useRef, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { marketStyles as s, MarketButton } from '../marketplace/MarketplaceFields';
import { parsePounds, type PriceRule } from '../../lib/tradeMarketplace';
import { NativeBillableLegEditor } from './NativeBillableLegs';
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
    const [replacing, setReplacing] = useState(false), [drafts, setDrafts] = useState<Record<string, boolean>>({});
    const draftRef = useRef(drafts), replacingRef = useRef(replacing), active = useRef(true);
    const current = useRef({ value, onChange, onInvalid, disabled }); current.current = { value, onChange, onInvalid, disabled };
    useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
    const reportInvalid = (field: string, state: boolean) => {
        if (['modelDraft', 'billableLegDraft', 'adjustmentDraft', 'vatDraft'].includes(field)) {
            if (draftRef.current[field] !== state) {
                const next = { ...draftRef.current, [field]: state }; draftRef.current = next;
                if (active.current) setDrafts(next);
            }
        }
        current.current.onInvalid(field, state);
    };
    const competingDraft = (except: string) => Object.entries(draftRef.current).some(([field, pending]) => field !== except && pending);
    const invalid = (field: string) => (state: boolean) => reportInvalid(field, state);
    if (!value) return <NativeNewPrice inspection={inspection} disabled={disabled} onChange={onChange} onInvalid={reportInvalid}/>;
    if (!editableNativePrice(value) || (inspection && value.model.kind !== 'FIXED')) return <View style={s.card}><Text style={s.body}>This price uses settings that cannot be edited here. Your existing settings are preserved.</Text></View>;
    const fieldsDisabled = disabled || replacing;
    const updateAmount = (field: string, next: number) => {
        const props = current.current;
        if (active.current && !props.disabled && !replacingRef.current && props.value) props.onChange({ ...props.value, [field]: next });
    };
    return <View style={{ gap: 16 }}>
        {value.model.kind === 'FIXED' && <MoneyField label="Fixed service price (£)" value={value.model.pricePence} disabled={fieldsDisabled} invalid={invalid('rate')} onChange={amount => { const props = current.current; if (active.current && !props.disabled && !replacingRef.current && props.value?.model.kind === 'FIXED') props.onChange({ ...props.value, model: { kind: 'FIXED', pricePence: amount } }); }}/>}
        {value.model.kind === 'MILEAGE' && <MoneyField label="Price per road mile (£)" value={value.model.pencePerMile} disabled={fieldsDisabled} invalid={invalid('rate')} onChange={amount => { const props = current.current; if (active.current && !props.disabled && !replacingRef.current && props.value?.model.kind === 'MILEAGE') props.onChange({ ...props.value, model: { kind: 'MILEAGE', pencePerMile: amount } }); }}/>}
        {(value.model.kind === 'TIERED_MILEAGE' || value.model.kind === 'BANDED_MILEAGE') && <NativeMileageSummary model={value.model}/>}
        {replacing ? <NativePricingMethodReplacement value={value} inspection={inspection} disabled={disabled || competingDraft('modelDraft')} onInvalid={reportInvalid} onCancel={() => { replacingRef.current = false; setReplacing(false); }} onApply={next => { if (active.current && !current.current.disabled && replacingRef.current) { current.current.onChange(next); replacingRef.current = false; setReplacing(false); } }}/> : !inspection && <MarketButton label="Change pricing method or distance rates" outline disabled={disabled || competingDraft('modelDraft')} onPress={() => {
            if (!active.current || current.current.disabled || replacingRef.current || competingDraft('modelDraft')) return;
            replacingRef.current = true; reportInvalid('modelDraft', true); setReplacing(true);
        }}/>}
        {!inspection && value.model.kind !== 'FIXED' && <NativeBillableLegEditor canBeginDraft={() => !competingDraft('billableLegDraft')} value={value} onChange={onChange} onInvalid={reportInvalid} disabled={disabled || replacing || competingDraft('billableLegDraft')}/>}
        <MoneyField label="Minimum booking charge (£)" value={value.minimumPence} disabled={fieldsDisabled} invalid={invalid('minimum')} onChange={amount => updateAmount('minimumPence', amount)}/>
        <MoneyField label="Additional base / call-out (£)" value={value.basePence} disabled={fieldsDisabled} invalid={invalid('base')} onChange={amount => updateAmount('basePence', amount)}/>
        <Text style={s.body}>The minimum is a price floor, not an extra fee.</Text>
        <NativeVatEditor canBeginDraft={() => !competingDraft('vatDraft')} value={value} disabled={fieldsDisabled || competingDraft('vatDraft')} onChange={onChange} onInvalid={reportInvalid}/>
        <NativePriceAdjustments canBeginDraft={() => !competingDraft('adjustmentDraft')} value={value} disabled={fieldsDisabled || competingDraft('adjustmentDraft')} inspection={inspection} onChange={onChange} onInvalid={reportInvalid}/>
    </View>;
}