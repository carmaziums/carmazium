import React, { useEffect, useState } from 'react';
import { Modal, Platform, View, Text, TouchableOpacity, StyleSheet, useWindowDimensions } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Colors } from '../constants/colors';
import { FontFamily, Type } from '../constants/typography';
import { clampPhotoIndex, fullscreenPhotoCounter, getNextFullscreenPhotoIndex } from '../lib/fullscreenGalleryNavigation';
import { parseVehicleImagePresentation } from '../lib/vehicleImagePresentation';
import { ZoomableVehiclePhoto } from './ZoomableVehiclePhoto';

// Shared native viewer keeps photo navigation, zoom and evidence access consistent.
export function ImageLightbox({ visible, images, initialIndex = 0, onClose, onIndexChange }: {
  visible: boolean; images: string[]; initialIndex?: number; onClose: () => void; onIndexChange?: (index: number) => void;
}) {
  const { fontScale } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [index, setIndex] = useState(() => clampPhotoIndex(initialIndex, images.length));
  const [photoSize, setPhotoSize] = useState({ width: 0, height: 0 });
  const selected = clampPhotoIndex(index, images.length);
  useEffect(() => { if (visible) setIndex(clampPhotoIndex(initialIndex, images.length)); }, [visible, initialIndex, images.length]);
  const moveTo = (next: number) => {
    const clamped = clampPhotoIndex(next, images.length);
    setIndex(clamped); onIndexChange?.(clamped);
  };
  if (!images.length) return null;
  const uri = parseVehicleImagePresentation(images[selected]).src;
  // Reserve room for the complete label with larger system text.
  const closeWidth = Math.max(72, Math.ceil(Type.h4 * fontScale * 3) + 16);
  return <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}
    statusBarTranslucent navigationBarTranslucent presentationStyle="overFullScreen" supportedOrientations={Platform.OS === 'ios' ? ['portrait'] : ['portrait', 'landscape']}>
    <GestureHandlerRootView style={styles.root}>
      <View style={[styles.content, { paddingTop: insets.top, paddingBottom: insets.bottom, paddingLeft: insets.left, paddingRight: insets.right }]}>
        <View style={styles.header}>
          <Text accessibilityLabel={`Photo ${selected + 1} of ${images.length}`} numberOfLines={1}
            adjustsFontSizeToFit minimumFontScale={0.5} style={[styles.text, styles.counter]}>{fullscreenPhotoCounter(selected, images.length)}</Text>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Close photo" onPress={onClose} style={[styles.button, { width: closeWidth }]}>
            <Text numberOfLines={1} style={[styles.text, styles.controlText]}>Close</Text>
          </TouchableOpacity>
        </View>
        <View testID="fullscreen-photo-area" style={styles.photoArea} onLayout={({ nativeEvent: { layout } }) => {
          const next = { width: Math.max(0, layout.width), height: Math.max(0, layout.height) };
          setPhotoSize(previous => previous.width === next.width && previous.height === next.height ? previous : next);
        }}>
          {visible && photoSize.width > 0 && photoSize.height > 0 && <ZoomableVehiclePhoto
            key={`${selected}:${uri}:${photoSize.width}:${photoSize.height}`} uri={uri} width={photoSize.width} height={photoSize.height}
            onSwipe={(translationX, velocityX) => moveTo(getNextFullscreenPhotoIndex({ currentIndex: selected, photoCount: images.length, translationX, velocityX, zoomScale: 1, viewportWidth: photoSize.width }))} />}
        </View>
        <View style={styles.footer}>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Previous vehicle photo" disabled={selected === 0} onPress={() => moveTo(selected - 1)} style={[styles.button, styles.arrowButton, selected === 0 && styles.disabled]}><Text numberOfLines={1} style={[styles.text, styles.controlText]}>‹</Text></TouchableOpacity>
          <Text style={styles.hint}>Pinch or double-tap to zoom</Text>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Next vehicle photo" disabled={selected === images.length - 1} onPress={() => moveTo(selected + 1)} style={[styles.button, styles.arrowButton, selected === images.length - 1 && styles.disabled]}><Text numberOfLines={1} style={[styles.text, styles.controlText]}>›</Text></TouchableOpacity>
        </View>
      </View>
    </GestureHandlerRootView>
  </Modal>;
}
const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.black },
  content: { flex: 1 },
  header: { minHeight: 56, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 4, gap: 8 },
  counter: { flex: 1, minWidth: 0 },
  // Let text choose the chrome height; measure the remaining space for zoom/pan.
  photoArea: { flex: 1, minHeight: 0 },
  footer: { minHeight: 60, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingVertical: 4, gap: 8 },
  button: { minHeight: 48, flexShrink: 0, justifyContent: 'center', paddingHorizontal: 8, paddingVertical: 8 },
  arrowButton: { width: 48 },
  text: { color: Colors.onAccent, fontFamily: FontFamily.semiBold, fontSize: Type.h4 },
  controlText: { alignSelf: 'stretch', textAlign: 'center' },
  hint: { flex: 1, minWidth: 0, color: Colors.onAccentMuted, fontFamily: FontFamily.regular, fontSize: Type.caption, textAlign: 'center' },
  disabled: { opacity: 0.3 },
});
