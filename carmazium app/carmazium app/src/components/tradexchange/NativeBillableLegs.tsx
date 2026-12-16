import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, findNodeHandle, Text, TouchableOpacity, View } from 'react-native';
import { marketStyles as s, MarketButton } from '../marketplace/MarketplaceFields';
import { type PriceRule } from '../../lib/tradeMarketplace';
import { billableLegChoices, parseBillableLegs, setBillableLegs, type BillableLeg } from '../../lib/tradeMarketplaceMileageEditing';

export const billableLegBinding = (value: PriceRule) => JSON.stringify([value.model, value.billableLegs]);
/** Independent choices: the provider may charge any nonempty subset, including provider-only legs. */
export function NativeBillableLegChoices({ value, onChange, disabled }: { value: readonly BillableLeg[]; onChange: (legs: BillableLeg[]) => void; disabled: boolean }) {
    const current = useRef({ value, onChange, disabled }); current.current = { value, onChange, disabled };
    const toggle = (leg: BillableLeg) => {
        const props = current.current;
        if (props.disabled) return;
        const next = props.value.includes(leg) ? props.value.filter(item => item !== leg) : [...props.value, leg];
        current.current = { ...props, value: next }; props.onChange(next);
    };
    return <View style={{ gap: 12 }}>
        <Text style={s.body}>Choose the journey legs included in your mileage price.</Text>
        {billableLegChoices.map(choice => <TouchableOpacity key={choice.value} accessibilityRole="checkbox" accessibilityLabel={choice.label}
            accessibilityState={{ checked: value.includes(choice.value), disabled }} disabled={disabled}
            onPress={() => toggle(choice.value)} style={[s.input, { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 12, opacity: 1 }]}>
            <Text style={s.body}>{value.includes(choice.value) ? '✓' : '○'}</Text><Text style={[s.body, { flexShrink: 1 }]}>{choice.label}</Text>
        </TouchableOpacity>)}
        {!value.length && <Text accessibilityRole="alert" style={s.body}>Choose at least one journey leg.</Text>}
        <Text style={s.body}>The selected road distances are counted once and added together for your mileage rate, tiers or distance bands. The additional base charge is added before the minimum price is checked.</Text>
        {value.some(leg => leg !== 'COLLECTION_TO_DESTINATION') && <Text style={s.body}>Provider legs require an approved operating base and available route pricing. Saving these choices does not publish or activate your service.</Text>}
    </View>;
}
type Draft = { binding: string; legs: BillableLeg[] };
export function NativeBillableLegEditor({ value, onChange, onInvalid, disabled, canBeginDraft }: { value: PriceRule; onChange: (rule: PriceRule) => void; onInvalid: (field: string, invalid: boolean) => void; disabled: boolean; canBeginDraft?: () => boolean }) {
    const [draft, setDraft] = useState<Draft | null>(null), [error, setError] = useState('');
    const current = useRef({ value, onChange, onInvalid, disabled, canBeginDraft }), draftRef = useRef(draft), active = useRef(true);
    const heading = useRef<Text>(null), returnFocus = useRef(false);
    current.current = { value, onChange, onInvalid, disabled, canBeginDraft }; draftRef.current = draft;
    useEffect(() => { active.current = true; return () => { active.current = false; current.current.onInvalid('billableLegDraft', false); }; }, []);
    useEffect(() => {
        if (draft) return;
        current.current.onInvalid('billableLegDraft', false);
        if (returnFocus.current) {
            returnFocus.current = false;
            const handle = findNodeHandle?.(heading.current);
            if (handle) AccessibilityInfo?.setAccessibilityFocus(handle);
        }
    }, [draft]);
    const begin = () => {
        const props = current.current;
        if (!active.current || props.disabled || draftRef.current || props.canBeginDraft?.() === false) return;
        const next = { binding: billableLegBinding(props.value), legs: [...props.value.billableLegs] };
        draftRef.current = next; setDraft(next); setError(''); props.onInvalid('billableLegDraft', true);
    };
    const update = (legs: BillableLeg[]) => {
        const previous = draftRef.current;
        if (!active.current || current.current.disabled || !previous) return;
        const next = { ...previous, legs: [...legs] }; draftRef.current = next; setDraft(next); setError('');
    };
    const close = () => { draftRef.current = null; setDraft(null); setError(''); returnFocus.current = true; };
    const cancel = () => { if (active.current && !current.current.disabled && draftRef.current) close(); };
    const apply = () => {
        const latest = draftRef.current, props = current.current;
        if (!active.current || props.disabled || !latest) return;
        try {
            if (billableLegBinding(props.value) !== latest.binding) throw Error('The pricing method or journey legs changed. Cancel and reopen this edit.');
            const next = setBillableLegs(props.value, parseBillableLegs(latest.legs));
            props.onChange(next); close();
        } catch (cause) { setError(cause instanceof Error ? cause.message : 'Choose valid journey legs.'); }
    };
    const changed = !!draft && billableLegBinding(value) !== draft.binding;
    return <View style={s.card}>
        <Text ref={heading} accessibilityRole="header" style={s.title}>Billable journey legs</Text>
        {draft ? <>
            <Text style={s.body}>Apply these choices to your draft, or cancel to keep your current journey legs. Saving the service is a separate step.</Text>
            <NativeBillableLegChoices value={draft.legs} disabled={disabled} onChange={update}/>
            {(error || changed) && <Text accessibilityRole="alert" style={s.body}>{error || 'The pricing method or journey legs changed. Cancel and reopen this edit.'}</Text>}
            <MarketButton label="Apply journey legs" disabled={disabled || !draft.legs.length || changed} onPress={apply}/>
            <MarketButton label="Cancel journey leg changes" outline disabled={disabled} onPress={cancel}/>
        </> : <>
            {value.billableLegs.map(leg => <Text key={leg} style={s.body}>{billableLegChoices.find(choice => choice.value === leg)?.label}</Text>)}
            <MarketButton label="Edit billable journey legs" outline disabled={disabled} onPress={begin}/>
        </>}
    </View>;
}