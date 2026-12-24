import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}};
function evaluate(source, modules, globals={}) {
 const exports={};
 runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.React,esModuleInterop:true}}).outputText,
 {exports,React,process:{env:{}},URLSearchParams,setTimeout,clearTimeout,...globals,require:n=>{assert.ok(n in modules,n);return modules[n]}});
 return exports;
}
const library=evaluate(readFileSync(new URL('../src/lib/tradeMarketplace.ts',import.meta.url),'utf8'),{'./apiClient':{apiClient(){throw Error('No network')}}});
async function harness(t,platform,locate,retail) {
 let renderer,current;
 const native=platform==='native',saved=retail??{postcode:'B19 1ES',lat:52.5,lng:-1.9};
 const modules={'@/lib/retailLocation':evaluate(readFileSync(new URL('../../../src/lib/retailLocation.ts',import.meta.url),'utf8'),{},{navigator:{geolocation:locate}}),react:React,'@/components/ui/Button':{Button:p=>React.createElement('button',p)},
 '@/context/LocationContext':{useLocation:()=>({location:saved})},'@/lib/tradeMarketplace':library,
 'react-native':{Text:'Text',View:'View'},'expo-location':locate,
 '../../context/LocationContext':{useLocation:()=>saved},'../../lib/tradeMarketplace':library,
 './MarketplaceFields':{marketStyles:{},MarketError:p=>React.createElement('Error',p),MarketButton:p=>React.createElement('Button',p),MarketField:p=>React.createElement('Field',p),MarketChoice:p=>React.createElement('Choice',p)}};
 const source=readFileSync(new URL(native?'../src/components/marketplace/ProviderLocationFilters.tsx':'../../../src/components/tradexchange/marketplace/ProviderLocationFilters.tsx',import.meta.url),'utf8');
 const {ProviderLocationFilters}=evaluate(source,modules,{navigator:{geolocation:locate}});
 function Wrapper(){const[value,setValue]=React.useState({nearPostcode:'SW1A 1AA',radiusMiles:'25'});current=value;return React.createElement(ProviderLocationFilters,{value,onChange:setValue})}
 await act(async()=>{renderer=create(React.createElement(Wrapper))});t.after(async()=>act(async()=>renderer.unmount()));
 const button=label=>renderer.root.findAllByType(native?'Button':'button').find(n=>(native?n.props.label:n.props.children)===label);
 if(native)assert.equal(renderer.root.findAllByType('Choice').find(c=>c.props.label==='Provider radius').props.preserveOrder,true);
 const order=()=>renderer.root.findAllByType(native?'Choice':'select').at(-1).props;
 return{order:()=>order().value,choose:async v=>act(async()=>order().onChange(native?v:{target:{value:v}})),value:()=>current,text:()=>JSON.stringify(renderer.toJSON()),
 press:async label=>act(async()=>{const b=button(label);assert.ok(b,label);(native?b.props.onPress:b.props.onClick)()}),
 postcode:async v=>act(async()=>{if(native)renderer.root.findAllByType('Field')[0].props.onChange(v);else renderer.root.findAllByType('input')[0].props.onChange({target:{value:v}})}),
 unmount:async()=>act(async()=>renderer.unmount())};
}
for(const platform of ['web','native']) {
 test(platform+' shows the submitted provider order and keeps an explicit alphabetical choice',async t=>{
  const h=await harness(t,platform,{});
  assert.equal(h.order(),'nearest');
  await h.postcode('');
  assert.equal(h.order(),'name');
  await h.postcode('B19 1ES');
  assert.equal(h.order(),'nearest');
  await h.choose('name');
  await h.postcode('M1 1AE');
  assert.equal(h.order(),'name');
  assert.equal(library.discoveryParams(h.value()).sort,'name');
 });
 test(platform+' reuses retail postcode and does not retain GPS coordinates after editing',async t=>{
  const h=await harness(t,platform,{});await h.press(platform==='web'?'Use saved retail location':'Use saved retail postcode');
  assert.equal(h.value().nearPostcode,'B19 1ES');assert.equal(h.value().latitude,'');
  await h.postcode('invalid');assert.equal(h.value().nearPostcode,'invalid');assert.equal(h.value().longitude,'');
 });
 test(platform+' permission denial clears previous centre and gives a postcode fallback',async t=>{
  const api=platform==='web'?{getCurrentPosition:(_ok,fail)=>fail()}: {requestForegroundPermissionsAsync:async()=>({status:'denied'})};
  const h=await harness(t,platform,api);await h.press('Use current location');
  assert.equal(h.value().nearPostcode,'');assert.equal(h.value().latitude,'');assert.match(h.text(),/postcode instead/);
 });
 test(platform+' uses explicit current coordinates and prevents late GPS overwriting a new postcode',async t=>{
  const d=deferred();let finish;
  const api=platform==='web'?{getCurrentPosition:ok=>{finish=ok}}:{requestForegroundPermissionsAsync:async()=>({status:'granted'}),getCurrentPositionAsync:()=>d.promise,Accuracy:{Balanced:3}};
  const h=await harness(t,platform,api);await h.press('Use current location');
  await h.postcode('B1 1AA');
  await act(async()=>{const p={coords:{latitude:52.512345,longitude:-1.912345}};if(finish)finish(p);else d.resolve(p)});
  assert.equal(h.value().nearPostcode,'B1 1AA');assert.equal(h.value().latitude,'');
 });
 test(platform+' successful GPS is rounded and used without a postcode or background permission',async t=>{
  const p={coords:{latitude:52.512345,longitude:-1.912345}};
  const api=platform==='web'?{getCurrentPosition:ok=>ok(p)}:{requestForegroundPermissionsAsync:async()=>({status:'granted'}),getCurrentPositionAsync:async()=>p,Accuracy:{Balanced:3}};
  const h=await harness(t,platform,api);await h.press('Use current location');
  assert.equal(h.value().nearPostcode,'');assert.equal(h.value().latitude,'52.5123');assert.equal(h.value().longitude,'-1.9123');
  await h.postcode('SW1A 1AA');assert.equal(h.value().latitude,'');
 });
}
test('query helper preserves explicit ordering and omits other defaults and display helper never exposes private coordinates',()=>{
 assert.deepEqual(JSON.parse(JSON.stringify(library.discoveryParams({sort:'name',radiusMiles:'unlimited',county:'  ',nearPostcode:' b191es '}))),{nearPostcode:'b191es',sort:'name'});
 assert.match(library.discoveryLabel({discoveryDistanceMiles:2.34,discoveryDistrict:'Birmingham',discoveryRegion:'West Midlands',latitude:52.5,longitude:-1.9}),/About 2.3 miles.*Birmingham.*West Midlands/);
});

