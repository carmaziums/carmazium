import React, { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { useFonts } from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';
import { Colors } from '../constants/colors';
import { FontFamily, FontSize } from '../constants/typography';
import { ThreeDVehicleViewer } from '../components/damage/ThreeDVehicleViewer';
import { SellerDamageEditor } from '../components/damage/SellerDamageEditor';
import { presentBuyerDamage } from '../lib/buyerDamagePresentation';
import type { DamageEntry } from '../lib/nativeDamageEvidence';
import type { BuyerDamagePin } from '../lib/damageMarkers';
import type { NativeReferenceSurfaceTap } from '../lib/nativeDamageViewerBridge';
import { useScrollLockStore } from '../lib/scrollLock';
import { createNative3dQaFixture, INITIAL_NATIVE_3D_QA_SELECTION, nextNative3dQaModel,
  type Native3dQaSelection } from './native3dQaFixtures';

const NO_PINS: BuyerDamagePin[] = [];

/** Loaded only by index.js after all three isolated-build gates pass.
 * In particular, do not import App, navigation, BuyerDamageViewer's account
 * hooks, auth stores, API clients or a production seller screen here. */
export default function Native3dQaRoot() {
  const [selection, setSelection] = useState({ ...INITIAL_NATIVE_3D_QA_SELECTION, generation: 0 });
  const [fontsReady, fontError] = useFonts({
    Inter_400Regular: require('@expo-google-fonts/inter/400Regular/Inter_400Regular.ttf'),
    Inter_500Medium: require('@expo-google-fonts/inter/500Medium/Inter_500Medium.ttf'),
    Inter_600SemiBold: require('@expo-google-fonts/inter/600SemiBold/Inter_600SemiBold.ttf'),
    Inter_700Bold: require('@expo-google-fonts/inter/700Bold/Inter_700Bold.ttf'),
    Poppins_700Bold: require('@expo-google-fonts/poppins/700Bold/Poppins_700Bold.ttf'),
  });
  useEffect(() => { if (fontsReady || fontError) void SplashScreen.hideAsync().catch(() => {}); }, [fontsReady, fontError]);
  if (!fontsReady) return <View style={styles.loading}><Text>{fontError ? 'QA fixture fonts could not load.' : 'Loading local QA fixture…'}</Text></View>;
  return <GestureHandlerRootView style={styles.root}><SafeAreaProvider>
    <Native3dQaScreen key={selection.generation} selection={selection}
      onSelection={next => setSelection(previous => ({ ...next, generation: previous.generation + 1 }))} />
  </SafeAreaProvider></GestureHandlerRootView>;
}

/** Actual renderers and evidence helpers, with deliberately local host state. */
export function Native3dQaScreen({ selection, onSelection }: {
  selection: Native3dQaSelection; onSelection: (next: Native3dQaSelection) => void;
}) {
  const fixture = useMemo(() => createNative3dQaFixture(selection.modelId, selection.dense), [selection.modelId, selection.dense]);
  const presentation = useMemo(() => presentBuyerDamage({ source: 'listing', snapshot: fixture.snapshot }), [fixture]);
  const [entries, setEntries] = useState<DamageEntry[]>(fixture.entries);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [lastTap, setLastTap] = useState<NativeReferenceSurfaceTap | null>(null);
  const [tapCount, setTapCount] = useState(0);
  const [pending, setPending] = useState(false);
  const locked = useScrollLockStore(state => state.locked);
  const selectedNumber = presentation.records.find(row => row.id === selectedId)?.number ?? 0;
  const recordCount = selection.mode === 'seller' ? entries.length : presentation.records.length;
  const choosePin = (id: string) => {
    if (presentation.records.some(row => row.id === id)) setSelectedId(id);
  };
  const surfaceTap = (tap: NativeReferenceSurfaceTap) => {
    const panel = fixture.model.panels.find(item => item.id === tap.zoneId);
    if (tap.referenceSchemaVersion !== 2 || tap.referenceModelId !== fixture.model.id || panel?.view !== tap.view) return;
    setLastTap(tap); setTapCount(value => value + 1);
  };
  const addLocal = (entry: DamageEntry) => {
    if (!entries.some(item => item.id === entry.id) && entries.length >= 100) throw new Error('This local fixture already has 100 damage records.');
    setEntries(previous => {
      return previous.some(item => item.id === entry.id) ? previous.map(item => item.id === entry.id ? entry : item) : [...previous, entry];
    });
  };
  return <SafeAreaView style={styles.root}>
    <View style={styles.header}>
      <Text style={styles.title}>3D QA — local synthetic data</Text>
      <Text style={styles.caption}>No sign-in, API, upload, checkout or saved listing. Changes reset locally.</Text>
      <Text style={styles.caption} accessibilityLabel={`QA source ${process.env.EXPO_PUBLIC_QA_COMMIT_SHA ?? 'unknown'}`}>
        Source {(process.env.EXPO_PUBLIC_QA_COMMIT_SHA ?? 'unknown').slice(0, 12)} · uk.carmazium.qa
      </Text>
      <View style={styles.row}>
        <QaButton label="Previous" accessibilityLabel="QA previous model" onPress={() => onSelection({ ...selection, dense: false,
          modelId: nextNative3dQaModel(selection.modelId, -1) })} />
        <Text style={styles.model} accessibilityLabel={`QA model ${fixture.model.id}`}>{fixture.model.label}</Text>
        <QaButton label="Next" accessibilityLabel="QA next model" onPress={() => onSelection({ ...selection, dense: false,
          modelId: nextNative3dQaModel(selection.modelId, 1) })} />
      </View>
      <View style={styles.row}>
        <QaButton label="Buyer" accessibilityLabel="QA buyer mode" selected={selection.mode === 'buyer'}
          onPress={() => onSelection({ ...selection, mode: 'buyer' })} />
        <QaButton label="Surface taps" accessibilityLabel="QA surface tap mode" selected={selection.mode === 'surface'}
          onPress={() => onSelection({ ...selection, mode: 'surface' })} />
        <QaButton label="Seller editor" accessibilityLabel="QA seller editor mode" selected={selection.mode === 'seller'}
          onPress={() => onSelection({ ...selection, mode: 'seller' })} />
      </View>
      <View style={styles.row}>
        <QaButton label="100 transporter marks" accessibilityLabel="QA 100 coincident transporter records"
          onPress={() => onSelection({ modelId: 'hgv-transporter-v1', mode: 'buyer', dense: true })} />
        <QaButton label="Reset fixture" accessibilityLabel="QA reset fixture" onPress={() => onSelection(INITIAL_NATIVE_3D_QA_SELECTION)} />
      </View>
      <View style={styles.status} accessibilityLiveRegion="polite">
        <Text style={styles.caption} accessibilityLabel={`QA record count ${recordCount}`}>Records: {recordCount}</Text>
        <Text style={styles.caption} accessibilityLabel={`QA selected damage ${selectedNumber}`}>Selected: {selectedNumber}</Text>
        <Text style={styles.caption} accessibilityLabel={`QA surface taps ${tapCount}`}>Taps: {tapCount}</Text>
        <Text style={styles.caption} accessibilityLabel={`QA pending damage ${pending}`}>Pending: {String(pending)}</Text>
      </View>
    </View>
    <ScrollView style={styles.root} contentContainerStyle={styles.content} scrollEnabled={!locked}>
      {selection.mode === 'seller' ? <SellerDamageEditor records={entries} binding={fixture.binding}
        onAdd={addLocal} onRemove={id => setEntries(previous => previous.filter(entry => entry.id !== id))}
        onPendingChange={setPending} onPhoto={async () => { throw new Error('Photos cannot be uploaded by this offline QA fixture.'); }} />
        : <>
          <View testID="qa-viewer-frame" collapsable={false}>
            <ThreeDVehicleViewer {...fixture.binding} pins={selection.mode === 'surface' ? NO_PINS : presentation.pins}
              selectedDamageId={selectedId} onDamagePinPress={choosePin}
              onReferenceSurfaceTap={selection.mode === 'surface' ? surfaceTap : undefined} height={280} />
          </View>
          {lastTap && <Text style={styles.detail} accessibilityLabel={`QA last surface tap ${JSON.stringify(lastTap)}`}>
            Actual bridge tap: {lastTap.zoneId} · {lastTap.view} · schema {lastTap.referenceSchemaVersion} · {lastTap.referenceModelId}
          </Text>}
          <Text style={styles.detail}>Catalogue asset SHA-256: {fixture.model.sha256}</Text>
          {selection.mode === 'buyer' && <>
            <Text style={styles.subtitle}>Local buyer report — {presentation.records.length} synthetic entries</Text>
            {presentation.records.map(row => <TouchableOpacity key={row.key} style={styles.record}
              onPress={() => row.id && choosePin(row.id)} accessibilityRole="button"
              accessibilityLabel={`QA buyer record ${row.number}`} accessibilityState={{ selected: row.id !== null && row.id === selectedId }}>
              <Text style={styles.recordText}>{row.number}. {row.part} — {row.type}</Text>
              <Text style={styles.caption}>{row.description}</Text>
            </TouchableOpacity>)}
          </>}
        </>}
    </ScrollView>
  </SafeAreaView>;
}

function QaButton({ label, accessibilityLabel, selected = false, onPress }: {
  label: string; accessibilityLabel: string; selected?: boolean; onPress: () => void;
}) {
  return <TouchableOpacity style={[styles.button, selected && styles.selected]} onPress={onPress}
    accessibilityRole="button" accessibilityLabel={accessibilityLabel} accessibilityState={{ selected }}>
    <Text style={styles.buttonText}>{label}</Text>
  </TouchableOpacity>;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.bgBody },
  loading: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
  header: { paddingHorizontal: 10, paddingTop: 4, paddingBottom: 6, gap: 4, borderBottomWidth: 1, borderColor: Colors.borderMuted },
  title: { fontFamily: FontFamily.semiBold, fontSize: FontSize.sm, color: Colors.textPrimary },
  caption: { fontFamily: FontFamily.regular, fontSize: FontSize.xs, color: Colors.textSecondary },
  model: { flex: 1, textAlign: 'center', fontFamily: FontFamily.semiBold, fontSize: FontSize.sm, color: Colors.textPrimary },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  button: { flex: 1, minWidth: 44, minHeight: 44, paddingHorizontal: 8, paddingVertical: 6,
    justifyContent: 'center', alignItems: 'center', borderWidth: 1, borderColor: Colors.borderMuted, borderRadius: 8 },
  selected: { borderColor: Colors.accent, backgroundColor: Colors.bgCard },
  buttonText: { fontFamily: FontFamily.medium, fontSize: FontSize.xs, color: Colors.textPrimary, textAlign: 'center' },
  status: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 10, rowGap: 2 },
  content: { padding: 12, paddingBottom: 36, gap: 10 },
  detail: { fontFamily: FontFamily.regular, fontSize: FontSize.xs, color: Colors.textSecondary, marginTop: 8 },
  subtitle: { fontFamily: FontFamily.semiBold, fontSize: FontSize.sm, color: Colors.textPrimary, marginTop: 10 },
  record: { minHeight: 44, padding: 10, borderWidth: 1, borderColor: Colors.borderMuted, borderRadius: 8, gap: 4 },
  recordText: { fontFamily: FontFamily.medium, fontSize: FontSize.sm, color: Colors.textPrimary },
});
