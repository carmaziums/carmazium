import React, { useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Colors } from '../constants/colors';
import { FontFamily, FontSize } from '../constants/typography';
import {
  canCheckForUpdates,
  checkForUpdateStatus,
  currentVersionCode,
  openGooglePlay,
  type AvailableUpdate,
} from '../lib/appUpdater';

/** The same Google Play update controls for every customer Android installation. */
export const AndroidUpdateSettings: React.FC = () => {
  const [checking, setChecking] = useState(false);
  const [opening, setOpening] = useState(false);
  const [available, setAvailable] = useState<AvailableUpdate | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const supported = canCheckForUpdates();

  const check = async () => {
    if (!supported || checking || opening) return;
    setChecking(true);
    setMessage(null);
    try {
      const result = await checkForUpdateStatus();
      if (result.status === 'available') {
        setAvailable(result.update);
        setMessage(`Build ${result.update.versionCode} is available on Google Play.`);
      } else {
        setAvailable(null);
        setMessage(result.status === 'up-to-date'
          ? `You're up to date (build ${result.versionCode}).`
          : result.status === 'error'
            ? result.message
            : 'Update checks are not available for this installation.');
      }
    } catch {
      setAvailable(null);
      setMessage('Unable to check for updates. Try again or open Google Play.');
    } finally {
      setChecking(false);
    }
  };

  const openStore = async () => {
    if (!supported || opening || checking) return;
    setOpening(true);
    setMessage(null);
    try {
      await openGooglePlay();
      setMessage('Google Play opened. Choose Update there when it is available for your device.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not open Google Play. Please try again.');
    } finally {
      setOpening(false);
    }
  };

  if (!supported) return null;

  return (
    <View style={styles.container} accessibilityLabel="Android app version and updates">
      <Text style={styles.title}>APP UPDATES</Text>
      <Text style={styles.body}>
        Installed CarMazium build {currentVersionCode()}. Updates are managed by Google Play.
      </Text>
      <View style={styles.actions}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Check for updates"
          disabled={checking || opening} style={[styles.button, styles.checkButton]}
          onPress={() => { void check(); }}>
          {checking ? <ActivityIndicator size="small" color={Colors.textPrimary} /> : null}
          <Text style={styles.checkText}>{checking ? 'Checking…' : 'Check for updates'}</Text>
        </TouchableOpacity>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel={available ? 'Update in Google Play' : 'Open Google Play'}
          disabled={checking || opening} style={[styles.button, styles.playButton]}
          onPress={() => { void openStore(); }}>
          {opening ? <ActivityIndicator size="small" color={Colors.onAccent} /> : null}
          <Text style={styles.playText}>{opening ? 'Opening Google Play…' : available ? 'Update in Google Play' : 'Open Google Play'}</Text>
        </TouchableOpacity>
      </View>
      {!!message && <Text accessibilityLiveRegion="polite" style={styles.feedback}>{message}</Text>}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    backgroundColor: Colors.bgCard, borderWidth: 1, borderColor: Colors.borderSubtle,
    borderRadius: 16, padding: 14, gap: 10, marginBottom: 14,
  },
  title: { color: Colors.textPrimary, fontFamily: FontFamily.bold, fontSize: FontSize.sm, letterSpacing: 0.5 },
  body: { color: Colors.textSecondary, fontFamily: FontFamily.regular, fontSize: FontSize.sm, lineHeight: 20 },
  actions: { gap: 10 },
  button: { minHeight: 48, width: '100%', minWidth: 0, paddingHorizontal: 14, paddingVertical: 9,
    borderRadius: 12, justifyContent: 'center', alignItems: 'center', flexDirection: 'row', gap: 8 },
  checkButton: { borderWidth: 1, borderColor: Colors.border, backgroundColor: Colors.bgElevated },
  playButton: { backgroundColor: Colors.accent },
  checkText: { color: Colors.textPrimary, fontFamily: FontFamily.bold, fontSize: FontSize.sm, flexShrink: 1, textAlign: 'center' },
  playText: { color: Colors.onAccent, fontFamily: FontFamily.bold, fontSize: FontSize.sm, flexShrink: 1, textAlign: 'center' },
  feedback: { color: Colors.textPrimary, fontFamily: FontFamily.medium, fontSize: FontSize.sm },
});