test('saved retail coordinates use the same precision as an explicit location request',async t=>{
 const h=await harness(t,'web',{}, {postcode:'',lat:52.512345678,lng:-1.912345678});
 await h.press('Use saved retail location');
 assert.equal(h.value().latitude,'52.5123');
 assert.equal(h.value().longitude,'-1.9123');
});
test('invalid browser coordinates clear the old centre and allow postcode fallback',async t=>{
 const h=await harness(t,'web',{getCurrentPosition:ok=>ok({coords:{latitude:NaN,longitude:0}})});
 await h.press('Use current location');
 assert.equal(h.value().latitude,'');
 assert.match(h.text(),/postcode instead/);
});

for (const platform of ['web','native']) test(platform+' defaults to nearest only with a search centre and respects explicit ordering',()=>{
 const api=platform==='native'?library:evaluate(readFileSync(new URL('../../../src/lib/tradeMarketplace.ts',import.meta.url),'utf8'),{'./apiClient':{},'@/lib/apiClient':{}});
 for(const centre of [{nearPostcode:'B19 1ES'},{latitude:'52.48',longitude:'0'}]){
  assert.equal(api.discoveryParams(centre).sort,'nearest');
  assert.equal(api.discoveryParams({...centre,sort:'name'}).sort,'name');
 }
 assert.equal(api.discoveryParams({region:'London'}).sort,undefined);
 assert.equal(api.discoveryParams({nearPostcode:' '}).sort,undefined);
});

