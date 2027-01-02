import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, AppState, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { Asset } from 'expo-asset';
import * as FileSystem from 'expo-file-system/legacy';
import { Ionicons } from '@/components/BrandIcon';
import { Colors, palettes } from '../../constants/colors';
import { FontFamily, FontSize } from '../../constants/typography';
import { useScrollLockStore } from '../../lib/scrollLock';
import type { DamageModelDefinition } from '../../lib/damageModelRegistry';
import { NATIVE_DAMAGE_MODEL_ASSETS } from '../../lib/nativeDamageModelAssets';
import { composeNativeReferenceHtml, createNativeReferenceAssetCache, createNativeReferenceConfig,
  createNativeReferenceSession, nativeReferenceChunks, nativeReferenceCommand, nativeReferencePins,
  nativeReferenceWirePins, parseNativeReferenceMessage,
  type NativeReferenceCommand, type NativeReferenceConfig, type NativeReferencePosition } from '../../lib/nativeDamageViewerBridge';
import type { ThreeDVehicleViewerProps } from './ThreeDVehicleViewer';

const HTML_MODULE = require('../../assets/3d/viewer-v2.html');
const THREE_BUNDLE_MODULE = require('../../assets/3d/three-bundle.txt');
let shellPromise: Promise<{ template: string; bundle: string }> | null = null;
function loadShell() {
  if (!shellPromise) {
    shellPromise = (async () => {
      const html = Asset.fromModule(HTML_MODULE), three = Asset.fromModule(THREE_BUNDLE_MODULE);
      await Promise.all([html.downloadAsync(), three.downloadAsync()]);
      if (!html.localUri || !three.localUri) throw new Error('The local viewer is unavailable.');
      const [template, bundle] = await Promise.all([FileSystem.readAsStringAsync(html.localUri), FileSystem.readAsStringAsync(three.localUri)]);
      return { template, bundle };
    })();
    void shellPromise.catch(() => { shellPromise = null; });
  }
  return shellPromise;
}

const modelCache = createNativeReferenceAssetCache<string>(2);
function loadModel(model: DamageModelDefinition) {
  return modelCache.get(model.id, async () => {
    const assetModule = NATIVE_DAMAGE_MODEL_ASSETS[model.id];
    if (assetModule === undefined) throw new Error('The saved reference is not bundled in this app.');
    const asset = Asset.fromModule(assetModule);
    await asset.downloadAsync();
    if (!asset.localUri) throw new Error('The local reference is unavailable.');
    return FileSystem.readAsStringAsync(asset.localUri, { encoding: FileSystem.EncodingType.Base64 });
  });
}

const VIEWS = [
  ['overview', 'Fit'], ['front', 'Front'], ['left', 'Left'], ['right', 'Right'], ['rear', 'Rear'], ['top', 'Top'],
] as const;

export function ReferenceViewerUnavailable({ manualOnly = false, height = 280 }: { manualOnly?: boolean; height?: number }) {
  return <View style={[styles.unavailable, { minHeight: height }]} accessibilityRole="summary">
    <Ionicons name="information-circle-outline" size={24} color={Colors.textSecondary} />
    <Text style={styles.unavailableTitle}>{manualOnly ? 'Manual damage report' : '3D reference unavailable'}</Text>
    <Text style={styles.unavailableText}>{manualOnly
      ? 'There is no matching 3D reference for this vehicle. Damage is recorded as named areas in the report.'
      : 'This saved vehicle reference or damage format is not supported here. Saved details and photos remain in the report.'}</Text>
  </View>;
}

type Props = ThreeDVehicleViewerProps & { model: DamageModelDefinition };
export function ReferenceVehicleViewer({ model, ...props }: Props) {
  const [instance] = useState(createNativeReferenceSession);
  const [attempt, setAttempt] = useState(0);
  const config = useMemo(() => createNativeReferenceConfig(model, `${instance}:${attempt}`), [model, instance, attempt]);
  const retry = useCallback(() => setAttempt(value => value + 1), []);
  return <ReferenceViewerInstance key={config.sessionId} {...props} model={model} config={config} retry={retry} />;
}

