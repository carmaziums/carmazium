import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, ScrollView, Text, View } from 'react-native';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { MainStackParamList } from '../../navigation/MainStackNavigator';
import { WebsiteTopBar } from '../../components/WebsiteTopBar';
import { MarketButton, MarketChoice, marketStyles as s } from '../../components/marketplace/MarketplaceFields';
import { NativePriceRuleEditor } from '../../components/tradexchange/NativePriceRuleEditor';
import { NativeServicePublication } from '../../components/tradexchange/NativeServicePublication';
import { NativeProviderFeeAcceptance } from '../../components/tradexchange/NativeProviderFeeAcceptance';
import { NativeTransportVehicleConditions } from '../../components/tradexchange/NativeTransportVehicleConditions';
import { useAuthStore } from '../../store/authStore';
import { useNativeWorkspace } from '../../lib/useNativeWorkspace';
import { assertPricingScope, copyPricingData, loadOwnerPricing, saveOwnerPricing, type OwnerPricing, type PricingScope } from '../../lib/providerPricingApi';
import { blankConfiguration, marketplacePreparationEnabled, serviceLabels, type OfferingConfiguration, type PriceRule, type TransportCategory, type TransportSettings, type TransportVehicleConditions } from '../../lib/tradeMarketplace';
import { transportSettingsFromRows, transportConditionSettingsEditable } from '../../lib/tradeMarketplaceEditing';
import { inspectionConditionsComplete, transportConditionsComplete } from '../../lib/providerPricingEditing';

