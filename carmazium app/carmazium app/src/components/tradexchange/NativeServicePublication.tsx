import React, { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { MarketButton, MarketChoice, marketStyles as s } from '../marketplace/MarketplaceFields';
import { checkOwnerPublication, updateOwnerPublication, PublicationUpdateUnconfirmedError, type OwnerPricing, type OwnerPublicationLease, type OwnerPublicationReadiness, type PricingScope } from '../../lib/providerPricingApi';
import { marketplaceExperienceEnabled, serviceCategories, serviceLabels, type ServiceCategory } from '../../lib/tradeMarketplace';

const requirements: Record<string, string> = {
    title: 'Service title', description: 'Service description', vehicleTypes: 'Supported vehicles',
    collectionCoverage: 'Collection or service coverage', destinationCoverage: 'Destination coverage',
    pricing: 'Your prices', inspectionPackages: 'Inspection packages', availability: 'Working hours',
    businessVerification: 'Shared business verification', serviceVerification: 'Current service approval and insurance',
    publicProfileVisibility: 'Enable public profile visibility in account preferences', servicePaused: 'Enable this service',
    verifiedOperatingCoordinates: 'Approved operating base and available route pricing', operatingPostcode: 'Postcode on your existing business profile',
    advancedPricingAutomation: 'Available automatic pricing', invalidAutomaticPrice: 'Valid prices for every supported vehicle',
    transportVehicleConditions: 'Supported vehicle conditions',
};
type Props = { scope: PricingScope; bundle: OwnerPricing; blocked: boolean; beginRequest: () => OwnerPublicationLease };
export function NativeServicePublication({ scope, bundle, blocked, beginRequest }: Props) {
    const [category, setCategory] = useState<ServiceCategory>(() => bundle.rows[0]?.category ?? 'delivery');
    const [readiness, setReadiness] = useState<OwnerPublicationReadiness | null>(null);
    const [notice, setNotice] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
    const state = useRef({ active: true, pending: false, generation: 0, selected: category });
    const row = bundle.rows.find(value => value.category === category);
    const binding = row ? row.id + ':' + row.revision : '';
    const latest = useRef({ scope, bundle, blocked, beginRequest, binding });
    latest.current = { scope, bundle, blocked, beginRequest, binding };
    useEffect(() => { state.current.active = true; return () => { state.current.active = false; state.current.generation++; }; }, []);
    useEffect(() => { setReadiness(null); setNotice(''); setError(''); }, [binding, scope.userId, scope.selected, scope.version]);
    const choose = (value: string) => {
        if (!state.current.active || state.current.pending || latest.current.blocked || !serviceCategories.includes(value as ServiceCategory)) return;
        state.current.generation++; state.current.selected = value as ServiceCategory;
        setCategory(value as ServiceCategory); setReadiness(null); setNotice(''); setError('');
    };
    async function run(action: 'CHECK' | 'PUBLISH' | 'PAUSE') {
        if (!marketplaceExperienceEnabled || !state.current.active || state.current.pending || latest.current.blocked ||
            state.current.selected !== category || latest.current.binding !== binding || !row) return;
        if (action === 'PUBLISH' && (readiness?.revisionId !== row.id || !readiness.eligible)) return;
        let lease: OwnerPublicationLease;
        try { lease = latest.current.beginRequest(); } catch { return; }
        const ticket = ++state.current.generation;
        state.current.pending = true; setBusy(true); setError(''); setNotice('');
        let unconfirmed = false;
        const assertCurrent = () => {
            lease.assertCurrent();
            if (!state.current.active || ticket !== state.current.generation || state.current.selected !== category ||
                latest.current.binding !== binding) throw new Error('The selected service changed. Check it again.');
        };
        try {
            const current = latest.current;
            if (action === 'CHECK') {
                const checked = await checkOwnerPublication(current.scope, current.bundle, row.id, assertCurrent);
                assertCurrent(); setReadiness(checked);
            } else {
                const result = await updateOwnerPublication(current.scope, current.bundle, row.id, action, assertCurrent);
                assertCurrent();
                if (result.kind === 'blocked') { setReadiness(result.readiness); setNotice('Complete the outstanding checks before publishing.'); }
                else { setReadiness(null); setNotice(action === 'PUBLISH'
                    ? 'Saved service revision published. Current eligibility is checked whenever customers search or calculate.'
                    : 'Service paused for new marketplace searches. Existing bookings and history are preserved.'); }
            }
        } catch (cause) {
            unconfirmed = cause instanceof PublicationUpdateUnconfirmedError;
            if (state.current.active && ticket === state.current.generation) {
                setReadiness(null);
                setError(cause instanceof Error ? cause.message : 'Publication checks are unavailable. Try checking again.');
            }
        } finally {
            lease.finish(unconfirmed);
            if (state.current.active && ticket === state.current.generation) { state.current.pending = false; setBusy(false); }
        }
    }
    if (!marketplaceExperienceEnabled) return null;
    const disabled = blocked || busy || !row;
    return <View style={s.card}>
        <Text accessibilityRole="header" style={s.title}>Service publication</Text>
        <Text style={s.body}>Check a saved service before publishing it. Saving prices alone does not publish changes.</Text>
        <MarketChoice label="Service publication checks" value={category} disabled={blocked || busy}
            options={serviceCategories.filter(value => bundle.rows.some(saved => saved.category === value)).map(value => ({ value, label: serviceLabels[value] }))}
            onChange={choose}/>
        {row ? <Text style={s.body}>Saved {serviceLabels[row.category].toLowerCase()} revision {row.revision}</Text> : <Text style={s.body}>Save service settings before checking publication.</Text>}
        {blocked && !busy && <Text style={s.body}>Save or reload your changes before checking publication.</Text>}
        {readiness && row && readiness.revisionId === row.id && <View>
            <Text accessibilityRole="header" style={s.body}>Ready to publish?</Text>
            {readiness.reasons.length ? readiness.reasons.map(reason => <Text key={reason} style={s.body}>{requirements[reason] ?? 'Publication requirement: ' + reason}</Text>)
                : <Text style={s.body}>Saved configuration is complete. Current eligibility will be checked again when you publish.</Text>}
        </View>}
        {notice ? <Text accessibilityRole="alert" style={s.body}>{notice}</Text> : null}
        {error ? <Text accessibilityRole="alert" style={s.body}>{error}</Text> : null}
        <MarketButton label={busy ? 'Checking or updating…' : 'Check publication requirements'} outline disabled={disabled} onPress={() => void run('CHECK')}/>
        <MarketButton label="Publish saved service" disabled={disabled || readiness?.revisionId !== row?.id || !readiness?.eligible} onPress={() => void run('PUBLISH')}/>
        <MarketButton label="Pause marketplace service" outline disabled={disabled} onPress={() => void run('PAUSE')}/>
    </View>;
}
