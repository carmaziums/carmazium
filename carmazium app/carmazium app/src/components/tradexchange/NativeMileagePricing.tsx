import React, { useEffect, useRef, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { marketStyles as s, MarketButton, MarketChoice } from '../marketplace/MarketplaceFields';
import { money, parsePounds, type PriceRule } from '../../lib/tradeMarketplace';
import { blankMileageDraft, mileageDraftFromModel, parseMileageDraft, parseBillableLegs, replacePricingModel, type BillableLeg, type MileageModelKind, type MileageRowDraft } from '../../lib/tradeMarketplaceMileageEditing';

import { NativeBillableLegChoices, billableLegBinding } from './NativeBillableLegs';

type EditableKind = 'FIXED' | 'MILEAGE' | MileageModelKind;
const methods = [
    { value: 'FIXED', label: 'Fixed service price' },
    { value: 'MILEAGE', label: 'Price per road mile' },
    { value: 'TIERED_MILEAGE', label: 'Different rates for portions of the journey' },
    { value: 'BANDED_MILEAGE', label: 'One rate based on the whole journey distance' },
];
export function NativeMileageRows({ kind, rows, onChange, disabled }: { kind: MileageModelKind; rows: MileageRowDraft[]; onChange: (rows: MileageRowDraft[]) => void; disabled: boolean }) {
    const update = (index: number, patch: Partial<MileageRowDraft>) => onChange(rows.map((row, at) => at === index ? { ...row, ...patch } : row));
    return <View style={{ gap: 16 }}>
        <Text style={s.body}>{kind === 'TIERED_MILEAGE' ? 'Each portion of the journey uses its own rate. The last rate covers all remaining miles.' : 'The total journey distance selects one rate, which applies to every mile. The last band covers longer journeys.'}</Text>
        {rows.map((row, index) => <View key={index} style={s.card}>
            <Text style={s.body}>{row.upToMiles === null ? 'All remaining miles' : 'Distance limit ' + (index + 1)}</Text>
            {row.upToMiles !== null && <><Text style={s.body}>Up to miles</Text><TextInput accessibilityLabel={'Distance limit ' + (index + 1) + ' in miles'} keyboardType="number-pad" style={s.input} value={row.upToMiles} maxLength={6} editable={!disabled} onChangeText={upToMiles => update(index, { upToMiles })}/></>}
            <Text style={s.body}>Rate per mile (£)</Text><TextInput accessibilityLabel={'Distance rate ' + (index + 1) + ' in pounds'} keyboardType="decimal-pad" style={s.input} value={row.poundsPerMile} maxLength={15} editable={!disabled} onChangeText={poundsPerMile => update(index, { poundsPerMile })}/>
            {row.upToMiles !== null && <MarketButton label={'Remove distance limit ' + (index + 1)} outline disabled={disabled} onPress={() => onChange(rows.filter((_row, at) => at !== index))}/>}
        </View>)}
        <MarketButton label="Add distance limit" outline disabled={disabled || rows.length >= 100} onPress={() => onChange([...rows.slice(0, -1), { upToMiles: '', poundsPerMile: '' }, rows[rows.length - 1]])}/>
    </View>;
}
export function NativeMileageSummary({ model }: { model: Extract<PriceRule['model'], { kind: MileageModelKind }> }) {
    const rows = model.kind === 'TIERED_MILEAGE' ? model.tiers : model.bands;
    return <View style={{ gap: 8 }}><Text style={s.title}>Distance rates</Text>
        <Text style={s.body}>{model.kind === 'TIERED_MILEAGE' ? 'Each portion of the journey uses its own rate.' : 'One rate applies to every mile, selected by the total journey distance.'}</Text>
        {rows.map((row, index) => <Text key={index} style={s.body}>{row.upToMiles === null ? (index ? 'Over ' + rows[index - 1].upToMiles + ' miles' : 'All distances') : (index ? 'Over ' + rows[index - 1].upToMiles + ', up to ' : 'Up to ') + row.upToMiles + ' miles'}: {money(row.pencePerMile)} per mile</Text>)}
    </View>;
}
type ModelDraft = { kind: EditableKind; amounts: Record<string, string>; schedules: Record<MileageModelKind, MileageRowDraft[]>; legs: BillableLeg[] };
function readModelDraft(draft: ModelDraft) {
    let model: PriceRule['model'] | null = null, legs: BillableLeg[] | null = null, error = '';
    try {
        if (draft.kind === 'TIERED_MILEAGE' || draft.kind === 'BANDED_MILEAGE') model = parseMileageDraft(draft.kind, draft.schedules[draft.kind]);
        else { const amount = parsePounds(draft.amounts[draft.kind]); model = draft.kind === 'FIXED' ? { kind: 'FIXED', pricePence: amount } : { kind: 'MILEAGE', pencePerMile: amount }; }
        legs = draft.kind === 'FIXED' ? [] : parseBillableLegs(draft.legs);
    } catch (cause) { error = cause instanceof Error ? cause.message : 'Complete the price and journey legs.'; }
    return { model, parsedLegs: legs, error };
}
function useModelDraft(initial?: PriceRule) {
    const model = initial?.model;
    const [state, setState] = useState<ModelDraft>(() => ({
        kind: (model?.kind as EditableKind) || 'FIXED',
        amounts: { FIXED: model?.kind === 'FIXED' ? (model.pricePence / 100).toFixed(2) : '', MILEAGE: model?.kind === 'MILEAGE' ? (model.pencePerMile / 100).toFixed(2) : '' },
        schedules: { TIERED_MILEAGE: model?.kind === 'TIERED_MILEAGE' ? mileageDraftFromModel(model) : blankMileageDraft(), BANDED_MILEAGE: model?.kind === 'BANDED_MILEAGE' ? mileageDraftFromModel(model) : blankMileageDraft() },
        legs: [...(initial?.billableLegs ?? [])],
    }));
    const current = useRef(state); current.current = state;
    const update = (change: (previous: ModelDraft) => ModelDraft) => { const next = change(current.current); current.current = next; setState(next); };
    return { ...state, ...readModelDraft(state), read: () => readModelDraft(current.current),
        setKind: (kind: EditableKind) => update(previous => ({ ...previous, kind })),
        setAmounts: (change: (previous: Record<string, string>) => Record<string, string>) => update(previous => ({ ...previous, amounts: change(previous.amounts) })),
        setSchedules: (change: (previous: ModelDraft['schedules']) => ModelDraft['schedules']) => update(previous => ({ ...previous, schedules: change(previous.schedules) })),
        setLegs: (legs: BillableLeg[]) => update(previous => ({ ...previous, legs: [...legs] })),
    };
}
function ModelFields({ draft, disabled, inspection, touch }: { draft: ReturnType<typeof useModelDraft>; disabled: boolean; inspection: boolean; touch: () => void }) {
    const multi = draft.kind === 'TIERED_MILEAGE' || draft.kind === 'BANDED_MILEAGE';
    return <View style={{ gap: 12 }}>
        <MarketChoice label="Pricing method" value={draft.kind} disabled={disabled} options={inspection ? methods.slice(0, 1) : methods} onChange={value => { if (!disabled) { touch(); draft.setKind(value as EditableKind); } }}/>
        {multi ? <NativeMileageRows kind={draft.kind as MileageModelKind} rows={draft.schedules[draft.kind as MileageModelKind]} disabled={disabled} onChange={rows => { if (!disabled) { touch(); draft.setSchedules(old => ({ ...old, [draft.kind]: rows })); } }}/> : <TextInput accessibilityLabel="New price in pounds" style={s.input} keyboardType="decimal-pad" value={draft.amounts[draft.kind]} onChangeText={value => { if (!disabled) { touch(); draft.setAmounts(old => ({ ...old, [draft.kind]: value })); } }} editable={!disabled} maxLength={15}/>}
        {!inspection && draft.kind !== 'FIXED' && <NativeBillableLegChoices value={draft.legs} disabled={disabled} onChange={legs => { touch(); draft.setLegs(legs); }}/>}
        {draft.error && <Text accessibilityRole="alert" style={s.body}>{draft.error}</Text>}
    </View>;
}
/** A replacement is an isolated draft until Apply; switching modes never erases the current rule. */
export function NativePricingMethodReplacement({ value, disabled, inspection, onApply, onCancel, onInvalid }: { value: PriceRule; disabled: boolean; inspection: boolean; onApply: (rule: PriceRule) => void; onCancel: () => void; onInvalid: (field: string, invalid: boolean) => void }) {
    const draft = useModelDraft(value), binding = useRef(billableLegBinding(value)), active = useRef(true), finished = useRef(false);
    const current = useRef({ value, disabled, onApply, onCancel, onInvalid }); current.current = { value, disabled, onApply, onCancel, onInvalid };
    useEffect(() => { active.current = true; current.current.onInvalid('modelDraft', true); return () => { active.current = false; current.current.onInvalid('modelDraft', false); }; }, []);
    const changed = binding.current !== billableLegBinding(value);
    const [error, setError] = useState('');
    const apply = () => {
        const props = current.current, latest = draft.read();
        if (!active.current || finished.current || props.disabled || !latest.model || !latest.parsedLegs) return;
        try {
            if (binding.current !== billableLegBinding(props.value)) throw Error('The pricing method or journey legs changed. Cancel and reopen this edit.');
            const next = replacePricingModel(props.value, latest.model, latest.parsedLegs);
            finished.current = true; props.onApply(next);
        } catch (cause) { setError(cause instanceof Error ? cause.message : 'Complete the price and journey legs.'); }
    };
    return <View style={s.card}><Text style={s.title}>Replace pricing method</Text><Text style={s.body}>Your current prices stay unchanged until you apply this replacement. The minimum, base charge, VAT and adjustments are retained.</Text>
        <ModelFields draft={draft} disabled={disabled} inspection={inspection} touch={() => setError('')}/>
        {draft.kind === 'FIXED' && !!value.billableLegs.length && <Text style={s.body}>Applying a fixed price removes all billable distance legs.</Text>}
        {(error || changed) && <Text accessibilityRole="alert" style={s.body}>{error || 'The pricing method or journey legs changed. Cancel and reopen this edit.'}</Text>}
        <MarketButton label="Apply replacement" disabled={disabled || changed || !draft.model || !draft.parsedLegs} onPress={apply}/>
        <MarketButton label="Cancel replacement" outline disabled={disabled} onPress={() => { const props = current.current; if (active.current && !finished.current && !props.disabled) { finished.current = true; props.onCancel(); } }}/>
    </View>;
}
export function NativeNewPrice({ inspection, disabled, onChange, onInvalid }: { inspection: boolean; disabled: boolean; onChange: (rule: PriceRule) => void; onInvalid: (field: string, invalid: boolean) => void }) {
    const draft = useModelDraft(), [tax, setTax] = useState(''), [taxRateText, setTaxRateText] = useState(''), [minimumText, setMinimumText] = useState(''), [baseText, setBaseText] = useState('');
    const report = useRef(onInvalid); report.current = onInvalid;
    const active = useRef(true), finished = useRef(false);
    useEffect(() => { active.current = true; return () => { active.current = false; report.current('newPrice', false); }; }, []);
    const touch = () => onInvalid('newPrice', true), multi = draft.kind === 'TIERED_MILEAGE' || draft.kind === 'BANDED_MILEAGE';
    let taxRate: number | null = null, minimum: number | null = multi ? null : 0, base: number | null = multi ? null : 0;
    try { taxRate = parsePounds(taxRateText); if (taxRate > 10_000) taxRate = null; } catch {}
    if (multi) { try { minimum = parsePounds(minimumText); } catch {} try { base = parsePounds(baseText); } catch {} }
    const complete = !!draft.model && !!draft.parsedLegs && !!tax && (tax === 'NONE' || taxRate !== null) && minimum !== null && base !== null;
    return <View style={s.card}><Text style={s.body}>No draft price is set.</Text><ModelFields draft={draft} disabled={disabled} inspection={inspection} touch={touch}/>
        {multi && <><Text style={s.body}>Minimum booking charge (£)</Text><TextInput accessibilityLabel="New minimum booking charge in pounds" style={s.input} keyboardType="decimal-pad" editable={!disabled} value={minimumText} onChangeText={text => { if (!disabled) { touch(); setMinimumText(text); } }}/>
            <Text style={s.body}>Additional base / call-out (£)</Text><TextInput accessibilityLabel="New base charge in pounds" style={s.input} keyboardType="decimal-pad" editable={!disabled} value={baseText} onChangeText={text => { if (!disabled) { touch(); setBaseText(text); } }}/>
            <Text style={s.body}>Enter zero where no minimum or additional base charge applies.</Text></>}
        <MarketChoice label="Provider VAT treatment" disabled={disabled} value={tax} options={[{ value: 'NONE', label: 'No VAT charged' }, { value: 'INCLUSIVE', label: 'VAT included in prices' }, { value: 'EXCLUSIVE', label: 'VAT added to prices' }]} onChange={value => { if (!disabled) { touch(); setTax(value); } }}/>
        {tax && tax !== 'NONE' && <TextInput accessibilityLabel="VAT rate percent" keyboardType="decimal-pad" style={s.input} editable={!disabled} value={taxRateText} onChangeText={value => { if (!disabled) { touch(); setTaxRateText(value); } }} maxLength={6}/>}
        <MarketButton label="Set draft price" disabled={disabled || !complete} onPress={() => {
            const latest = draft.read();
            if (!active.current || finished.current || disabled || !complete || !latest.model || !latest.parsedLegs) return;
            finished.current = true;
            onChange({ version: 'draft', model: latest.model, billableLegs: latest.parsedLegs, basePence: base!, minimumPence: minimum!, discountTiming: 'BEFORE_MINIMUM', charges: [], discounts: [], tax: tax === 'NONE' ? { mode: 'NONE' } : { mode: tax as 'INCLUSIVE' | 'EXCLUSIVE', basisPoints: taxRate! } });
        }}/>
        <Text style={s.body}>Choose the VAT treatment that applies to your business. Saving a draft does not publish your service.</Text>
    </View>;
}
