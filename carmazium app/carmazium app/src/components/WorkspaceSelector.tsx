import React, { useEffect, useState } from 'react';
import { Alert, Modal, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuthStore } from '../store/authStore';
import { useWorkspaceStore } from '../store/workspaceStore';
import { Colors } from '../constants/colors';
import { FontFamily, FontSize } from '../constants/typography';
import { Radius, Spacing } from '../constants/spacing';
import { Ionicons } from './BrandIcon';

/** The same Personal/Work choice as the website; it does not change account type. */
export function WorkspaceSelector() {
  const profileVerified = useWorkspaceStore(state => state.profileVerified);
  const choices = useWorkspaceStore(state => state.choices);
  const selected = useWorkspaceStore(state => state.selected);
  const userId = useWorkspaceStore(state => state.userId);
  const generation = useWorkspaceStore(state => state.generation);
  const refreshWorkspaces = useAuthStore(state => state.refreshWorkspaces);
  const [open, setOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const insets = useSafeAreaInsets();
  useEffect(() => {
    if (!profileVerified) { setOpen(false); setError(''); }
  }, [profileVerified]);
  if (!profileVerified || !userId || !choices.length || !selected) return null;
  const choose = (id: string) => {
    if (id === selected.id) { setOpen(false); return; }
    const target = choices.find(choice => choice.id === id);
    if (!target) return;
    Alert.alert('Switch workspace?', `Open ${target.label}? Current screens will close. Save any unfinished changes before switching.`, [
      { text: 'Keep this workspace', style: 'cancel' },
      { text: 'Switch workspace', onPress: () => {
        // Recheck the account and membership after the confirmation was open.
        const current = useWorkspaceStore.getState();
        if (current.userId !== userId || current.generation !== generation || !current.selectWorkspace(id)) {
          setError('That workplace is no longer available. Refresh your workspaces.');
          return;
        }
        setOpen(false);
      } },
    ]);
  };
  return <View style={s.container}>
    <Text style={s.label}>Workspace</Text>
    <TouchableOpacity accessibilityRole="button" accessibilityLabel="Choose Personal or Work workspace"
      accessibilityState={{ expanded: open }} onPress={() => { setError(''); setOpen(true); }} style={s.choice}>
      <Text style={s.selected}>{selected.label}</Text><Ionicons name="chevron-down" size={18} color={Colors.textSecondary} />
    </TouchableOpacity>
    <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
      <View style={[s.backdrop, { paddingTop: insets.top + Spacing.cardPad, paddingBottom: insets.bottom + Spacing.cardPad }]}>
        <View style={s.panel} accessibilityViewIsModal>
          <Text accessibilityRole="header" style={s.title}>Choose your workspace</Text>
          <Text style={s.body}>Your Personal account stays yours. Work uses the selected business and your existing permissions.</Text>
          <ScrollView contentContainerStyle={s.options}>
            {choices.map(choice => <TouchableOpacity key={choice.id} style={[s.choice, choice.id === selected.id && s.active]}
              accessibilityRole="radio" accessibilityState={{ checked: choice.id === selected.id }}
              accessibilityLabel={choice.label} onPress={() => choose(choice.id)}>
              <Text style={s.selected}>{choice.label}</Text>
              {choice.id === selected.id && <Ionicons name="checkmark" size={20} color={Colors.accent} />}
            </TouchableOpacity>)}
          </ScrollView>
          {!!error && <Text accessibilityRole="alert" style={s.error}>{error}</Text>}
          <TouchableOpacity style={s.choice} accessibilityRole="button" disabled={refreshing}
            accessibilityState={{ disabled: refreshing }} onPress={() => {
              setRefreshing(true); setError('');
              void refreshWorkspaces().catch(reason => setError(reason instanceof Error ? reason.message : 'Workspaces could not be refreshed.'))
                .finally(() => setRefreshing(false));
            }}><Text style={s.selected}>{refreshing ? 'Refreshing workspaces…' : 'Refresh workspaces'}</Text></TouchableOpacity>
          <TouchableOpacity accessibilityRole="button" onPress={() => setOpen(false)} style={s.choice}><Text style={s.selected}>Close</Text></TouchableOpacity>
        </View>
      </View>
    </Modal>
  </View>;
}

const s = StyleSheet.create({
  container: { gap: 6 }, label: { fontFamily: FontFamily.semiBold, fontSize: FontSize.sm, color: Colors.textSecondary },
  choice: { minHeight: 48, padding: Spacing.cardPadSm, borderRadius: Radius.inline, borderWidth: 1, borderColor: Colors.border,
    backgroundColor: Colors.bgCard, flexDirection: 'row', alignItems: 'center', gap: Spacing.itemGap },
  active: { borderColor: Colors.accent }, selected: { flex: 1, flexShrink: 1, fontFamily: FontFamily.semiBold, fontSize: FontSize.base, color: Colors.textPrimary },
  backdrop: { flex: 1, justifyContent: 'center', paddingHorizontal: Spacing.screenH, backgroundColor: Colors.blackAlpha55 },
  panel: { maxHeight: '100%', padding: Spacing.cardPad, gap: Spacing.itemGap, borderRadius: Radius.sheet, backgroundColor: Colors.bgPrimary },
  title: { fontFamily: FontFamily.bold, fontSize: FontSize.lg, color: Colors.textPrimary },
  body: { fontSize: FontSize.base, color: Colors.textSecondary, lineHeight: 22 },
  error: { fontSize: FontSize.base, color: Colors.error }, options: { gap: Spacing.itemGap },
});
