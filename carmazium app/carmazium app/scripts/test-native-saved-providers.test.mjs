import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import {act,create} from 'react-test-renderer';
import ts from 'typescript';
import {runInNewContext} from 'node:vm';
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const root=path.resolve(import.meta.dirname,'../src'),actor='10000000-0000-4000-8000-000000000001',other='10000000-0000-4000-8000-000000000002';
const business='20000000-0000-4000-8000-000000000001',second='20000000-0000-4000-8000-000000000002',providerUser='40000000-0000-4000-8000-000000000001';
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return{promise,resolve,reject}};
const provider=(id=business)=>({id:'30000000-0000-4000-8000-000000000001',businessId:id,businessUserId:providerUser,businessName:'Visible provider',category:'recovery',logo:null,description:'Synthetic',collectionCoverage:{kind:'UK_NATIONWIDE'},destinationCoverage:{kind:'UK_NATIONWIDE'},pricing:null,inspectionPackages:[],rating:null});
const entry={category:'recovery',collectionPostcode:'B1 1AA',destinationPostcode:'B2 4QA',vehicleType:'CAR',vehicleCondition:'DAMAGED',listingId:'listing-owned',vehicleRegistration:'AB12CDE'};
async function harness(t,options={}){
 const state={auth:{user:{id:actor},isAuthenticated:true,authInitialized:true,isLoading:false,authRecovery:null},workspace:{version:1,userId:actor,selected:'personal',choices:[]},ids:new Map([[actor,[]],[other,[]]]),calls:[],rows:[provider()],returns:[],signedIn:true,...options},cache=new Map();
 const useAuthStore=selector=>selector(state.auth);useAuthStore.getState=()=>state.auth;
 let current,renderer,unmounted=false;
 async function apiClient(url,request={}){
  const call={url,request,body:request.body?JSON.parse(request.body):undefined};state.calls.push(call);
  if(state.override){const value=state.override(call,state);if(value!==undefined)return value;}
  const ids=state.ids.get(request.expectedActorId)||[];
  if(url==='/services/marketplace/saved-providers')return {data:{businessIds:[...ids]}};
  if(['PUT','DELETE'].includes(request.method)&&url.includes('/saved-providers/')){
   assert.equal(call.body.expectedActorId,request.expectedActorId);const id=url.split('/').at(-1),saved=request.method==='PUT';
   state.ids.set(request.expectedActorId,saved?[...new Set([...ids,id])]:ids.filter(v=>v!==id));
   return {data:{businessId:id,saved}};
  }
  const privateRead=url.includes('/saved-providers/');
  const rows=privateRead?state.rows.filter(row=>ids.includes(row.businessId)):state.rows;
  if(url.endsWith('/comparison'))return {data:{items:rows.map(row=>({provider:row,package:null,price:null})),total:rows.length,page:1,pageSize:20,details:call.body,expiresAt:new Date(Date.now()+60000).toISOString(),message:'Compared current account',routeMiles:null,attribution:null}};
  if(url.startsWith('/profiles/'))return {data:{id:providerUser,displayName:'Visible provider',accountLabel:'Business',business:{id:business,companyName:'Visible provider'},rating:{average:0,count:0},badges:[]}};
  return {data:{items:rows,total:rows.length,page:Number(new URL(url,'http://fixture').searchParams.get('page')||1),pageSize:20}};
 }
 function load(file){
  if(cache.has(file))return cache.get(file);const exports={};cache.set(file,exports);
  const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.React,esModuleInterop:true,target:ts.ScriptTarget.ES2022}}).outputText;
  runInNewContext(code,{exports,React,Error,Date,URL,URLSearchParams,Map,Set,setTimeout:()=>1,clearTimeout(){},process:{env:{}},require:name=>{
   if(name==='react')return React;
   if(name==='react-native')return {View:'View',Text:'Text',TextInput:'TextInput',ScrollView:'ScrollView',StyleSheet:{create:x=>x},useWindowDimensions:()=>({width:320,fontScale:1.3}),Share:{share:async()=>{}}};
   if(name.endsWith('/authStore'))return {useAuthStore};
   if(name.endsWith('/useNativeWorkspace'))return {useNativeWorkspace:()=>state.workspace};
   if(name.endsWith('/tradeWorkspaceAdapter'))return {getWorkspaceSnapshot:()=>state.workspace};
   if(name.endsWith('/apiClient'))return {apiClient};
   if(name.endsWith('/colors'))return {Colors:{}};
   if(name.endsWith('/Button'))return {Button:props=>React.createElement('Button',props)};
   if(name.endsWith('/ListPickerSheet'))return {ListPickerSheet:props=>React.createElement('Picker',props)};
   if(name.endsWith('/ProfileImagePresentation'))return {PresentedProfileImage:()=>null};
   if(name.endsWith('/ProfileReviewForm'))return {ProfileReviewForm:props=>React.createElement('Review',props)};
   if(name==='./NativeQuotation')return {NativeQuotation:props=>React.createElement('Quote',props)};
   if(name==='./ProviderLocationFilters')return {ProviderLocationFilters:()=>null};
   const target=path.resolve(path.dirname(file),name);
   for(const ext of ['.tsx','.ts'])if(fs.existsSync(target+ext))return load(target+ext);
   throw Error('Unexpected module '+name);
  }});
  if(file.endsWith(path.join('lib','useSavedProviders.ts'))){const hook=exports.useSavedProviders;exports.useSavedProviders=(...args)=>{current=hook(...args);return current};}
  return exports;
 }
 const hooks=load(path.join(root,'lib/useSavedProviders.ts'));
 function Probe(){hooks.useSavedProviders(state.signedIn);return React.createElement('Probe');}
 const Component=options.hookOnly?Probe:load(path.join(root,'components/marketplace/NativeMarketplace.tsx')).NativeMarketplace;
 const props=()=>({initial:{...entry,...state.entry},signedIn:state.signedIn,allowedCategories:["delivery","collection","recovery","inspection"],onSignIn:value=>state.returns.push(value),onClose(){},onBooked(){}});
 await act(async()=>{renderer=create(React.createElement(Component,props()))});
 const update=async(fn=()=>{})=>act(async()=>{fn(state);renderer.update(React.createElement(Component,props()))});
 const unmount=async()=>{if(unmounted)return;unmounted=true;await act(async()=>renderer.unmount())};t.after(unmount);
 const buttons=label=>renderer.root.findAllByType('Button').filter(n=>n.props.label===label),button=label=>{const item=buttons(label)[0];assert.ok(item,'Missing '+label);return item};
 const press=async label=>act(async()=>{const item=button(label);assert.equal(!!item.props.disabled,false,'Disabled '+label);await item.props.onPress()});
 const switchActor=async id=>update(s=>{s.auth={...s.auth,user:id?{id}:null,isAuthenticated:!!id};s.signedIn=!!id;s.workspace={...s.workspace,userId:id,version:s.workspace.version+1}});
 return {state,renderer,get current(){return current},update,unmount,buttons,button,press,switchActor,text:()=>JSON.stringify(renderer.toJSON()),writes:()=>state.calls.filter(c=>['PUT','DELETE'].includes(c.request.method)),reads:()=>state.calls.filter(c=>c.url==='/services/marketplace/saved-providers')};
}
test('guest Save preserves provider category and current journey without automatic save after login',async t=>{
 const h=await harness(t,{signedIn:false,auth:{user:null,isAuthenticated:false,authInitialized:true,isLoading:false,authRecovery:null},workspace:{version:1,userId:null,selected:null}});
 assert.equal(h.reads().length,0);await h.press('Sign in to save provider');
 assert.equal(h.state.returns.length,1);assert.equal(h.state.returns[0].businessUserId,providerUser);assert.equal(h.state.returns[0].category,'recovery');assert.equal(h.state.returns[0].vehicleCondition,'DAMAGED');assert.equal(h.state.returns[0].listingId,entry.listingId);
 await h.switchActor(actor);assert.equal(h.writes().length,0);assert.ok(h.button('Show saved providers'));
});
test('unverified/loading/recovery native account does not read private bookmarks',async t=>{
 const h=await harness(t,{hookOnly:true,auth:{user:{id:actor},isAuthenticated:true,authInitialized:true,isLoading:false,authRecovery:'retry'}});
 assert.equal(h.current.actorId,null);assert.equal(h.reads().length,0);await act(async()=>h.current.setSaved(business,true,actor));assert.equal(h.writes().length,0);
});
test('Work refetch keeps personal actor ownership and rejects retained old workspace handlers',async t=>{
 const h=await harness(t,{hookOnly:true,ids:new Map([[actor,[business]]])}),old=h.current;
 await h.update(s=>{s.workspace={...s.workspace,selected:'dealer:employer',version:2}});
 assert.equal(h.current.actorId,actor);assert.ok(h.current.ids.has(business));assert.ok(h.reads().every(c=>c.request.expectedActorId===actor));
 await act(async()=>old.setSaved(second,true,actor));assert.equal(h.writes().length,0);
 await act(async()=>h.current.setSaved(second,true,actor));assert.equal(h.writes()[0].body.expectedActorId,actor);
});
test('duplicate cards single-flight by business while independent provider writes can proceed',async t=>{
 const pending=deferred();const h=await harness(t,{hookOnly:true,override:c=>c.request.method==='PUT'&&c.url.endsWith(business)?pending.promise:undefined});
 const stale=h.current;let first;await act(async()=>{first=stale.setSaved(business,true,actor);void stale.setSaved(business,true,actor);await stale.setSaved(second,true,actor)});
 assert.equal(h.writes().length,2);assert.ok(h.current.pending.has(business));assert.ok(h.current.ids.has(second));
 await act(async()=>{pending.resolve({data:{businessId:business,saved:true}});await first});assert.ok(h.current.ids.has(business));
});
test('uncertain write latches before rerender and requires an explicit read-only refresh',async t=>{
 const h=await harness(t,{hookOnly:true,override:(c,s)=>{if(c.request.method==='PUT'){s.ids.set(actor,[business]);return Promise.reject(Error('Response lost'))}}});
 const retained=h.current;await act(async()=>{await retained.setSaved(business,true,actor);await retained.setSaved(business,true,actor)});
 assert.equal(h.writes().length,1);assert.ok(h.current.uncertain.has(business));assert.equal(h.current.ids.has(business),false);
 await act(async()=>h.current.refresh());assert.ok(h.current.ids.has(business));assert.equal(h.current.uncertain.size,0);assert.equal(h.writes().length,1);
});
test('refresh cannot race a pending mutation',async t=>{
 const pending=deferred();const h=await harness(t,{hookOnly:true,override:c=>c.request.method==='PUT'?pending.promise:undefined});let write;
 await act(async()=>{write=h.current.setSaved(business,true,actor);await h.current.refresh()});assert.equal(h.reads().length,1);
 await act(async()=>{pending.resolve({data:{businessId:business,saved:true}});await write});
});
test('retained A→B→A and unmounted write handlers cannot mutate current account',async t=>{
 const h=await harness(t,{hookOnly:true}),old=h.current;await h.switchActor(other);await h.switchActor(actor);
 await act(async()=>old.setSaved(business,true,actor));assert.equal(h.writes().length,0);
 const latest=h.current;await act(async()=>latest.setSaved(business,true,actor));assert.equal(h.writes().length,1);
 await h.unmount();await old.setSaved(second,true,actor);await latest.setSaved(second,true,actor);assert.equal(h.writes().length,1);
});
test('latest auth/workspace guards stop a retained handler even before React rerenders',async t=>{
 const h=await harness(t,{hookOnly:true}),old=h.current;
 h.state.auth={...h.state.auth,user:{id:other}};h.state.workspace={...h.state.workspace,userId:other,version:2};
 await act(async()=>old.setSaved(business,true,actor));assert.equal(h.writes().length,0);
});
test('late previous account bookmark read is discarded',async t=>{
 const pending=deferred();const h=await harness(t,{hookOnly:true,override:c=>c.url==='/services/marketplace/saved-providers'&&c.request.expectedActorId===actor?pending.promise:undefined});
 await h.switchActor(other);await act(async()=>pending.resolve({data:{businessIds:[business]}}));assert.equal(h.current.actorId,other);assert.equal(h.current.ids.size,0);
});
test('late mutation from previous actor cannot appear in current actor state',async t=>{
 const pending=deferred();const h=await harness(t,{hookOnly:true,override:c=>c.request.method==='PUT'?pending.promise:undefined});let write;
 await act(async()=>{write=h.current.setSaved(business,true,actor)});await h.switchActor(other);await act(async()=>{pending.resolve({data:{businessId:business,saved:true}});await write});
 assert.equal(h.current.actorId,other);assert.equal(h.current.ids.size,0);
});
test('Saved directory and comparison use actor-bound server endpoints without changing quotation journey',async t=>{
 const h=await harness(t,{ids:new Map([[actor,[business]]])});await h.press('Show saved providers');
 assert.ok(h.state.calls.some(c=>c.url.includes('/saved-providers/providers?')&&c.request.expectedActorId===actor));
 await h.press('Compare journey prices');const call=h.state.calls.find(c=>c.url.endsWith('/saved-providers/comparison'));
 assert.equal(call.request.expectedActorId,actor);assert.equal(call.request.timeoutMs,30000);assert.equal(call.body.category,'recovery');assert.equal(call.body.vehicleCondition,'DAMAGED');assert.equal(Object.keys(call.body).some(k=>/saved|actor|workspace/i.test(k)),false);
 await h.press('View provider and get quote');const quote=h.renderer.root.findByType('Quote');assert.equal(quote.props.initial.listingId,entry.listingId);assert.equal(quote.props.initial.vehicleCondition,'DAMAGED');assert.equal(Object.keys(quote.props.initial).some(k=>/saved/i.test(k)),false);
});
test('private comparison response arriving after actor replacement stays hidden',async t=>{
 const pending=deferred();const h=await harness(t,{ids:new Map([[actor,[business]],[other,[]]]),override:c=>c.url.endsWith('/saved-providers/comparison')?pending.promise:undefined});
 await h.press('Show saved providers');await h.press('Compare journey prices');await h.switchActor(other);
 await act(async()=>pending.resolve({data:{items:[{provider:{...provider(),businessName:'OLD PRIVATE RESULT'},price:null,package:null}],total:1,page:1,pageSize:20,expiresAt:new Date(Date.now()+60000).toISOString(),message:'old',details:{category:'recovery'},routeMiles:null,attribution:null}}));
 assert.doesNotMatch(h.text(),/OLD PRIVATE RESULT/);assert.equal(h.current.ids.size,0);
});
test('sign-out restores public discovery and retained Saved toggle cannot reopen private view',async t=>{
 const h=await harness(t,{ids:new Map([[actor,[business]]])});const retained=h.button('Show saved providers').props.onPress;
 await h.press('Show saved providers');await h.switchActor(null);await act(async()=>retained());
 assert.ok(h.button('Sign in to use saved providers'));assert.doesNotMatch(h.text(),/Showing providers saved for your account/);assert.equal(h.state.calls.at(-1).url.startsWith('/services/marketplace/providers?'),true);
});
test('management pages expose only current public names and allow removal of opaque own IDs',async t=>{
 const ids=Array.from({length:21},(_,i)=>'20000000-0000-4000-8000-'+String(i+1).padStart(12,'0'));const h=await harness(t,{ids:new Map([[actor,ids]])});
 await h.press('Manage saved providers (21)');assert.equal(h.buttons('Remove').length,20);assert.match(h.text(),/Saved provider 2/);assert.doesNotMatch(h.text(),/Unavailable saved provider/);
 await h.press('Next saved entries');assert.equal(h.buttons('Remove').length,1);assert.match(h.text(),/Saved provider 21/);
 await h.press('Remove');assert.equal(h.writes()[0].url.endsWith(ids[20]),true);assert.equal(h.current.ids.size,20);
});
test('guest business service review and Save return preserve chosen service and journey',async t=>{
 const h=await harness(t,{signedIn:false,auth:{user:null,isAuthenticated:false,authInitialized:true,isLoading:false,authRecovery:null},workspace:{version:1,userId:null,selected:null}});
 await h.press('View provider and get quote');await h.press('Sign in to save provider');await act(async()=>h.renderer.root.findByType('Review').props.onSignIn());
 assert.equal(h.state.returns.length,2);for(const value of h.state.returns){assert.equal(value.category,'recovery');assert.equal(value.businessUserId,providerUser);assert.equal(value.listingId,entry.listingId);assert.equal(value.vehicleCondition,'DAMAGED')}
 assert.equal(h.writes().length,0);
});
test('provider detail saves canonical business ID and has explicit refresh recovery',async t=>{
 const h=await harness(t);await h.press('View provider and get quote');await h.press('Save provider');
 assert.equal(h.writes()[0].url.endsWith(business),true);assert.equal(h.writes()[0].url.includes(providerUser),false);assert.ok(h.button('Refresh saved providers'));
});
test('failed private-list loading disables writes until successful explicit refresh',async t=>{
 let fail=true;const h=await harness(t,{override:c=>c.url==='/services/marketplace/saved-providers'&&fail?Promise.reject(Error('Read unavailable')):undefined});
 assert.equal(h.button('Save provider').props.disabled,true);assert.equal(h.button('Show saved providers').props.disabled,true);fail=false;await h.press('Refresh saved providers');await h.press('Save provider');assert.equal(h.writes().length,1);
});
test('500 bookmark cap blocks additions but keeps existing removal available',async t=>{
 const ids=Array.from({length:500},(_,i)=>'20000000-0000-4000-8000-'+String(i+1).padStart(12,'0'));const h=await harness(t,{hookOnly:true,ids:new Map([[actor,ids]])});
 await act(async()=>h.current.setSaved('20000000-0000-4000-8000-000000000999',true,actor));assert.equal(h.writes().length,0);assert.match(h.current.error,/500/);
 await act(async()=>h.current.setSaved(business,false,actor));assert.equal(h.writes().length,1);assert.equal(h.current.ids.size,499);
});

