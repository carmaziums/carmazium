import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
function load(source, modules = {}) {
  const exports = {};
  const code = ts.transpileModule(source, { compilerOptions: {
    jsx: ts.JsxEmit.React, module: ts.ModuleKind.CommonJS, esModuleInterop: true,
    target: ts.ScriptTarget.ES2022,
  } }).outputText;
  runInNewContext(code, { exports, require: name => {
    assert.ok(name in modules, `Unexpected module: ${name}`);
    return modules[name];
  } });
  return exports;
}

// Exercise the screen's actual gallery hooks, gestures and JSX, without mounting
// its unrelated payment, chat and network-backed vehicle-detail sections.
const source = read('../src/screens/vehicle/VehicleDetailScreen.tsx');
const ast = ts.createSourceFile('VehicleDetailScreen.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const declarations = ast.statements.filter(ts.isVariableStatement).flatMap(statement =>
  statement.declarationList.declarations.map(declaration => ({ statement, declaration })));
const screen = declarations.find(({ declaration }) => declaration.name.getText(ast) === 'VehicleDetailScreen').declaration.initializer;
const wanted = new Set([
  '{ width: viewportWidth }', 'responsiveStyles', '[activeImage, setActiveImage]', 'images',
  'translateX', 'savedTranslateX', 'galleryViewportWidth', 'galleryImageIndex', 'selectGalleryImage',
  'totalImages', '[fullscreenVisible, setFullscreenVisible]',
  '[fullscreenIndex, setFullscreenIndex]', 'pinchScale', 'pinchFocalX', 'pinchFocalY',
  'panX', 'panY', 'savedPanX', 'savedPanY', 'handleThumbnailPress',
  'galleryPanGesture', 'galleryAnimatedStyle', 'pinchGesture', 'fullscreenTouchStart',
  'lastFullscreenSwipeAt', 'advanceFullscreenFromSwipe', 'beginFullscreenTouch',
  'finishFullscreenTouch', 'moveFullscreenBy', 'fullscreenPanGesture',
  'combinedFullscreenGesture', 'fullscreenAnimatedStyle', 'openFullscreen', 'renderThumbnails',
]);
const body = [];
for (const statement of screen.body.statements) {
  if (ts.isVariableStatement(statement) && statement.declarationList.declarations.some(declaration => {
    const name = declaration.name.getText(ast);
    if (!wanted.has(name)) return false;
    wanted.delete(name);
    return true;
  })) body.push(statement.getText(ast));
  if (ts.isExpressionStatement(statement) && ts.isCallExpression(statement.expression)) {
    const text = statement.getText(ast);
    if (text.includes('galleryViewportWidth.value = width') || text.includes('if (!fullscreenVisible) return')) body.push(text);
  }
}
assert.deepEqual([...wanted], [], 'All production gallery bindings must be exercised');
let galleryJsx;
let fullscreenJsx;
function visit(node) {
  if (ts.isJsxElement(node) && node.openingElement.attributes.getText(ast).includes('styles.galleryContainer')) galleryJsx = node.getText(ast);
  if (ts.isJsxExpression(node) && node.expression?.getText(ast).startsWith("Platform.OS === 'android' ? <ImageLightbox")) fullscreenJsx = node.getText(ast);
  ts.forEachChild(node, visit);
}
visit(screen);
assert.ok(galleryJsx && fullscreenJsx, 'Use the production inline and fullscreen elements');
const styleSource = declarations.find(({ declaration }) => declaration.name.getText(ast) === 'styles').statement.getText(ast);
const galleryHeightSource = declarations.find(({ declaration }) => declaration.name.getText(ast) === 'GALLERY_HEIGHT').statement.getText(ast);

