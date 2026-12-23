import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, StyleSheet, Switch, Text, View } from 'react-native';
import * as Location from 'expo-location';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import { Button } from '../Button';
import { Colors } from '../../constants/colors';
import { useAuthStore } from '../../store/authStore';
import { useNativeWorkspace } from '../../lib/useNativeWorkspace';
import { getWorkspaceSnapshot } from '../../lib/tradeWorkspaceAdapter';
import { getPartnerProfile } from '../../lib/servicesApi';
import { getOperatingBase, submitOperatingBase, type OperatingBaseAddressSource, type OperatingBaseRecord } from '../../lib/serviceOperationsApi';

type Scope = { userId: string; selected: string; version: number };
type Capture = { latitude: number; longitude: number; accuracyMetres: number; capturedAt: string };
const labels = { BUSINESS_ADDRESS: 'Business address', KYC_TRADING_ADDRESS: 'Trading address' };
const identifier = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
const sourceVersion = (record: OperatingBaseRecord) => JSON.stringify([record.businessId, record.currentRevision,
    record.addresses, record.privateProofAvailable, record.submissions.map(item => [item.id, item.revision, item.status, item.reviewVersion])]);
function currentScope(scope: Scope): boolean {
    const current = getWorkspaceSnapshot(), auth = useAuthStore.getState();
    return auth.isAuthenticated && auth.user?.id === scope.userId && current.userId === scope.userId &&
        current.selected === scope.selected && current.version === scope.version;
}
function fresh(point: Capture): boolean {
    const time = Date.parse(point.capturedAt);
    return Number.isFinite(time) && time >= Date.now() - 15 * 60000 && time <= Date.now() + 30000;
}
function validCapture(point: Capture): boolean {
    return [point.latitude, point.longitude, point.accuracyMetres].every(Number.isFinite) &&
        point.latitude >= 49 && point.latitude <= 61 && point.longitude >= -9 && point.longitude <= 2.5 &&
        point.accuracyMetres >= 1 && point.accuracyMetres <= 100 && fresh(point);
}
async function loadOwnedRecord(scope: Scope, capabilityId: string) {
    if (!currentScope(scope)) throw Error('Your active account changed. Reopen your own Work account.');
    const profile = await getPartnerProfile() as Awaited<ReturnType<typeof getPartnerProfile>> & {
        deletedAt?: unknown; dealerProfile?: { id: string; userId?: string; deletedAt?: unknown } | null;
    };
    if (!currentScope(scope) || profile.id !== scope.userId || profile.deletedAt || !identifier(profile.dealerProfile?.id) ||
        profile.dealerProfile?.userId !== scope.userId || profile.dealerProfile.deletedAt ||
        scope.selected !== 'dealer:' + profile.dealerProfile.id) throw Error('Only the selected business owner can manage its operating base.');
    const record = await getOperatingBase(capabilityId);
    if (!currentScope(scope) || record.businessId !== profile.dealerProfile.id) throw Error('The operating-base business could not be verified. Reload your own Work account.');
    return record;
}

function BaseButton(props: React.ComponentProps<typeof Button>) {
    return <Button {...props} style={[props.style, props.disabled && styles.disabledButton]}
        textStyle={[props.textStyle, props.disabled && styles.disabledText]}/>;
}

