import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, Text, TouchableOpacity } from 'react-native';
import { Colors } from '../constants/colors';
import { FontFamily, FontSize } from '../constants/typography';
import { Radius } from '../constants/spacing';
import { captureWorkspace, workspaceIsCurrent } from '../store/workspaceStore';
import { canUpdateAuctionArchive, SellerAuctionManagement, updateAuctionArchive } from '../lib/auctionManagement';

export function AuctionArchiveAction({ auctionId, policy, canManage, onChanged }: {
  auctionId: string;
  policy?: SellerAuctionManagement;
  canManage: boolean;
  onChanged: (archived: boolean) => void | Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [origin] = useState(captureWorkspace);
  const locked = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  if (!canUpdateAuctionArchive(policy, canManage)) return null;

  const archived = policy!.archived;
  const label = archived ? 'Restore to list' : 'Archive from list';
  async function change() {
    if (!workspaceIsCurrent(origin) || locked.current || !canUpdateAuctionArchive(policy, canManage)) return;
    locked.current = true;
    setBusy(true);
    let confirmedByServer = false;
    try {
      if (!archived) {
        const accepted = await new Promise<boolean>(resolve => Alert.alert(
          'Archive this auction?',
          'Move it out of your working list? Its results and sale records will remain available in Archived.',
          [{ text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
            { text: 'Archive from list', onPress: () => resolve(true) }],
          { cancelable: true, onDismiss: () => resolve(false) },
        ));
        if (!accepted || !mounted.current || !workspaceIsCurrent(origin)) return;
      }
      if (!mounted.current || !workspaceIsCurrent(origin)) return;
      await updateAuctionArchive(auctionId, !archived);
      confirmedByServer = true;
      if (mounted.current && workspaceIsCurrent(origin)) await onChanged(!archived);
    } catch (error: any) {
      if (mounted.current && workspaceIsCurrent(origin)) Alert.alert(
        confirmedByServer ? 'Archive updated' : 'Could not update archive',
        confirmedByServer ? 'The change was saved. Refresh the list to see it.' : error?.message || 'Please refresh and retry.',
      );
    } finally {
      locked.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  return <TouchableOpacity accessibilityRole="button" accessibilityLabel={label}
    accessibilityState={{ disabled: busy, busy }} disabled={busy} onPress={() => void change()}
    style={[styles.button, busy && styles.disabled]}>
    {busy && <ActivityIndicator size="small" color={Colors.textSecondary} />}
    <Text style={styles.label}>{label}</Text>
  </TouchableOpacity>;
}

const styles = StyleSheet.create({
  button: { minHeight: 44, paddingHorizontal: 12, paddingVertical: 9, borderRadius: Radius.chip,
    borderWidth: 1, borderColor: Colors.borderSubtle, flexDirection: 'row', gap: 7,
    alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.bgCard },
  label: { color: Colors.textSecondary, fontFamily: FontFamily.bold, fontSize: FontSize.sm },
  disabled: { opacity: 0.6 },
});
