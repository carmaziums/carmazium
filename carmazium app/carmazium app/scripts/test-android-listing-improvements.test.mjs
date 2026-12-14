import assert from 'node:assert/strict';
import { test } from 'node:test';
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
const math = load(read('lib/photoZoom.ts'));
const rn = { View: 'View', Text: 'Text', Modal: 'Modal', TouchableOpacity: 'Button', StyleSheet: { create: x => x, absoluteFill: {} }, useWindowDimensions: () => ({width:390,height:844,fontScale:1}) };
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
const { ZoomableVehiclePhoto } = load(read('components/ZoomableVehiclePhoto.android.tsx'), {
  ...designTokens, react: React, 'react-native': rn, 'expo-image': {Image:'Image'}, '../lib/photoZoom': math,
  'react-native-reanimated': { __esModule:true, default:{View:'Animated'}, useSharedValue: initial => React.useRef({value:initial}).current, useAnimatedStyle: fn => fn, runOnJS: fn => fn },
  'react-native-gesture-handler': { GestureDetector:'Gesture', Gesture:{Pinch:builder,Pan:builder,Tap:builder,Simultaneous:(...x)=>x} },
});
const transform = tree => tree.root.findByType('Animated').props.style[1]().transform;
const scale = tree => transform(tree)[2].scale;
const button = (tree,label) => tree.root.findAllByType('Button').find(x=>x.props.accessibilityLabel===label);
const layoutPhoto = (tree, width = 390, height = 678) => tree.root.findByProps({testID:'fullscreen-photo-area'}).props.onLayout({nativeEvent:{layout:{x:0,y:0,width,height}}});
const loadLightbox = () => load(read('components/ImageLightbox.android.tsx'), {
  ...designTokens, react:React, 'react-native':rn, 'react-native-gesture-handler':{GestureHandlerRootView:'GestureRoot'},
  'react-native-safe-area-context':{useSafeAreaInsets:()=>({top:30,bottom:20,left:0,right:0})},
  '../lib/fullscreenGalleryNavigation':load(read('lib/fullscreenGalleryNavigation.ts')),
  '../lib/vehicleImagePresentation':load(read('lib/vehicleImagePresentation.ts')),
  './ZoomableVehiclePhoto.android':{ZoomableVehiclePhoto},
}).ImageLightbox;

test('Android cumulative pinch, focal zoom, pan bounds, reset, buttons and gesture arbitration', async () => {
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

test('Android modal has its own gesture root, opens tapped photo and resets zoom after navigation/reopening', async()=>{
  const ImageLightbox = loadLightbox();
  let tree;const changes=[];const props={visible:true,images:['one.jpg','two.jpg#cm-photo=cover,25,75,2,EXTERIOR'],initialIndex:1,onClose(){},onIndexChange:i=>changes.push(i)};
  await act(async()=>{tree=create(React.createElement(ImageLightbox,props));});
  await act(async()=>layoutPhoto(tree));
  assert.ok(tree.root.findByType('GestureRoot'));assert.equal(tree.root.findByType('Image').props.source.uri,'two.jpg');
  await act(async()=>button(tree,'Zoom in').props.onPress());assert.equal(scale(tree),1.5);
  await act(async()=>button(tree,'Previous vehicle photo').props.onPress());assert.equal(scale(tree),1);assert.equal(tree.root.findByType('Image').props.source.uri,'one.jpg');assert.deepEqual(changes,[0]);
  await act(async()=>tree.update(React.createElement(ImageLightbox,{...props,visible:false})));
  await act(async()=>tree.update(React.createElement(ImageLightbox,props)));assert.equal(tree.root.findByType('Image').props.source.uri,'two.jpg');assert.equal(scale(tree),1);
  await act(async()=>tree.update(React.createElement(ImageLightbox,{...props,images:[]})));assert.equal(tree.toJSON(),null);
  await act(async()=>tree.unmount());
});

test('Android double-digit gallery keeps the total and selection through measured viewport changes', async()=>{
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

test('damage row opens its own evidence on Android only, including fallback without 3D', async()=>{
  let platform='android';const rnDamage={...rn,Platform:{get OS(){return platform}}};
  const {BuyerDamageViewer}=load(read('components/damage/BuyerDamageViewer.tsx'),{
    react:React,'react-native':rnDamage,'expo-image':{Image:'Image'},'@/components/BrandIcon':{Ionicons:'Icon'},
    '../ListingText':{ListingText:'Text'},'../ImageLightbox':{ImageLightbox:'Lightbox'},
    '../../constants/colors':{Colors:{}},'../../constants/typography':{FontFamily:{},FontSize:{}},
    './ThreeDVehicleViewer':{ThreeDVehicleViewer:'Model'},'./damageZones':{DAMAGE_ZONES_3D:[]},
    '../../lib/damageMarkers':{buildBuyerDamagePins:()=>[]},'./DamageViewerErrorBoundary':{DamageViewerErrorBoundary:'Boundary'},
  });
  const records=[{id:'a',part:'bonnet',type:'Paint bubble',imageUrl:'actual-damage.jpg'},{id:'b',part:'door',type:'Dent'}];let tree;
  await act(async()=>{tree=create(React.createElement(BuyerDamageViewer,{records,isLoading:false}));});
  await act(async()=>tree.root.findAllByType('Button')[0].props.onPress());
  assert.equal(tree.root.findByType('Lightbox').props.visible,true);assert.deepEqual(Array.from(tree.root.findByType('Lightbox').props.images),['actual-damage.jpg']);
  await act(async()=>tree.root.findByType('Lightbox').props.onClose());
  await act(async()=>tree.root.findAllByType('Button')[1].props.onPress());assert.equal(tree.root.findByType('Lightbox').props.visible,false);
  platform='ios';await act(async()=>tree.update(React.createElement(BuyerDamageViewer,{records,isLoading:false})));assert.equal(tree.root.findAllByType('Lightbox').length,0);
  await act(async()=>tree.unmount());
});

test('Android listing Text allows copy while Apple resolves to original RN Text',async()=>{
  const {ListingText}=load(read('components/ListingText.android.tsx'),{react:React,'react-native':rn});let tree;
  await act(async()=>{tree=create(React.createElement(ListingText,{children:'VIN123'}));});assert.equal(tree.root.findByType('Text').props.selectable,true);
  assert.equal(load(read('components/ListingText.tsx'),{'react-native':rn}).ListingText,rn.Text);
  await act(async()=>tree.unmount());
});
