import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const root = path.resolve(import.meta.dirname, '..');
const clone = value => JSON.parse(JSON.stringify(value));
const defer = () => { let resolve, reject; const promise = new Promise((a,b) => { resolve=a; reject=b; }); return {promise,resolve,reject}; };
const rule = () => ({version:'old',model:{kind:'MILEAGE',pencePerMile:125},billableLegs:['COLLECTION_TO_DESTINATION'],basePence:500,minimumPence:5000,discountTiming:'BEFORE_MINIMUM',tax:{mode:'INCLUSIVE',basisPoints:2000},charges:[{id:'charge-private',label:'Large vehicle',amountPence:1000,minimumIncludes:true}],discounts:[{id:'discount-private',label:'Small vehicle saving',kind:'PERCENT',basisPoints:500}]});
const config = () => ({schemaVersion:1,title:'Vehicle delivery',description:'Retained description',vehicleTypes:['CAR','VAN'],collectionCoverage:{kind:'POSTCODE_AREAS',areas:['B']},destinationCoverage:{kind:'UK_NATIONWIDE'},pricing:rule(),inspectionPackages:[],availability:{timeZone:'Europe/London',weekly:[{day:1,startMinute:540,endMinute:1020,capacity:2}],unavailableDates:[],bookingMode:'PROVIDER_CONFIRMED'}});
function harness(options={}) {
 const state={snapshot:{userId:'owner',selected:'dealer:business',version:7},auth:{user:{id:'owner',isDealerStaff:true}},focused:true,profile:{id:'owner',role:'DEALER',dealerProfile:{id:'business',userId:'owner',companyName:'Synthetic owner business'},contractorProfile:{id:'contractor',userId:'owner'}},mine:{profile:{id:'contractor'},capabilities:[{id:'delivery-cap',contractorId:'contractor',serviceType:'DELIVERY',status:'APPROVED'},{id:'inspection-cap',contractorId:'contractor',serviceType:'INSPECTION',status:'APPROVED'}]},rows:[],calls:[],alerts:[],focusTags:[],listener:null,...options};
 state.rows=options.rows??[{id:'delivery-r1',capabilityId:'delivery-cap',category:'delivery',revision:1,configuration:config()},{id:'recovery-r1',capabilityId:'delivery-cap',category:'recovery',revision:1,configuration:{...config(),pricing:{...rule(),model:{kind:'MILEAGE',pencePerMile:250}}}},{id:'inspection-r1',capabilityId:'inspection-cap',category:'inspection',revision:1,configuration:{...config(),title:'Inspection',pricing:null,inspectionPackages:[{id:'package',name:'Full inspection',description:'Retain',includedChecks:['Mechanics'],durationMinutes:60,vehicleTypes:['CAR'],pricing:{...rule(),model:{kind:'FIXED',pricePence:20000},billableLegs:[]}}]}}];
 const services={getPartnerProfile:async()=>{state.calls.push({kind:'profile'});return state.profileHook?await state.profileHook():clone(state.profile)},getMyCapabilities:async()=>{state.calls.push({kind:'capabilities'});return state.capabilityHook?await state.capabilityHook():clone(state.mine)}};
 async function apiClient(url,request={}) {
  state.calls.push({kind:request.method?'write':'offerings',url,request});
  if(url.endsWith('/readiness')) { const id=url.split('/').at(-2); return state.readinessHook?await state.readinessHook(id,request):{data:{revisionId:id,reasons:[],eligible:true}}; }
  if(url.endsWith('/publication')) { const id=url.split('/').at(-2); return state.publicationHook?await state.publicationHook(id,request):{data:{revisionId:id,published:JSON.parse(request.body).action==='PUBLISH'}}; }
  if(!request.method){if(state.loadHook)return state.loadHook();return {data:clone(state.rows)}}
  if(state.writeHook)return state.writeHook(url,request);
  const body=JSON.parse(request.body);let rows;
  if(url.endsWith('transport-settings')) rows=['delivery','collection','recovery'].map(category=>({id:category+'-saved',capabilityId:'delivery-cap',category,revision:body.expectedRevisions[category]+1,configuration:{...clone(body.settings.defaults),...clone(body.settings.overrides[category]??{}),title:'Vehicle '+category,...(category==='delivery'?{transportSettings:clone(body.settings)}:{})}}));
  else rows=[{id:'inspection-saved',capabilityId:'inspection-cap',category:'inspection',revision:body.expectedRevision+1,configuration:body.configuration}];
  state.rows=[...state.rows.filter(row=>!rows.some(next=>next.capabilityId===row.capabilityId&&next.category===row.category)),...rows];
  return {data:url.endsWith('transport-settings')?clone(rows):clone(rows[0])};
 }
 const cache=new Map();
 function load(relative) {
  const filename=path.resolve(root,relative);if(cache.has(filename))return cache.get(filename);const exports={};cache.set(filename,exports);
  const code=ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.React,esModuleInterop:true,target:ts.ScriptTarget.ES2022}}).outputText;
  function req(name) {
   if(name==='react')return React;
   if(name==='react-native')return {Text:'Text',View:'View',TextInput:'TextInput',TouchableOpacity:'Press',ScrollView:'ScrollView',ActivityIndicator:'Loading',findNodeHandle:node=>node?.fixtureNativeTag??null,AccessibilityInfo:{setAccessibilityFocus:tag=>state.focusTags.push(tag)},Alert:{alert:(...args)=>state.alerts.push(args)},StyleSheet:{create:x=>x}};
   if(name==='@react-navigation/native')return {useFocusEffect:callback=>React.useEffect(()=>state.focused?callback():undefined,[callback,state.focused]),useIsFocused:()=>state.focused};
   if(name.endsWith('/servicesApi'))return services;
   if(name.endsWith('/apiClient'))return {apiClient};
   if(name.endsWith('/tradeWorkspaceAdapter'))return {getWorkspaceSnapshot:()=>state.snapshot};
   if(name.endsWith('/useNativeWorkspace'))return {useNativeWorkspace:()=>state.snapshot};
   if(name.endsWith('/authStore'))return {useAuthStore:select=>select(state.auth)};
   if(name.endsWith('/WebsiteTopBar'))return {WebsiteTopBar:()=>React.createElement('TopBar')};
   if(name.endsWith('/MarketplaceFields'))return {marketStyles:{page:{},content:{},card:{},body:{},title:{},input:{minHeight:48}},MarketButton:props=>React.createElement('Button',props),MarketChoice:props=>React.createElement('Choice',props)};
   if(name.startsWith('.')){let target=path.resolve(path.dirname(filename),name);if(fs.existsSync(target+'.ts'))target+='.ts';else if(fs.existsSync(target+'.tsx'))target+='.tsx';return load(path.relative(root,target))}
   throw Error('Unexpected dependency '+name);
  }
  new Function('exports','require','process',code)(exports,req,{env:{EXPO_PUBLIC_TRADEXCHANGE_PROVIDER_DRAFTS_ENABLED:options.enabled===false?'false':'true',EXPO_PUBLIC_TRADEXCHANGE_MARKETPLACE_ENABLED:options.marketplace===false?'false':'true'}});
  return exports;
 }
 const navigation={navigate(){},goBack(){},dispatch:action=>state.calls.push({kind:'navigation',action}),addListener:(_name,listener)=>{state.listener=listener;return()=>{state.listener=null}}};
 return {state,load,navigation,scope:()=>({...state.snapshot}),async mount(name='screen'){
  const module=load(name==='screen'?'src/screens/main/ProviderPricingScreen.tsx':'src/components/tradexchange/ProviderPricingEntry.tsx');
  const Component=name==='screen'?module.ProviderPricingScreen:module.ProviderPricingEntry;
  let tree;await act(async()=>{tree=create(React.createElement(Component,{navigation,onOpen(){}}))});
  return {tree,async update(){await act(async()=>tree.update(React.createElement(Component,{navigation,onOpen(){}})))},async close(){await act(async()=>tree.unmount())}};
 }};
}
const texts=t=>t.root.findAllByType('Text').map(n=>n.children.join('')).join('|');
const button=(t,label)=>t.root.findAllByType('Button').find(n=>n.props.label===label);
const choice=(t,label)=>t.root.findAllByType('Choice').find(n=>n.props.label===label);
const field=(t,label)=>t.root.findByProps({accessibilityLabel:label});
const loadApi=h=>h.load('src/lib/providerPricingApi.ts');


