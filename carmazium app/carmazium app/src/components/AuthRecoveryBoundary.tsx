import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, ScrollView } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Colors } from '../constants/colors';

type Props = {
  state: 'checking' | 'retry' | null;
  onRetry: () => void;
  onSignOut: () => void;
  children: React.ReactNode;
};

/** Unmount private providers as well as screens while account verification is paused. */
export function AuthRecoveryBoundary({ state, onRetry, onSignOut, children }: Props) {
  if (!state) return <>{children}</>;
  return (
    <SafeAreaProvider>
    <SafeAreaView style={styles.safe}>
    <ScrollView contentContainerStyle={styles.page} accessibilityLiveRegion="polite">
      <Text style={styles.title}>{state === 'checking' ? 'Checking your account' : 'Could not verify your account'}</Text>
      <Text style={styles.body}>Private features are paused. Reconnect and retry to continue.</Text>
      {state === 'checking' ? <ActivityIndicator accessibilityLabel="Checking your account" color={Colors.accent} /> : (
        <Pressable accessibilityRole="button" onPress={onRetry} style={styles.button}>
          <Text style={styles.buttonText}>Retry</Text>
        </Pressable>
      )}
      <Pressable accessibilityRole="button" onPress={onSignOut} style={styles.button}>
        <Text style={styles.buttonText}>Sign out on this device</Text>
      </Pressable>
    </ScrollView>
    </SafeAreaView>
    </SafeAreaProvider>
  );
}
const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.bgPrimary },
  page: { flexGrow: 1, justifyContent: 'center', padding: 28, gap: 20, backgroundColor: Colors.bgPrimary },
  title: { color: Colors.textPrimary, fontSize: 24, fontWeight: '700' },
  body: { color: Colors.textPrimary, fontSize: 17, lineHeight: 25 },
  button: { minHeight: 48, justifyContent: 'center', padding: 14, borderWidth: 1, borderColor: Colors.accent, borderRadius: 8 },
  buttonText: { color: Colors.textPrimary, fontSize: 17, fontWeight: '600', textAlign: 'center' },
});
