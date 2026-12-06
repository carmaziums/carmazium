import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const root=path.resolve(import.meta.dirname,'../../..'),native=path.resolve(import.meta.dirname,'..');
const actor='10000000-0000-4000-8000-000000000001',other='10000000-0000-4000-8000-000000000002',business='20000000-0000-4000-8000-000000000001',second='20000000-0000-4000-8000-000000000002';
const clone=value=>JSON.parse(JSON.stringify(value));
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return{promise,resolve,reject}};
const provider=(id=business)=>({id:'30000000-0000-4000-8000-000000000001',businessId:id,businessUserId:'40000000-0000-4000-8000-000000000001',businessName:'Public provider',category:'delivery',logo:null,description:'Public description',collectionCoverage:{kind:'UK_NATIONWIDE'},destinationCoverage:{kind:'UK_NATIONWIDE'},pricing:null,inspectionPackages:[],rating:null,verified:true});
function harness(options={}){
 const state={auth:{user:{id:actor},profile:{id:actor},loading:false},ids:[],calls:[],rows:[provider()],storage:[],...options},cache=new Map();
 const document={body:{},activeElement:null,addEventListener(){},removeEventListener(){}},window={scrollY:0,scrollTo(){},addEventListener(){},removeEventListener(){}};
 async function apiClient(url,request={}){
  const call={url,request};state.calls.push(call);
  if(url==='/services/marketplace/saved-providers')return state.readHook?state.readHook():{data:{businessIds:[...state.ids]}};
  if(['/PUT','/DELETE'].includes('/'+request.method)&&url.startsWith('/services/marketplace/saved-providers/')){
   if(state.writeHook)return state.writeHook(url,request);
   const businessId=url.split('/').at(-1),saved=request.method==='PUT';
   state.ids=saved?[...new Set([...state.ids,businessId])]:state.ids.filter(id=>id!==businessId);
   return{data:{businessId,saved}};
  }
  if(url.endsWith('/comparison')){
   if(state.compareHook)return state.compareHook(url,request);
   return{data:{items:state.rows.map(p=>({provider:p,price:{grossPence:5000},package:null})),total:state.rows.length,page:1,pageSize:20,expiresAt:new Date(Date.now()+60000).toISOString(),details:JSON.parse(request.body),routeMiles:null,attribution:null,message:'Current comparison'}};
  }
  if(url.includes('/providers?')){
   if(state.providersHook)return state.providersHook(url,request);
   return{data:{items:state.rows,total:state.rows.length,page:Number(new URL(url,'https://fixture').searchParams.get('page')||1),pageSize:20}};
  }
  throw Error('Unexpected request '+url);
 }
 function load(relative){
  const filename=path.resolve(root,relative);if(cache.has(filename))return cache.get(filename);const exports={};cache.set(filename,exports);
  const code=ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.React,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
  function req(name){
   if(name==='react')return React;
   if(name==='next/link')return {__esModule:true,default:props=>React.createElement('a',props)};
   if(name==='lucide-react')return new Proxy({},{get:()=>()=>null});
   if(name==='@/context/AuthContext')return{useAuth:()=>state.auth};
   if(name.endsWith('/apiClient'))return{apiClient};
   if(name.endsWith('/Button'))return{Button:props=>React.createElement('button',props)};
   if(name.endsWith('/ResponsiveFilterPanel'))return{ResponsiveFilterPanel:props=>React.createElement('aside',null,props.children)};
   if(name.endsWith('/ProviderLocationFilters'))return{ProviderLocationFilters:()=>null};
   if(name.endsWith('/QuotationPriceBreakdown'))return{QuotationPriceBreakdown:()=>null};
   if(name.endsWith('/RoutingAttribution'))return{RoutingAttribution:()=>null};
   const target=name.startsWith('@/')?path.resolve(root,'src',name.slice(2)):path.resolve(path.dirname(filename),name);
   for(const ext of ['.ts','.tsx'])if(fs.existsSync(target+ext))return load(path.relative(root,target+ext));
   throw Error('Unexpected module '+name);
  }
  new Function('exports','require','React','URLSearchParams','document','window','sessionStorage','requestAnimationFrame','cancelAnimationFrame','setTimeout','clearTimeout',code)(exports,req,React,URLSearchParams,document,window,{getItem:()=>state.previousSearch??null,setItem:(...args)=>state.storage.push(args)},fn=>(state.hidden?1:(fn(),1)),()=>{},()=>1,()=>{});
  return exports;
 }
 const helper=()=>load('src/lib/tradeMarketplace.ts');
 return{state,load,helper,async mount(kind='hook',props={}){
  let Component;
  if(kind==='hook')Component=()=>React.createElement('controller',{value:load('src/lib/useSavedProviders.ts').useSavedProviders()});
  else if(kind==='directory')Component=load('src/components/tradexchange/marketplace/ServiceMarketplace.tsx').ServiceMarketplace;
  else if(kind==='comparison')Component=load('src/components/tradexchange/marketplace/MarketplaceComparison.tsx').MarketplaceComparison;
  else Component=load('src/components/tradexchange/marketplace/'+kind+'.tsx')[kind];
  let tree;await act(async()=>{tree=create(React.createElement(Component,props))});
  return{tree,control:()=>tree.root.findByType('controller').props.value,text:()=>JSON.stringify(tree.toJSON()),async update(next=props){props=next;await act(async()=>tree.update(React.createElement(Component,props)))},async close(){await act(async()=>tree.unmount())}};
 }};
}
const writes=h=>h.state.calls.filter(c=>['PUT','DELETE'].includes(c.request.method));
const buttons=v=>v.tree.root.findAllByType('button');
const button=(v,text)=>buttons(v).find(n=>n.props.children===text);
const savedController=(overrides={})=>({actorId:actor,authLoading:false,ready:true,loading:false,ids:new Set(),pending:new Set(),uncertain:new Set(),version:1,generation:0,error:'',isCurrent:id=>id===actor,refresh:async()=>{},setSaved:async()=>{},...overrides});

