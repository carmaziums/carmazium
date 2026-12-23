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
function provider(category,id='current'){return {id,businessUserId:'owner',businessId:'business',businessName:'Example provider',category,logo:null,description:'Synthetic',collectionCoverage:{kind:'UK_NATIONWIDE'},destinationCoverage:{kind:'UK_NATIONWIDE'},pricing:null,inspectionPackages:[],rating:null};}
async function harness(t,{mode='native',category='recovery',condition='RUNNING',saved,override}={}){
 let renderer,key=1,initialCondition=condition;const calls=[],cache=new Map(),stored=[],events=new Map();
 const result=(id='current',page=1)=>({data:{items:[provider(category,id)],total:21,page,pageSize:20}});
 const api=async(path,options={})=>{calls.push({path,body:options.body?JSON.parse(options.body):null});if(override){const value=override(path,options,result);if(value!==undefined)return value;}if(path==='/profiles/owner')return {data:{id:'owner',displayName:'Example provider',accountLabel:'Business',business:{id:'business',companyName:'Example provider'},rating:{average:0,count:0},badges:[]}};if(path.includes('/comparison'))return {data:{items:[],total:0,page:1,pageSize:20,expiresAt:new Date(Date.now()+60000).toISOString(),details:JSON.parse(options.body),message:'Compared',routeMiles:null,attribution:null}};return result('current',Number(new URL(path,'http://fixture').searchParams.get('page')||1));};
 const document={body:{},activeElement:null,addEventListener:(event,fn)=>events.set(event,fn),removeEventListener:event=>events.delete(event)};
 const window={scrollY:0,scrollTo(){},addEventListener:(event,fn)=>events.set(event,fn),removeEventListener:event=>events.delete(event)};
 function load(file){if(cache.has(file))return cache.get(file);const exports={};cache.set(file,exports);const code=ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.React,esModuleInterop:true,target:ts.ScriptTarget.ES2022}}).outputText;
 runInNewContext(code,{exports,React,Error,Date,URL,URLSearchParams,document,window,sessionStorage:{getItem:()=>saved?JSON.stringify(saved):null,setItem:(name,value)=>stored.push({name,value:JSON.parse(value)})},requestAnimationFrame:fn=>(fn(),1),cancelAnimationFrame(){},setTimeout:()=>1,clearTimeout(){},setInterval:()=>1,clearInterval(){},process:{env:{}},require:name=>{
  if(name==='next/link')return props=>React.createElement('a',props);
  if(name.endsWith('/useSavedProviders'))return {useSavedProviders:()=>({actorId:null,authLoading:true,ready:false,loading:false,ids:new Set(),pending:new Set(),uncertain:new Set(),version:0,generation:0,error:'',refresh:async()=>{},setSaved:async()=>{},isCurrent:()=>false})};
  if(name==='react')return React;if(name==='react-native')return {View:'View',Text:'Text',TextInput:'TextInput',ScrollView:'ScrollView',StyleSheet:{create:x=>x},useWindowDimensions:()=>({width:390,fontScale:1}),Share:{share(){}}};
  if(name==='lucide-react')return new Proxy({},{get:()=>()=>null});if(name.endsWith('/apiClient'))return {apiClient:api};
  if(name.endsWith('/colors'))return {Colors:{}};if(name.endsWith('/Button'))return {Button:p=>React.createElement(mode==='native'?'Button':'button',p)};
  if(name.endsWith('/ResponsiveFilterPanel'))return {ResponsiveFilterPanel:p=>React.createElement('aside',null,p.children)};
  if(name.endsWith('/ListPickerSheet'))return {ListPickerSheet:p=>React.createElement('Picker',p)};
  if(name.endsWith('/ProfileImagePresentation'))return {PresentedProfileImage:()=>null};
  if(name.endsWith('/ProfileReviewForm'))return {ProfileReviewForm:()=>null};
  if(name==='./NativeQuotation')return {NativeQuotation:p=>React.createElement('Quote',p)};
  if(name==='./ProviderLocationFilters')return {ProviderLocationFilters:()=>null};
  if(name==='./ProviderCard')return {ProviderCard:p=>React.createElement('a',{'data-provider':p.provider.id,href:'?'+p.journey})};
  const target=name.startsWith('@/')?resolve(web,name.slice(2)):resolve(dirname(file),name);for(const ext of ['.tsx','.ts'])if(existsSync(target+ext))return load(target+ext);throw Error('Unexpected '+name);
 }});return exports;}
 const Component=mode==='native'?load(resolve(native,'components/marketplace/NativeMarketplace.tsx')).NativeMarketplace:load(resolve(web,'components/tradexchange/marketplace/ServiceMarketplace.tsx')).ServiceMarketplace;
 const props=()=>mode==='native'?{key,initial:{category,collectionPostcode:'B1 1AA',destinationPostcode:'B2 4QA',vehicleType:'CAR',vehicleCondition:initialCondition},signedIn:true,allowedCategories:["delivery","collection","recovery","inspection"],onSignIn(){},onClose(){},onBooked(){}}:{key,initialCategory:category};
 await act(async()=>{renderer=create(React.createElement(Component,props()))});t.after(async()=>act(async()=>renderer.unmount()));
 const form=()=>renderer.root.findAllByType('form').find(n=>!n.props.onChange);
 const button=label=>renderer.root.findAllByType(mode==='native'?'Button':'button').find(n=>(n.props.label||n.props.children)===label);
 const choose=async(label,value)=>act(async()=>{if(mode==='native'){const picker=renderer.root.findAllByType('Picker').find(n=>n.props.title===label);const labels={RUNNING:'Running and driveable',NON_RUNNING:'Non-running',DAMAGED:'Damaged',inspection:'Vehicle inspection',recovery:'Vehicle recovery'};picker.props.onChange([labels[value]||value]);}else{const item=form().findAllByType('label').find(n=>n.children[0]===label);item.findByType('select').props.onChange({target:{value}});}});
 const browse=async()=>act(async()=>mode==='native'?button('Find providers').props.onPress():form().props.onSubmit({preventDefault(){}}));
 return {renderer,calls,stored,result,button,choose,browse,text:()=>JSON.stringify(renderer.toJSON()),listCalls:()=>calls.filter(c=>c.path.startsWith('/services/marketplace/providers')),
  page:async()=>act(async()=>button(mode==='native'?'Next page':'Next').props[mode==='native'?'onPress':'onClick']()),
  persist:()=>events.get('scroll')?.(),remount:async next=>act(async()=>{initialCondition=next;key++;renderer.update(React.createElement(Component,props()))})};
}
for(const category of ['delivery','collection','recovery'])for(const condition of ['RUNNING','NON_RUNNING','DAMAGED'])test('native '+category+' Find providers sends selected '+condition+' through paging',async t=>{
 const h=await harness(t,{category,condition});assert.equal(new URL(h.listCalls()[0].path,'http://fixture').searchParams.get('vehicleCondition'),condition);
 await h.browse();await h.page();for(const c of h.listCalls())assert.equal(new URL(c.path,'http://fixture').searchParams.get('vehicleCondition'),condition);assert.equal(new URL(h.listCalls().at(-1).path,'http://fixture').searchParams.get('page'),'2');
});
test('native inspection omits the retained transport condition',async t=>{
 const h=await harness(t,{category:'inspection',condition:'NON_RUNNING'});await h.browse();assert.ok(h.listCalls().every(c=>!new URL(c.path,'http://fixture').searchParams.has('vehicleCondition')));
});
test('native invalid entry condition fails closed before discovery',async t=>{
 const h=await harness(t,{condition:'UNKNOWN'});assert.equal(h.listCalls().length,0);assert.match(h.text(),/Choose a valid vehicle condition/);
});
test('native condition edit clears old results and rejects the late previous condition',async t=>{
 const pending=deferred();let old=true;const h=await harness(t,{override:(path,o,result)=>path.includes('/providers')&&old?pending.promise:undefined});
 await h.choose('Vehicle condition','NON_RUNNING');old=false;await h.browse();await act(async()=>pending.resolve(h.result('obsolete-running')));
 assert.doesNotMatch(h.text(),/obsolete-running/);assert.equal(new URL(h.listCalls().at(-1).path,'http://fixture').searchParams.get('vehicleCondition'),'NON_RUNNING');
});
test('native account remount ignores prior discovery and uses the new entry condition',async t=>{
 const pending=deferred();let old=true;const h=await harness(t,{override:path=>path.includes('/providers')&&old?pending.promise:undefined});old=false;await h.remount('DAMAGED');await act(async()=>pending.resolve(h.result('prior-account')));
 assert.doesNotMatch(h.text(),/prior-account/);assert.equal(new URL(h.listCalls().at(-1).path,'http://fixture').searchParams.get('vehicleCondition'),'DAMAGED');
});
test('native selected provider retains the discovery condition for quotation',async t=>{
 const h=await harness(t,{condition:'NON_RUNNING'});await act(async()=>h.button('View provider and get quote').props.onPress());assert.equal(h.renderer.root.findByType('Quote').props.initial.vehicleCondition,'NON_RUNNING');
});
test('web discovery remains unfiltered until explicit condition selection, then retains pagination and handoff',async t=>{
 const h=await harness(t,{mode:'web'});assert.equal(new URL(h.listCalls()[0].path,'http://fixture').searchParams.has('vehicleCondition'),false);
 await h.choose('Vehicle condition','NON_RUNNING');await h.browse();await h.page();for(const c of h.listCalls().slice(1))assert.equal(new URL(c.path,'http://fixture').searchParams.get('vehicleCondition'),'NON_RUNNING');
 assert.ok(h.renderer.root.findAllByType('a').every(n=>new URLSearchParams(n.props.href.slice(1)).get('vehicleCondition')==='NON_RUNNING'));
 const comparison=h.renderer.root.findAllByType('form').find(n=>n.props.onChange);const condition=comparison.findAllByType('label').find(n=>n.children[0]==='Vehicle condition').findByType('select');assert.equal(condition.props.value,'NON_RUNNING');
 h.persist();assert.ok(h.stored.some(s=>new URLSearchParams(s.value.query).get('vehicleCondition')==='NON_RUNNING'));
});
test('web saved condition restores visibly; clear removes it and inspection excludes it',async t=>{
 const h=await harness(t,{mode:'web',saved:{query:'category=recovery&page=2&vehicleCondition=DAMAGED',view:'list',scroll:0}});
 const filter=h.renderer.root.findByType('aside').findAllByType('label').find(n=>n.children[0]==='Vehicle condition').findByType('select');assert.equal(filter.props.value,'DAMAGED');
 await act(async()=>h.button('Clear filters').props.onClick());assert.equal(new URL(h.listCalls().at(-1).path,'http://fixture').searchParams.has('vehicleCondition'),false);
 await h.choose('Vehicle condition','NON_RUNNING');await h.choose('Service','inspection');await h.browse();assert.equal(new URL(h.listCalls().at(-1).path,'http://fixture').searchParams.has('vehicleCondition'),false);
});
test('web replacement condition response cannot be overwritten by an older filter request',async t=>{
 const pending=deferred();let delay=false;const h=await harness(t,{mode:'web',override:path=>path.includes('/providers')&&delay?pending.promise:undefined});
 delay=true;await h.choose('Vehicle condition','RUNNING');await h.browse();delay=false;await h.choose('Vehicle condition','DAMAGED');await h.browse();await act(async()=>pending.resolve(h.result('obsolete-running')));
 assert.doesNotMatch(h.text(),/obsolete-running/);assert.equal(new URL(h.listCalls().at(-1).path,'http://fixture').searchParams.get('vehicleCondition'),'DAMAGED');
});