test('restoring a web directory keeps its order and clears automatic nearest when the centre is removed',()=>{
 const api=evaluate(readFileSync(new URL('../../../src/lib/tradeMarketplace.ts',import.meta.url),'utf8'),{'./apiClient':{},'@/lib/apiClient':{}});
 const query=new URLSearchParams({nearPostcode:'B19 1ES'});
 assert.equal(api.discoveryOrder(api.restoredDiscoveryFilters(query)),'name');
 query.set('sort','nearest');
 const filters=api.restoredDiscoveryFilters(query);
 assert.equal(api.discoveryOrder(filters),'nearest');
 assert.equal(api.discoveryOrder({...filters,nearPostcode:''}),'name');
});

test('a deferred desktop resize cannot keep the sidebar over the mobile filter sheet',async t=>{
 let matches=true,tree;
 const media={get matches(){return matches},addEventListener(){},removeEventListener(){}};
 const source=readFileSync(new URL('../../../src/components/ui/ResponsiveFilterPanel.tsx',import.meta.url),'utf8');
 const {ResponsiveFilterPanel}=evaluate(source,{react:React,'./AccessibleModal':{AccessibleModal:'dialog'}},{window:{matchMedia:()=>media}});
 const panel=open=>React.createElement(ResponsiveFilterPanel,{open,onClose(){}},'Filters');
 await act(async()=>{tree=create(panel(false))});
 t.after(async()=>act(async()=>tree.unmount()));
 assert.match(tree.root.findByType('aside').props.className,/hidden lg:flex/);
 matches=false;
 await act(async()=>tree.update(panel(true)));
 assert.equal(tree.root.findAllByType('aside').length,0);
 assert.equal(tree.root.findAllByType('dialog').length,1);
});

test('radius picker keeps numerical order during search without changing alphabetical pickers',async t=>{
 const source=readFileSync(new URL('../src/components/filters/ListPickerSheet.tsx',import.meta.url),'utf8');
 const {ListPickerSheet}=evaluate(source,{
  react:React,'react-native':{Modal:'Modal',SectionList:'SectionList',StyleSheet:{create:v=>v},Text:'Text',TextInput:'TextInput',TouchableOpacity:'Button',View:'View'},
  'react-native-safe-area-context':{useSafeAreaInsets:()=>({top:0,bottom:0})},
  '@/components/BrandIcon':{Ionicons:'Icon'},'../../constants/colors':{Colors:{}},
  '../../constants/spacing':{Radius:{}},'../../constants/typography':{FontFamily:{},FontSize:{}}
 });
 const picker=(options,preserveOrder)=>React.createElement(ListPickerSheet,{visible:true,title:'Options',options,selected:[],preserveOrder,onChange(){},onClose(){}});
 const miles=Array.from(library.discoveryRadii,v=>v==='unlimited'?'Any distance':v+' miles');
 assert.deepEqual(miles,['5 miles','10 miles','25 miles','50 miles','100 miles','Any distance']);
 let tree;
 await act(async()=>{tree=create(picker(miles,true))});
 t.after(async()=>act(async()=>tree.unmount()));
 const labels=()=>Array.from(tree.root.findByType('SectionList').props.sections).flatMap(s=>Array.from(s.data));
 assert.deepEqual(labels(),miles);
 await act(async()=>tree.root.findByType('TextInput').props.onChangeText('5'));
 assert.deepEqual(labels(),['5 miles','25 miles','50 miles']);
 await act(async()=>tree.root.findByType('TextInput').props.onChangeText(''));
 await act(async()=>tree.update(picker(['Volvo','Audi'],undefined)));
 assert.deepEqual(labels(),['Audi','Volvo']);
});
