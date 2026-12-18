import React, { useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, useWindowDimensions } from 'react-native';
import { Colors } from '../constants/colors';
import { FontFamily, Type } from '../constants/typography';
import { Radius } from '../constants/spacing';
import { Image } from 'expo-image';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { useSharedValue, useAnimatedStyle, runOnJS } from 'react-native-reanimated';
import { boundPhotoScale, boundPhotoPan, photoPinchOffset } from '../lib/photoZoom';

export function ZoomableVehiclePhoto({ uri, width, height, onSwipe }: {
  uri: string; width: number; height: number; onSwipe: (translation: number, velocity: number) => void;
}) {
  const { fontScale } = useWindowDimensions();
  const controlsWidth = Math.max(0, Math.min(width - 16, 104 + Math.max(80, Math.ceil(Type.h5 * fontScale * 4) + 20)));
  const scale = useSharedValue(1), x = useSharedValue(0), y = useSharedValue(0);
  const startScale = useSharedValue(1), startX = useSharedValue(0), startY = useSharedValue(0);
  const focalX = useSharedValue(0), focalY = useSharedValue(0);
  const panX = useSharedValue(0), panY = useSharedValue(0);
  const pinching = useSharedValue(false), multiTouch = useSharedValue(false), panZoomed = useSharedValue(false);
  const [displayScale, setDisplayScale] = useState(1);
  const pinch = Gesture.Pinch().withTestId('photo-pinch')
    .onStart(e => {
      pinching.value = true; multiTouch.value = true;
      startScale.value = scale.value; startX.value = x.value; startY.value = y.value;
      focalX.value = e.focalX; focalY.value = e.focalY;
    }).onUpdate(e => {
      const next = boundPhotoScale(startScale.value * e.scale);
      x.value = photoPinchOffset(startX.value, focalX.value, e.focalX, width, startScale.value, next);
      y.value = photoPinchOffset(startY.value, focalY.value, e.focalY, height, startScale.value, next);
      scale.value = next;
    }).onFinalize(() => { pinching.value = false; runOnJS(setDisplayScale)(scale.value); });
  const pan = Gesture.Pan().withTestId('photo-pan').minDistance(12).maxPointers(1)
    .onBegin(() => { multiTouch.value = false; })
    .onTouchesDown(e => { if (e.numberOfTouches > 1) multiTouch.value = true; })
    .onStart(() => { panX.value = x.value; panY.value = y.value; panZoomed.value = scale.value > 1.05; })
    .onUpdate(e => {
      if (pinching.value || !panZoomed.value) return;
      x.value = boundPhotoPan(panX.value + e.translationX, width, scale.value);
      y.value = boundPhotoPan(panY.value + e.translationY, height, scale.value);
    }).onEnd(e => {
      if (!pinching.value && !multiTouch.value && !panZoomed.value && scale.value <= 1.05 && Math.abs(e.translationX) > Math.abs(e.translationY) * 1.4)
        runOnJS(onSwipe)(e.translationX, e.velocityX);
    });
  const doubleTap = Gesture.Tap().withTestId('photo-double-tap').numberOfTaps(2).onEnd((e, success) => {
    if (!success) return;
    const next = scale.value > 1.05 ? 1 : 2;
    x.value = photoPinchOffset(x.value, e.x, e.x, width, scale.value, next);
    y.value = photoPinchOffset(y.value, e.y, e.y, height, scale.value, next);
    scale.value = next; runOnJS(setDisplayScale)(next);
  });
  const imageStyle = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }, { translateY: y.value }, { scale: scale.value }] }));
  const zoom = (requested: number) => {
    const next = boundPhotoScale(requested);
    x.value = boundPhotoPan(x.value * next / scale.value, width, next);
    y.value = boundPhotoPan(y.value * next / scale.value, height, next);
    scale.value = next; setDisplayScale(next);
  };
  return <View style={{ width, height }}>
    <GestureDetector gesture={Gesture.Simultaneous(pinch, pan, doubleTap)}>
      <View collapsable={false} style={{ width, height, overflow: 'hidden' }}>
        <Animated.View style={[StyleSheet.absoluteFill, imageStyle]}>
          <Image source={{ uri }} style={{ width, height }} contentFit="contain" cachePolicy="memory-disk" pointerEvents="none" />
        </Animated.View>
      </View>
    </GestureDetector>
    <View style={[styles.controls, { width: controlsWidth }]}>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel="Zoom out" disabled={displayScale <= 1} onPress={() => zoom(scale.value - 0.5)} style={[styles.button, styles.stepButton]}><Text numberOfLines={1} style={styles.text}>−</Text></TouchableOpacity>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel="Reset photo zoom" onPress={() => zoom(1)} style={[styles.button, styles.resetButton]}><Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5} style={styles.text}>{Math.round(displayScale * 100)}%</Text></TouchableOpacity>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel="Zoom in" disabled={displayScale >= 4} onPress={() => zoom(scale.value + 0.5)} style={[styles.button, styles.stepButton]}><Text numberOfLines={1} style={styles.text}>+</Text></TouchableOpacity>
    </View>
  </View>;
}
const styles = StyleSheet.create({
  controls: { position: 'absolute', bottom: 8, alignSelf: 'center', flexDirection: 'row', borderRadius: Radius.pill, backgroundColor: '#222D' },
  button: { minHeight: 48, paddingHorizontal: 10, paddingVertical: 8, justifyContent: 'center' },
  stepButton: { width: 52, flexShrink: 0 },
  resetButton: { flex: 1, minWidth: 0 },
  text: { alignSelf: 'stretch', textAlign: 'center', color: Colors.onAccent, fontFamily: FontFamily.semiBold, fontSize: Type.h5 },
});
