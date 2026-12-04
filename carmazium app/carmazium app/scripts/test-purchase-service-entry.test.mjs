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
const web=resolve(dirname(fileURLToPath(import.meta.url)),'../../../src'),native=resolve(dirname(fileURLToPath(import.meta.url)),'../src');
const ids={listing:'11111111-1111-4111-8111-111111111111',auction:'22222222-2222-4222-8222-222222222222',offer:'33333333-3333-4333-8333-333333333333',job:'44444444-4444-4444-8444-444444444444'};
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return{promise,resolve,reject}};
const plain=x=>JSON.parse(JSON.stringify(x));
async function harness(t,{platform='web',category='delivery',source={sourceAuctionId:ids.auction},reply,override}={}){
 let user={id:'buyer'},scopeKey='purchase-1',tree;const calls=[],routes=[],alerts=[],cache=new Map();
 const value=reply??{listingId:ids.listing,vehicleRegistration:'AB12CDE',vehicleDetails:'Selected purchase',...source,existingJob:null};
 const api=async(path,options={})=>{calls.push({path,options});return override?override(path,options):{data:value}};
 function load(file){
  file=resolve(file);if(cache.has(file))return cache.get(file);const exports={};cache.set(file,exports);
  const code=ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.React,esModuleInterop:true,target:ts.ScriptTarget.ES2022}}).outputText;
  const modules={react:React,'react-native':{Alert:{alert:(...args)=>alerts.push(args)}},
   'next/navigation':{useRouter:()=>({push:url=>routes.push({url})})},
   '@/context/AuthContext':{useAuth:()=>({user})},'@/components/ui/Button':{Button:p=>React.createElement('button',p)}};
  runInNewContext(code,{exports,React,URLSearchParams,URL,Error,Date,process:{env:{NEXT_PUBLIC_TRADEXCHANGE_MARKETPLACE_ENABLED:'true',EXPO_PUBLIC_TRADEXCHANGE_MARKETPLACE_ENABLED:'true'}},require:name=>{
   if(name in modules)return modules[name];
   if(name.endsWith('/apiClient'))return {apiClient:api};
   if(name.endsWith('/authStore'))return {useAuthStore:selector=>selector({user})};
   let p=name.startsWith('@/')?resolve(web,name.slice(2)):name.startsWith('.')?resolve(dirname(file),name):null;
   if(!p)throw Error(name);for(const ext of ['.ts','.tsx'])if(existsSync(p+ext))return load(p+ext);throw Error(p);
  }});return exports;
 }
 let Component;
 if(platform==='web')Component=load(resolve(web,'components/tradexchange/marketplace/PurchaseServiceButton.tsx')).PurchaseServiceButton;
 else {const usePurchaseService=load(resolve(native,'components/marketplace/usePurchaseService.ts')).usePurchaseService;
  Component=()=>{const action=usePurchaseService(scopeKey,entry=>routes.push({entry:plain(entry)}),jobId=>routes.push({jobId}));
   return React.createElement('button',{disabled:action.busy,onClick:()=>action.open(category,source)},'Open');};
 }
 const render=()=>React.createElement(Component,{category,source});
 await act(async()=>{tree=create(render())});t.after(async()=>act(async()=>tree.unmount()));
 return {calls,routes,alerts,value,get root(){return tree.root},load,
  click:async()=>{await act(async()=>{void tree.root.findByType('button').props.onClick()})},
  double:async()=>{await act(async()=>{const fn=tree.root.findByType('button').props.onClick;void fn();void fn()})},
  account:async id=>{user=id?{id}:null;await act(async()=>tree.update(render()))},
  changePurchase:async()=>{scopeKey='purchase-2';source={sourceOfferId:ids.offer};await act(async()=>tree.update(render()))},
  unmount:async()=>act(async()=>tree.unmount()),
  text:()=>JSON.stringify(tree.toJSON())};
}
for(const platform of ['web','native']){
 for(const [category,source] of [['delivery',{sourceAuctionId:ids.auction}],['inspection',{sourceAuctionId:ids.auction}],['delivery',{sourceOfferId:ids.offer}]]){
  test(platform+' resolves '+category+' '+Object.keys(source)[0]+' read-only and preserves purchase identity',async t=>{
   const h=await harness(t,{platform,category,source});await h.click();assert.equal(h.calls.length,1);
   assert.equal(h.calls[0].options.method,undefined);assert.equal(h.calls[0].options.body,undefined);
   const requested=new URL(h.calls[0].path,'https://www.carmazium.com');assert.equal(requested.pathname,'/services/marketplace/purchases/context');
   assert.equal(requested.searchParams.get('category'),category);
   const received=platform==='web'?Object.fromEntries(new URL(h.routes[0].url,'https://www.carmazium.com').searchParams):h.routes[0].entry;
   assert.equal(received.listingId,ids.listing);for(const [key,id] of Object.entries(source))assert.equal(received[key],id);
  });
 }
 test(platform+' reopens the existing job without starting another booking',async t=>{
  const h=await harness(t,{platform,reply:{listingId:ids.listing,sourceAuctionId:ids.auction,vehicleRegistration:'AB12CDE',vehicleDetails:'Selected',existingJob:{id:ids.job,href:'/services/jobs/'+ids.job}}});
  await h.click();assert.deepEqual(h.routes,[platform==='web'?{url:'/services/jobs/'+ids.job}:{jobId:ids.job}]);assert.equal(h.calls.length,1);
 });
 test(platform+' duplicate clicks perform one read and late account results cannot navigate',async t=>{
  const pending=deferred(),h=await harness(t,{platform,override:()=>pending.promise});await h.double();assert.equal(h.calls.length,1);
  await h.account('another');await act(async()=>pending.resolve({data:h.value}));assert.deepEqual(h.routes,[]);
 });
 test(platform+' changed purchase ignores an earlier response',async t=>{
  const pending=deferred(),h=await harness(t,{platform,override:()=>pending.promise});await h.click();await h.changePurchase();
  await act(async()=>pending.resolve({data:h.value}));assert.deepEqual(h.routes,[]);
 });
 test(platform+' unmount ignores a late purchase response',async t=>{
  const pending=deferred(),h=await harness(t,{platform,override:()=>pending.promise});await h.click();await h.unmount();
  await act(async()=>pending.resolve({data:h.value}));assert.deepEqual(h.routes,[]);
 });
 for(const failure of ['source','existing-link','missing-listing'])test(platform+' rejects unverified '+failure+' results',async t=>{
  const value={listingId:ids.listing,sourceAuctionId:ids.auction,vehicleRegistration:'AB12CDE',vehicleDetails:'Selected',existingJob:null};
  if(failure==='source')value.sourceAuctionId=ids.offer;
  if(failure==='existing-link')value.existingJob={id:ids.job,href:'https://other.invalid'};
  if(failure==='missing-listing')delete value.listingId;
  const h=await harness(t,{platform,reply:value});await h.click();assert.deepEqual(h.routes,[]);
  assert.match(platform==='web'?h.text():JSON.stringify(h.alerts),/could not be verified/);
 });
 test(platform+' denied read shows the failure and allows retry',async t=>{
  let call=0;const h=await harness(t,{platform,override:()=>{if(++call===1)throw Error('Purchase no longer eligible');return {data:h.value}}});
  await h.click();assert.deepEqual(h.routes,[]);assert.match(platform==='web'?h.text():JSON.stringify(h.alerts),/no longer eligible/);
  await h.click();assert.equal(h.routes.length,1);assert.equal(h.calls.length,2);
 });
}