/** One private shared-business panel; no separate profile, KYC or local location cache. */
export function NativeOperatingBasePanel({ capabilityId, businessSource = '', onVerifyBusiness }: {
    capabilityId: string; businessSource?: string; onVerifyBusiness?: () => void;
}) {
    const userId = useAuthStore(state => state.isAuthenticated ? state.user?.id : undefined), workspace = useNativeWorkspace();
    if (!userId || workspace.userId !== userId || !workspace.selected?.startsWith('dealer:')) return null;
    const scope = { userId, selected: workspace.selected, version: workspace.version };
    return <OwnerOperatingBase key={JSON.stringify([scope, capabilityId, businessSource])} scope={scope}
        capabilityId={capabilityId} onVerifyBusiness={onVerifyBusiness}/>;
}
export function OwnerOperatingBase({ scope, capabilityId, onVerifyBusiness }: {
    scope: Scope; capabilityId: string; onVerifyBusiness?: () => void;
}) {
    const focused = useIsFocused(), active = useRef(false), generation = useRef(0), pending = useRef(false);
    const [record, setRecord] = useState<OperatingBaseRecord | null>(null), [addressSource, setAddressSource] = useState<OperatingBaseAddressSource>('BUSINESS_ADDRESS');
    const [capture, setCapture] = useState<Capture | null>(null), [atPremises, setAtPremises] = useState(false), [useProof, setUseProof] = useState(false);
    const [busy, setBusy] = useState(''), [error, setError] = useState(''), [notice, setNotice] = useState(''), [history, setHistory] = useState(false);
    const [reloadRequired, setReloadRequired] = useState(false), [now, setNow] = useState(Date.now());
    const valid = (ticket: number) => active.current && ticket === generation.current && currentScope(scope);
    const clearCapture = () => { setCapture(null); setAtPremises(false); setUseProof(false); setNotice(''); };
    const load = useCallback(async (message = '') => {
        if (!active.current || pending.current || !currentScope(scope)) return;
        const ticket = ++generation.current; pending.current = true; setBusy('load'); setRecord(null);
        setCapture(null); setAtPremises(false); setUseProof(false); setError(''); setNotice(message); setReloadRequired(true);
        try {
            const next = await loadOwnedRecord(scope, capabilityId);
            if (!active.current || ticket !== generation.current || !currentScope(scope)) return;
            setRecord(next); setAddressSource(next.addresses.BUSINESS_ADDRESS ? 'BUSINESS_ADDRESS' : 'KYC_TRADING_ADDRESS'); setReloadRequired(false);
        } catch (cause) {
            if (active.current && ticket === generation.current && currentScope(scope)) setError(cause instanceof Error ? cause.message : 'Operating-base evidence could not be loaded.');
        } finally { if (active.current && ticket === generation.current) { pending.current = false; setBusy(''); } }
    }, [scope.userId, scope.selected, scope.version, capabilityId]);
    useFocusEffect(useCallback(() => {
        active.current = true; void load();
        return () => { active.current = false; generation.current++; pending.current = false; setRecord(null); clearCapture(); setBusy(''); setReloadRequired(true); };
    }, [load]));
    useEffect(() => {
        const subscription = AppState.addEventListener('change', state => {
            if (state !== 'active') { generation.current++; pending.current = false; setBusy(''); setRecord(null); clearCapture(); setReloadRequired(true); }
            else if (active.current) void load();
        });
        return () => subscription.remove();
    }, [load]);
    useEffect(() => { if (!capture) return; const timer = setInterval(() => setNow(Date.now()), 15000); return () => clearInterval(timer); }, [capture]);
    async function locate() {
        if (!active.current || pending.current || reloadRequired || !record || !currentScope(scope) || !atPremises ||
            !record.privateProofAvailable || !record.addresses[addressSource]) return;
        const ticket = ++generation.current; pending.current = true; setBusy('capture'); setCapture(null); setUseProof(false); setError(''); setNotice('');
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
            const position = await Promise.race([
                (async () => {
                    const permission = await Location.requestForegroundPermissionsAsync();
                    if (permission.status !== 'granted') throw Error('Location access was denied. Allow device location at the premises and capture again.');
                    if (!valid(ticket)) throw Error('Location request changed.');
                    return Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Highest });
                })(),
                new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Error('The device could not provide a fresh location. Try again at the premises.')), 15000); }),
            ]);
            if (!valid(ticket)) return;
            const timestamp = new Date(position.timestamp), point = {
                latitude: position.coords.latitude, longitude: position.coords.longitude, accuracyMetres: position.coords.accuracy ?? NaN,
                capturedAt: Number.isFinite(timestamp.getTime()) ? timestamp.toISOString() : '',
            };
            if (!validCapture(point) || position.mocked === true) throw Error('A fresh UK device reading accurate to 100 metres or better is required. Capture again at the premises.');
            setCapture(point); setNow(Date.now());
        } catch (cause) { if (valid(ticket)) setError(cause instanceof Error ? cause.message : 'Device location is unavailable. Try again at the premises.'); }
        finally { if (timer) clearTimeout(timer); if (valid(ticket)) { pending.current = false; setBusy(''); } }
    }
    async function submit() {
        if (!active.current || pending.current || reloadRequired || !record || !capture || !currentScope(scope) ||
            !atPremises || !useProof || !record.privateProofAvailable || !record.addresses[addressSource] || !validCapture(capture)) return;
        const ticket = ++generation.current; pending.current = true; setBusy('submit'); setError(''); setNotice('');
        try {
            const current = await loadOwnedRecord(scope, capabilityId); // Fresh owner and source check before dispatching a write.
            if (!valid(ticket)) return;
            if (sourceVersion(current) !== sourceVersion(record)) throw Error('The address, proof or review changed. Reload the record and capture a fresh reading.');
            if (!validCapture(capture)) throw Error('The device reading expired. Reload and capture again.');
            await submitOperatingBase(capabilityId, { expectedRevision: record.currentRevision, addressSource, ...capture,
                firstPartyAtPremises: true, useExistingPrivateAddressProof: true });
            if (!valid(ticket)) return;
            pending.current = false; await load('Operating base submitted for review.');
        } catch (cause) {
            if (valid(ticket)) { clearCapture(); setRecord(null); setReloadRequired(true);
                setError('The submission could not be confirmed. Reload the current record and check its status before submitting again. ' +
                    (cause instanceof Error ? cause.message : '')); }
        } finally { if (valid(ticket)) { pending.current = false; setBusy(''); } }
    }
    if (!focused || !currentScope(scope)) return null;
    const expired = !!capture && (now >= Date.parse(capture.capturedAt) + 15 * 60000 || !validCapture(capture));
    const current = record?.submissions[0], locked = !!busy || reloadRequired;
    const changeAddress = (source: OperatingBaseAddressSource) => { if (pending.current || !currentScope(scope)) return; generation.current++; clearCapture(); setAddressSource(source); };
    return <View style={styles.panel}>
        <Text accessibilityRole="header" style={styles.title}>Operating base</Text>
        <Text style={styles.body}>Use your existing business address and private address proof. This location stays private and is shared across your services.</Text>
        <Text style={styles.body}>An approved operating base is required for radius coverage. Service publication and other eligibility checks still apply.</Text>
        {busy === 'load' && <Text accessibilityRole="alert" style={styles.body}>Loading operating-base evidence…</Text>}
        {record && <>
            {current && <View style={styles.stack}><Text style={styles.strong}>Current evidence: {current.status === 'UNVERIFIED' ? 'Awaiting review' : current.status.toLowerCase()}</Text>
                {current.status === 'STALE' && <Text style={styles.body}>The address or proof changed. Submit a fresh device reading for review.</Text>}
                {!!current.review?.note && <Text style={styles.body}>Review note: {current.review.note}</Text>}
                {current.withdrawal && <Text style={styles.body}>Approval withdrawn: {current.withdrawal.reason}. Submit fresh evidence for a new review.</Text>}
            </View>}
            {record.submissions.length > 1 && <View style={styles.stack}>
                <BaseButton size="lg" label={history ? 'Hide previous submissions' : 'Previous operating-base submissions'} variant="outline" onPress={() => setHistory(value => !value)}/>
                {history && record.submissions.slice(1).map(item => <View key={item.id} style={styles.history}>
                    <Text style={styles.body}>Revision {item.revision}: {item.status.toLowerCase()}, submitted {new Date(item.submittedAt).toLocaleDateString('en-GB', { timeZone: 'Europe/London' })}.</Text>
                    {!!item.review?.note && <Text style={styles.body}>Review note: {item.review.note}</Text>}
                    {item.withdrawal && <Text style={styles.body}>Approval withdrawn: {item.withdrawal.reason}</Text>}
                </View>)}
            </View>}
            {!record.privateProofAvailable && <View style={styles.stack}><Text accessibilityRole="alert" style={styles.body}>Add or correct the private proof of address in your existing business verification before submitting.</Text>
                {onVerifyBusiness && <BaseButton size="lg" label="Open existing business verification" variant="outline" onPress={() => { if (currentScope(scope)) onVerifyBusiness(); }}/>}
            </View>}
            <Text style={styles.strong}>Existing address</Text>
            {(Object.keys(labels) as OperatingBaseAddressSource[]).map(source => <BaseButton key={source} size="lg" label={labels[source]} variant={addressSource === source ? 'primary' : 'outline'}
                disabled={locked || !record.addresses[source]} onPress={() => changeAddress(source)}/>)}
            <Text style={styles.body}>{record.addresses[addressSource] || 'Save an existing business or trading address before continuing.'}</Text>
            <View style={styles.consent}><Switch hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }} accessibilityLabel="I am at the selected premises" value={atPremises} disabled={locked}
                onValueChange={value => { if (pending.current || !currentScope(scope)) return; generation.current++; clearCapture(); setAtPremises(value); }}/><Text style={[styles.body, styles.flex]}>I am physically at these premises and will capture this device’s location here.</Text></View>
            <BaseButton size="lg" label={busy === 'capture' ? 'Reading device location…' : 'Capture device location'} variant="outline"
                disabled={locked || !atPremises || !record.privateProofAvailable || !record.addresses[addressSource]} onPress={() => void locate()}/>
            {capture && <Text accessibilityRole="alert" style={styles.body}>{expired ? 'This device reading expired. Capture again before submitting.' :
                'Device reading captured at ' + new Date(capture.capturedAt).toLocaleTimeString('en-GB', { timeZone: 'Europe/London' }) + ' UK time, reported accuracy ' + Math.ceil(capture.accuracyMetres) + ' metres.'} A device reading still needs administrator review.</Text>}
            <View style={styles.consent}><Switch hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }} accessibilityLabel="Use existing private address proof" value={useProof} disabled={locked || !record.privateProofAvailable}
                onValueChange={value => { if (!pending.current && currentScope(scope)) setUseProof(value); }}/><Text style={[styles.body, styles.flex]}>Use my existing private address proof for this operating-base review.</Text></View>
            <BaseButton size="lg" label="Submit operating base for review" disabled={locked || !capture || expired || !atPremises || !useProof || !record.privateProofAvailable}
                onPress={() => void submit()}/>
        </>}
        {!!error && <Text accessibilityRole="alert" style={styles.body}>{error}</Text>}
        {!!notice && <Text accessibilityRole="alert" style={styles.body}>{notice}</Text>}
        <BaseButton size="lg" label="Reload operating-base record" variant="outline" disabled={!!busy} onPress={() => void load()}/>
    </View>;
}
const styles = StyleSheet.create({
    panel: { padding: 14, gap: 16, borderWidth: 1, borderColor: Colors.border, borderRadius: 12, backgroundColor: Colors.bgCard },
    title: { fontSize: 20, fontWeight: '700', color: Colors.textPrimary },
    body: { fontSize: 16, lineHeight: 24, color: Colors.textPrimary },
    strong: { fontSize: 16, lineHeight: 24, fontWeight: '700', color: Colors.textPrimary },
    disabledButton: { opacity: 1, backgroundColor: Colors.bgTertiary, borderWidth: 1, borderColor: Colors.border },
    disabledText: { color: Colors.textSecondary },
    stack: { gap: 12 }, history: { gap: 8, paddingVertical: 8 },
    consent: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 12 }, flex: { flex: 1 },
});