type Props = NativeStackScreenProps<MainStackParamList, 'ProviderPricing'>;
export function ProviderPricingScreen({ navigation }: Props) {
    const userId = useAuthStore(state => state.user?.id), workspace = useNativeWorkspace();
    const scope = useMemo(() => userId && workspace.userId === userId && workspace.selected ? { userId, selected: workspace.selected, version: workspace.version } : null, [userId, workspace.userId, workspace.selected, workspace.version]);
    if (!marketplacePreparationEnabled || !scope || scope.selected === 'personal') return <View style={s.page}><WebsiteTopBar/><ScrollView contentContainerStyle={s.content}><Text style={s.title}>Service prices</Text><Text style={s.body}>{!marketplacePreparationEnabled ? 'Service price preparation is not available in this app yet.' : 'Choose your own business workspace to manage service prices.'}</Text><MarketButton label="Back to services" outline onPress={() => navigation.goBack()}/></ScrollView></View>;
    return <OwnerProviderPricing key={scope.userId + ':' + scope.selected + ':' + scope.version} scope={scope} navigation={navigation}/>;
}
export function OwnerProviderPricing({ scope, navigation }: { scope: PricingScope; navigation: Props['navigation'] }) {
    const focused = useIsFocused(), generation = useRef(0), active = useRef(false), pending = useRef(false), discard = useRef(false), draftDirty = useRef(false), invalidFields = useRef<Record<string, boolean>>({});
    const publicationUnconfirmed = useRef(false);
    const draftChangeRevision = useRef(0), renderedDraftRevision = draftChangeRevision.current;
    const [bundle, setBundle] = useState<OwnerPricing | null>(null), [busy, setBusy] = useState(false), [dirty, setDirty] = useState(false), [reloadRequired, setReloadRequired] = useState(false);
    const [error, setError] = useState(''), [notice, setNotice] = useState(''), [section, setSection] = useState('transport'), [target, setTarget] = useState<'shared' | TransportCategory>('shared'), [packageId, setPackageId] = useState('');
    const [transport, setTransport] = useState<TransportSettings>({ defaults: blankConfiguration('delivery'), overrides: {} }), [inspection, setInspection] = useState<OfferingConfiguration>(blankConfiguration('inspection'));
    const [verified, setVerified] = useState(false), [editorRevision, setEditorRevision] = useState(0);
    const [invalid, setInvalid] = useState<Record<string, boolean>>({});
    const apply = useCallback((next: OwnerPricing) => {
        draftChangeRevision.current++; publicationUnconfirmed.current = false;
        const delivery = next.capabilities.find(cap => cap.serviceType === 'DELIVERY'), inspectionCapability = next.capabilities.find(cap => cap.serviceType === 'INSPECTION');
        const nextInspection = next.rows.find(row => row.capabilityId === inspectionCapability?.id && row.category === 'inspection')?.configuration ?? blankConfiguration('inspection');
        setBundle(next); setTransport(transportSettingsFromRows(next.rows.filter(row => row.capabilityId === delivery?.id), blankConfiguration('delivery')));
        setInspection(copyPricingData(nextInspection)); setPackageId(nextInspection.inspectionPackages[0]?.id ?? '');
        setEditorRevision(value => value + 1); setSection(delivery ? 'transport' : 'inspection'); setTarget('shared'); invalidFields.current = {}; draftDirty.current = false; setInvalid({}); setDirty(false); setReloadRequired(false);
    }, []);
    const load = useCallback(async (preserveDraft = false) => {
        if (!active.current || pending.current) return;
        const request = ++generation.current; pending.current = true; setBusy(true); setVerified(false); setError(''); setNotice('');
        try { const next = await loadOwnerPricing(scope); if (active.current && request === generation.current) { if (!preserveDraft || !draftDirty.current) apply(next); else setNotice('Your unsaved changes have been retained. Saving still checks the latest saved revision.'); setVerified(true); } }
        catch (cause) { if (active.current && request === generation.current) { setError(cause instanceof Error ? cause.message : 'Service prices could not be loaded.'); if (!preserveDraft || !draftDirty.current) setBundle(null); } }
        finally { if (active.current && request === generation.current) { pending.current = false; setBusy(false); } }
    }, [scope, apply]);
    useFocusEffect(useCallback(() => { active.current = true; void load(true); return () => { active.current = false; setVerified(false); generation.current++; if (pending.current && draftDirty.current) setReloadRequired(true); pending.current = false; }; }, [load]));
    useEffect(() => navigation.addListener('beforeRemove', event => {
        if (!active.current) return;
        try { assertPricingScope(scope); } catch { return; } // Never block sign-out or workspace invalidation.
        if (discard.current || (!draftDirty.current && !pending.current)) return;
        event.preventDefault();
        if (pending.current) { Alert.alert('Pricing update in progress', 'Wait for the result before leaving this screen.'); return; }
        Alert.alert('Unsaved service prices', 'Discard your changes and leave?', [{ text: 'Keep editing', style: 'cancel' }, { text: 'Discard changes', style: 'destructive', onPress: () => { if (!active.current) return; try { assertPricingScope(scope); } catch { return; } discard.current = true; navigation.dispatch(event.data.action); } }]);
    }), [navigation, scope, dirty, busy]);
    const change = (work: () => void) => { if (!active.current || !verified || pending.current || reloadRequired || publicationUnconfirmed.current) return; try { assertPricingScope(scope); } catch { return; } draftChangeRevision.current++; work(); draftDirty.current = true; setDirty(true); setNotice(''); };
    const reportInvalid = useCallback((field: string, value: boolean) => {
        const next = { ...invalidFields.current }; if (value) next[field] = true; else delete next[field]; invalidFields.current = next; setInvalid(next);
        if (value) { draftDirty.current = true; setDirty(true); }
    }, []);
    const delivery = bundle?.capabilities.find(cap => cap.serviceType === 'DELIVERY'), inspectionCapability = bundle?.capabilities.find(cap => cap.serviceType === 'INSPECTION');
    const price = target === 'shared' ? transport.defaults.pricing : transport.overrides[target]?.pricing ?? transport.defaults.pricing;
    const packageValue = inspection.inspectionPackages.find(pkg => pkg.id === packageId);
    const conditionsEditable = section !== 'transport' || transportConditionSettingsEditable(transport);
    const complete = conditionsEditable && (section === 'transport' ? transportConditionsComplete(transport) : inspectionConditionsComplete(inspection));
    const locked = busy || reloadRequired || !conditionsEditable;
    const transportConfig = target === 'shared' ? transport.defaults : { ...transport.defaults, ...transport.overrides[target] };
    const updateTransportConditions = (transportVehicleConditions: TransportVehicleConditions) => change(() => setTransport(previous => target === 'shared'
        ? { ...previous, defaults: { ...previous.defaults, transportVehicleConditions } }
        : { ...previous, overrides: { ...previous.overrides, [target]: { ...previous.overrides[target], transportVehicleConditions } } }));
    const updateTransportPrice = (pricing: PriceRule) => change(() => setTransport(previous => target === 'shared' ? { ...previous, defaults: { ...previous.defaults, pricing } } : { ...previous, overrides: { ...previous.overrides, [target]: { ...previous.overrides[target], pricing } } }));
    function beginPublicationRequest() {
        if (!active.current || !focused || !verified || pending.current || reloadRequired || publicationUnconfirmed.current || draftDirty.current ||
            Object.keys(invalidFields.current).length || !bundle) throw new Error('Save or reload before checking publication.');
        assertPricingScope(scope);
        const request = ++generation.current, draftRevision = draftChangeRevision.current;
        pending.current = true; setBusy(true);
        return {
            assertCurrent() {
                assertPricingScope(scope);
                if (!active.current || request !== generation.current || draftDirty.current ||
                    draftChangeRevision.current !== draftRevision) throw new Error('The saved service changed. Check it again.');
            },
            finish(unconfirmed: boolean) {
                if (!active.current || request !== generation.current) return;
                try { assertPricingScope(scope); } catch { return; }
                if (unconfirmed) { publicationUnconfirmed.current = true; setReloadRequired(true); }
                pending.current = false; setBusy(false);
            },
        };
    }
    async function save() {
        if (!active.current || !verified || pending.current || reloadRequired || publicationUnconfirmed.current || !bundle || !dirty || renderedDraftRevision !== draftChangeRevision.current || Object.keys(invalidFields.current).length || !complete) return;
        const capabilityId = section === 'transport' ? delivery?.id : inspectionCapability?.id; if (!capabilityId) return;
        try { assertPricingScope(scope); } catch { return; } const request = ++generation.current; pending.current = true; setBusy(true); setError(''); setNotice('');
        try {
            const next = await saveOwnerPricing(scope, bundle, section === 'transport' ? { kind: 'transport', capabilityId, settings: transport } : { kind: 'inspection', capabilityId, configuration: inspection });
            if (active.current && request === generation.current) { apply(next); setNotice('Draft prices saved. Your services have not been published.'); }
        } catch { if (active.current && request === generation.current) { setReloadRequired(true); setError('The save could not be confirmed. Reload the saved prices before making another change. Your local edits remain visible until you reload.'); } }
        finally { if (active.current && request === generation.current) { pending.current = false; setBusy(false); } }
    }
    const reload = () => {
        if (!active.current || pending.current) return;
        if (draftDirty.current) Alert.alert('Reload saved prices?', 'This discards the local changes shown here and reads the latest saved settings.', [{ text: 'Keep local changes', style: 'cancel' }, { text: 'Reload saved prices', style: 'destructive', onPress: () => { if (!active.current) return; try { assertPricingScope(scope); } catch { return; } void load(); } }]);
        else void load();
    };
    return <View style={[s.page, !focused && { display: 'none' }]}><WebsiteTopBar/><ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
        <Text accessibilityRole="header" style={s.title}>Service prices</Text><Text style={s.body}>Manage draft prices on your existing business account. Saving does not publish services or change existing bookings.</Text>
        {busy && <ActivityIndicator/>}{error ? <Text accessibilityRole="alert" style={s.body}>{error}</Text> : null}{notice ? <Text accessibilityRole="alert" style={s.body}>{notice}</Text> : null}
        <MarketButton label={busy ? 'Please wait…' : 'Reload saved prices'} outline disabled={busy} onPress={reload}/>
        {bundle && <View style={verified && focused ? undefined : { display: 'none' }} accessibilityElementsHidden={!verified || !focused} importantForAccessibility={verified && focused ? 'auto' : 'no-hide-descendants'}><Text style={s.body}>{bundle.profile.dealerProfile?.companyName || 'Your business'}</Text>
            {!delivery && !inspectionCapability ? <Text style={s.body}>Add a transportation or inspection service in Service Setup before setting prices.</Text> : <>
                <MarketChoice label="Service prices to edit" value={section} disabled={locked || dirty} options={[...(delivery ? [{ value: 'transport', label: 'Transportation' }] : []), ...(inspectionCapability ? [{ value: 'inspection', label: 'Inspection' }] : [])]} onChange={value => { setSection(value); setInvalid({}); }}/>
                {dirty && <Text style={s.body}>Save or reload your changes before switching services.</Text>}
                {section === 'transport' && delivery ? <View style={s.card}><MarketChoice label="Transportation settings" value={target} disabled={locked || dirty} options={[{ value: 'shared', label: 'Shared transportation price' }, ...(['delivery', 'collection', 'recovery'] as const).map(category => ({ value: category, label: serviceLabels[category] }))]} onChange={value => { setTarget(value as typeof target); setInvalid({}); }}/>
                    <Text style={s.body}>{target === 'shared' ? 'This shared price is used by services without a separate price. Existing service-specific prices remain unchanged.' : transport.overrides[target]?.pricing ? 'This service has a separate price.' : 'This service uses the shared price. Editing here creates a separate price for this service.'}</Text>
                    {target !== 'shared' && transport.overrides[target]?.pricing && <MarketButton label="Use shared price for this service" outline disabled={locked} onPress={() => change(() => setTransport(previous => { const override = { ...previous.overrides[target] }; delete override.pricing; return { ...previous, overrides: { ...previous.overrides, [target]: override } }; }))}/>}
                    <NativeTransportVehicleConditions value={transportConfig.transportVehicleConditions} disabled={locked} onChange={updateTransportConditions}/>
                    {target !== 'shared' && Object.prototype.hasOwnProperty.call(transport.overrides[target] ?? {}, 'transportVehicleConditions') && <MarketButton label="Use shared vehicle conditions for this service" outline disabled={locked} onPress={() => change(() => setTransport(previous => { const override = { ...previous.overrides[target] }; delete override.transportVehicleConditions; return { ...previous, overrides: { ...previous.overrides, [target]: override } }; }))}/>}
                    <NativePriceRuleEditor key={'transport:' + target + ':' + editorRevision} value={price} onChange={updateTransportPrice} onInvalid={reportInvalid} disabled={locked}/>
                </View> : section === 'inspection' && inspectionCapability ? <View style={s.card}>{inspection.inspectionPackages.length ? <><MarketChoice label="Inspection package" value={packageId} disabled={locked || dirty} options={inspection.inspectionPackages.map(pkg => ({ value: pkg.id, label: pkg.name }))} onChange={value => { setPackageId(value); setInvalid({}); }}/>{packageValue && <NativePriceRuleEditor key={'inspection:' + packageId + ':' + editorRevision} value={packageValue.pricing} inspection disabled={locked} onInvalid={reportInvalid} onChange={pricing => change(() => setInspection(previous => ({ ...previous, inspectionPackages: previous.inspectionPackages.map(pkg => pkg.id === packageId ? { ...pkg, pricing } : pkg) })))}/>}</> : <Text style={s.body}>No inspection packages are configured. Existing package details must be prepared before editing their prices here.</Text>}</View> : null}
                {!conditionsEditable ? <Text accessibilityRole="alert" style={s.body}>These saved vehicle condition settings cannot be edited here. They have been retained. Reload compatible settings before saving.</Text> : !complete && <Text accessibilityRole="alert" style={s.body}>Choose when every charge and discount applies before saving.</Text>}
                <MarketButton label="Save draft prices" disabled={locked || !dirty || Object.keys(invalid).length > 0 || !complete} onPress={() => void save()}/>
                {verified && focused && <NativeProviderFeeAcceptance scope={scope} blocked={busy || dirty || reloadRequired}/>}
                <NativeServicePublication key={editorRevision} scope={scope} bundle={bundle} blocked={busy || dirty || reloadRequired || !verified || !focused || Object.keys(invalid).length > 0} beginRequest={beginPublicationRequest}/>
            </>}
        </View>}
    </ScrollView></View>;
}