let viewport = { width: 390, height: 844, fontScale: 1 };
const platform = { OS: 'android' };
let deferJsCallbacks = false;
let deferUiCallbacks = false;
const jsCallbacks = [];
const uiCallbacks = [];
const spring = Symbol('spring');
const sharedValue = initial => {
  const ref = React.useRef(null);
  if (!ref.current) {
    let current = initial;
    const writes = [];
    ref.current = {
      writes,
      get value() { return current; },
      set value(next) {
        const animated = typeof next === 'object' && next !== null && spring in next;
        current = animated ? next[spring] : next;
        writes.push(animated ? 'spring' : 'direct');
      },
    };
  }
  return ref.current;
};
function gesture() {
  const result = { handlers: {} };
  for (const name of ['onUpdate', 'onEnd', 'onFinalize', 'minDistance', 'maxPointers']) {
    result[name] = value => { result.handlers[name] = value; return result; };
  }
  return result;
}
const rn = {
  View: 'View', Text: 'Text', TouchableOpacity: 'TouchableOpacity', Modal: 'Modal',
  Platform: platform, useWindowDimensions: () => viewport,
  StyleSheet: { create: value => value, absoluteFillObject: {} },
};
const { Harness, styles } = load(`
  import React, { useState, useRef, useEffect, useLayoutEffect, useCallback } from 'react';
  import { View, Text, TouchableOpacity, Modal, Platform, StyleSheet, useWindowDimensions } from 'react-native';
  import Animated, { useSharedValue, useAnimatedStyle, withSpring, runOnJS, clamp } from 'react-native-reanimated';
  import { scheduleOnUI } from 'react-native-worklets';
  import { Gesture, GestureDetector } from 'react-native-gesture-handler';
  import { clampPhotoIndex, getNextFullscreenPhotoIndex, fullscreenPhotoCounter, fullscreenPhotoAccessibilityLabel } from 'gallery-navigation';
  import { Image, ImageLightbox, IconButton, Ionicons, GalleryState } from 'components';
  const Colors = {}, FontFamily = {}, FontSize = {}, Radius = {}, Elevation = {}, TextPresets = {}, Layout = {};
  ${galleryHeightSource}
  ${styleSource}
  export { styles };
  export function Harness({ photos }) {
    const listing = { id: 'vehicle-test', images: photos };
    const insets = { top: 0, bottom: 0 }, saved = false, handleToggleSaved = () => {};
    ${body.join('\n')}
    return <>
      <GalleryState activeImage={activeImage} fullscreenIndex={fullscreenIndex}
        translateX={translateX} savedTranslateX={savedTranslateX} responsiveStyles={responsiveStyles}
        galleryViewportWidth={galleryViewportWidth} galleryImageIndex={galleryImageIndex} />
      ${galleryJsx}
      ${fullscreenJsx}
    </>;
  }
`, {
  react: React, 'react-native': rn,
  'react-native-reanimated': {
    __esModule: true, default: { View: 'AnimatedView' }, useSharedValue: sharedValue,
    useAnimatedStyle: callback => callback(), withSpring: value => ({ [spring]: value }),
    runOnJS: callback => (...args) => {
      if (deferJsCallbacks) jsCallbacks.push(() => callback(...args));
      else callback(...args);
    },
    clamp: (value, min, max) => Math.min(max, Math.max(min, value)),
  },
  'react-native-worklets': {
    scheduleOnUI: (callback, ...args) => {
      if (deferUiCallbacks) uiCallbacks.push(() => callback(...args));
      else callback(...args);
    },
  },
  'react-native-gesture-handler': {
    Gesture: { Pan: gesture, Pinch: gesture, Simultaneous: (...gestures) => ({ gestures }) },
    GestureDetector: 'GestureDetector',
  },
  'gallery-navigation': load(read('../src/lib/fullscreenGalleryNavigation.ts')),
  components: { Image: 'Image', ImageLightbox: 'Lightbox', IconButton: 'IconButton', Ionicons: 'Icon', GalleryState: 'GalleryState' },
});

const photos = Array.from({ length: 4 }, (_, index) => `https://example.test/${index}.jpg`);
const mounted = new Set();
async function render() {
  let tree;
  await act(async () => { tree = create(React.createElement(Harness, { photos })); });
  mounted.add(tree);
  return tree;
}
afterEach(async () => {
  for (const tree of mounted) await act(async () => tree.unmount());
  mounted.clear();
  viewport = { width: 390, height: 844, fontScale: 1 };
  platform.OS = 'android';
  deferJsCallbacks = false;
  deferUiCallbacks = false;
  jsCallbacks.length = 0;
  uiCallbacks.length = 0;
});
const state = tree => tree.root.findByType('GalleryState').props;
const hasStyle = (value, style) => Array.isArray(value) ? value.includes(style) : value === style;
const flatten = value => Object.assign({}, ...(Array.isArray(value) ? value.flat(Infinity) : [value]).filter(Boolean));
const gallery = tree => tree.root.findAllByType('View').find(node => hasStyle(node.props.style, styles.galleryContainer));
const inlineGesture = tree => gallery(tree).findByType('GestureDetector').props.gesture.handlers;
async function thumbnail(tree, index) {
  const buttons = gallery(tree).findAllByType('TouchableOpacity').filter(node => hasStyle(node.props.style, styles.thumbnailWrapper));
  await act(async () => buttons[index].props.onPress());
}
async function resize(tree, width) {
  viewport = { ...viewport, width };
  await act(async () => tree.update(React.createElement(Harness, { photos })));
}
async function flushCallbacks(queue) {
  await act(async () => {
    while (queue.length) queue.shift()();
  });
}

