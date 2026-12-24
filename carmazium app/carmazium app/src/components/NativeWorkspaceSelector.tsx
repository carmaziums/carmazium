import React from 'react';
import { Alert, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useAuthStore } from '../store/authStore';
import { useNativeWorkspace } from '../lib/useNativeWorkspace';
import { Colors } from '../constants/colors';
import { FontFamily, FontSize } from '../constants/typography';

export function NativeWorkspaceSelector({ onSelected, scroll = true }: { onSelected?: () => void; scroll?: boolean }) {
  const workspace = useNativeWorkspace();
  const choose = useAuthStore(s => s.chooseWorkspace);
  const userId = useAuthStore(s => s.user?.id);
  if (!userId || userId !== workspace.userId || workspace.choices.length < 2) return null;
  const rows = workspace.choices.map(choice => (
    <TouchableOpacity key={choice.id} style={styles.row} accessibilityRole="radio"
      accessibilityState={{ checked: workspace.selected === choice.id }}
      accessibilityLabel={choice.label} onPress={() => {
        // The mounted menu cannot choose a business for a newly signed-in account.
        if (useAuthStore.getState().user?.id !== userId) return;
        try { choose(choice.id); onSelected?.(); }
        catch (error: any) { Alert.alert('Account unavailable', error?.message || 'Refresh your account and try again.'); }
      }}>
      <Text style={[styles.label, workspace.selected === choice.id && styles.selected]}>{choice.label}</Text>
      {workspace.selected === choice.id && <Text style={styles.indicator}>Selected</Text>}
    </TouchableOpacity>
  ));
  return <View><Text style={styles.heading}>USE CARMAZIUM AS</Text>
    {scroll ? <ScrollView style={styles.list} nestedScrollEnabled>{rows}</ScrollView> : rows}
  </View>;
}
const styles = StyleSheet.create({
  heading: { paddingHorizontal: 16, paddingTop: 12, fontFamily: FontFamily.bold, fontSize: FontSize.xs, color: Colors.textSecondary },
  list: { maxHeight: 220 },
  row: { minHeight: 52, paddingVertical: 12, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 10 },
  label: { flex: 1, fontFamily: FontFamily.medium, fontSize: FontSize.base, color: Colors.textPrimary },
  selected: { color: Colors.textPrimary, fontFamily: FontFamily.bold },
  indicator: { color: Colors.textPrimary, fontFamily: FontFamily.medium, fontSize: FontSize.sm },
});