test('shared mutations use business ID and exact actor-bound body, with verified terminal response',async()=>{
 const h=harness(),api=h.helper();assert.deepEqual(await api.saveProvider(business,actor),{businessId:business,saved:true});
 assert.deepEqual(await api.removeSavedProvider(business,actor),{businessId:business,saved:false});
 for(const [index,method] of ['PUT','DELETE'].entries()){const call=writes(h)[index];assert.equal(call.url,'/services/marketplace/saved-providers/'+business);assert.equal(call.request.method,method);assert.deepEqual(JSON.parse(call.request.body),{expectedActorId:actor})}
 for(const data of [{businessId:second,saved:true},{businessId:business,saved:'true'},{businessId:business,saved:false},null]){
  h.state.writeHook=async()=>({data});await assert.rejects(api.saveProvider(business,actor),/could not be confirmed/);
 }
 const before=h.state.calls.length;await assert.rejects(api.saveProvider('revision',actor));await assert.rejects(api.saveProvider(business,'employer'));assert.equal(h.state.calls.length,before);
});
test('saved ID lists are bounded unique UUIDs with no unchecked payload returned',async()=>{
 const h=harness(),api=h.helper();
 for(const businessIds of [[business,business],['not-a-uuid'],[null],Array.from({length:501},(_,i)=>'20000000-0000-4000-8000-'+String(i).padStart(12,'0'))]){
  h.state.readHook=async()=>({data:{businessIds}});await assert.rejects(api.loadSavedProviders(actor),/could not be verified/);
 }
 h.state.readHook=async()=>({data:{businessIds:[business],privateExtra:'ignored'}});
 assert.deepEqual(await api.loadSavedProviders(actor),{businessIds:[business]});
});
test('private saved directory/comparison use dedicated endpoints without injecting scope into normal filters',async()=>{
 const h=harness(),api=h.helper(),query=new URLSearchParams({category:'delivery',page:'2',vehicleCondition:'DAMAGED'}),body={category:'delivery',collectionPostcode:'B1 1AA',destinationPostcode:'B2 4QA',vehicleType:'CAR'};
 await api.findSavedProviders(query,actor);await api.compareSavedProviders(body,actor);
 assert.equal(h.state.calls[0].url,'/services/marketplace/saved-providers/providers?'+query);
 assert.equal(h.state.calls[1].url,'/services/marketplace/saved-providers/comparison');assert.deepEqual(JSON.parse(h.state.calls[1].request.body),body);
 const nativeApi=h.load(path.relative(root,path.join(native,'src/lib/tradeMarketplace.ts')));
 h.state.calls=[];await nativeApi.loadSavedProviders(actor);await nativeApi.saveProvider(business,actor);await nativeApi.findSavedProviders(query,actor);await nativeApi.compareSavedProviders(body,actor);
 assert.ok(h.state.calls.every(call=>call.request.expectedActorId===actor));assert.equal(h.state.calls.at(-1).request.timeoutMs,30000);
});
test('guest does not read or write bookmarks and sign-in does not auto-save',async()=>{
 const h=harness({auth:{user:null,profile:null,loading:false}}),view=await h.mount();
 assert.equal(h.state.calls.length,0);await act(async()=>view.control().setSaved(business,true,actor));assert.equal(writes(h).length,0);
 h.state.auth={user:{id:actor},profile:{id:actor},loading:false};await view.update();
 assert.equal(h.state.calls.length,1);assert.equal(writes(h).length,0);await view.close();
});
test('one actor read supports duplicate cards and same-ID single-flight while different IDs can proceed',async()=>{
 const h=harness(),view=await h.mount(),first=deferred(),next=deferred();
 h.state.writeHook=(url)=>url.endsWith(business)?first.promise:next.promise;
 const stale=view.control();await act(async()=>{void stale.setSaved(business,true,actor);void stale.setSaved(business,true,actor);void stale.setSaved(second,true,actor)});
 assert.equal(writes(h).length,2);assert.equal(view.control().pending.size,2);
 await act(async()=>next.resolve({data:{businessId:second,saved:true}}));await act(async()=>first.resolve({data:{businessId:business,saved:true}}));
 assert.deepEqual([...view.control().ids].sort(),[business,second]);assert.equal(view.control().pending.size,0);
 await act(async()=>stale.setSaved(business,true,actor));assert.equal(writes(h).length,2);await view.close();
});
test('uncertain mutation latches before React commit and requires an explicit refresh',async()=>{
 const h=harness(),view=await h.mount();h.state.writeHook=async()=>{throw Error('response lost')};const stale=view.control();
 await act(async()=>{await stale.setSaved(business,true,actor);await stale.setSaved(business,true,actor)});
 assert.equal(writes(h).length,1);assert.ok(view.control().uncertain.has(business));assert.equal(view.control().ids.has(business),false);
 delete h.state.writeHook;h.state.ids=[business];await act(async()=>view.control().refresh());
 assert.equal(view.control().uncertain.size,0);assert.equal(view.control().ids.has(business),true);
 await act(async()=>view.control().setSaved(business,false,actor));assert.equal(writes(h).length,2);await view.close();
});
test('refresh cannot race an in-flight write into restoring obsolete membership',async()=>{
 const h=harness(),view=await h.mount(),pending=deferred();h.state.writeHook=()=>pending.promise;
 await act(async()=>{void view.control().setSaved(business,true,actor);void view.control().refresh()});
 assert.equal(h.state.calls.filter(c=>c.url==='/services/marketplace/saved-providers').length,1);
 await act(async()=>pending.resolve({data:{businessId:business,saved:true}}));assert.equal(view.control().ids.has(business),true);await view.close();
});
test('account changes immediately hide old IDs and ignore old reads and retained writes',async()=>{
 const h=harness({ids:[business]}),view=await h.mount(),old=view.control(),pending=deferred();
 h.state.readHook=()=>pending.promise;h.state.auth={user:{id:other},profile:{id:other},loading:false};await view.update();
 assert.equal(view.control().ids.size,0);assert.equal(view.control().isCurrent(actor),false);
 await act(async()=>old.setSaved(second,true,actor));assert.equal(writes(h).length,0);
 await act(async()=>pending.resolve({data:{businessIds:[second]}}));assert.deepEqual([...view.control().ids],[second]);await view.close();
});
test('A-to-B-to-A cannot accept old in-flight mutation results or old generation checks',async()=>{
 const h=harness(),view=await h.mount(),old=view.control(),pending=deferred();h.state.writeHook=()=>pending.promise;
 await act(async()=>{void old.setSaved(business,true,actor)});
 h.state.auth={user:{id:other},profile:{id:other},loading:false};await view.update();
 h.state.auth={user:{id:actor},profile:{id:actor},loading:false};await view.update();
 assert.equal(old.isCurrent(actor),false);assert.equal(view.control().ids.size,0);
 await act(async()=>pending.resolve({data:{businessId:business,saved:true}}));assert.equal(view.control().ids.size,0);await view.close();
});
test('unmount prevents late read/write state acceptance',async()=>{
 const h=harness(),view=await h.mount(),old=view.control(),pending=deferred();h.state.writeHook=()=>pending.promise;
 await act(async()=>{void old.setSaved(business,true,actor)});await view.close();assert.equal(old.isCurrent(actor),false);
 await act(async()=>pending.resolve({data:{businessId:business,saved:true}}));assert.equal(writes(h).length,1);
});
test('500 saved providers blocks an additional save without blocking explicit removal',async()=>{
 const ids=Array.from({length:500},(_,i)=>'20000000-0000-4000-8000-'+String(i).padStart(12,'0')),h=harness({ids}),view=await h.mount();
 await act(async()=>view.control().setSaved('20000000-0000-4000-8000-999999999999',true,actor));assert.equal(writes(h).length,0);assert.match(view.control().error,/500/);
 await act(async()=>view.control().setSaved(ids[0],false,actor));assert.equal(writes(h).length,1);assert.equal(view.control().ids.size,499);await view.close();
});
test('save button is separate from profile link and guest return preserves selected journey without auto-save',async()=>{
 const h=harness(),saved=savedController({actorId:null}),journey='vehicleType=CAR&vehicleCondition=DAMAGED';
 const view=await h.mount('ProviderCard',{provider:provider(),journey,saved});
 const links=view.tree.root.findAllByType('a');assert.equal(links.length,2);
 const signIn=links.find(n=>n.props.href.startsWith('/auth/login'));
 assert.equal(new URL(signIn.props.href,'https://fixture').searchParams.get('redirect'),'/profile/'+provider().businessUserId+'?'+journey+'#service-delivery');
 assert.equal(links[0].findAllByType('button').length,0);assert.equal(writes(h).length,0);await view.close();
});
test('management exposes all own entries in20-sized pages without inferring hidden identities',async()=>{
 const ids=Array.from({length:21},(_,i)=>'20000000-0000-4000-8000-'+String(i).padStart(12,'0')),removed=[];
 const h=harness(),saved=savedController({ids:new Set(ids),setSaved:async(...args)=>removed.push(args)});
 const view=await h.mount('SavedProvidersManager',{saved,visibleProviders:[provider(ids[0])]});
 assert.equal(view.tree.root.findAllByType('li').length,20);assert.match(view.text(),/Public provider|Details are not shown/);assert.doesNotMatch(view.text(),/Unavailable saved provider/);
 await act(async()=>button(view,'Next saved entries').props.onClick());assert.equal(view.tree.root.findAllByType('li').length,1);
 await act(async()=>button(view,'Remove').props.onClick());assert.deepEqual(removed,[[ids[20],false,actor]]);await view.close();
});
test('directory Saved filter uses private server filtering and clears old private results on account change',async()=>{
 const h=harness({ids:[business]}),view=await h.mount('directory');
 await act(async()=>button(view,'Saved providers').props.onClick());
 assert.ok(h.state.calls.some(c=>c.url.startsWith('/services/marketplace/saved-providers/providers?')));
 const pending=deferred();h.state.providersHook=url=>url.includes('/saved-providers/')?pending.promise:{data:{items:[],total:0,page:1,pageSize:20}};
 h.state.auth={user:{id:other},profile:{id:other},loading:false};h.state.ids=[];await view.update();
 assert.doesNotMatch(view.text(),/Public description/);
 await act(async()=>pending.resolve({data:{items:[{...provider(),description:'old-private-result'}],total:1,page:1,pageSize:20}}));
 // This response belongs to the new actor's current fetch; an older actor is tested by a captured pending request below.
 await view.close();
});
test('late saved-directory response from the previous actor cannot appear after switching accounts',async()=>{
 const h=harness({ids:[business]}),view=await h.mount('directory'),pending=deferred();let old=true;
 h.state.providersHook=url=>url.includes('/saved-providers/')&&old?pending.promise:{data:{items:[],total:0,page:1,pageSize:20}};
 await act(async()=>button(view,'Saved providers').props.onClick());old=false;
 h.state.auth={user:{id:other},profile:{id:other},loading:false};h.state.ids=[];await view.update();
 await act(async()=>pending.resolve({data:{items:[{...provider(),description:'old-private-result'}],total:1,page:1,pageSize:20}}));
 assert.doesNotMatch(view.text(),/old-private-result/);await view.close();
});
test('saved comparison uses dedicated endpoint and rejects late account or filter scope',async()=>{
 const h=harness(),query=new URLSearchParams({category:'delivery',collectionPostcode:'B1 1AA',destinationPostcode:'B2 4QA',vehicleType:'CAR'}),saved=savedController(),view=await h.mount('comparison',{query,saved,savedOnly:true}),pending=deferred();
 h.state.compareHook=()=>pending.promise;
 await act(async()=>view.tree.root.findByType('form').props.onSubmit({preventDefault(){}}));
 assert.equal(h.state.calls[0].url,'/services/marketplace/saved-providers/comparison');
 await view.update({query,saved:savedController({actorId:other,generation:1,isCurrent:id=>id===other}),savedOnly:true});
 await act(async()=>pending.resolve({data:{items:[],total:0,page:1,pageSize:20,expiresAt:new Date(Date.now()+60000).toISOString(),details:{category:'delivery',collectionPostcode:'B1 1AA',destinationPostcode:'B2 4QA',vehicleType:'CAR'},message:'old private comparison',routeMiles:null,attribution:null}}));
 assert.doesNotMatch(view.text(),/old private comparison/);await view.close();
});

