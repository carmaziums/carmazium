import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { Button } from '../Button';
import { ListPickerSheet } from '../filters/ListPickerSheet';
import { Colors } from '../../constants/colors';
import { quotationErrorMessage, type Quotation } from '../../lib/tradeMarketplace';
export const marketStyles = StyleSheet.create({
    page: { flex: 1, backgroundColor: Colors.bgPrimary },
    content: { padding: 16, gap: 16, width: '100%', maxWidth: 900, alignSelf: 'center', paddingBottom: 48 },
    card: { padding: 16, borderWidth: 1, borderColor: Colors.borderHi, borderRadius: 16, backgroundColor: Colors.bgCard, gap: 12 },
    title: { color: Colors.textPrimary, fontSize: 22, fontWeight: '700' },
    body: { color: Colors.textPrimary, fontSize: 16, lineHeight: 24 },
    total: { color: Colors.textPrimary, fontSize: 26, fontWeight: '700' },
    row: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
    input: { borderWidth: 1, borderColor: Colors.borderHi, borderRadius: 10, minHeight: 48, padding: 12, color: Colors.textPrimary, backgroundColor: Colors.bgSurface, fontSize: 16 },
    action: { minHeight: 48, opacity: 1, backgroundColor: Colors.accentDeep },
    outline: { minHeight: 48, opacity: 1, backgroundColor: Colors.bgSurface },
});
export function MarketButton({ label, onPress, disabled, outline = false, accessibilityLabel }: {
    label: string;
    accessibilityLabel?: string;
    onPress: () => void;
    disabled?: boolean;
    outline?: boolean;
}) {
    return <Button label={label} accessibilityLabel={accessibilityLabel} onPress={onPress} disabled={disabled} variant={outline || disabled ? 'outline' : 'primary'} style={outline || disabled ? marketStyles.outline : marketStyles.action} textStyle={{ fontSize: 16, lineHeight: 24 }}/>;
}
export function MarketField({ label, value, onChange, maxLength = 120, disabled = false, multiline = false }: {
    label: string;
    value: string;
    onChange: (value: string) => void;
    maxLength?: number;
    disabled?: boolean;
    multiline?: boolean;
}) {
    return <View style={{ gap: 8 }}><Text style={marketStyles.body}>{label}</Text><TextInput accessibilityLabel={label} accessibilityState={{ disabled }} value={value} onChangeText={onChange} editable={!disabled} maxLength={maxLength} multiline={multiline} autoCorrect={false} autoCapitalize="none" style={marketStyles.input}/></View>;
}
export function MarketChoice({ label, value, options, onChange, disabled = false, preserveOrder = false }: {
    label: string;
    value: string;
    preserveOrder?: boolean;
    options: {
        value: string;
        label: string;
    }[];
    onChange: (value: string) => void;
    disabled?: boolean;
}) {
    const [open, setOpen] = useState(false);
    const disabledRef = useRef(disabled);
    disabledRef.current = disabled;
    useEffect(() => { if (disabled) setOpen(false); }, [disabled]);
    const choice = options.find(o => o.value === value);
    return <View style={{ gap: 8 }}><Text style={marketStyles.body}>{label}</Text>
    <MarketButton label={choice?.label || 'Choose ' + label.toLowerCase()} accessibilityLabel={label + ': ' + (choice?.label || 'Choose an option')} outline disabled={disabled} onPress={() => { if (!disabledRef.current) setOpen(true); }}/>
    <ListPickerSheet preserveOrder={preserveOrder} visible={open && !disabled} title={label} options={options.map(o => o.label)} selected={choice ? [choice.label] : []} allLabel="Choose an option" onChange={items => { if (!disabledRef.current)
        onChange(options.find(o => o.label === items[0])?.value || ''); }} onClose={() => setOpen(false)}/>
  </View>;
}
export function MarketError({ message }: {
    message: string;
}) { return message ? <Text accessibilityRole="alert" accessibilityLiveRegion="assertive" style={marketStyles.body}>{message}</Text> : null; }
export function useMarketRequest() {
    const scope = useRef({ active: true, version: 0, pending: false });
    const [busy, setBusy] = useState(false), [error, setError] = useState('');
    useEffect(() => { const current = { active: true, version: 0, pending: false }; scope.current = current; return () => { current.active = false; current.version++; }; }, []);
    const invalidate = () => { scope.current.version++; scope.current.pending = false; setBusy(false); setError(''); };
    async function run<T>(work: () => Promise<T>, accept: (value: T) => void) {
        const current = scope.current;
        if (!current.active || current.pending)
            return;
        const version = ++current.version;
        current.pending = true;
        setBusy(true);
        setError('');
        try {
            const result = await work();
            if (current.active && version === current.version)
                accept(result);
        }
        catch (e) {
            if (current.active && version === current.version)
                setError(quotationErrorMessage(e));
        }
        finally {
            if (current.active && version === current.version) {
                current.pending = false;
                setBusy(false);
            }
        }
    }
    return { busy, error, setError, run, invalidate, scope };
}
export const liveUntil = (expiry: string) => Number.isFinite(Date.parse(expiry)) && Date.parse(expiry) > Date.now();
export const safeId = (id: unknown): id is string => typeof id === 'string' && /^[a-zA-Z0-9_-]+$/.test(id);
function validAllocation(price: Quotation['price']) {
    const supplier = price.platformFeePence + price.contractorPence;
    if (price.customerChargePolicy === undefined)
        return price.customerServiceChargePence === undefined && price.supplierPricePence === undefined && supplier === price.grossPence;
    return price.customerChargePolicy === 'CUSTOMER_SERVICE_3_V1' && supplier === price.supplierPricePence &&
        price.grossPence <= 2147483647 && supplier <= price.grossPence &&
        price.platformFeePence === Math.floor((supplier * 9 + 50) / 100) &&
        price.customerServiceChargePence === Math.floor((supplier * 3 + 50) / 100) &&
        supplier + price.customerServiceChargePence === price.grossPence;
}
export function verifiedQuote(value: Quotation, precision: 'POSTCODE_ESTIMATE' | 'ADDRESS_ESTIMATE'): Quotation {
    if (!value || !safeId(value.id) || value.precision !== precision || !Number.isFinite(Date.parse(value.expiresAt)) ||
        value.price?.currency !== 'GBP' || ['servicePence', 'basePence', 'minimumAdjustmentPence', 'subtotalPence', 'taxPence', 'grossPence', 'platformFeePence', 'contractorPence'].some(key => !Number.isSafeInteger((value.price as any)[key]) || (value.price as any)[key] < 0) ||
        !validAllocation(value.price) ||
        (value.routeMiles !== null && (!Number.isFinite(value.routeMiles) || value.routeMiles < 0)))
        throw new Error('The quotation could not be verified. Calculate again.');
    return value;
}