test('resizing preserves the selected photo and aligns page widths, current offset and next-drag origin', async () => {
  const tree = await render();
  await thumbnail(tree, 2);
  assert.equal(state(tree).activeImage, 2);
  assert.equal(state(tree).translateX.value, -780);
  assert.equal(state(tree).translateX.writes.at(-1), 'spring', 'normal selection must keep its animation');

  await resize(tree, 844);
  assert.equal(state(tree).activeImage, 2);
  assert.equal(flatten(gallery(tree).props.style).width, 844);
  const imageNodes = gallery(tree).findAllByType('Image').filter(node => hasStyle(node.props.style, styles.galleryImage));
  assert.equal(imageNodes.length, 4);
  for (const image of imageNodes) assert.equal(flatten(image.props.style).width, 844);
  assert.equal(state(tree).translateX.value, -1688);
  assert.equal(state(tree).savedTranslateX.value, -1688);
  assert.equal(state(tree).translateX.writes.at(-1), 'direct', 'resize must discard the old-width animation');
  assert.equal(state(tree).responsiveStyles.historyBox.width, (844 - 60) / 3);

  await resize(tree, 600);
  assert.equal(state(tree).translateX.value, -1200);
  assert.equal(state(tree).savedTranslateX.value, -1200);
});

test('resizing during a drag resets its origin and subsequent swipes use the new viewport threshold', async () => {
  const tree = await render();
  await thumbnail(tree, 1);
  await act(async () => inlineGesture(tree).onUpdate({ translationX: -90 }));
  assert.equal(state(tree).translateX.value, -480);
  await resize(tree, 844);
  assert.equal(state(tree).translateX.value, -844);
  assert.equal(state(tree).savedTranslateX.value, -844);

  await act(async () => inlineGesture(tree).onEnd({ translationX: -200 }));
  assert.equal(state(tree).activeImage, 1, 'a swipe below 30% of the resized width stays on this photo');
  assert.equal(state(tree).translateX.value, -844);
  await act(async () => inlineGesture(tree).onEnd({ translationX: -300 }));
  assert.equal(state(tree).activeImage, 2);
  assert.equal(state(tree).translateX.value, -1688);
  await thumbnail(tree, 3);
  await act(async () => inlineGesture(tree).onEnd({ translationX: -500 }));
  assert.equal(state(tree).activeImage, 3, 'last photo remains bounded after resizing');
});

test('a delayed runOnJS photo update cannot restore an old index or offset after resizing', async () => {
  const tree = await render();
  await thumbnail(tree, 1);
  deferJsCallbacks = true;
  await act(async () => inlineGesture(tree).onEnd({ translationX: -200 }));
  assert.equal(state(tree).activeImage, 1, 'the React update is still queued');
  assert.equal(state(tree).galleryImageIndex.value, 2, 'the UI thread has already selected the next photo');
  assert.equal(state(tree).translateX.value, -780);

  await resize(tree, 844);
  assert.equal(state(tree).activeImage, 1);
  assert.equal(state(tree).translateX.value, -1688, 'resize follows the UI selection before React catches up');
  assert.equal(state(tree).savedTranslateX.value, -1688);
  await flushCallbacks(jsCallbacks);
  assert.equal(state(tree).activeImage, 2);
  assert.equal(state(tree).translateX.value, -1688);
  assert.equal(state(tree).savedTranslateX.value, -1688);
});

