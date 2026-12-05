import React, { useEffect, useRef, useState } from 'react';
import { Text, TextInput, TouchableOpacity, View } from 'react-native';
import { marketStyles as s, MarketButton, MarketChoice } from '../marketplace/MarketplaceFields';
import { money, parsePounds, vehicleTypes, vehicleConditions, type PriceRule, type AdjustmentWhen } from '../../lib/tradeMarketplace';
import { setAdjustmentWhen } from '../../lib/tradeMarketplaceApplicability';
import { editableNativePrice } from '../../lib/providerPricingEditing';

const vehicleLabels = { CAR: 'Cars', SUV: 'SUVs', VAN: 'Vans', MOTORCYCLE: 'Motorcycles', MOTORHOME: 'Motorhomes', LIGHT_COMMERCIAL: 'Light commercial', OTHER: 'Other vehicles' };
const conditionLabels = { RUNNING: 'Running', NON_RUNNING: 'Non-running', DAMAGED: 'Damaged' };
function MoneyField({ label, value, onChange, invalid, disabled }: { label: string; value: number; onChange: (value: number) => void; invalid: (invalid: boolean) => void; disabled: boolean }) {
    const [text, setText] = useState((value / 100).toFixed(2)), [error, setError] = useState(false);
    const emitted = useRef(value), report = useRef(invalid); report.current = invalid;
    useEffect(() => { if (value !== emitted.current) { emitted.current = value; setText((value / 100).toFixed(2)); setError(false); report.current(false); } }, [value]);
    useEffect(() => () => report.current(false), []);
    return <View style={{ gap: 8 }}><Text style={s.body}>{label}</Text><TextInput accessibilityLabel={label} keyboardType="decimal-pad" value={text} editable={!disabled} maxLength={15} style={s.input} onChangeText={next => {
        setText(next); try { const amount = parsePounds(next); emitted.current = amount; setError(false); invalid(false); onChange(amount); } catch { setError(true); invalid(true); }
    }}/>{error && <Text accessibilityRole="alert" style={s.body}>Enter pounds with up to two decimal places.</Text>}</View>;
}
function ChoiceCheck({ label, selected, disabled, onPress }: { label: string; selected: boolean; disabled: boolean; onPress: () => void }) {
    return <TouchableOpacity accessibilityRole="checkbox" accessibilityLabel={label} accessibilityState={{ checked: selected, disabled }} disabled={disabled} onPress={onPress} style={[s.input, { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 12, opacity: 1 }]}><Text style={s.body}>{selected ? '✓' : '○'}</Text><Text style={[s.body, { flexShrink: 1 }]}>{label}</Text></TouchableOpacity>;
}
export function NativePriceRuleEditor({ value, onChange, onInvalid, disabled = false, inspection = false }: { value: PriceRule | null; onChange: (value: PriceRule) => void; onInvalid: (field: string, invalid: boolean) => void; disabled?: boolean; inspection?: boolean }) {
    const [method, setMethod] = useState('FIXED'), [newAmount, setNewAmount] = useState(''), [newTax, setNewTax] = useState(''), [newTaxRate, setNewTaxRate] = useState('');
    const invalid = (field: string) => (state: boolean) => onInvalid(field, state);
    if (!value) {
        let amount: number | null = null, taxRate: number | null = null; try { amount = parsePounds(newAmount); } catch {} try { taxRate = parsePounds(newTaxRate); if (taxRate > 10000) taxRate = null; } catch {}
        return <View style={s.card}><Text style={s.body}>No draft price is set.</Text><MarketChoice label="Pricing method" value={method} disabled={disabled} options={[{ value: 'FIXED', label: 'Fixed service price' }, ...(!inspection ? [{ value: 'MILEAGE', label: 'Price per road mile' }] : [])]} onChange={setMethod}/>
            <TextInput accessibilityLabel="New price in pounds" style={s.input} keyboardType="decimal-pad" value={newAmount} onChangeText={setNewAmount} editable={!disabled} maxLength={15}/>
            <MarketChoice label="Provider VAT treatment" disabled={disabled} value={newTax} options={[{ value: 'NONE', label: 'No VAT charged' }, { value: 'INCLUSIVE', label: 'VAT included in prices' }, { value: 'EXCLUSIVE', label: 'VAT added to prices' }]} onChange={setNewTax}/>
            {newTax && newTax !== 'NONE' && <TextInput accessibilityLabel="VAT rate percent" keyboardType="decimal-pad" style={s.input} editable={!disabled} value={newTaxRate} onChangeText={setNewTaxRate} maxLength={6}/>}
            <MarketButton label="Set draft price" disabled={disabled || amount === null || !newTax || (newTax !== 'NONE' && taxRate === null)} onPress={() => { if (!disabled && amount !== null && newTax && (newTax === 'NONE' || taxRate !== null)) onChange({ version: 'draft', model: method === 'MILEAGE' ? { kind: 'MILEAGE', pencePerMile: amount } : { kind: 'FIXED', pricePence: amount }, billableLegs: method === 'MILEAGE' ? ['COLLECTION_TO_DESTINATION'] : [], basePence: 0, minimumPence: 0, discountTiming: 'BEFORE_MINIMUM', charges: [], discounts: [], tax: newTax === 'NONE' ? { mode: 'NONE' } : { mode: newTax as 'INCLUSIVE' | 'EXCLUSIVE', basisPoints: taxRate! } }); }}/>
            <Text style={s.body}>Choose the VAT treatment that applies to your business. Saving a draft does not publish your service.</Text></View>;
    }
    if (!editableNativePrice(value)) return <View style={s.card}><Text style={s.body}>This price uses settings that cannot be edited here. Your existing settings are preserved.</Text></View>;
    const policy = value.adjustmentApplicability;
    const updateAmount = (field: string, next: number) => onChange({ ...value, [field]: next });
    return <View style={{ gap: 16 }}>
        {value.model.kind === 'FIXED' && <MoneyField label="Fixed service price (£)" value={value.model.pricePence} disabled={disabled} invalid={invalid('rate')} onChange={amount => onChange({ ...value, model: { kind: 'FIXED', pricePence: amount } })}/>}
        {value.model.kind === 'MILEAGE' && <MoneyField label="Price per road mile (£)" value={value.model.pencePerMile} disabled={disabled} invalid={invalid('rate')} onChange={amount => onChange({ ...value, model: { kind: 'MILEAGE', pencePerMile: amount } })}/>}
        <MoneyField label="Minimum booking charge (£)" value={value.minimumPence} disabled={disabled} invalid={invalid('minimum')} onChange={amount => updateAmount('minimumPence', amount)}/>
        <MoneyField label="Additional base / call-out (£)" value={value.basePence} disabled={disabled} invalid={invalid('base')} onChange={amount => updateAmount('basePence', amount)}/>
        <Text style={s.body}>{value.tax.mode === 'NONE' ? 'No VAT charged.' : value.tax.mode === 'INCLUSIVE' ? 'Your saved price includes VAT.' : 'Your saved VAT is added to the price.'} The minimum is a price floor, not an extra fee.</Text>
        {!!(value.charges.length || value.discounts.length) && <View style={{ gap: 16 }}><Text style={s.title}>Charges and discounts</Text><Text style={s.body}>{policy ? 'Choose when every item applies before saving.' : 'Existing amounts are preserved. Leave all choices untouched to retain your saved rules, or explicitly choose when every item applies.'}</Text>
            {(['charges', 'discounts'] as const).map(group => value[group].map(item => {
                const when = policy?.[group].find(binding => binding.id === item.id)?.when, selected = when?.kind === 'MATCH' ? when : null;
                const update = (next: AdjustmentWhen | null) => onChange(setAdjustmentWhen(value, group, item.id, next));
                const toggle = (key: 'vehicleTypes' | 'vehicleConditions', option: string) => {
                    const previous = selected?.[key] ?? [], values = previous.includes(option as never) ? previous.filter(value => value !== option) : [...previous, option];
                    const next = { ...(selected ?? { kind: 'MATCH' as const }) };
                    if (values.length) Object.assign(next, { [key]: values }); else delete next[key];
                    update(next);
                };
                const amount = 'amountPence' in item ? money(item.amountPence) : (item.basisPoints / 100).toFixed(2).replace(/\.00$/, '') + '%';
                return <View key={group + ':' + item.id} style={s.card}><Text style={s.title}>{item.label} · {amount} {group === 'charges' ? 'charge' : 'discount'}</Text>
                    <Text style={s.body}>{group === 'charges' ? ('minimumIncludes' in item && item.minimumIncludes ? 'Included when checking the minimum booking charge.' : 'Added after the minimum booking charge.') : value.discountTiming === 'BEFORE_MINIMUM' ? 'Applied before the minimum booking charge.' : 'Applied after the minimum booking charge.'}</Text>
                    <MarketChoice label={'When ' + item.label + ' applies'} disabled={disabled} value={when?.kind ?? ''} options={[{ value: '', label: 'Choose when it applies' }, { value: 'ALWAYS', label: 'Every booking' }, { value: 'MATCH', label: 'Selected vehicles' }]} onChange={kind => update(kind === 'ALWAYS' ? { kind: 'ALWAYS' } : kind === 'MATCH' ? { kind: 'MATCH' } : null)}/>
                    {selected && <><Text style={s.body}>Vehicle types</Text>{vehicleTypes.map(type => <ChoiceCheck key={type} label={vehicleLabels[type]} selected={!!selected.vehicleTypes?.includes(type)} disabled={disabled} onPress={() => toggle('vehicleTypes', type)}/>)}
                        {(!inspection || !!selected.vehicleConditions?.length) && <><Text style={s.body}>Vehicle conditions</Text>{vehicleConditions.map(condition => <ChoiceCheck key={condition} label={conditionLabels[condition]} selected={!!selected.vehicleConditions?.includes(condition)} disabled={disabled || (inspection && !selected.vehicleConditions?.includes(condition))} onPress={() => toggle('vehicleConditions', condition)}/>)}</>}
                        {!selected.vehicleTypes?.length && !selected.vehicleConditions?.length && <Text accessibilityRole="alert" style={s.body}>Choose at least one vehicle type or condition.</Text>}
                        <Text style={s.body}>When both groups are selected, the vehicle must match both. An unselected group places no further restriction.</Text></>}
                </View>;
            }))}
            <Text style={s.body}>{inspection ? 'Inspection prices can use vehicle types or every booking. Remove any saved condition restrictions before publication.' : 'Pricing conditions do not enable non-running or damaged-vehicle services. Existing service approval checks still apply.'}</Text>
        </View>}
    </View>;
}