function ReferenceViewerInstance({ model, config, retry, pins, selectedDamageId, onDamagePinPress,
  onReferenceSurfaceTap, height = 280 }: Props & { config: NativeReferenceConfig; retry: () => void }) {
  const webView = useRef<WebView>(null);
  const alive = useRef(false);
  const generation = useRef(0);
  const phase = useRef<'waiting' | 'transferring' | 'ready' | 'failed'>('waiting');
  const transferFinished = useRef(false);
  const setScrollLocked = useScrollLockStore(state => state.setLocked);
  const unlock = useCallback(() => setScrollLocked(false), [setScrollLocked]);
  const [html, setHtml] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const [ready, setReady] = useState(false);
  const safePins = useMemo(() => nativeReferencePins(pins, model.id), [pins, model.id]);
  const wirePins = useMemo(() => nativeReferenceWirePins(safePins, model.id), [safePins, model.id]);
  const editable = Boolean(onReferenceSurfaceTap);
  const wireKey = JSON.stringify([wirePins, editable]);
  const currentState = useRef({ pins: wirePins, editable, revision: 0, wireKey });
  const live = useRef({ pins: safePins, onReferenceSurfaceTap });
  const [projection, setProjection] = useState<{ wireKey: string; values: Record<string, NativeReferencePosition> } | null>(null);
  const positions = projection?.wireKey === wireKey ? projection.values : {};

  const send = useCallback((command: NativeReferenceCommand, ...values: unknown[]) => {
    if (alive.current) webView.current?.injectJavaScript(nativeReferenceCommand(config, command, ...values));
  }, [config]);

  useLayoutEffect(() => {
    alive.current = true;
    phase.current = 'waiting';
    transferFinished.current = false;
    return () => {
      alive.current = false;
      generation.current += 1;
      phase.current = 'failed';
      webView.current?.injectJavaScript(nativeReferenceCommand(config, 'dispose'));
      unlock();
    };
  }, [config, unlock]);
  useLayoutEffect(() => {
    live.current = { pins: safePins, onReferenceSurfaceTap };
    if (currentState.current.wireKey !== wireKey) {
      currentState.current = { pins: wirePins, editable, revision: currentState.current.revision + 1, wireKey };
    }
  }, [safePins, onReferenceSurfaceTap, wireKey, wirePins, editable]);

  const fail = useCallback(() => {
    if (!alive.current || phase.current === 'failed') return;
    phase.current = 'failed';
    generation.current += 1;
    setReady(false); setError(true); setProjection(null); unlock();
  }, [unlock]);

  useEffect(() => {
    let cancelled = false;
    loadShell().then(({ template, bundle }) => {
      if (!cancelled && alive.current) setHtml(composeNativeReferenceHtml(template, bundle, config));
    }).catch(() => { if (!cancelled) fail(); });
    return () => { cancelled = true; };
  }, [config, fail]);
  useEffect(() => {
    if (ready || error) return;
    const timer = setTimeout(fail, 45000);
    return () => clearTimeout(timer);
  }, [ready, error, fail]);
  useEffect(() => {
    if (html) send('setState', currentState.current);
  }, [html, wireKey, send]);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      send('setActive', state === 'active');
      if (state !== 'active') unlock();
    });
    return () => subscription.remove();
  }, [send, unlock]);

  const sendModel = useCallback(async () => {
    if (!alive.current || phase.current !== 'waiting') return;
    phase.current = 'transferring';
    const request = generation.current;
    try {
      const base64 = await loadModel(model);
      if (!alive.current || generation.current !== request || phase.current !== 'transferring') return;
      const chunks = nativeReferenceChunks(base64, model.byteSize);
      send('beginModel', chunks.length);
      for (let index = 0; index < chunks.length; index++) send('appendModelChunk', index, chunks[index]);
      send('setState', currentState.current);
      transferFinished.current = true;
      send('finishModel');
    } catch { if (generation.current === request) fail(); }
  }, [model, send, fail]);

  const onMessage = useCallback((event: { nativeEvent: { data: string } }) => {
    if (!alive.current || phase.current === 'failed') return;
    const state = currentState.current;
    const message = parseNativeReferenceMessage(event.nativeEvent.data, config, live.current.pins, state.revision);
    if (!message) return;
    if (message.type === 'viewerReady') { void sendModel(); return; }
    if (message.type === 'viewerError') { fail(); return; }
    if (message.type === 'modelReady') {
      if (phase.current !== 'transferring' || !transferFinished.current) return;
      phase.current = 'ready'; setReady(true); setError(false);
      send('setState', currentState.current);
      send('setActive', AppState.currentState == null || AppState.currentState === 'active');
      return;
    }
    if (phase.current !== 'ready') return;
    if (message.type === 'surfaceTap') {
      live.current.onReferenceSurfaceTap?.(message.tap);
    } else if (message.type === 'zonePositions') {
      const values: Record<string, NativeReferencePosition> = {};
      for (const position of message.positions) values[position.id] = position;
      setProjection({ wireKey: state.wireKey, values });
    }
  }, [config, sendModel, send, fail]);

  const reportReady = useCallback(() => {
    if (alive.current) webView.current?.injectJavaScript('if(window.reportReferenceViewerReady)window.reportReferenceViewerReady();true;');
  }, []);

  return <View>
    <View style={styles.disclosure}>
      <Ionicons name="information-circle-outline" size={18} color={Colors.textSecondary} />
      <Text style={styles.disclosureText}>Illustrative {model.label.toLowerCase()} reference. Actual vehicle panels may differ.</Text>
    </View>
    <View style={[styles.viewport, { height }]}
      onTouchStart={() => { if (phase.current === 'ready') setScrollLocked(true); }}
      onTouchEnd={unlock} onTouchCancel={unlock}>
      {html && <WebView ref={webView} source={{ html }} onLoad={reportReady} onMessage={onMessage}
        onError={fail} onContentProcessDidTerminate={fail} onRenderProcessGone={fail}
        scrollEnabled={false} javaScriptEnabled originWhitelist={['*']}
        onShouldStartLoadWithRequest={request => request.url === 'about:blank' || request.url.startsWith('about:blank#')}
        accessible={false} style={StyleSheet.absoluteFillObject} androidLayerType="hardware" />}
      {!ready && !error && <View style={styles.loading} pointerEvents="none">
        <ActivityIndicator color={palettes.light.textSecondary} /><Text style={styles.loadingText}>Loading vehicle reference…</Text>
      </View>}
      {error && <View style={styles.loading} accessibilityRole="summary">
        <Text style={styles.loadingText}>The 3D preview could not load. Saved damage remains in the report.</Text>
        <TouchableOpacity style={styles.retry} onPress={retry} accessibilityRole="button" accessibilityLabel="Retry loading the 3D vehicle reference">
          <Ionicons name="refresh" size={18} color={Colors.onAccent} /><Text style={styles.retryText}>Retry 3D preview</Text>
        </TouchableOpacity>
      </View>}
      {ready && !error && <View pointerEvents="box-none" style={StyleSheet.absoluteFillObject}>
        {safePins.map((pin, index) => {
          const position = positions[pin.id];
          if (!position?.visible) return null;
          const overlap = safePins.slice(0, index).filter(other => Math.abs(other.point.fx - pin.point.fx) < 0.015
            && Math.abs(other.point.fy - pin.point.fy) < 0.015 && Math.abs(other.point.fz - pin.point.fz) < 0.015).length;
          return <TouchableOpacity key={pin.id} onPress={() => onDamagePinPress?.(pin.id)} disabled={!onDamagePinPress}
            style={[styles.pin, pin.approximate && styles.approximate, selectedDamageId === pin.id && styles.selected,
              { left: `${position.x}%`, top: `${position.y}%`, marginLeft: -22 + overlap * 46 }]}
            accessibilityRole="button" accessibilityState={{ selected: selectedDamageId === pin.id, disabled: !onDamagePinPress }}
            accessibilityLabel={`Damage ${pin.number}. ${pin.type || 'Other'}. ${pin.approximate ? 'Approximate reported panel.' : 'Saved surface point.'} ${pin.hasPhoto ? 'Photo attached.' : 'No photo attached.'}`}>
            <Text style={styles.pinText}>{pin.number}</Text>
            {pin.hasPhoto && <View style={styles.photoBadge}><Ionicons name="camera" size={11} color={Colors.onAccent} /></View>}
          </TouchableOpacity>;
        })}
      </View>}
    </View>
    <View style={styles.controls}>
      {VIEWS.map(([view, label]) => <TouchableOpacity key={view} style={styles.control} disabled={!ready || error}
        onPress={() => send('setView', view)} accessibilityRole="button" accessibilityState={{ disabled: !ready || error }}
        accessibilityLabel={view === 'overview' ? 'Fit the whole vehicle in view' : `Show the ${label.toLowerCase()} of the vehicle`}>
        <Text style={styles.controlText}>{label}</Text>
      </TouchableOpacity>)}
      <TouchableOpacity style={styles.control} disabled={!ready || error} onPress={() => send('zoom', 0.8)}
        accessibilityRole="button" accessibilityLabel="Zoom in" accessibilityState={{ disabled: !ready || error }}>
        <Ionicons name="add" size={20} color={Colors.textPrimary} />
      </TouchableOpacity>
      <TouchableOpacity style={styles.control} disabled={!ready || error} onPress={() => send('zoom', 1.25)}
        accessibilityRole="button" accessibilityLabel="Zoom out" accessibilityState={{ disabled: !ready || error }}>
        <Ionicons name="remove" size={20} color={Colors.textPrimary} />
      </TouchableOpacity>
    </View>
    <Text style={styles.instructions}>{editable
      ? 'Drag to rotate. Tap a visible surface to mark damage, or choose a named area from the damage form.'
      : 'Drag to rotate. Use the numbered marks or saved damage list to inspect each entry.'}</Text>
    {safePins.some(pin => pin.approximate) && <Text style={styles.instructions}>Dashed marks indicate approximate reported panels, not exact damage locations.</Text>}
  </View>;
}

