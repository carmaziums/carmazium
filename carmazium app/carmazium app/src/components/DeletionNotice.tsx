import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { create } from 'zustand';

type Phase = 'signingOut' | 'signedOut' | 'cleanupFailed' | null;
const useNotice = create<{ phase: Phase }>(() => ({ phase: null }));

// Only called after an explicit success response. Keep this transient and
// independent of the auth store, which unmounts Settings during logout.
export async function finishConfirmedDeletion(logout: () => Promise<void>) {
  useNotice.setState({ phase: 'signingOut' });
  try {
    await logout();
    useNotice.setState({ phase: 'signedOut' });
  } catch {
    useNotice.setState({ phase: 'cleanupFailed' });
  }
}

export function DeletionNotice() {
  const phase = useNotice(s => s.phase);
  const insets = useSafeAreaInsets();
  if (!phase) return null;
  return (
    <View style={styles.overlay} accessibilityViewIsModal>
      <ScrollView contentContainerStyle={[styles.content, {
        paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24,
      }]}>
        <Text accessibilityRole="header" style={styles.heading}>Account deleted</Text>
        <Text style={styles.body} accessibilityRole="alert" accessibilityLiveRegion="polite">
          {phase === 'signingOut' ? 'Your CarMazium account has been deleted. Signing out...'
            : phase === 'signedOut' ? 'Your CarMazium account has been deleted. You are now signed out.'
            : 'Your CarMazium account has been deleted. Close and reopen CarMazium to finish signing out on this device.'}
        </Text>
        <Text style={styles.body}>Some transaction, payment and dispute records are retained.</Text>
        <Text style={styles.body}>If you used Sign in with Apple, you can also remove CarMazium in your Apple Account settings under Sign in with Apple.</Text>
        {phase !== 'signingOut' && (
          <Pressable style={styles.button} accessibilityRole="button"
            onPress={() => useNotice.setState({ phase: null })}>
            <Text style={styles.label}>OK</Text>
          </Pressable>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: { ...StyleSheet.absoluteFillObject, zIndex: 10000, backgroundColor: '#fff' },
  content: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: 24 },
  heading: { fontWeight: '700', fontSize: 26, color: '#171923' },
  body: { color: '#252836', fontSize: 17, marginTop: 16 },
  button: { marginTop: 24, padding: 16, borderRadius: 12, backgroundColor: '#ab0027' },
  label: { textAlign: 'center', color: '#fff', fontSize: 18, fontWeight: '700' },
});
