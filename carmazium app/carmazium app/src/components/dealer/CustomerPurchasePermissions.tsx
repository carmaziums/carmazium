import React from 'react';
import { View, Text, Switch, StyleSheet } from 'react-native';
import { Button } from '../Button';
import { Colors } from '../../constants/colors';
import { marketplaceExperienceEnabled } from '../../lib/tradeMarketplace';
import { useServiceCustomerPermissions } from '../../lib/useServiceCustomerPermissions';

export function CustomerPurchasePermissions({ businessId }: { businessId: string }) {
    if (!marketplaceExperienceEnabled || !businessId) return null;
    return <Controls key={businessId} businessId={businessId} />;
}
function Controls({ businessId }: { businessId: string }) {
    const state = useServiceCustomerPermissions(businessId);
    return <View style={styles.section} accessibilityLabel="Staff service purchases">
        <Text style={styles.heading}>Staff service purchases</Text>
        <Text style={styles.body}>Only the owner can set these permissions.</Text>
        {state.team && !state.loading && <Text style={styles.body}>{state.team.delegationActive
            ? 'Owner-granted staff access is enabled. Staff must use this business account; booking and payment availability is checked separately.'
            : 'Staff purchases are not active yet; save access settings ready for activation.'}</Text>}
        <Text style={styles.body}>Booking management and payments are separate. Dealer roles and provider-team permissions do not grant either.</Text>
        {state.loading && <Text style={styles.body}>Loading permissions…</Text>}
        {!!state.error && <Text accessibilityRole="alert" style={styles.body}>{state.error}</Text>}
        <Button label="Refresh purchase permissions" variant="outline" disabled={state.loading || state.saving !== null} onPress={() => void state.reload()} />
        {state.team && !state.team.members.length && <Text style={styles.body}>Add an active team member before granting access.</Text>}
        {state.team?.members.map(member => {
            const draft = state.drafts[member.staffId];
            return <View key={member.staffId} style={styles.member}>
                <Text style={styles.name}>{member.name}</Text><Text style={styles.body}>{member.email}</Text>
                <View style={styles.toggle}><Text style={styles.label}>Manage service bookings</Text><Switch
                    accessibilityLabel={'Manage service bookings for ' + member.name} disabled={state.locked} value={draft?.canBook ?? false}
                    onValueChange={checked => state.change(member.staffId, 'canBook', checked)} /></View>
                <View style={styles.toggle}><Text style={styles.label}>Make service payments</Text><Switch
                    accessibilityLabel={'Make service payments for ' + member.name} disabled={state.locked || !draft?.canBook} value={draft?.canPay ?? false}
                    onValueChange={checked => state.change(member.staffId, 'canPay', checked)} /></View>
                <Button label="Save purchase permissions" loading={state.saving === member.staffId} disabled={state.locked} onPress={() => void state.save(member.staffId)} />
            </View>;
        })}
    </View>;
}
const styles = StyleSheet.create({
    section: { padding: 16, gap: 14, borderWidth: 1, borderColor: Colors.borderHi, borderRadius: 16, backgroundColor: Colors.bgSurface },
    heading: { color: Colors.textPrimary, fontSize: 21, fontWeight: '700' },
    name: { color: Colors.textPrimary, fontSize: 18, fontWeight: '600' },
    body: { color: Colors.textPrimary, fontSize: 16, lineHeight: 23 },
    member: { gap: 12, padding: 12, borderWidth: 1, borderColor: Colors.borderHi, borderRadius: 12 },
    toggle: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 12 },
    label: { color: Colors.textPrimary, fontSize: 16, flex: 1, flexShrink: 1 },
});