const styles = StyleSheet.create({
  disclosure: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, borderRadius: 8, marginBottom: 6, backgroundColor: Colors.bgCard },
  disclosureText: { flex: 1, color: Colors.textSecondary, fontFamily: FontFamily.regular, fontSize: FontSize.xs, lineHeight: 17 },
  viewport: { width: '100%', position: 'relative', overflow: 'hidden', borderRadius: 12, backgroundColor: palettes.light.bgBody },
  loading: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', gap: 14, padding: 22, backgroundColor: palettes.light.bgBody },
  loadingText: { color: palettes.light.textSecondary, fontFamily: FontFamily.medium, fontSize: FontSize.sm, textAlign: 'center', lineHeight: 20 },
  retry: { minHeight: 44, minWidth: 44, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 8, backgroundColor: Colors.accent, flexDirection: 'row', alignItems: 'center', gap: 8 },
  retryText: { color: Colors.onAccent, fontFamily: FontFamily.semiBold, fontSize: FontSize.sm },
  controls: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 },
  control: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 11, paddingVertical: 9, borderRadius: 8, borderWidth: 1, borderColor: Colors.borderMuted, backgroundColor: Colors.bgCard },
  controlText: { color: Colors.textPrimary, fontFamily: FontFamily.medium, fontSize: FontSize.xs },
  pin: { position: 'absolute', width: 44, height: 44, marginTop: -22, borderRadius: 22, borderWidth: 2, borderColor: Colors.onAccent, backgroundColor: palettes.light.warning, alignItems: 'center', justifyContent: 'center' },
  approximate: { borderStyle: 'dashed' }, selected: { backgroundColor: palettes.light.accentDark, borderColor: palettes.light.textPrimary, borderWidth: 3 },
  pinText: { color: Colors.onAccent, fontFamily: FontFamily.bold, fontSize: FontSize.sm },
  photoBadge: { position: 'absolute', right: -2, top: -2, width: 17, height: 17, borderRadius: 8, backgroundColor: palettes.light.textPrimary, alignItems: 'center', justifyContent: 'center' },
  instructions: { color: Colors.textSecondary, fontFamily: FontFamily.regular, fontSize: FontSize.xs, lineHeight: 18, marginTop: 7 },
  unavailable: { alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24, backgroundColor: Colors.bgCard, borderRadius: 12 },
  unavailableTitle: { color: Colors.textPrimary, fontFamily: FontFamily.semiBold, fontSize: FontSize.sm, textAlign: 'center' },
  unavailableText: { color: Colors.textSecondary, fontFamily: FontFamily.regular, fontSize: FontSize.xs, textAlign: 'center', lineHeight: 19 },
});
