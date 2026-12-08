import React, { useEffect, useRef, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { marketStyles as s, MarketButton, MarketChoice } from '../marketplace/MarketplaceFields';
import { parsePounds, type PriceRule } from '../../lib/tradeMarketplace';

type VatDraft = { mode: PriceRule['tax']['mode']; rate: string };
function parseTax(draft: VatDraft): PriceRule['tax'] {
    if (draft.mode === 'NONE') return { mode: 'NONE' };
    if (!['INCLUSIVE', 'EXCLUSIVE'].includes(draft.mode)) throw Error('Choose the VAT treatment.');
    let basisPoints: number;
    try { basisPoints = parsePounds(draft.rate); }
    catch { throw Error('Enter a VAT rate from 0 to 100 with up to two decimal places.'); }
    if (basisPoints > 10000) throw Error('Enter a VAT rate from 0 to 100 with up to two decimal places.');
    return { mode: draft.mode, basisPoints };
}
function editableTax(tax: PriceRule['tax']) {
    const keys = tax.mode === 'NONE' ? ['mode'] : ['mode', 'basisPoints'];
    return Object.keys(tax).length === keys.length && Object.keys(tax).every(key => keys.includes(key)) &&
        (tax.mode === 'NONE' || Number.isSafeInteger(tax.basisPoints) && tax.basisPoints >= 0 && tax.basisPoints <= 10000);
}
/** An isolated explicit tax choice; never infer the business's VAT status or a default rate. */
export function NativeVatEditor({ value, onChange, onInvalid, disabled, canBeginDraft }: {
    value: PriceRule; onChange: (value: PriceRule) => void; onInvalid: (field: string, invalid: boolean) => void; disabled: boolean; canBeginDraft?: () => boolean;
}) {
    const [draft, setDraft] = useState<VatDraft | null>(null), [error, setError] = useState('');
    const draftRef = useRef(draft), current = useRef({ value, onChange, onInvalid, disabled, canBeginDraft });
    draftRef.current = draft; current.current = { value, onChange, onInvalid, disabled, canBeginDraft };
    useEffect(() => { if (!draft) current.current.onInvalid('vatDraft', false); }, [draft]);
    useEffect(() => () => current.current.onInvalid('vatDraft', false), []);
    const open = () => {
        const props = current.current;
        if (props.disabled || draftRef.current || !editableTax(props.value.tax) || props.canBeginDraft?.() === false) return;
        const next = { mode: props.value.tax.mode, rate: props.value.tax.mode === 'NONE' ? '' : (props.value.tax.basisPoints / 100).toFixed(2) };
        draftRef.current = next; setDraft(next); setError(''); props.onInvalid('vatDraft', true);
    };
    const update = (patch: Partial<VatDraft>) => {
        if (current.current.disabled || !draftRef.current) return;
        const next = { ...draftRef.current, ...patch }; draftRef.current = next; setDraft(next); setError('');
    };
    const close = () => {
        if (current.current.disabled) return;
        draftRef.current = null; setDraft(null); setError('');
    };
    const apply = () => {
        const props = current.current;
        if (props.disabled || !draftRef.current) return;
        try {
            const tax = parseTax(draftRef.current);
            props.onChange({ ...props.value, tax }); draftRef.current = null; setDraft(null); setError('');
        } catch (cause) { setError(cause instanceof Error ? cause.message : 'Complete the VAT treatment.'); }
    };
    let valid = false, validationError = '';
    if (draft) { try { parseTax(draft); valid = true; }
        catch (cause) { validationError = cause instanceof Error ? cause.message : 'Complete the VAT treatment.'; } }
    return <View style={s.card}>
        <Text style={s.title}>Provider VAT</Text>
        <Text style={s.body}>{value.tax.mode === 'NONE' ? 'No VAT charged.' : (value.tax.mode === 'INCLUSIVE' ? 'VAT included in prices: ' : 'VAT added to prices: ') + (value.tax.basisPoints / 100).toFixed(2).replace(/\.00$/, '') + '%.'}</Text>
        {!editableTax(value.tax) ? <Text style={s.body}>The saved VAT settings cannot be edited here and are preserved.</Text>
            : !draft ? <MarketButton label="Edit VAT treatment" outline disabled={disabled} onPress={open}/>
            : <><MarketChoice label="Provider VAT treatment" value={draft.mode} disabled={disabled}
                options={[{ value: 'NONE', label: 'No VAT charged' }, { value: 'INCLUSIVE', label: 'VAT included in prices' }, { value: 'EXCLUSIVE', label: 'VAT added to prices' }]}
                onChange={mode => { if (mode === 'NONE' || mode === 'INCLUSIVE' || mode === 'EXCLUSIVE') update({ mode }); }}/>
                {draft.mode !== 'NONE' && <><Text style={s.body}>VAT rate (%)</Text><TextInput accessibilityLabel="VAT rate percent" style={s.input} keyboardType="decimal-pad" editable={!disabled} maxLength={6}
                    value={draft.rate} onChangeText={rate => update({ rate })}/></>}
                {(error || validationError) && <Text accessibilityRole="alert" style={s.body}>{error || validationError}</Text>}
                <Text style={s.body}>Choose the VAT treatment and rate that apply to your business. Rates must be from 0 to 100 with up to two decimal places.</Text>
                <MarketButton label="Apply VAT treatment" disabled={disabled || !valid} onPress={apply}/>
                <MarketButton label="Cancel VAT changes" outline disabled={disabled} onPress={close}/></>}
    </View>;
}