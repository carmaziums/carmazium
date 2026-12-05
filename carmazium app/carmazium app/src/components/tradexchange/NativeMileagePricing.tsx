import React, { useEffect, useRef, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { marketStyles as s, MarketButton, MarketChoice } from '../marketplace/MarketplaceFields';
import { money, parsePounds, type PriceRule } from '../../lib/tradeMarketplace';
import { blankMileageDraft, mileageDraftFromModel, parseMileageDraft, type MileageModelKind, type MileageRowDraft } from '../../lib/tradeMarketplaceMileageEditing';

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
function useModelDraft(initial?: PriceRule['model']) {
    const [kind, setKind] = useState<EditableKind>((initial?.kind as EditableKind) || 'FIXED');
    const [amounts, setAmounts] = useState<Record<string, string>>({ FIXED: initial?.kind === 'FIXED' ? (initial.pricePence / 100).toFixed(2) : '', MILEAGE: initial?.kind === 'MILEAGE' ? (initial.pencePerMile / 100).toFixed(2) : '' });
    const [schedules, setSchedules] = useState<Record<MileageModelKind, MileageRowDraft[]>>({ TIERED_MILEAGE: initial?.kind === 'TIERED_MILEAGE' ? mileageDraftFromModel(initial) : blankMileageDraft(), BANDED_MILEAGE: initial?.kind === 'BANDED_MILEAGE' ? mileageDraftFromModel(initial) : blankMileageDraft() });
    let model: PriceRule['model'] | null = null, error = '';
    try {
        if (kind === 'TIERED_MILEAGE' || kind === 'BANDED_MILEAGE') model = parseMileageDraft(kind, schedules[kind]);
        else { const amount = parsePounds(amounts[kind]); model = kind === 'FIXED' ? { kind, pricePence: amount } : { kind, pencePerMile: amount }; }
    } catch (cause) { error = cause instanceof Error ? cause.message : 'Complete the distance rates.'; }
    return { kind, setKind, amounts, setAmounts, schedules, setSchedules, model, error };
}
function ModelFields({ draft, disabled, inspection, touch }: { draft: ReturnType<typeof useModelDraft>; disabled: boolean; inspection: boolean; touch: () => void }) {
    const multi = draft.kind === 'TIERED_MILEAGE' || draft.kind === 'BANDED_MILEAGE';
    return <View style={{ gap: 12 }}>
        <MarketChoice label="Pricing method" value={draft.kind} disabled={disabled} options={inspection ? methods.slice(0, 1) : methods} onChange={value => { touch(); draft.setKind(value as EditableKind); }}/>
        {multi ? <NativeMileageRows kind={draft.kind as MileageModelKind} rows={draft.schedules[draft.kind as MileageModelKind]} disabled={disabled} onChange={rows => { touch(); draft.setSchedules(old => ({ ...old, [draft.kind]: rows })); }}/> : <TextInput accessibilityLabel="New price in pounds" style={s.input} keyboardType="decimal-pad" value={draft.amounts[draft.kind]} onChangeText={value => { touch(); draft.setAmounts(old => ({ ...old, [draft.kind]: value })); }} editable={!disabled} maxLength={15}/>}
        {draft.error && <Text accessibilityRole="alert" style={s.body}>{draft.error}</Text>}
    </View>;
}
/** A replacement is an isolated draft until Apply; switching modes never erases the current rule. */
export function NativePricingMethodReplacement({ value, disabled, inspection, onApply, onCancel, onInvalid }: { value: PriceRule; disabled: boolean; inspection: boolean; onApply: (model: PriceRule['model']) => void; onCancel: () => void; onInvalid: (field: string, invalid: boolean) => void }) {
    const draft = useModelDraft(value.model), report = useRef(onInvalid); report.current = onInvalid;
    useEffect(() => { report.current('modelDraft', true); return () => report.current('modelDraft', false); }, []);
    return <View style={s.card}><Text style={s.title}>Replace pricing method</Text><Text style={s.body}>Your current prices stay unchanged until you apply this replacement. The minimum, base charge, VAT and adjustments are retained.</Text>
        <ModelFields draft={draft} disabled={disabled} inspection={inspection} touch={() => {}}/>
        <MarketButton label="Apply replacement" disabled={disabled || !draft.model} onPress={() => { if (!disabled && draft.model) { onInvalid('modelDraft', false); onApply(draft.model); } }}/>
        <MarketButton label="Cancel replacement" outline disabled={disabled} onPress={() => { if (!disabled) { onInvalid('modelDraft', false); onCancel(); } }}/>
    </View>;
}
export function NativeNewPrice({ inspection, disabled, onChange, onInvalid }: { inspection: boolean; disabled: boolean; onChange: (rule: PriceRule) => void; onInvalid: (field: string, invalid: boolean) => void }) {
    const draft = useModelDraft(), [tax, setTax] = useState(''), [taxRateText, setTaxRateText] = useState(''), [minimumText, setMinimumText] = useState(''), [baseText, setBaseText] = useState('');
    const report = useRef(onInvalid); report.current = onInvalid;
    useEffect(() => () => report.current('newPrice', false), []);
    const touch = () => onInvalid('newPrice', true), multi = draft.kind === 'TIERED_MILEAGE' || draft.kind === 'BANDED_MILEAGE';
    let taxRate: number | null = null, minimum: number | null = multi ? null : 0, base: number | null = multi ? null : 0;
    try { taxRate = parsePounds(taxRateText); if (taxRate > 10_000) taxRate = null; } catch {}
    if (multi) { try { minimum = parsePounds(minimumText); } catch {} try { base = parsePounds(baseText); } catch {} }
    const complete = !!draft.model && !!tax && (tax === 'NONE' || taxRate !== null) && minimum !== null && base !== null;
    return <View style={s.card}><Text style={s.body}>No draft price is set.</Text><ModelFields draft={draft} disabled={disabled} inspection={inspection} touch={touch}/>
        {multi && <><Text style={s.body}>Minimum booking charge (£)</Text><TextInput accessibilityLabel="New minimum booking charge in pounds" style={s.input} keyboardType="decimal-pad" editable={!disabled} value={minimumText} onChangeText={text => { touch(); setMinimumText(text); }}/>
            <Text style={s.body}>Additional base / call-out (£)</Text><TextInput accessibilityLabel="New base charge in pounds" style={s.input} keyboardType="decimal-pad" editable={!disabled} value={baseText} onChangeText={text => { touch(); setBaseText(text); }}/>
            <Text style={s.body}>Enter zero where no minimum or additional base charge applies.</Text></>}
        <MarketChoice label="Provider VAT treatment" disabled={disabled} value={tax} options={[{ value: 'NONE', label: 'No VAT charged' }, { value: 'INCLUSIVE', label: 'VAT included in prices' }, { value: 'EXCLUSIVE', label: 'VAT added to prices' }]} onChange={value => { touch(); setTax(value); }}/>
        {tax && tax !== 'NONE' && <TextInput accessibilityLabel="VAT rate percent" keyboardType="decimal-pad" style={s.input} editable={!disabled} value={taxRateText} onChangeText={value => { touch(); setTaxRateText(value); }} maxLength={6}/>}
        <MarketButton label="Set draft price" disabled={disabled || !complete} onPress={() => {
            if (disabled || !complete || !draft.model) return;
            onInvalid('newPrice', false);
            onChange({ version: 'draft', model: draft.model, billableLegs: draft.model.kind === 'FIXED' ? [] : ['COLLECTION_TO_DESTINATION'], basePence: base!, minimumPence: minimum!, discountTiming: 'BEFORE_MINIMUM', charges: [], discounts: [], tax: tax === 'NONE' ? { mode: 'NONE' } : { mode: tax as 'INCLUSIVE' | 'EXCLUSIVE', basisPoints: taxRate! } });
        }}/>
        <Text style={s.body}>Choose the VAT treatment that applies to your business. Saving a draft does not publish your service.</Text>
    </View>;
}