test('an in-flight gesture handler created before resize reads the live width and selected index', async () => {
  const tree = await render();
  await thumbnail(tree, 1);
  const oldHandler = inlineGesture(tree).onEnd;
  await resize(tree, 844);
  await act(async () => oldHandler({ translationX: -200 }));
  assert.equal(state(tree).activeImage, 1, 'the pre-resize 390px threshold must not be used');
  assert.equal(state(tree).translateX.value, -844);
  await act(async () => oldHandler({ translationX: -300 }));
  assert.equal(state(tree).activeImage, 2);
  assert.equal(state(tree).translateX.value, -1688);
  await act(async () => oldHandler({ translationX: -300 }));
  assert.equal(state(tree).activeImage, 3, 'even an old closure reads the latest UI index');
  assert.equal(state(tree).savedTranslateX.value, -2532);
});

test('a swipe finishing before the queued UI resize is reconciled when that resize executes', async () => {
  const tree = await render();
  await thumbnail(tree, 1);
  const oldHandler = inlineGesture(tree).onEnd;
  deferUiCallbacks = true;
  deferJsCallbacks = true;
  await resize(tree, 844);
  assert.equal(state(tree).galleryViewportWidth.value, 390, 'the UI resize is queued');
  await act(async () => oldHandler({ translationX: -200 }));
  assert.equal(state(tree).galleryImageIndex.value, 2);
  assert.equal(state(tree).translateX.value, -780);
  await flushCallbacks(uiCallbacks);
  assert.equal(state(tree).galleryViewportWidth.value, 844);
  assert.equal(state(tree).translateX.value, -1688);
  assert.equal(state(tree).savedTranslateX.value, -1688);
  await flushCallbacks(jsCallbacks);
  assert.equal(state(tree).activeImage, 2);
  assert.equal(state(tree).translateX.value, -1688);
});

test('queued swipe feedback followed by thumbnail selection settles on the latest UI selection', async () => {
  const tree = await render();
  await thumbnail(tree, 1);
  deferJsCallbacks = true;
  await act(async () => inlineGesture(tree).onEnd({ translationX: -200 }));
  await thumbnail(tree, 3);
  await resize(tree, 844);
  assert.equal(state(tree).galleryImageIndex.value, 3);
  assert.equal(state(tree).translateX.value, -2532);
  await flushCallbacks(jsCallbacks);
  assert.equal(state(tree).activeImage, 3);
  assert.equal(state(tree).savedTranslateX.value, -2532);
});

test('Android fullscreen selection stays in sync with the resized inline gallery on close', async () => {
  const tree = await render();
  const pages = gallery(tree).findAllByType('TouchableOpacity').filter(node => hasStyle(node.props.style, styles.galleryImageWrap));
  await act(async () => pages[1].props.onPress());
  assert.equal(tree.root.findByType('Lightbox').props.visible, true);
  assert.equal(tree.root.findByType('Lightbox').props.initialIndex, 1);
  await act(async () => tree.root.findByType('Lightbox').props.onIndexChange(3));
  await resize(tree, 600);
  assert.equal(state(tree).activeImage, 3);
  assert.equal(state(tree).translateX.value, -1800);
  await act(async () => tree.root.findByType('Lightbox').props.onClose());
  assert.equal(state(tree).activeImage, 3);
  assert.equal(state(tree).savedTranslateX.value, -1800);
  await thumbnail(tree, 1);
  assert.equal(state(tree).translateX.value, -600);
});

test('the iOS fullscreen fallback keeps its square-image sizing and uses current-width swipe thresholds', async () => {
  platform.OS = 'ios';
  const tree = await render();
  const page = gallery(tree).findAllByType('TouchableOpacity').find(node => hasStyle(node.props.style, styles.galleryImageWrap));
  await act(async () => page.props.onPress());
  await resize(tree, 600);
  const modal = tree.root.findByType('Modal');
  const image = modal.findByType('Image');
  assert.equal(flatten(image.props.style).width, 600);
  assert.equal(flatten(image.props.style).height, 600);
  const pan = () => modal.findByType('GestureDetector').props.gesture.gestures[1].handlers;
  await act(async () => pan().onEnd({ translationX: -90, velocityX: 0 }));
  assert.equal(state(tree).fullscreenIndex, 0);
  await act(async () => pan().onEnd({ translationX: -200, velocityX: 0 }));
  assert.equal(state(tree).fullscreenIndex, 1);
  assert.equal(state(tree).translateX.value, -600);
});
