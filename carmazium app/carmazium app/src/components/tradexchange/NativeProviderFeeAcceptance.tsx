import React, { useEffect, useRef, useState } from 'react';
import { Switch, Text, View } from 'react-native';
import { MarketButton, marketStyles as s } from '../marketplace/MarketplaceFields';
import { acceptProviderFeeDisclosure, loadProviderFeeDisclosure, providerFeeAcceptanceEnabled, type ProviderFeeDisclosure } from '../../lib/tradeMarketplace';
import { assertPricingScope, type PricingScope } from '../../lib/providerPricingApi';

export function NativeProviderFeeAcceptance({ scope, blocked }: { scope: PricingScope; blocked: boolean }) {
    if (!providerFeeAcceptanceEnabled) return null;
    return <FeeAcceptance key={scope.userId + ':' + scope.selected + ':' + scope.version} scope={scope} blocked={blocked}/>;
}
function FeeAcceptance({ scope, blocked }: { scope: PricingScope; blocked: boolean }) {
    const [document, setDocument] = useState<ProviderFeeDisclosure | null>(null), [checked, setChecked] = useState(false);
    const [busy, setBusy] = useState(false), [error, setError] = useState(''), [revision, setRevision] = useState(0);
    const active = useRef(false), pending = useRef(false);
    useEffect(() => {
        active.current = true; let current = true; setDocument(null); setChecked(false); setBusy(true); setError('');
        (async () => { assertPricingScope(scope); const next = await loadProviderFeeDisclosure(scope.userId); assertPricingScope(scope); if (current) setDocument(next); })()
            .catch(() => { if (current) setError('The fee disclosure could not be loaded. Reload to try again.'); })
            .finally(() => { if (current) setBusy(false); });
        return () => { current = false; active.current = false; };
    }, [scope, revision]);
    async function accept() {
        if (!active.current || pending.current || blocked || busy || !checked || !document || document.acceptance) return;
        try { assertPricingScope(scope); } catch { setError('Your account changed. Reopen service prices.'); return; }
        pending.current = true; setBusy(true); setError('');
        try {
            const acceptance = await acceptProviderFeeDisclosure(document, scope.userId, 'NATIVE');
            assertPricingScope(scope);
            if (active.current) { setDocument({ ...document, acceptance }); setChecked(false); }
        } catch { if (active.current) { setDocument(null); setChecked(false); setError('Acceptance could not be confirmed. Reload to check its saved status before trying again.'); } }
        finally { pending.current = false; if (active.current) setBusy(false); }
    }
    return <View style={s.card}><Text accessibilityRole="header" style={s.title}>Provider fees</Text>
        {document && <><Text style={s.body}>{document.text}</Text>
            {document.acceptance ? <Text accessibilityLiveRegion="polite" style={s.body}>Your fee acknowledgement is saved. Payment activation remains separate.</Text>
                : <><Text style={s.body}>I have read and accept this provider fee policy for new bookings.</Text>
                    <Switch accessibilityLabel="Accept provider fee policy for new bookings" value={checked} disabled={busy || blocked} onValueChange={setChecked}/>
                    <MarketButton label="Accept provider fee policy" disabled={busy || blocked || !checked} onPress={() => void accept()}/></>}
        </>}
        {!!error && <Text accessibilityRole="alert" style={s.body}>{error}</Text>}
        {busy && <Text accessibilityLiveRegion="polite" style={s.body}>Checking fee acknowledgement...</Text>}
        <MarketButton label="Reload fee acknowledgement" outline disabled={busy || blocked} onPress={() => setRevision(n => n + 1)}/>
    </View>;
}