test('web account remount cannot accept a prior pending condition result',async t=>{
 const pending=deferred();let delay=false;const h=await harness(t,{mode:'web',override:path=>path.includes('/providers')&&delay?pending.promise:undefined});
 delay=true;await h.choose('Vehicle condition','NON_RUNNING');await h.browse();delay=false;await h.remount('RUNNING');await act(async()=>pending.resolve(h.result('prior-account')));
 assert.doesNotMatch(h.text(),/prior-account/);assert.equal(new URL(h.listCalls().at(-1).path,'http://fixture').searchParams.has('vehicleCondition'),false);
});

test('web unknown saved condition is removed from the visible filter and outgoing query',async t=>{
 const h=await harness(t,{mode:'web',saved:{query:'category=recovery&page=1&vehicleCondition=UNKNOWN',view:'grid',scroll:0}});
 const filter=h.renderer.root.findByType('aside').findAllByType('label').find(n=>n.children[0]==='Vehicle condition').findByType('select');assert.equal(filter.props.value,'');
 assert.ok(h.listCalls().every(c=>!new URL(c.path,'http://fixture').searchParams.has('vehicleCondition')));
});

test('native comparison pages share the price order and a fresh search starts independently',async t=>{
 const version='b'.repeat(64),calls=[];
 const h=await harness(t,{category:'delivery',condition:'RUNNING',override:(path,options)=>{
  if(!path.includes('/comparison'))return;
  const body=JSON.parse(options.body);calls.push(body);
  return {data:{items:[],total:21,page:Number(body.page),pageSize:20,comparisonVersion:version,expiresAt:new Date(Date.now()+60000).toISOString(),details:body,message:'Compared',routeMiles:null,attribution:null}};
 }});
 const press=label=>act(async()=>h.button(label).props.onPress());
 await press('Compare journey prices');await press('Next page');await press('Previous page');await press('Compare journey prices');
 assert.deepEqual(calls.map(c=>c.comparisonVersion),[undefined,version,version,undefined]);
});
