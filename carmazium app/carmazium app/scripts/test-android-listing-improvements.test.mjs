import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const read = path => readFileSync(new URL('../src/' + path, import.meta.url), 'utf8');
function load(source, modules = {}) {
  const exports = {};
  runInNewContext(ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.React, module: ts.ModuleKind.CommonJS, esModuleInterop: true, target: ts.ScriptTarget.ES2022 } }).outputText,
    { exports, require: name => { assert.ok(name in modules, name); return modules[name]; } });
  return exports;
}
const pureModules = new Map();
function loadPure(url) {
  if (pureModules.has(url.href)) return pureModules.get(url.href);
  const exports = {}; pureModules.set(url.href, exports);
  runInNewContext(ts.transpileModule(readFileSync(url, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, URL, require: name => {
    assert.ok(name.startsWith('.'), `Unexpected pure helper dependency: ${name}`);
    return loadPure(new URL(name + '.ts', url));
  } });
  return exports;
}
const buyerPresentation = loadPure(new URL('../src/lib/buyerDamagePresentation.ts', import.meta.url));
const math = load(read('lib/photoZoom.ts'));
let platform = 'android';
const rn = { View: 'View', Text: 'Text', Modal: 'Modal', TouchableOpacity: 'Button', Platform: { get OS() { return platform; } }, StyleSheet: { create: x => x, absoluteFill: {} }, useWindowDimensions: () => ({width:390,height:844,fontScale:1}) };
afterEach(() => { platform = 'android'; });
const designTokens = {
  '../constants/colors': { Colors: {} },
  '../constants/typography': { FontFamily: {}, Type: { h4: 20, h5: 18, caption: 12 } },
  '../constants/spacing': { Radius: {} },
};
const gestures = {};
function builder() {
  const value = {};
  for (const key of ['onStart','onBegin','onUpdate','onEnd','onFinalize','onTouchesDown']) value[key] = fn => { value[key + 'Callback'] = fn; return value; };
  for (const key of ['minDistance','maxPointers','numberOfTaps']) value[key] = () => value;
  value.withTestId = id => { gestures[id] = value; return value; };
  return value;
}
const { ZoomableVehiclePhoto } = load(read('components/ZoomableVehiclePhoto.tsx'), {
  ...designTokens, react: React, 'react-native': rn, 'expo-image': {Image:'Image'}, '../lib/photoZoom': math,
  'react-native-reanimated': { __esModule:true, default:{View:'Animated'}, useSharedValue: initial => React.useRef({value:initial}).current, useAnimatedStyle: fn => fn, runOnJS: fn => fn },
  'react-native-gesture-handler': { GestureDetector:'Gesture', Gesture:{Pinch:builder,Pan:builder,Tap:builder,Simultaneous:(...x)=>x} },
});
const transform = tree => tree.root.findByType('Animated').props.style[1]().transform;
const scale = tree => transform(tree)[2].scale;
const button = (tree,label) => tree.root.findAllByType('Button').find(x=>x.props.accessibilityLabel===label);
const layoutPhoto = (tree, width = 390, height = 678) => tree.root.findByProps({testID:'fullscreen-photo-area'}).props.onLayout({nativeEvent:{layout:{x:0,y:0,width,height}}});
const nativeLightbox = load(read('components/ImageLightbox.native.tsx'), {
  ...designTokens, react:React, 'react-native':rn, 'react-native-gesture-handler':{GestureHandlerRootView:'GestureRoot'},
  'react-native-safe-area-context':{useSafeAreaInsets:()=>({top:30,bottom:20,left:0,right:0})},
  '../lib/fullscreenGalleryNavigation':load(read('lib/fullscreenGalleryNavigation.ts')),
  '../lib/vehicleImagePresentation':load(read('lib/vehicleImagePresentation.ts')),
  './ZoomableVehiclePhoto':{ZoomableVehiclePhoto},
});
const loadLightbox = (target = platform) => load(read(`components/ImageLightbox.${target}.tsx`), {
  './ImageLightbox.native': nativeLightbox,
}).ImageLightbox;

test('both native platform entry points use the same photo viewer', () => {
  assert.equal(loadLightbox('ios'), nativeLightbox.ImageLightbox);
  assert.equal(loadLightbox('android'), nativeLightbox.ImageLightbox);
});

test('shared native cumulative pinch, focal zoom, pan bounds, reset, buttons and gesture arbitration', async () => {
  let tree; const swipes=[];
  await act(async()=>{tree=create(React.createElement(ZoomableVehiclePhoto,{uri:'damage.jpg',width:400,height:600,onSwipe:(...x)=>swipes.push(x)}));});
  const pinch = factor => {
    const g=gestures['photo-pinch'];g.onStartCallback({focalX:100,focalY:150});g.onUpdateCallback({scale:factor,focalX:100,focalY:150});g.onFinalizeCallback();
  };
  await act(async()=>pinch(2)); assert.equal(scale(tree),2);assert.equal(transform(tree)[0].translateX,100);
  await act(async()=>pinch(1.5)); assert.equal(scale(tree),3);
  await act(async()=>pinch(9)); assert.equal(scale(tree),4);
  const pan=gestures['photo-pan'];
  pan.onBeginCallback();pan.onStartCallback();pan.onUpdateCallback({translationX:9999,translationY:-9999});pan.onEndCallback({translationX:300,translationY:0,velocityX:800});
  assert.equal(transform(tree)[0].translateX,600);assert.equal(transform(tree)[1].translateY,-900);assert.equal(swipes.length,0);
  await act(async()=>button(tree,'Reset photo zoom').props.onPress());assert.equal(scale(tree),1);assert.equal(transform(tree)[0].translateX,0);
  pan.onBeginCallback();pan.onStartCallback();pan.onEndCallback({translationX:-160,translationY:10,velocityX:-700});assert.equal(swipes.length,1);
  pan.onBeginCallback();pan.onStartCallback();pan.onEndCallback({translationX:80,translationY:160,velocityX:0});assert.equal(swipes.length,1);
  pan.onBeginCallback();pan.onStartCallback();pan.onTouchesDownCallback({numberOfTouches:2});pan.onEndCallback({translationX:-160,translationY:0,velocityX:-700});assert.equal(swipes.length,1);
  await act(async()=>button(tree,'Zoom in').props.onPress());assert.equal(scale(tree),1.5);
  await act(async()=>button(tree,'Zoom out').props.onPress());assert.equal(scale(tree),1);
  await act(async()=>gestures['photo-double-tap'].onEndCallback({x:100,y:150},true));assert.equal(scale(tree),2);
  await act(async()=>gestures['photo-double-tap'].onEndCallback({x:100,y:150},true));assert.equal(scale(tree),1);
  await act(async()=>tree.unmount());
});

for (const target of ['android', 'ios']) {
test(`${target} modal opens tapped photo and resets zoom after navigation/reopening`, async()=>{
  platform = target;
  const ImageLightbox = loadLightbox();
  let tree;const changes=[];const props={visible:true,images:['one.jpg','two.jpg#cm-photo=cover,25,75,2,EXTERIOR'],initialIndex:1,onClose(){},onIndexChange:i=>changes.push(i)};
  await act(async()=>{tree=create(React.createElement(ImageLightbox,props));});
  await act(async()=>layoutPhoto(tree));
  assert.deepEqual(Array.from(tree.root.findByType('Modal').props.supportedOrientations), target === 'ios' ? ['portrait'] : ['portrait', 'landscape']);
  assert.ok(tree.root.findByType('GestureRoot'));assert.equal(tree.root.findByType('Image').props.source.uri,'two.jpg');
  await act(async()=>button(tree,'Zoom in').props.onPress());assert.equal(scale(tree),1.5);
  await act(async()=>button(tree,'Previous vehicle photo').props.onPress());assert.equal(scale(tree),1);assert.equal(tree.root.findByType('Image').props.source.uri,'one.jpg');assert.deepEqual(changes,[0]);
  await act(async()=>tree.update(React.createElement(ImageLightbox,{...props,visible:false})));
  await act(async()=>tree.update(React.createElement(ImageLightbox,props)));assert.equal(tree.root.findByType('Image').props.source.uri,'two.jpg');assert.equal(scale(tree),1);
  await act(async()=>tree.update(React.createElement(ImageLightbox,{...props,images:[]})));assert.equal(tree.toJSON(),null);
  await act(async()=>tree.unmount());
});

test(`${target} double-digit gallery keeps the total and selection through measured viewport changes`, async()=>{
  platform = target;
  const ImageLightbox = loadLightbox();
  const images = Array.from({length:24}, (_, i) => `photo-${i + 1}.jpg`);
  const counter = tree => tree.root.findAllByType('Text').find(node => /^Photo \d+ of \d+$/.test(node.props.accessibilityLabel ?? '')).children.join('');
  let tree;
  await act(async()=>{tree=create(React.createElement(ImageLightbox,{visible:true,images,initialIndex:8,onClose(){}}));});
  assert.equal(tree.root.findAllByType('Image').length,0,'wait for the available photo area before creating zoom geometry');
  await act(async()=>layoutPhoto(tree,320,510));
  assert.equal(counter(tree),'9 / 24');
  assert.equal(tree.root.findByType('Image').props.source.uri,'photo-9.jpg');
  for(let photo=10;photo<=24;photo++){
    await act(async()=>button(tree,'Next vehicle photo').props.onPress());
    assert.equal(counter(tree),`${photo} / 24`);
    assert.equal(tree.root.findByType('Image').props.source.uri,`photo-${photo}.jpg`);
  }
  assert.equal(button(tree,'Next vehicle photo').props.disabled,true);
  await act(async()=>button(tree,'Previous vehicle photo').props.onPress());
  assert.equal(counter(tree),'23 / 24');
  await act(async()=>button(tree,'Zoom in').props.onPress());
  assert.equal(scale(tree),1.5);
  await act(async()=>layoutPhoto(tree,640,210));
  assert.equal(counter(tree),'23 / 24');
  assert.equal(tree.root.findByType('Image').props.source.uri,'photo-23.jpg');
  assert.equal(tree.root.findByType('Image').props.style.width,640);
  assert.equal(tree.root.findByType('Image').props.style.height,210);
  assert.equal(scale(tree),1,'a changed viewport resets zoom bounds without changing the selected photo');
  await act(async()=>tree.unmount());
});
}

for (const target of ['android', 'ios']) {
test(`${target} damage rows open their own zoomable evidence independently of model interaction`, async()=>{
  platform = target;
  const ImageLightbox = loadLightbox();
  const {BuyerDamageViewer}=load(read('components/damage/BuyerDamageViewer.tsx'),{
    react:React,'react-native':rn,'expo-image':{Image:'Image'},'@/components/BrandIcon':{Ionicons:'Icon'},
    '../ListingText':{ListingText:'Text'},'../ImageLightbox':{ImageLightbox},
    '../../constants/colors':{Colors:{}},'../../constants/typography':{FontFamily:{},FontSize:{}},
    './ThreeDVehicleViewer':{ThreeDVehicleViewer:()=>null},'./damageZones':{DAMAGE_ZONES_3D:[]},
    '../../lib/buyerDamagePresentation':buyerPresentation,'./DamageViewerErrorBoundary':{DamageViewerErrorBoundary:'Boundary'},
    '../../lib/nativeWorkspaceScope':{},'../../store/authStore':{},'../../store/workspaceStore':{},
  });
  const records=[{id:'a',part:'bonnet',type:'Paint bubble',imageUrl:'https://example.test/actual-damage.jpg'},{id:'b',part:'door',type:'Dent'},{id:'c',part:'bumper',type:'Scuff',imageUrl:'https://example.test/bumper-damage.jpg'}];let tree;
  const presentation=buyerPresentation.presentBuyerDamage({source:'listing',snapshot:{damageSchemaVersion:1,damageModelId:null,bodyType:'SEDAN',damageRecords:records}});
  assert.equal(presentation.records.length,3);assert.equal(presentation.photoUrls.length,2);
  await act(async()=>{tree=create(React.createElement(BuyerDamageViewer,{presentation,identityKey:'listing:photo-evidence'}));});
  await act(async()=>button(tree,'View damage: '+presentation.records[0].part).props.onPress());
  await act(async()=>layoutPhoto(tree));
  assert.equal(tree.root.findByType('Modal').findByType('Image').props.source.uri,records[0].imageUrl);
  await act(async()=>button(tree,'Zoom in').props.onPress());assert.equal(scale(tree),1.5);
  await act(async()=>button(tree,'Close photo').props.onPress());
  assert.equal(tree.root.findAllByType('Modal').length,0);
  await act(async()=>button(tree,'View damage: '+presentation.records[1].part).props.onPress());assert.equal(tree.root.findAllByType('Modal').length,0);
  await act(async()=>button(tree,'View damage: '+presentation.records[2].part).props.onPress());
  await act(async()=>layoutPhoto(tree));
  assert.equal(tree.root.findByType('Modal').findByType('Image').props.source.uri,records[2].imageUrl);
  assert.equal(scale(tree),1,'opening different evidence resets the previous zoom');
  await act(async()=>tree.unmount());
});
}

test('Android listing Text still allows copy',async()=>{
  const {ListingText}=load(read('components/ListingText.android.tsx'),{react:React,'react-native':rn});let tree;
  await act(async()=>{tree=create(React.createElement(ListingText,{children:'VIN123'}));});assert.equal(tree.root.findByType('Text').props.selectable,true);
  await act(async()=>tree.unmount());
});

for (const target of ['android', 'ios']) {
test(`${target} vehicle-detail photo entry keeps fullscreen navigation and the inline selection in sync`, async () => {
  platform = target;
  const source = read('screens/vehicle/VehicleDetailScreen.tsx');
  const ast = ts.createSourceFile('VehicleDetailScreen.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let screen;
  let photo;
  let lightbox;
  function visit(node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(ast) === 'VehicleDetailContent') screen = node.initializer;
    if (ts.isJsxElement(node) && node.openingElement.tagName.getText(ast) === 'TouchableOpacity' &&
        node.openingElement.attributes.getText(ast).includes('styles.galleryImageWrap')) photo = node;
    if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(ast) === 'ImageLightbox') lightbox = node;
    ts.forEachChild(node, visit);
  }
  visit(ast);
  assert.ok(screen && photo && lightbox);
  assert.match(source, /const scope = useNativeBuyerScope\('listing:' \+ props\.route\.params\.listing\.id\)/);
  assert.match(source, /if \(scope\.pending\) return/);
  assert.match(source, /<VehicleDetailContent key=\{scope\.identityKey\}[^>]*isCurrent=\{scope\.isCurrent\}/);
  // Do not extract an Android-only branch and accidentally treat it as iOS coverage.
  assert.ok(ts.isJsxElement(lightbox.parent), 'The shared viewer must be mounted directly on both platforms');
  const bindings = new Set([
    '[activeImage, setActiveImage]', 'images', 'translateX', 'savedTranslateX',
    '[fullscreenVisible, setFullscreenVisible]', '[fullscreenIndex, setFullscreenIndex]', 'openFullscreen',
  ]);
  const body = [];
  for (const statement of screen.body.statements) {
    if (ts.isVariableStatement(statement) && statement.declarationList.declarations.some(declaration => {
      const name = declaration.name.getText(ast);
      if (!bindings.has(name)) return false;
      bindings.delete(name);
      return true;
    })) body.push(statement.getText(ast));
    if (ts.isExpressionStatement(statement) && statement.getText(ast).includes('setActiveImage(fullscreenIndex)')) body.push(statement.getText(ast));
  }
  assert.deepEqual([...bindings], []);
  const { Harness } = load(`
    import React, { useState, useEffect } from 'react';
    import { TouchableOpacity } from 'react-native';
    import { Image, ImageLightbox, State } from 'components';
    const SCREEN_WIDTH = 390, styles = { galleryImageWrap: {}, galleryImage: {} };
    const useSharedValue = initial => React.useRef({ value: initial }).current;
    export function Harness({ photos }) {
      const listing = { images: photos };
      ${body.join('\n')}
      return <>
        <State activeImage={activeImage} translateX={translateX} savedTranslateX={savedTranslateX} />
        {images.map((img, idx) => (${photo.getText(ast)}))}
        ${lightbox.getText(ast)}
      </>;
    }
  `, { react: React, 'react-native': rn, components: { Image: 'Image', ImageLightbox: loadLightbox(), State: 'State' } });
  const photos = Array.from({ length: 24 }, (_, index) => `vehicle-photo-${index + 1}.jpg`);
  let tree;
  await act(async () => { tree = create(React.createElement(Harness, { photos })); });
  const state = () => tree.root.findByType('State').props;
  const openPhoto = index => tree.root.findAllByType('Button').filter(node => !node.props.accessibilityLabel)[index].props.onPress();
  await act(async () => openPhoto(11));
  await act(async () => layoutPhoto(tree));
  assert.equal(tree.root.findByType('Modal').props.visible, true);
  assert.equal(tree.root.findByType('Modal').findByType('Image').props.source.uri, 'vehicle-photo-12.jpg');
  assert.equal(state().activeImage, 11);
  await act(async () => {
    const pan = gestures['photo-pan'];
    pan.onBeginCallback();pan.onStartCallback();
    pan.onEndCallback({ translationX: -160, translationY: 0, velocityX: -700 });
  });
  assert.equal(state().activeImage, 12);
  assert.equal(state().translateX.value, -4680);
  assert.equal(state().savedTranslateX.value, -4680);
  assert.equal(tree.root.findByType('Modal').findByType('Image').props.source.uri, 'vehicle-photo-13.jpg');
  assert.equal(tree.root.findAllByType('Text').find(node => node.props.accessibilityLabel === 'Photo 13 of 24').children.join(''), '13 / 24');
  await act(async () => button(tree, 'Zoom in').props.onPress());
  assert.equal(scale(tree), 1.5);
  await act(async () => button(tree, 'Next vehicle photo').props.onPress());
  assert.equal(scale(tree), 1);
  assert.equal(state().activeImage, 13);
  await act(async () => button(tree, 'Close photo').props.onPress());
  assert.equal(tree.root.findByType('Modal').props.visible, false);
  assert.equal(state().activeImage, 13);
  await act(async () => openPhoto(1));
  assert.equal(tree.root.findByType('Modal').findByType('Image').props.source.uri, 'vehicle-photo-2.jpg');
  assert.equal(state().activeImage, 1);
  assert.equal(scale(tree), 1);
  await act(async () => tree.unmount());
});
}