for(const count of [0,1]) test('heading and footer agree for '+count+' marketplace results',async t=>{
 const h=await harness(t,{rows:count?[provider()]:[]});
 const check=noun=>{
  const labels=h.renderer.root.findAllByType('Text').map(n=>n.children.join('')).filter(v=>v.startsWith('Page 1')&&v.includes(' matching '));
  assert.equal(labels.length,2);
  for(const label of labels)assert.ok(label.endsWith(count+' matching '+noun),label);
 };
 check(count?'provider':'providers');
 await h.press('Compare journey prices');
 check(count?'price':'prices');
});

test('review refresh reloads the canonical provider rating without altering personal bookmarks or purchase context',async t=>{
 const h=await harness(t,{ids:new Map([[actor,[business]]])});
 await h.press('View provider and get quote');
 assert.equal(h.renderer.root.findByType('Review').props.profileUserId,providerUser);
 assert.match(h.text(),/No account reviews yet/);
 h.state.override=c=>{
  if(c.url==='/profiles/'+providerUser)return {data:{id:providerUser,displayName:'Visible provider',accountLabel:'Business',business:{id:business,companyName:'Visible provider'},rating:{average:4.5,count:2},badges:[]}};
 };
 h.state.rows=[{...provider(),rating:{average:4.5,count:2}}];
 await act(async()=>h.renderer.root.findByType('Review').props.onSaved());
 assert.match(h.text(),/Overall account rating 4\.5\/5 \(2 reviews\)/);
 assert.equal(h.renderer.root.findByType('Review').props.profileUserId,providerUser);
 assert.equal(h.renderer.root.findByType('Quote').props.initial.listingId,entry.listingId);
 assert.equal(h.current.ids.has(business),true);
 assert.equal(h.writes().length,0);
 assert.equal(h.state.calls.filter(c=>c.url==='/profiles/'+providerUser).length,2);
});
