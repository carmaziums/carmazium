import React, { useEffect, useRef, useState } from 'react';
import { Text, TextInput, TouchableOpacity, View } from 'react-native';
import { marketStyles as s, MarketButton, MarketChoice } from '../marketplace/MarketplaceFields';
import { money, vehicleTypes, vehicleConditions, type PriceRule, type AdjustmentWhen } from '../../lib/tradeMarketplace';
import { setAdjustmentWhen } from '../../lib/tradeMarketplaceApplicability';
import { blankAdjustmentDraft, priceAdjustmentDraft, applyPriceAdjustment, removePriceAdjustment, changeDiscountTiming,
    supportsAdjustmentAmounts, type AdjustmentDraft, type AdjustmentGroup } from '../../lib/tradeMarketplaceAdjustmentEditing';

const vehicleLabels = { CAR: 'Cars', SUV: 'SUVs', VAN: 'Vans', MOTORCYCLE: 'Motorcycles', MOTORHOME: 'Motorhomes', LIGHT_COMMERCIAL: 'Light commercial', OTHER: 'Other vehicles' };
const conditionLabels = { RUNNING: 'Running', NON_RUNNING: 'Non-running', DAMAGED: 'Damaged' };
function ChoiceCheck({ label, selected, disabled, onPress }: { label: string; selected: boolean; disabled: boolean; onPress: () => void }) {
    return <TouchableOpacity accessibilityRole="checkbox" accessibilityLabel={label} accessibilityState={{ checked: selected, disabled }}
        disabled={disabled} onPress={() => { if (!disabled) onPress(); }} style={[s.input, { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 12, opacity: 1 }]}>
        <Text style={s.body}>{selected ? '✓' : '○'}</Text><Text style={[s.body, { flexShrink: 1 }]}>{label}</Text>
    </TouchableOpacity>;
}
function Applicability({ label, when, onChange, disabled, inspection }: { label: string; when: AdjustmentWhen | null | undefined;
    onChange: (when: AdjustmentWhen | null) => void; disabled: boolean; inspection: boolean }) {
    const selected = when?.kind === 'MATCH' ? when : null;
    const toggle = (key: 'vehicleTypes' | 'vehicleConditions', option: string) => {
        if (disabled) return;
        const previous = selected?.[key] ?? [], values = previous.includes(option as never) ? previous.filter(value => value !== option) : [...previous, option];
        const next = { ...(selected ?? { kind: 'MATCH' as const }) };
        if (values.length) Object.assign(next, { [key]: values }); else delete next[key];
        onChange(next);
    };
    return <View style={{ gap: 12 }}>
        <MarketChoice label={label} disabled={disabled} value={when?.kind ?? ''} options={[{ value: '', label: 'Choose when it applies' }, { value: 'ALWAYS', label: 'Every booking' }, { value: 'MATCH', label: 'Selected vehicles' }]}
            onChange={kind => { if (!disabled) onChange(kind === 'ALWAYS' ? { kind: 'ALWAYS' } : kind === 'MATCH' ? { kind: 'MATCH' } : null); }}/>
        {selected && <><Text style={s.body}>Vehicle types</Text>{vehicleTypes.map(type => <ChoiceCheck key={type} label={vehicleLabels[type]} selected={!!selected.vehicleTypes?.includes(type)} disabled={disabled} onPress={() => toggle('vehicleTypes', type)}/>)}
            {(!inspection || !!selected.vehicleConditions?.length) && <><Text style={s.body}>Vehicle conditions</Text>{vehicleConditions.map(condition => <ChoiceCheck key={condition} label={conditionLabels[condition]} selected={!!selected.vehicleConditions?.includes(condition)}
                disabled={disabled || (inspection && !selected.vehicleConditions?.includes(condition))} onPress={() => toggle('vehicleConditions', condition)}/>)}</>}
            {!selected.vehicleTypes?.length && !selected.vehicleConditions?.length && <Text accessibilityRole="alert" style={s.body}>Choose at least one vehicle type or condition.</Text>}
            <Text style={s.body}>When both groups are selected, the vehicle must match both. An unselected group places no further restriction.</Text></>}
    </View>;
}
type Editor = { group: AdjustmentGroup; replaceId: string | null; draft: AdjustmentDraft };
export function NativePriceAdjustments({ value, onChange, onInvalid, disabled, inspection, canBeginDraft }: {
    value: PriceRule; onChange: (value: PriceRule) => void; onInvalid: (field: string, invalid: boolean) => void; disabled: boolean; inspection: boolean; canBeginDraft?: () => boolean;
}) {
    const [editor, setEditor] = useState<Editor | null>(null), [error, setError] = useState('');
    const draftRef = useRef(editor), current = useRef({ value, onChange, onInvalid, disabled, inspection, canBeginDraft });
    draftRef.current = editor; current.current = { value, onChange, onInvalid, disabled, inspection, canBeginDraft };
    // Keep Save blocked through the commit that applies/cancels the isolated row draft.
    useEffect(() => { if (!editor) current.current.onInvalid('adjustmentDraft', false); }, [editor]);
    useEffect(() => () => current.current.onInvalid('adjustmentDraft', false), []);
    const editable = supportsAdjustmentAmounts(value);
    const begin = (group: AdjustmentGroup, id: string | null) => {
        if (current.current.disabled || draftRef.current || current.current.canBeginDraft?.() === false) return;
        try {
            const draft = id === null ? blankAdjustmentDraft(current.current.value, group) : priceAdjustmentDraft(current.current.value, group, id);
            const next = { group, replaceId: id, draft }; draftRef.current = next; setEditor(next); setError('');
            current.current.onInvalid('adjustmentDraft', true);
        } catch (cause) { setError(cause instanceof Error ? cause.message : 'This adjustment cannot be edited here.'); }
    };
    const update = (patch: Partial<AdjustmentDraft>) => {
        const prior = draftRef.current;
        if (current.current.disabled || !prior) return;
        const next = { ...prior, draft: { ...prior.draft, ...patch } }; draftRef.current = next; setEditor(next); setError('');
    };
    const cancel = () => {
        if (current.current.disabled) return;
        draftRef.current = null; setEditor(null); setError('');
    };
    const apply = () => {
        const latest = draftRef.current, props = current.current;
        if (props.disabled || !latest) return;
        try {
            const next = applyPriceAdjustment(props.value, latest.group, latest.draft, latest.replaceId, props.inspection);
            props.onChange(next); draftRef.current = null; setEditor(null); setError('');
        } catch (cause) { setError(cause instanceof Error ? cause.message : 'Complete the adjustment.'); }
    };
    const remove = (group: AdjustmentGroup, id: string) => {
        const props = current.current;
        if (props.disabled || draftRef.current) return;
        try { props.onChange(removePriceAdjustment(props.value, group, id)); setError(''); }
        catch (cause) { setError(cause instanceof Error ? cause.message : 'This adjustment cannot be removed here.'); }
    };
    let ready = false, validationError = '';
    if (editor) { try { applyPriceAdjustment(value, editor.group, editor.draft, editor.replaceId, inspection); ready = true; }
        catch (cause) { validationError = cause instanceof Error ? cause.message : 'Complete the adjustment.'; } }
    const rowDisabled = disabled || !!editor, policy = value.adjustmentApplicability;
    if (!editable) return <View style={s.card}><Text style={s.body}>These saved charges or discounts use settings that cannot be edited here. They are preserved.</Text></View>;
    return <View style={{ gap: 16 }}>
        <Text style={s.title}>Charges and discounts</Text>
        <Text style={s.body}>{policy ? 'Choose when every item applies before saving.' : 'Existing amounts and rules are preserved. Editing an item requires an explicit choice of when it applies.'}</Text>
        {!editor && error ? <Text accessibilityRole="alert" style={s.body}>{error}</Text> : null}
        {editor && <View style={s.card}>
            <Text style={s.title}>{editor.replaceId ? 'Edit ' : 'New '}{editor.group === 'charges' ? 'charge' : 'discount'}</Text>
            <Text style={s.body}>Apply this item to your draft, or cancel to keep the current prices. Saving the full draft is a separate step.</Text>
            <Text style={s.body}>Customer-facing label</Text>
            <TextInput accessibilityLabel="Adjustment label" style={s.input} value={editor.draft.label} editable={!disabled} maxLength={200} onChangeText={label => update({ label })}/>
            {editor.group === 'discounts' && <MarketChoice label="Discount amount type" value={editor.draft.kind} disabled={disabled}
                options={[{ value: 'FIXED', label: 'Fixed amount in pounds' }, { value: 'PERCENT', label: 'Percentage' }]} onChange={kind => { if (kind === 'FIXED' || kind === 'PERCENT') update({ kind }); }}/>}
            {(editor.group === 'charges' || editor.draft.kind === 'FIXED') && <><Text style={s.body}>Amount (£)</Text><TextInput accessibilityLabel="Adjustment amount in pounds" style={s.input} keyboardType="decimal-pad" value={editor.draft.pounds} editable={!disabled} maxLength={15} onChangeText={pounds => update({ pounds })}/></>}
            {editor.group === 'discounts' && editor.draft.kind === 'PERCENT' && <><Text style={s.body}>Discount percentage</Text><TextInput accessibilityLabel="Adjustment percentage" style={s.input} keyboardType="decimal-pad" value={editor.draft.percent} editable={!disabled} maxLength={6} onChangeText={percent => update({ percent })}/></>}
            {editor.group === 'charges' && <MarketChoice label="Charge and minimum booking price" value={editor.draft.minimumIncludes} disabled={disabled}
                options={[{ value: 'INCLUDED', label: 'Include when checking the minimum' }, { value: 'AFTER_MINIMUM', label: 'Add after the minimum' }]}
                onChange={minimumIncludes => { if (minimumIncludes === 'INCLUDED' || minimumIncludes === 'AFTER_MINIMUM') update({ minimumIncludes }); }}/>}
            <Applicability label="When this adjustment applies" when={editor.draft.when} disabled={disabled} inspection={inspection} onChange={when => update({ when })}/>
            <Text style={s.body}>Use a label of up to 200 characters and an amount with up to two decimal places. Percentages must be from 0 to 100.</Text>
            {(error || validationError) && <Text accessibilityRole="alert" style={s.body}>{error || validationError}</Text>}
            <MarketButton label="Apply adjustment" disabled={disabled || !ready} onPress={apply}/>
            <MarketButton label="Cancel adjustment" outline disabled={disabled} onPress={cancel}/>
        </View>}
        {(['charges', 'discounts'] as const).map(group => value[group].map(item => {
            const when = policy?.[group].find(binding => binding.id === item.id)?.when;
            const amount = 'amountPence' in item ? money(item.amountPence) : (item.basisPoints / 100).toFixed(2).replace(/\.00$/, '') + '%';
            const kind = group === 'charges' ? 'charge' : 'discount';
            return <View key={group + ':' + item.id} style={s.card}>
                <Text style={s.title}>{item.label} · {amount} {kind}</Text>
                <Text style={s.body}>{group === 'charges' ? ('minimumIncludes' in item && item.minimumIncludes ? 'Included when checking the minimum booking charge.' : 'Added after the minimum booking charge.')
                    : value.discountTiming === 'BEFORE_MINIMUM' ? 'Applied before the minimum booking charge.' : 'Applied after the minimum booking charge.'}</Text>
                <Applicability label={'When ' + item.label + ' applies'} when={when} disabled={rowDisabled} inspection={inspection}
                    onChange={next => { if (!current.current.disabled && !draftRef.current) current.current.onChange(setAdjustmentWhen(current.current.value, group, item.id, next)); }}/>
                <MarketButton label={'Edit ' + kind + ' ' + item.label} outline disabled={rowDisabled} onPress={() => begin(group, item.id)}/>
                <MarketButton label={'Remove ' + kind + ' ' + item.label} outline disabled={rowDisabled} onPress={() => remove(group, item.id)}/>
            </View>;
        }))}
        <MarketButton label="Add charge" outline disabled={rowDisabled || value.charges.length >= 100} onPress={() => begin('charges', null)}/>
        <MarketButton label="Add discount" outline disabled={rowDisabled || value.discounts.length >= 100} onPress={() => begin('discounts', null)}/>
        {!!value.discounts.length && <MarketChoice label="Discount timing" value={value.discountTiming} disabled={rowDisabled}
            options={[{ value: 'BEFORE_MINIMUM', label: 'Before the minimum booking price' }, { value: 'AFTER_MINIMUM', label: 'After the minimum booking price' }]}
            onChange={timing => {
                if (current.current.disabled || draftRef.current) return;
                try { current.current.onChange(changeDiscountTiming(current.current.value, timing as PriceRule['discountTiming'])); setError(''); }
                catch (cause) { setError(cause instanceof Error ? cause.message : 'Choose discount timing.'); }
            }}/>}
        <Text style={s.body}>{inspection ? 'Inspection prices can use vehicle types or every booking. Remove any saved condition restrictions before publication.' : 'Pricing conditions do not enable non-running or damaged-vehicle services. Existing service approval checks still apply.'}</Text>
    </View>;
}