test('retained save handler from the previous A session cannot mutate a later A generation',async()=>{
 const h=harness(),view=await h.mount(),old=view.control();
 h.state.auth={user:{id:other},profile:{id:other},loading:false};await view.update();
 h.state.auth={user:{id:actor},profile:{id:actor},loading:false};await view.update();
 await act(async()=>old.setSaved(business,true,actor));
 assert.equal(writes(h).length,0);
 await act(async()=>view.control().setSaved(business,true,actor));assert.equal(writes(h).length,1);
 const latest=view.control();await view.close();await latest.setSaved(second,true,actor);assert.equal(writes(h).length,1);
});

test('saved IDs follow the backend lowercase canonical UUID contract without case normalization',async()=>{
 const h=harness(),api=h.helper(),upper='ABCDEF00-0000-4000-8000-000000000001';
 await assert.rejects(api.saveProvider(upper,actor));assert.equal(h.state.calls.length,0);
 h.state.readHook=async()=>({data:{businessIds:[upper]}});await assert.rejects(api.loadSavedProviders(actor),/could not be verified/);
});

test('signing out of Saved view hides private entries and restores public discovery',async()=>{
 const h=harness({ids:[business]}),view=await h.mount('directory');
 await act(async()=>button(view,'Saved providers').props.onClick());assert.equal(button(view,'Saved providers').props['aria-pressed'],true);
 const retained=button(view,'Saved providers').props.onClick;h.state.auth={user:null,profile:null,loading:false};await view.update();await act(async()=>retained());
 assert.equal(button(view,'Saved providers').props['aria-pressed'],false);assert.equal(view.tree.root.findAllByType('details').length,0);
 assert.ok(h.state.calls.at(-1).url.startsWith('/services/marketplace/providers?'));assert.equal(writes(h).length,0);await view.close();
});

test('a hidden directory saves submitted filters before layout and keeps scroll only for the restored query',async()=>{
 const prior={query:'category=delivery&page=1&name=Earlier',view:'list',scroll:420};
 const h=harness({hidden:true,previousSearch:JSON.stringify(prior)}),view=await h.mount('directory');
 try {
  const latest=()=>JSON.parse(h.state.storage.at(-1)[1]);
  assert.deepEqual(latest(),prior);
  const input=view.tree.root.findAllByType('input').find(e=>e.props.value==='Earlier');
  await act(async()=>input.props.onChange({target:{value:'New provider'}}));
  assert.deepEqual(latest(),prior);
  await act(async()=>input.parent.parent.props.onSubmit({preventDefault(){}}));
  assert.equal(new URLSearchParams(latest().query).get('name'),'New provider');
  assert.equal(latest().scroll,0);
 } finally {await view.close()}
});
