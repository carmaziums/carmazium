import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync,existsSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {runInNewContext} from 'node:vm';
import React from 'react';
import {act,create} from 'react-test-renderer';
import ts from 'typescript';
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const native=resolve(dirname(fileURLToPath(import.meta.url)),'../src'),web=resolve(native,'../../../src');
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no});return {promise,resolve,reject}};
const plain=x=>JSON.parse(JSON.stringify(x));
const provider={id:'revision',businessUserId:'synthetic',businessName:'Synthetic provider',category:'delivery',description:'Synthetic',collectionCoverage:{kind:'UK_NATIONWIDE'},destinationCoverage:{kind:'UK_NATIONWIDE'},logo:null,pricing:null,rating:null,completedJobs:0};
async function harness(t,{mode='native',override}={}){
 let now=1_800_000_000_000,nextId=0,key=1,renderer;
 const timers=new Map(),calls=[],focus=[],body={},doc={body,activeElement:body},cache=new Map();
 class Clock extends Date{static now(){return now;}}
 const result=(extra={})=>({items:[],total:21,page:1,pageSize:20,expiresAt:new Date(now+60000).toISOString(),details:{category:'delivery',collectionPostcode:'B19 1ES',destinationPostcode:'B1 1AA',vehicleType:'CAR'},message:'Synthetic comparison',routeMiles:null,attribution:null,...extra});
 const api=async(path,options={})=>{calls.push(path);if(override){const value=override(path,options,result);if(value!==undefined)return value;}
  if(path.includes('/comparison'))return {data:result({page:Number(JSON.parse(options.body).page)})};
  return {data:{items:[provider],total:1,page:1,pageSize:20}};
 };
 const timer=(fn,delay)=>{const id=++nextId;timers.set(id,{fn,delay,due:now+delay});return id};
 function load(file){
  if(cache.has(file))return cache.get(file);const exports={};cache.set(file,exports);
  const code=ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.React,esModuleInterop:true,target:ts.ScriptTarget.ES2022}}).outputText;
  runInNewContext(code,{exports,React,Date:Clock,Error,URL,URLSearchParams,document:doc,process:{env:{}},setTimeout:timer,clearTimeout:id=>timers.delete(id),setInterval(){throw Error('Unexpected interval')},clearInterval(){},require:name=>{
   if(name==='react')return React;
   if(name==='react-native')return {View:'View',Text:'Text',TextInput:'TextInput',ScrollView:'ScrollView',StyleSheet:{create:x=>x},useWindowDimensions:()=>({width:390,fontScale:1}),Share:{share(){}}};
   if(name.endsWith('/useSavedProviders'))return {useSavedProviders:()=>({actorId:null,authLoading:true,ready:false,loading:false,ids:new Set(),pending:new Set(),uncertain:new Set(),version:0,generation:0,error:'',refresh:async()=>{},setSaved:async()=>{},isCurrent:()=>false})};
   if(name.endsWith('/apiClient'))return {apiClient:api};
   if(name.endsWith('/colors'))return {Colors:{}};
   if(name.endsWith('/Button'))return {Button:p=>React.createElement(mode==='native'?'Button':'button',p)};
   if(name.endsWith('/ListPickerSheet'))return {ListPickerSheet:p=>React.createElement('Picker',p)};
   if(name.endsWith('/ProfileImagePresentation'))return {PresentedProfileImage:()=>null};
   if(name.endsWith('/ProfileReviewForm'))return {ProfileReviewForm:()=>null};
   if(name==='./NativeQuotation')return {NativeQuotation:()=>null};
   if(name==='./ProviderLocationFilters')return {ProviderLocationFilters:()=>null};
   if(name==='./ProviderCard')return {ProviderCard:p=>React.createElement('a',{'data-provider':p.provider.id})};
   let target=name.startsWith('@/')?resolve(web,name.slice(2)):resolve(dirname(file),name);
   for(const ext of ['.tsx','.ts'])if(existsSync(target+ext))return load(target+ext);
   throw Error('Missing '+name);
  }});return exports;
 }
 const exports=load(mode==='native'?resolve(native,'components/marketplace/NativeMarketplace.tsx'):resolve(web,'components/tradexchange/marketplace/MarketplaceComparison.tsx'));
 let query=new URLSearchParams({category:'delivery',collectionPostcode:'B19 1ES',destinationPostcode:'B1 1AA',vehicleType:'CAR'});
 const props=()=>mode==='native'?{key,initial:Object.fromEntries(query),signedIn:true,allowedCategories:["delivery","collection","recovery","inspection"],onSignIn(){},onClose(){},onBooked(){}}:{key,query};
 const Component=mode==='native'?exports.NativeMarketplace:exports.MarketplaceComparison;
 await act(async()=>{renderer=create(React.createElement(Component,props()),{createNodeMock:element=>({focus:()=>focus.push(element.props.role)})})});
 t.after(async()=>act(async()=>renderer.unmount()));
 const button=label=>renderer.root.findAllByType(mode==='native'?'Button':'button').find(n=>(n.props.label||n.props.children)===label);
 const compare=async()=>act(async()=>mode==='native'?button('Compare journey prices').props.onPress():renderer.root.findByType('form').props.onSubmit({preventDefault(){}}));
 return {renderer,timers,calls,focus,doc,button,result,compare,text:()=>JSON.stringify(renderer.toJSON()),
  advance:async(ms,dispatch=true)=>{now+=ms;if(dispatch)await act(async()=>{for(const [id,item] of [...timers])if(item.due<=now){timers.delete(id);item.fn();}})},
  invalidate:async()=>act(async()=>mode==='native'?renderer.root.findAllByType('TextInput').find(n=>n.props.accessibilityLabel==='Collection postcode').props.onChangeText('B2 2AA'):renderer.root.findByType('form').props.onChange()),
  account:async()=>act(async()=>{key++;renderer.update(React.createElement(Component,props()))}),
  unmount:async()=>act(async()=>renderer.unmount())
 };
}
for(const mode of ['native','web']){
 test(mode+' uses one expiry timeout only while a live comparison exists',async t=>{
  const h=await harness(t,{mode});assert.equal(h.timers.size,0);await h.compare();assert.equal(h.timers.size,1);assert.equal([...h.timers.values()][0].delay,60000);
  await h.advance(59999);assert.doesNotMatch(h.text(),/Comparison expired/);await h.advance(1);assert.match(h.text(),/Comparison expired/);assert.equal(h.timers.size,0);
 });
 test(mode+' cancels expiry on journey edit, account remount and unmount',async t=>{
  const h=await harness(t,{mode});await h.compare();await h.invalidate();assert.equal(h.timers.size,0);
  await h.compare();await h.account();assert.equal(h.timers.size,0);await h.compare();await h.unmount();assert.equal(h.timers.size,0);
 });
 test(mode+' malformed and already-expired results never expose selectable prices or timers',async t=>{
  for(const expiresAt of ['not-a-date',new Date(0).toISOString()]){
   const h=await harness(t,{mode,override:(path,o,result)=>path.includes('/comparison')?{data:result({expiresAt,items:[{provider,price:{grossPence:1,servicePence:1,basePence:0,minimumAdjustmentPence:0,subtotalPence:1,taxPence:0,tax:{mode:'NONE'}},package:null}]})}:undefined});
   await h.compare();assert.match(h.text(),/Comparison expired/);assert.equal(h.timers.size,0);
   assert.equal(h.renderer.root.findAllByType(mode==='native'?'Button':'a').filter(n=>mode!=='native'||n.props.label==='View provider and get quote').length,0);
  }
 });
 test(mode+' invalidated pending comparison cannot create a stale expiry timer',async t=>{
  const pending=deferred(),h=await harness(t,{mode,override:path=>path.includes('/comparison')?pending.promise:undefined});
  await h.compare();await h.invalidate();await act(async()=>pending.resolve({data:h.result()}));assert.equal(h.timers.size,0);assert.doesNotMatch(h.text(),/Synthetic comparison/);
 });
 test(mode+' caps long deadlines and reschedules only until expiry',async t=>{
  const h=await harness(t,{mode,override:(path,o,result)=>path.includes('/comparison')?{data:result({expiresAt:new Date(1_800_000_000_000+2_147_483_648).toISOString()})}:undefined});
  await h.compare();assert.equal([...h.timers.values()][0].delay,2147483647);await h.advance(2147483647);assert.equal([...h.timers.values()][0].delay,1);await h.advance(1);assert.equal(h.timers.size,0);assert.match(h.text(),/Comparison expired/);
 });
}
test('native choices retain field context and asynchronous states have live announcements',async t=>{
 const pending=deferred(),h=await harness(t,{override:path=>path.includes('/comparison')?pending.promise:undefined});
 assert.equal(h.button('Vehicle delivery').props.accessibilityLabel,'Service: Vehicle delivery');
 assert.equal(h.button('car').props.accessibilityLabel,'Vehicle type: car');
 await h.compare();assert.ok(h.renderer.root.findAllByType('Text').some(n=>n.props.accessibilityLiveRegion==='polite'&&n.children.join('').includes('Checking current')));
 await act(async()=>pending.reject(Error('Synthetic route unavailable')));
 const alert=h.renderer.root.findAllByType('Text').find(n=>n.props.accessibilityRole==='alert');assert.equal(alert.props.accessibilityLiveRegion,'assertive');assert.match(alert.children.join(''),/Synthetic route unavailable/);
});
test('native current-time guard rejects selection when a background timer has not run',async t=>{
 const h=await harness(t,{override:(path,o,result)=>path.includes('/comparison')?{data:result({items:[{provider,price:{grossPence:1,servicePence:1,basePence:0,minimumAdjustmentPence:0,subtotalPence:1,taxPence:0,tax:{mode:'NONE'}},package:null}]})}:undefined});
 await h.compare();const select=h.button('View provider and get quote').props.onPress;await h.advance(60001,false);await act(async()=>select());
 assert.ok(h.button('Compare journey prices'));assert.equal(h.calls.some(path=>path.includes('/profiles/')),false);
});
test('web paging restores focus to a result summary but respects a newer user focus',async t=>{
 let pending;const h=await harness(t,{mode:'web',override:path=>path.includes('/comparison')&&pending?pending.promise:undefined});
 await h.compare();pending=deferred();const old={};h.doc.activeElement=old;await act(async()=>h.button('Next').props.onClick());h.doc.activeElement=h.doc.body;
 await act(async()=>pending.resolve({data:h.result({page:2})}));assert.deepEqual(h.focus,['status']);
 pending=deferred();h.doc.activeElement={};await act(async()=>h.button('Previous').props.onClick());h.doc.activeElement={newer:true};
 await act(async()=>pending.resolve({data:h.result({page:1})}));assert.deepEqual(h.focus,['status']);
});
test('web paging failure restores focus to the actionable error',async t=>{
 let fail=false;const h=await harness(t,{mode:'web',override:path=>path.includes('/comparison')&&fail?Promise.reject(Error('Try another postcode')):undefined});
 await h.compare();fail=true;h.doc.activeElement={};await act(async()=>h.button('Next').props.onClick());assert.deepEqual(h.focus,['alert']);
});
