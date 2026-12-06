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
 return{value:()=>current,text:()=>JSON.stringify(renderer.toJSON()),
 press:async label=>act(async()=>{const b=button(label);assert.ok(b,label);(native?b.props.onPress:b.props.onClick)()}),
 postcode:async v=>act(async()=>{if(native)renderer.root.findAllByType('Field')[0].props.onChange(v);else renderer.root.findAllByType('input')[0].props.onChange({target:{value:v}})}),
 unmount:async()=>act(async()=>renderer.unmount())};
}
for(const platform of ['web','native']) {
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
test('query helper omits defaults and display helper never exposes private coordinates',()=>{
 assert.deepEqual(JSON.parse(JSON.stringify(library.discoveryParams({sort:'name',radiusMiles:'unlimited',county:'  ',nearPostcode:' b191es '}))),{nearPostcode:'b191es'});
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