const publicationCalls=h=>h.state.calls.filter(call=>call.url?.endsWith('/publication'));
const readinessCalls=h=>h.state.calls.filter(call=>call.url?.endsWith('/readiness'));
async function press(view,label){await act(async()=>button(view.tree,label).props.onPress())}
async function check(view){await press(view,'Check publication requirements')}
const confirmed=()=>{};

test('each saved service checks and publishes its exact revision through canonical owner APIs',async()=>{
 const h=harness();h.state.rows.push({...clone(h.state.rows[0]),id:'collection-r3',category:'collection',revision:3});
 for(const row of h.state.rows)row.published=false; // This legacy draft flag is not publication authority.
 const view=await h.mount();
 for(const category of ['delivery','collection','recovery','inspection']){
  await act(async()=>choice(view.tree,'Service publication checks').props.onChange(category));
  assert.equal(button(view.tree,'Publish saved service').props.disabled,true);
  await check(view);assert.equal(button(view.tree,'Publish saved service').props.disabled,false);
  await press(view,'Publish saved service');
  const call=publicationCalls(h).at(-1),row=h.state.rows.find(row=>row.category===category);
  assert.equal(call.url,'/services/marketplace/revisions/'+row.id+'/publication');
  assert.deepEqual(JSON.parse(call.request.body),{action:'PUBLISH'});assert.equal(call.request.expectedActorId,'owner');
  assert.match(texts(view.tree),/Saved service revision published/);
  assert.equal(button(view.tree,'Publish saved service').props.disabled,true);
 }
 assert.equal(publicationCalls(h).length,4);assert.equal(readinessCalls(h).length,8);
 assert.equal(h.state.calls.some(call=>call.url?.endsWith('/transport-settings')),false);
 await view.close();
});
test('pause is a separate manual canonical action and preserves saved configuration',async()=>{
 const h=harness(),before=JSON.stringify(h.state.rows),view=await h.mount();
 h.state.readinessHook=async id=>({data:{revisionId:id,reasons:['serviceVerification'],eligible:false}});
 await check(view);assert.equal(button(view.tree,'Publish saved service').props.disabled,true);
 await press(view,'Pause marketplace service');
 assert.equal(readinessCalls(h).length,1);assert.deepEqual(JSON.parse(publicationCalls(h)[0].request.body),{action:'PAUSE'});
 assert.equal(JSON.stringify(h.state.rows),before);assert.match(texts(view.tree),/Existing bookings and history are preserved/);await view.close();
});
test('publication feature off has no controls or automatic publication requests',async()=>{
 const h=harness({marketplace:false}),view=await h.mount();
 assert.equal(button(view.tree,'Publish saved service'),undefined);assert.equal(readinessCalls(h).length,0);assert.equal(publicationCalls(h).length,0);await view.close();
});
test('fresh server reasons prevent publish even after a preceding successful check',async()=>{
 const h=harness(),view=await h.mount();await check(view);
 h.state.readinessHook=async id=>({data:{revisionId:id,reasons:['publicProfileVisibility','availability'],eligible:false}});
 await press(view,'Publish saved service');assert.equal(publicationCalls(h).length,0);
 assert.match(texts(view.tree),/public profile visibility|Working hours/);assert.equal(button(view.tree,'Publish saved service').props.disabled,true);await view.close();
});
test('malformed or foreign readiness never enables publication',async()=>{
 for(const data of [
  {revisionId:'foreign',reasons:[],eligible:true},
  {revisionId:'delivery-r1',reasons:[],eligible:'true'},
  {revisionId:'delivery-r1',reasons:['pricing'],eligible:true},
  {revisionId:'delivery-r1',reasons:['pricing','pricing'],eligible:false},
  {revisionId:'delivery-r1',reasons:[null],eligible:false},
  null,
 ]){
  const h=harness(),view=await h.mount();h.state.readinessHook=async()=>({data});
  await check(view);assert.equal(button(view.tree,'Publish saved service').props.disabled,true);assert.equal(publicationCalls(h).length,0);
  assert.match(texts(view.tree),/could not be verified/);await view.close();
 }
});
test('publication rechecks fresh canonical owner and denies staff or foreign contractor bindings',async()=>{
 for(const mutate of [h=>h.state.profile.dealerProfile.userId='employer',h=>h.state.profile.contractorProfile.id='foreign-contractor',h=>h.state.profile.contractorProfile.deletedAt='removed']){
  const h=harness(),api=loadApi(h),scope=h.scope(),bundle=await api.loadOwnerPricing(scope);mutate(h);
  await assert.rejects(api.updateOwnerPublication(scope,bundle,'delivery-r1','PUBLISH',confirmed));
  assert.equal(readinessCalls(h).length,0);assert.equal(publicationCalls(h).length,0);
 }
});
test('unknown revision and invalid action are rejected before publication',async()=>{
 const h=harness(),api=loadApi(h),scope=h.scope(),bundle=await api.loadOwnerPricing(scope);
 await assert.rejects(api.updateOwnerPublication(scope,bundle,'foreign','PUBLISH',confirmed));
 await assert.rejects(api.updateOwnerPublication(scope,bundle,'delivery-r1','DELETE',confirmed));
 assert.equal(publicationCalls(h).length,0);
});
test('retained publication callback cannot race a same-cycle unsaved price edit',async()=>{
 const h=harness(),view=await h.mount();await check(view);
 const publish=button(view.tree,'Publish saved service').props.onPress;
 await act(async()=>{field(view.tree,'Minimum booking charge (£)').props.onChangeText('60');publish()});
 assert.equal(publicationCalls(h).length,0);assert.equal(readinessCalls(h).length,1);assert.equal(button(view.tree,'Publish saved service').props.disabled,true);
 assert.equal(field(view.tree,'Minimum booking charge (£)').props.value,'60');await view.close();
});
test('retained service-selection callback cannot publish the prior category',async()=>{
 const h=harness(),view=await h.mount();await check(view);const old=button(view.tree,'Publish saved service').props.onPress;
 await act(async()=>{choice(view.tree,'Service publication checks').props.onChange('recovery');old()});
 assert.equal(publicationCalls(h).length,0);assert.equal(readinessCalls(h).length,1);await view.close();
});
test('double tap starts one publication and pending publication blocks price changes and leaving',async()=>{
 const h=harness(),view=await h.mount();await check(view);
 const pending=defer();h.state.publicationHook=()=>pending.promise;
 const publish=button(view.tree,'Publish saved service').props.onPress;
 await act(async()=>{publish();publish()});assert.equal(publicationCalls(h).length,1);
 await act(async()=>field(view.tree,'Minimum booking charge (£)').props.onChangeText('70'));
 assert.equal(field(view.tree,'Minimum booking charge (£)').props.value,'50.00');
 let prevented=0;h.state.listener({preventDefault(){prevented++},data:{action:{type:'GO_BACK'}}});assert.equal(prevented,1);
 await act(async()=>pending.resolve({data:{revisionId:'delivery-r1',published:true}}));assert.match(texts(view.tree),/Saved service revision published/);await view.close();
});
test('workspace invalidation during fresh ownership lookup stops the next private request',async()=>{
 const h=harness(),view=await h.mount();await check(view);
 h.state.profileHook=async()=>{h.state.snapshot={...h.state.snapshot,version:8,selected:'personal'};return clone(h.state.profile)};
 await press(view,'Publish saved service');assert.equal(readinessCalls(h).length,1);assert.equal(publicationCalls(h).length,0);await view.close();
});
test('workspace change while readiness awaits prevents publication dispatch',async()=>{
 const h=harness(),view=await h.mount();await check(view);
 const pending=defer();h.state.readinessHook=()=>pending.promise;
 await press(view,'Publish saved service');h.state.snapshot={...h.state.snapshot,version:8};await view.update();
 await act(async()=>pending.resolve({data:{revisionId:'delivery-r1',reasons:[],eligible:true}}));
 assert.equal(publicationCalls(h).length,0);await view.close();
});
test('blur and unmount while readiness awaits prevent publication dispatch',async()=>{
 for(const operation of ['blur','unmount']){
  const h=harness(),view=await h.mount();await check(view);const pending=defer();h.state.readinessHook=()=>pending.promise;
  await press(view,'Publish saved service');
  if(operation==='blur'){h.state.focused=false;await view.update()}else await view.close();
  await act(async()=>pending.resolve({data:{revisionId:'delivery-r1',reasons:[],eligible:true}}));
  assert.equal(publicationCalls(h).length,0);if(operation==='blur')await view.close();
 }
});
test('ambiguous publication response blocks all further mutation until an explicit reload',async()=>{
 for(const response of ['lost','foreign','wrong-action']){
  const h=harness(),view=await h.mount();await check(view);const oldPause=button(view.tree,'Pause marketplace service').props.onPress;
  h.state.publicationHook=async()=>{if(response==='lost')throw Error('response lost');return {data:{revisionId:response==='foreign'?'foreign':'delivery-r1',published:false}}};
  await press(view,'Publish saved service');assert.match(texts(view.tree),/publication update could not be confirmed/);
  assert.equal(button(view.tree,'Pause marketplace service').props.disabled,true);await act(async()=>oldPause());
  assert.equal(publicationCalls(h).length,1);assert.equal(button(view.tree,'Save draft prices').props.disabled,true);
  await press(view,'Reload saved prices');assert.equal(button(view.tree,'Pause marketplace service').props.disabled,false);
  assert.doesNotMatch(texts(view.tree),/Saved service revision published/);await view.close();
 }
});
test('readiness failure allows a manual retry but never a publication retry',async()=>{
 const h=harness(),view=await h.mount();h.state.readinessHook=async()=>{throw Error('checks unavailable')};
 await check(view);assert.match(texts(view.tree),/checks unavailable/);assert.equal(button(view.tree,'Publish saved service').props.disabled,true);
 delete h.state.readinessHook;await check(view);assert.equal(button(view.tree,'Publish saved service').props.disabled,false);assert.equal(publicationCalls(h).length,0);await view.close();
});
test('same-account refocus reloads current saved revisions and invalidates prior readiness',async()=>{
 const h=harness(),view=await h.mount();await check(view);const old=button(view.tree,'Publish saved service').props.onPress;
 h.state.focused=false;await view.update();h.state.rows[0]={...h.state.rows[0],id:'delivery-r2',revision:2};
 h.state.focused=true;await view.update();await act(async()=>old());assert.equal(publicationCalls(h).length,0);
 assert.equal(button(view.tree,'Publish saved service').props.disabled,true);await check(view);await press(view,'Publish saved service');
 assert.match(publicationCalls(h)[0].url,/delivery-r2/);await view.close();
});

test('owner without saved revisions sees a safe empty state and cannot check or publish',async()=>{
 const h=harness({rows:[]}),view=await h.mount();
 assert.match(texts(view.tree),/Save service settings before checking publication/);
 assert.equal(button(view.tree,'Check publication requirements').props.disabled,true);
 assert.equal(button(view.tree,'Publish saved service').props.disabled,true);
 await press(view,'Check publication requirements');await press(view,'Pause marketplace service');
 assert.equal(readinessCalls(h).length,0);assert.equal(publicationCalls(h).length,0);await view.close();
});

test('uncertain publication synchronously blocks retained actions before React commits the reload state',async()=>{
 const h=harness(),view=await h.mount();await check(view);
 const publish=button(view.tree,'Publish saved service').props.onPress,pause=button(view.tree,'Pause marketplace service').props.onPress;
 h.state.publicationHook=async()=>{throw Error('response lost')};
 await act(async()=>{publish();for(let tick=0;tick<25;tick++)await Promise.resolve();pause()});
 assert.equal(publicationCalls(h).length,1);assert.match(texts(view.tree),/could not be confirmed/);await view.close();
});
