import React, { useEffect, useState } from 'react';
import { Modal, View, Text, TouchableOpacity, StyleSheet, useWindowDimensions } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { clampPhotoIndex, fullscreenPhotoCounter, getNextFullscreenPhotoIndex } from '../lib/fullscreenGalleryNavigation';
import { parseVehicleImagePresentation } from '../lib/vehicleImagePresentation';
import { ZoomableVehiclePhoto } from './ZoomableVehiclePhoto.android';

// Platform-specific module: the submitted Apple viewer remains unchanged.
export function ImageLightbox({ visible, images, initialIndex = 0, onClose, onIndexChange }: {
  visible: boolean; images: string[]; initialIndex?: number; onClose: () => void; onIndexChange?: (index: number) => void;
}) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [index, setIndex] = useState(() => clampPhotoIndex(initialIndex, images.length));
  const selected = clampPhotoIndex(index, images.length);
  useEffect(() => { if (visible) setIndex(clampPhotoIndex(initialIndex, images.length)); }, [visible, initialIndex, images.length]);
  const moveTo = (next: number) => {
    const clamped = clampPhotoIndex(next, images.length);
    setIndex(clamped); onIndexChange?.(clamped);
  };
  if (!images.length) return null;
  const photoHeight = Math.max(1, height - insets.top - insets.bottom - 116);
  const uri = parseVehicleImagePresentation(images[selected]).src;
  return <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}
    statusBarTranslucent navigationBarTranslucent presentationStyle="overFullScreen" supportedOrientations={['portrait', 'landscape']}>
    <GestureHandlerRootView style={styles.root}>
      <View style={{ paddingTop: insets.top, paddingBottom: insets.bottom }}>
        <View style={styles.header}>
          <Text accessibilityLabel={`Photo ${selected + 1} of ${images.length}`} style={styles.text}>{fullscreenPhotoCounter(selected, images.length)}</Text>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Close photo" onPress={onClose} style={styles.button}><Text style={styles.text}>Close</Text></TouchableOpacity>
        </View>
        {visible && <ZoomableVehiclePhoto key={`${selected}:${uri}:${width}:${photoHeight}`} uri={uri} width={width} height={photoHeight}
          onSwipe={(translationX, velocityX) => moveTo(getNextFullscreenPhotoIndex({ currentIndex: selected, photoCount: images.length, translationX, velocityX, zoomScale: 1, viewportWidth: width }))} />}
        <View style={styles.footer}>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Previous vehicle photo" disabled={selected === 0} onPress={() => moveTo(selected - 1)} style={[styles.button, selected === 0 && styles.disabled]}><Text style={styles.text}>‹</Text></TouchableOpacity>
          <Text style={styles.hint}>Pinch or double-tap to zoom</Text>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Next vehicle photo" disabled={selected === images.length - 1} onPress={() => moveTo(selected + 1)} style={[styles.button, selected === images.length - 1 && styles.disabled]}><Text style={styles.text}>›</Text></TouchableOpacity>
        </View>
      </View>
    </GestureHandlerRootView>
  </Modal>;
}
const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000', justifyContent: 'center' },
  header: { height: 56, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16 },
  footer: { height: 60, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 8 },
  button: { minWidth: 48, minHeight: 48, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 8 },
  text: { color: '#fff', fontSize: 20 }, hint: { color: '#ddd', fontSize: 12 }, disabled: { opacity: 0.3 },
});
