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
  new Function('exports','require','process',code)(exports,req,{env:{EXPO_PUBLIC_TRADEXCHANGE_PROVIDER_DRAFTS_ENABLED:options.enabled===false?'false':'true'}});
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

test('only the canonical owner in the exact own workspace can load private draft rows',async()=>{
 for(const change of [
  h=>{h.state.snapshot.selected='dealer:employer'},
  h=>{h.state.snapshot.selected='personal'},
  h=>{h.state.profile.id='someone-else'},
  h=>{h.state.profile.dealerProfile.userId='someone-else'},
  h=>{h.state.profile.dealerProfile.deletedAt='deleted'},
 ]){const h=harness();change(h);await assert.rejects(loadApi(h).loadOwnerPricing(h.scope()));assert.equal(h.state.calls.some(c=>c.kind==='offerings'||c.kind==='capabilities'),false)}
 const h=harness();const result=await loadApi(h).loadOwnerPricing(h.scope());assert.equal(result.rows.length,3);assert.equal(h.state.auth.user.isDealerStaff,true);
});
test('provider context needs its own business and active contractor relation; profile ids are not user ids',async()=>{
 const h=harness();h.state.snapshot.selected='provider';h.state.profile.role='CONTRACTOR';assert.equal((await loadApi(h).loadOwnerPricing(h.scope())).capabilities.length,2);
 for(const mutate of [h=>{delete h.state.profile.dealerProfile},h=>{h.state.profile.contractorProfile.deletedAt='deleted'},h=>{h.state.mine.profile.id='wrong-contractor'},h=>{h.state.mine.capabilities[0].contractorId='someone-else'}]){
  const bad=harness();mutate(bad);await assert.rejects(loadApi(bad).loadOwnerPricing(bad.scope()));assert.equal(bad.state.calls.some(c=>c.kind==='offerings'),false);
 }
});
test('scope changes between awaits stop later private calls and response acceptance',async()=>{
 const h=harness(),scope=h.scope();h.state.profileHook=async()=>{h.state.snapshot={...h.state.snapshot,version:8,selected:'personal'};return clone(h.state.profile)};
 await assert.rejects(loadApi(h).loadOwnerPricing(scope),/active account changed/);assert.equal(h.state.calls.length,1);
 const b=harness(),old=b.scope();b.state.capabilityHook=async()=>{b.state.snapshot={...b.state.snapshot,version:8};return clone(b.state.mine)};
 await assert.rejects(loadApi(b).loadOwnerPricing(old));assert.equal(b.state.calls.some(c=>c.kind==='offerings'),false);
});
test('foreign and duplicate draft rows fail closed',async()=>{
 for(const mutate of [h=>{h.state.rows[0].capabilityId='foreign'},h=>{h.state.rows.push(clone(h.state.rows[0]))}]){
  const h=harness();mutate(h);await assert.rejects(loadApi(h).loadOwnerPricing(h.scope()),/could not be verified/);
 }
});
test('transport saving uses all expected revisions and retains coverage, package and category differences',async()=>{
 const h=harness(),api=loadApi(h),data=await api.loadOwnerPricing(h.scope());
 const {transportSettingsFromRows}=h.load('src/lib/tradeMarketplaceEditing.ts');
 const settings=transportSettingsFromRows(data.rows.filter(r=>r.capabilityId==='delivery-cap'),config());settings.defaults.pricing.basePence=700;
 const result=await api.saveOwnerPricing(h.scope(),data,{kind:'transport',capabilityId:'delivery-cap',settings});
 const request=JSON.parse(h.state.calls.find(c=>c.kind==='write').request.body);
 assert.deepEqual(request.expectedRevisions,{delivery:1,collection:0,recovery:1});assert.equal(request.settings.overrides.recovery.pricing.model.pencePerMile,250);
 assert.deepEqual(request.settings.defaults.collectionCoverage,{kind:'POSTCODE_AREAS',areas:['B']});assert.equal(result.rows.find(r=>r.category==='inspection').revision,1);
 assert.equal(request.settings.defaults.pricing.adjustmentApplicability,undefined);
});
test('save rechecks ownership and rejects unverifiable response without mutation retry',async()=>{
 const h=harness(),api=loadApi(h),data=await api.loadOwnerPricing(h.scope());h.state.profile.dealerProfile.userId='new-owner';
 await assert.rejects(api.saveOwnerPricing(h.scope(),data,{kind:'inspection',capabilityId:'inspection-cap',configuration:data.rows[2].configuration}));assert.equal(h.state.calls.filter(c=>c.kind==='write').length,0);
 const b=harness(),ba=loadApi(b),bd=await ba.loadOwnerPricing(b.scope());b.state.writeHook=async()=>({data:{...clone(bd.rows[2]),revision:99}});
 await assert.rejects(ba.saveOwnerPricing(b.scope(),bd,{kind:'inspection',capabilityId:'inspection-cap',configuration:bd.rows[2].configuration}),/save result could not be verified/);
 assert.equal(b.state.calls.filter(c=>c.kind==='write').length,1);
});
test('owner entry is hidden for personal/employer and feature-off contexts without private pricing fetch',async()=>{
 for(const [selected,enabled] of [['personal',true],['dealer:employer',true],['dealer:business',false]]){
  const h=harness({enabled});h.state.snapshot.selected=selected;const view=await h.mount('entry');
  assert.equal(view.tree.root.findAllByType('Button').length,0);assert.equal(h.state.calls.some(c=>c.kind==='offerings'||c.kind==='capabilities'),false);await view.close();
 }
 const h=harness(),view=await h.mount('entry');assert.ok(button(view.tree,'Service prices'));await view.close();
});
test('native money edits preserve invalid text and block save; valid edits permit one synchronous save only',async()=>{
 const h=harness(),view=await h.mount();await act(async()=>field(view.tree,'Price per road mile (£)').props.onChangeText('2.001'));
 assert.equal(button(view.tree,'Save draft prices').props.disabled,true);assert.match(texts(view.tree),/up to two decimal places/);
 await act(async()=>field(view.tree,'Price per road mile (£)').props.onChangeText('2.00'));
 const pending=defer();h.state.writeHook=()=>pending.promise;
 await act(async()=>{button(view.tree,'Save draft prices').props.onPress();button(view.tree,'Save draft prices').props.onPress()});
 assert.equal(h.state.calls.filter(c=>c.kind==='write').length,1);
 await act(async()=>pending.reject(Error('response lost')));assert.equal(button(view.tree,'Save draft prices').props.disabled,true);
 assert.match(texts(view.tree),/Reload the saved prices/);await view.close();
});
test('all adjustments require explicit choices and native selections never default an unchosen discount',async()=>{
 const h=harness(),view=await h.mount();
 await act(async()=>choice(view.tree,'When Large vehicle applies').props.onChange('MATCH'));
 assert.equal(button(view.tree,'Save draft prices').props.disabled,true);
 await act(async()=>field(view.tree,'Vans').props.onPress());
 assert.equal(button(view.tree,'Save draft prices').props.disabled,true);
 await act(async()=>choice(view.tree,'When Small vehicle saving applies').props.onChange('ALWAYS'));
 assert.equal(button(view.tree,'Save draft prices').props.disabled,false);
 await act(async()=>button(view.tree,'Save draft prices').props.onPress());
 const body=JSON.parse(h.state.calls.find(c=>c.kind==='write').request.body);
 assert.deepEqual(body.settings.defaults.pricing.adjustmentApplicability.charges[0].when,{kind:'MATCH',vehicleTypes:['VAN']});
 assert.deepEqual(body.settings.defaults.pricing.adjustmentApplicability.discounts[0].when,{kind:'ALWAYS'});
 assert.match(texts(view.tree),/Draft prices saved/);await view.close();
});
test('account/workspace changes and blurred pending loads cannot restore old private pricing',async()=>{
 const h=harness(),pending=defer();h.state.loadHook=()=>pending.promise;const view=await h.mount();
 h.state.snapshot={...h.state.snapshot,selected:'personal',version:8};await view.update();
 await act(async()=>pending.resolve({data:clone(h.state.rows)}));assert.doesNotMatch(texts(view.tree),/Synthetic owner business|Large vehicle/);await view.close();
 const b=harness(),p=defer();b.state.loadHook=()=>p.promise;const v=await b.mount();b.state.focused=false;await v.update();await act(async()=>p.resolve({data:clone(b.state.rows)}));assert.equal(v.tree.toJSON().props.style.at(-1).display,'none');assert.doesNotMatch(texts(v.tree),/Synthetic owner business|Large vehicle/);await v.close();
});
test('unsaved navigation confirmation never blocks invalidated scope',async()=>{
 const h=harness(),view=await h.mount();await act(async()=>field(view.tree,'Minimum booking charge (£)').props.onChangeText('60'));
 let prevented=0;h.state.listener({preventDefault(){prevented++},data:{action:{type:'GO_BACK'}}});assert.equal(prevented,1);assert.equal(h.state.alerts.at(-1)[0],'Unsaved service prices');
 h.state.snapshot={...h.state.snapshot,version:8,selected:'personal'};h.state.listener({preventDefault(){prevented++},data:{action:{type:'GO_BACK'}}});assert.equal(prevented,1);await view.close();
});
test('inspection new matches exclude condition choices and preserve package facts when saving',async()=>{
 const h=harness(),view=await h.mount();await act(async()=>choice(view.tree,'Service prices to edit').props.onChange('inspection'));
 await act(async()=>choice(view.tree,'When Large vehicle applies').props.onChange('MATCH'));
 assert.equal(view.tree.root.findAllByProps({accessibilityLabel:'Damaged'}).length,0);
 await act(async()=>field(view.tree,'Cars').props.onPress());await act(async()=>choice(view.tree,'When Small vehicle saving applies').props.onChange('ALWAYS'));
 await act(async()=>button(view.tree,'Save draft prices').props.onPress());
 const body=JSON.parse(h.state.calls.find(c=>c.kind==='write').request.body);
 assert.deepEqual(body.configuration.inspectionPackages[0].includedChecks,['Mechanics']);assert.equal(body.configuration.inspectionPackages[0].durationMinutes,60);await view.close();
});
test('unsupported advanced rule is retained without editable monetary fields',async()=>{
 const h=harness();h.state.rows=h.state.rows.filter(r=>r.category==='delivery');h.state.rows[0].configuration.pricing.model={kind:'HOURLY',pencePerHour:6000};
 const before=JSON.stringify(h.state.rows),view=await h.mount();assert.match(texts(view.tree),/cannot be edited here/);assert.equal(view.tree.root.findAllByType('TextInput').length,0);assert.equal(JSON.stringify(h.state.rows),before);await view.close();
});
test('same-workspace refocus verifies ownership without losing unsaved or invalid price text',async()=>{
 const h=harness(),view=await h.mount();await act(async()=>field(view.tree,'Minimum booking charge (£)').props.onChangeText('60'));
 await act(async()=>field(view.tree,'Price per road mile (£)').props.onChangeText('invalid'));
 const before=h.state.calls.filter(c=>c.kind==='profile').length;
 const oldSave=button(view.tree,'Save draft prices').props.onPress,oldReload=button(view.tree,'Reload saved prices').props.onPress;
 h.state.focused=false;await view.update();await act(async()=>{oldSave();oldReload()});
 assert.equal(h.state.calls.filter(c=>c.kind==='write').length,0);assert.equal(h.state.calls.filter(c=>c.kind==='profile').length,before);
 h.state.focused=true;await view.update();assert.ok(h.state.calls.filter(c=>c.kind==='profile').length>before);
 assert.equal(field(view.tree,'Minimum booking charge (£)').props.value,'60');assert.equal(field(view.tree,'Price per road mile (£)').props.value,'invalid');
 assert.equal(button(view.tree,'Save draft prices').props.disabled,true);assert.match(texts(view.tree),/unsaved changes have been retained/);await view.close();
});
test('an old discard confirmation cannot navigate after a workspace change',async()=>{
 const h=harness(),view=await h.mount();await act(async()=>field(view.tree,'Minimum booking charge (£)').props.onChangeText('60'));
 h.state.listener({preventDefault(){},data:{action:{type:'GO_BACK'}}});const discard=h.state.alerts.at(-1)[2][1].onPress;
 h.state.snapshot={...h.state.snapshot,version:8,selected:'personal'};discard();assert.equal(h.state.calls.filter(c=>c.kind==='navigation').length,0);await view.close();
});
test('invalid money reported in the same render cycle cannot save the last valid amount',async()=>{
 const h=harness(),view=await h.mount();await act(async()=>field(view.tree,'Minimum booking charge (£)').props.onChangeText('60'));
 await act(async()=>{field(view.tree,'Price per road mile (£)').props.onChangeText('bad');button(view.tree,'Save draft prices').props.onPress()});
 assert.equal(h.state.calls.filter(c=>c.kind==='write').length,0);await view.close();
});
test('creating a new price requires explicit VAT treatment and preserves the chosen rate',async()=>{
 const h=harness();h.state.rows=h.state.rows.filter(r=>r.category==='delivery');h.state.rows[0].configuration.pricing=null;
 const view=await h.mount();await act(async()=>field(view.tree,'New price in pounds').props.onChangeText('75'));
 assert.equal(button(view.tree,'Set draft price').props.disabled,true);await act(async()=>choice(view.tree,'Provider VAT treatment').props.onChange('EXCLUSIVE'));
 assert.equal(button(view.tree,'Set draft price').props.disabled,true);await act(async()=>field(view.tree,'VAT rate percent').props.onChangeText('20'));
 await act(async()=>button(view.tree,'Set draft price').props.onPress());await act(async()=>button(view.tree,'Save draft prices').props.onPress());
 const body=JSON.parse(h.state.calls.find(c=>c.kind==='write').request.body);assert.deepEqual(body.settings.defaults.pricing.tax,{mode:'EXCLUSIVE',basisPoints:2000});assert.equal(body.settings.defaults.pricing.model.pricePence,7500);await view.close();
});

test('failed owner recheck keeps a dirty form hidden and preserves raw edits for a later verified refocus',async()=>{
 const h=harness(),view=await h.mount();await act(async()=>field(view.tree,'Price per road mile (£)').props.onChangeText('1.751'));
 h.state.focused=false;await view.update();const privateView=()=>view.tree.root.findAllByType('View').find(node=>node.props.importantForAccessibility!==undefined);
 assert.equal(privateView().props.style.display,'none');h.state.profileHook=async()=>{throw Error('temporarily unavailable')};
 h.state.focused=true;await view.update();assert.equal(privateView().props.style.display,'none');assert.equal(field(view.tree,'Price per road mile (£)').props.value,'1.751');
 h.state.focused=false;await view.update();delete h.state.profileHook;h.state.focused=true;await view.update();
 assert.equal(privateView().props.style,undefined);assert.equal(field(view.tree,'Price per road mile (£)').props.value,'1.751');assert.equal(button(view.tree,'Save draft prices').props.disabled,true);await view.close();
});

test('same-cycle invalid typing cannot bypass the unsaved navigation prompt',async()=>{
 const h=harness(),view=await h.mount();let prevented=0;await act(async()=>{field(view.tree,'Price per road mile (£)').props.onChangeText('1.751');button(view.tree,'Reload saved prices').props.onPress();assert.equal(h.state.alerts.at(-1)[0],'Reload saved prices?');h.state.listener({preventDefault(){prevented++},data:{action:{type:'GO_BACK'}}})});
 assert.equal(prevented,1);assert.equal(h.state.alerts.at(-1)[0],'Unsaved service prices');await view.close();
});

test('shared distance drafts accept exact backend bounds and reject ambiguous or future shapes',()=>{
 const h=harness(),m=h.load('src/lib/tradeMarketplaceMileageEditing.ts');
 assert.deepEqual(m.parseMileageDraft('TIERED_MILEAGE',[{upToMiles:'10',poundsPerMile:'2.01'},{upToMiles:'50000',poundsPerMile:'1.00'},{upToMiles:null,poundsPerMile:'0'}]),{kind:'TIERED_MILEAGE',tiers:[{upToMiles:10,pencePerMile:201},{upToMiles:50000,pencePerMile:100},{upToMiles:null,pencePerMile:0}]});
 for(const rows of [
  [{upToMiles:'10.5',poundsPerMile:'1'},{upToMiles:null,poundsPerMile:'1'}],
  [{upToMiles:'10',poundsPerMile:'1'},{upToMiles:'10',poundsPerMile:'1'},{upToMiles:null,poundsPerMile:'1'}],
  [{upToMiles:'50001',poundsPerMile:'1'},{upToMiles:null,poundsPerMile:'1'}],
  [{upToMiles:null,poundsPerMile:'1'},{upToMiles:null,poundsPerMile:'1'}],
  [{upToMiles:'10',poundsPerMile:'1'}],
  [{upToMiles:null,poundsPerMile:'1.001'}],
 ])assert.throws(()=>m.parseMileageDraft('BANDED_MILEAGE',rows));
 assert.equal(m.supportsEditablePricingModel({kind:'TIERED_MILEAGE',tiers:[{upToMiles:null,pencePerMile:100,unknown:true}]}),false);
});
test('native replacement validates limits and cancellation preserves the saved rule',async()=>{
 const h=harness(),view=await h.mount(),before=clone(h.state.rows);
 await act(async()=>button(view.tree,'Change pricing method or distance rates').props.onPress());
 assert.equal(field(view.tree,'Minimum booking charge (£)').props.editable,false);
 assert.equal(field(view.tree,'Price per road mile (£)').props.editable,false);
 const unchangedMinimum=field(view.tree,'Minimum booking charge (£)').props.value;
 await act(async()=>field(view.tree,'Minimum booking charge (£)').props.onChangeText('999'));
 assert.equal(field(view.tree,'Minimum booking charge (£)').props.value,unchangedMinimum);
 await act(async()=>choice(view.tree,'Pricing method').props.onChange('TIERED_MILEAGE'));
 await act(async()=>field(view.tree,'Distance rate 1 in pounds').props.onChangeText('1.00'));
 await act(async()=>button(view.tree,'Add distance limit').props.onPress());
 await act(async()=>field(view.tree,'Distance limit 1 in miles').props.onChangeText('10.5'));
 await act(async()=>field(view.tree,'Distance rate 1 in pounds').props.onChangeText('2.00'));
 assert.equal(button(view.tree,'Apply replacement').props.disabled,true);assert.equal(button(view.tree,'Save draft prices').props.disabled,true);
 assert.equal(h.state.calls.filter(c=>c.kind==='write').length,0);
 await act(async()=>button(view.tree,'Cancel replacement').props.onPress());
 assert.equal(field(view.tree,'Price per road mile (£)').props.value,'1.25');assert.deepEqual(h.state.rows,before);await view.close();
});
test('native method switches retain separate pending schedules and apply only the chosen model',async()=>{
 const h=harness();h.state.rows=h.state.rows.filter(r=>r.category==='delivery');const original=clone(h.state.rows[0].configuration.pricing);
 h.state.rows[0].configuration.pricing.model={kind:'TIERED_MILEAGE',tiers:[{upToMiles:10,pencePerMile:200},{upToMiles:null,pencePerMile:100}]};
 const view=await h.mount();await act(async()=>button(view.tree,'Change pricing method or distance rates').props.onPress());
 await act(async()=>field(view.tree,'Distance limit 1 in miles').props.onChangeText('20'));
 await act(async()=>choice(view.tree,'Pricing method').props.onChange('BANDED_MILEAGE'));
 await act(async()=>field(view.tree,'Distance rate 1 in pounds').props.onChangeText('3.00'));
 await act(async()=>choice(view.tree,'Pricing method').props.onChange('TIERED_MILEAGE'));assert.equal(field(view.tree,'Distance limit 1 in miles').props.value,'20');
 await act(async()=>choice(view.tree,'Pricing method').props.onChange('BANDED_MILEAGE'));assert.equal(field(view.tree,'Distance rate 1 in pounds').props.value,'3.00');
 await act(async()=>button(view.tree,'Apply replacement').props.onPress());await act(async()=>button(view.tree,'Save draft prices').props.onPress());
 const saved=JSON.parse(h.state.calls.find(c=>c.kind==='write').request.body).settings.defaults.pricing;
 assert.deepEqual(saved.model,{kind:'BANDED_MILEAGE',bands:[{upToMiles:null,pencePerMile:300}]});
 assert.equal(saved.version,'draft');assert.deepEqual({...saved,model:original.model,version:original.version},original);await view.close();
});
test('new tiered prices require explicit minimum, base and VAT before a draft can be set',async()=>{
 const h=harness();h.state.rows=h.state.rows.filter(r=>r.category==='delivery');h.state.rows[0].configuration.pricing=null;const view=await h.mount();
 await act(async()=>choice(view.tree,'Pricing method').props.onChange('TIERED_MILEAGE'));await act(async()=>field(view.tree,'Distance rate 1 in pounds').props.onChangeText('1.00'));
 await act(async()=>choice(view.tree,'Provider VAT treatment').props.onChange('NONE'));assert.equal(button(view.tree,'Set draft price').props.disabled,true);
 await act(async()=>field(view.tree,'New minimum booking charge in pounds').props.onChangeText('50'));assert.equal(button(view.tree,'Set draft price').props.disabled,true);
 await act(async()=>field(view.tree,'New base charge in pounds').props.onChangeText('0'));assert.equal(button(view.tree,'Set draft price').props.disabled,true);
 await act(async()=>field(view.tree,'Collection to destination').props.onPress());assert.equal(button(view.tree,'Set draft price').props.disabled,false);
 await act(async()=>button(view.tree,'Set draft price').props.onPress());await act(async()=>button(view.tree,'Save draft prices').props.onPress());
 const saved=JSON.parse(h.state.calls.find(c=>c.kind==='write').request.body).settings.defaults.pricing;
 assert.deepEqual(saved.model,{kind:'TIERED_MILEAGE',tiers:[{upToMiles:null,pencePerMile:100}]});assert.equal(saved.minimumPence,5000);assert.equal(saved.basePence,0);assert.deepEqual(saved.tax,{mode:'NONE'});await view.close();
});
test('explicit reload discards local replacement and invalid text even when the saved numeric value is unchanged',async()=>{
 const h=harness(),view=await h.mount();await act(async()=>field(view.tree,'Price per road mile (£)').props.onChangeText('1.251'));
 await act(async()=>button(view.tree,'Reload saved prices').props.onPress());await act(async()=>h.state.alerts.at(-1)[2][1].onPress());
 assert.equal(field(view.tree,'Price per road mile (£)').props.value,'1.25');
 await act(async()=>button(view.tree,'Change pricing method or distance rates').props.onPress());await act(async()=>choice(view.tree,'Pricing method').props.onChange('BANDED_MILEAGE'));
 await act(async()=>button(view.tree,'Reload saved prices').props.onPress());await act(async()=>h.state.alerts.at(-1)[2][1].onPress());
 assert.equal(button(view.tree,'Apply replacement'),undefined);assert.equal(field(view.tree,'Price per road mile (£)').props.value,'1.25');assert.equal(button(view.tree,'Save draft prices').props.disabled,true);await view.close();
});


const press = async (tree, label) => act(async () => button(tree, label).props.onPress());
const enter = async (tree, label, text) => act(async () => field(tree, label).props.onChangeText(text));
const choose = async (tree, label, value) => act(async () => choice(tree, label).props.onChange(value));
const writtenPrice = h => JSON.parse(h.state.calls.find(call => call.kind === 'write').request.body).settings.defaults.pricing;
const onlyDelivery = h => { h.state.rows = h.state.rows.filter(row => row.category === 'delivery'); };

test('native owner can add an explicit charge and percentage discount without changing other pricing facts', async () => {
 const h=harness();onlyDelivery(h);h.state.rows[0].configuration.pricing.charges=[];h.state.rows[0].configuration.pricing.discounts=[];
 const view=await h.mount();
 await press(view.tree,'Add charge');assert.equal(button(view.tree,'Save draft prices').props.disabled,true);
 await enter(view.tree,'Adjustment label','Handling');await enter(view.tree,'Adjustment amount in pounds','12.34');
 assert.equal(button(view.tree,'Apply adjustment').props.disabled,true);
 await choose(view.tree,'Charge and minimum booking price','AFTER_MINIMUM');await choose(view.tree,'When this adjustment applies','ALWAYS');
 await press(view.tree,'Apply adjustment');await press(view.tree,'Add discount');
 await enter(view.tree,'Adjustment label','Car saving');await choose(view.tree,'Discount amount type','PERCENT');await enter(view.tree,'Adjustment percentage','12.34');
 await choose(view.tree,'When this adjustment applies','MATCH');await act(async()=>field(view.tree,'Cars').props.onPress());
 await press(view.tree,'Apply adjustment');await choose(view.tree,'Discount timing','AFTER_MINIMUM');
 await press(view.tree,'Save draft prices');
 const saved=writtenPrice(h);
 assert.deepEqual(saved.charges,[{id:'charge-1',label:'Handling',amountPence:1234,minimumIncludes:false}]);
 assert.deepEqual(saved.discounts,[{id:'discount-1',label:'Car saving',kind:'PERCENT',basisPoints:1234}]);
 assert.deepEqual(saved.adjustmentApplicability.charges,[{id:'charge-1',when:{kind:'ALWAYS'}}]);
 assert.deepEqual(saved.adjustmentApplicability.discounts,[{id:'discount-1',when:{kind:'MATCH',vehicleTypes:['CAR']}}]);
 assert.equal(saved.discountTiming,'AFTER_MINIMUM');assert.deepEqual(saved.tax,{mode:'INCLUSIVE',basisPoints:2000});
 assert.equal(saved.basePence,500);assert.equal(saved.minimumPence,5000);assert.equal(saved.model.pencePerMile,125);
 await view.close();
});

test('native adjustment drafting and cancellation preserve invalid raw text, existing rules and other unsaved edits', async () => {
 const h=harness(),view=await h.mount();
 await enter(view.tree,'Minimum booking charge (£)','60');await press(view.tree,'Add charge');
 await enter(view.tree,'Adjustment label','New charge');await enter(view.tree,'Adjustment amount in pounds','1.999');
 await choose(view.tree,'Charge and minimum booking price','INCLUDED');await choose(view.tree,'When this adjustment applies','ALWAYS');
 assert.equal(button(view.tree,'Apply adjustment').props.disabled,true);assert.equal(button(view.tree,'Save draft prices').props.disabled,true);
 h.state.focused=false;await view.update();h.state.focused=true;await view.update();
 assert.equal(field(view.tree,'Adjustment amount in pounds').props.value,'1.999');assert.equal(field(view.tree,'Minimum booking charge (£)').props.value,'60');
 await press(view.tree,'Cancel adjustment');assert.equal(button(view.tree,'Save draft prices').props.disabled,false);
 await press(view.tree,'Save draft prices');const saved=writtenPrice(h);
 assert.deepEqual(saved.charges,rule().charges);assert.deepEqual(saved.discounts,rule().discounts);
 assert.equal(saved.adjustmentApplicability,undefined);assert.equal(saved.minimumPence,6000);await view.close();
});

test('native amount editing preserves IDs/order and never infers another legacy adjustment binding', async () => {
 const h=harness(),view=await h.mount();
 await press(view.tree,'Edit charge Large vehicle');
 await enter(view.tree,'Adjustment label','Large van');await enter(view.tree,'Adjustment amount in pounds','15.67');
 await choose(view.tree,'Charge and minimum booking price','AFTER_MINIMUM');
 assert.equal(button(view.tree,'Apply adjustment').props.disabled,true);
 await choose(view.tree,'When this adjustment applies','ALWAYS');await press(view.tree,'Apply adjustment');
 assert.equal(button(view.tree,'Save draft prices').props.disabled,true);
 await choose(view.tree,'When Small vehicle saving applies','ALWAYS');await press(view.tree,'Save draft prices');
 const saved=writtenPrice(h);
 assert.deepEqual(saved.charges,[{id:'charge-private',label:'Large van',amountPence:1567,minimumIncludes:false}]);
 assert.deepEqual(saved.discounts,rule().discounts);
 assert.deepEqual(saved.adjustmentApplicability.charges,[{id:'charge-private',when:{kind:'ALWAYS'}}]);
 await view.close();
});

test('native discount kind switches retain separate money and percentage drafts until explicit apply', async () => {
 const h=harness(),view=await h.mount();
 await press(view.tree,'Edit discount Small vehicle saving');
 await choose(view.tree,'Discount amount type','FIXED');assert.equal(field(view.tree,'Adjustment amount in pounds').props.value,'');
 await enter(view.tree,'Adjustment amount in pounds','3.21');await choose(view.tree,'Discount amount type','PERCENT');
 assert.equal(field(view.tree,'Adjustment percentage').props.value,'5.00');await enter(view.tree,'Adjustment percentage','7.89');
 await choose(view.tree,'Discount amount type','FIXED');assert.equal(field(view.tree,'Adjustment amount in pounds').props.value,'3.21');
 await choose(view.tree,'When this adjustment applies','ALWAYS');await press(view.tree,'Apply adjustment');
 await choose(view.tree,'When Large vehicle applies','ALWAYS');await press(view.tree,'Save draft prices');
 assert.deepEqual(writtenPrice(h).discounts,[{id:'discount-private',label:'Small vehicle saving',kind:'FIXED',amountPence:321}]);await view.close();
});

test('native invalid same-cycle adjustment input cannot apply or save a previously valid amount', async () => {
 const h=harness(),view=await h.mount();await press(view.tree,'Edit charge Large vehicle');
 await choose(view.tree,'When this adjustment applies','ALWAYS');
 const staleApply=button(view.tree,'Apply adjustment').props.onPress, staleSave=button(view.tree,'Save draft prices').props.onPress;
 await act(async()=>{field(view.tree,'Adjustment amount in pounds').props.onChangeText('invalid');staleApply();staleSave()});
 assert.equal(h.state.calls.filter(call=>call.kind==='write').length,0);
 assert.equal(field(view.tree,'Adjustment amount in pounds').props.value,'invalid');assert.match(texts(view.tree),/pounds|decimal/i);await view.close();
});

test('native adjustment deletion removes only the exact item and its applicability binding', async () => {
 const h=harness();onlyDelivery(h);const pricing=h.state.rows[0].configuration.pricing;
 pricing.adjustmentApplicability={schemaVersion:1,charges:[{id:'charge-private',when:{kind:'MATCH',vehicleTypes:['VAN']}}],discounts:[{id:'discount-private',when:{kind:'ALWAYS'}}]};
 const view=await h.mount();await press(view.tree,'Remove charge Large vehicle');await press(view.tree,'Save draft prices');
 const saved=writtenPrice(h);assert.deepEqual(saved.charges,[]);assert.deepEqual(saved.adjustmentApplicability.charges,[]);
 assert.deepEqual(saved.discounts,rule().discounts);assert.deepEqual(saved.adjustmentApplicability.discounts,pricing.adjustmentApplicability.discounts);await view.close();
});

test('native creation rejects excessive amounts and percentages without silently clamping or applying', async () => {
 const h=harness(),view=await h.mount();await press(view.tree,'Add discount');await enter(view.tree,'Adjustment label','Invalid saving');
 await choose(view.tree,'Discount amount type','PERCENT');await choose(view.tree,'When this adjustment applies','ALWAYS');
 for(const raw of ['100.01','-1','1.001','']){await enter(view.tree,'Adjustment percentage',raw);assert.equal(button(view.tree,'Apply adjustment').props.disabled,true);assert.equal(field(view.tree,'Adjustment percentage').props.value,raw)}
 await choose(view.tree,'Discount amount type','FIXED');await enter(view.tree,'Adjustment amount in pounds','21474836.48');
 assert.equal(button(view.tree,'Apply adjustment').props.disabled,true);await enter(view.tree,'Adjustment amount in pounds','0');
 assert.equal(button(view.tree,'Apply adjustment').props.disabled,false);await press(view.tree,'Cancel adjustment');await view.close();
});

test('native adjustment creation observes group limits and preserves unsupported future item fields', async () => {
 const full=harness();onlyDelivery(full);full.state.rows[0].configuration.pricing.charges=Array.from({length:100},(_,i)=>({id:'c-'+i,label:'Charge '+i,amountPence:0,minimumIncludes:true}));
 const limit=await full.mount();assert.equal(button(limit.tree,'Add charge').props.disabled,true);assert.equal(button(limit.tree,'Add discount').props.disabled,false);await limit.close();
 const h=harness();onlyDelivery(h);h.state.rows[0].configuration.pricing.charges[0].futureCalculation={kind:'UNKNOWN'};const before=clone(h.state.rows[0].configuration.pricing);
 const view=await h.mount();assert.match(texts(view.tree),/saved charges or discounts use settings that cannot be edited here/i);
 assert.equal(button(view.tree,'Add charge'),undefined);
 await enter(view.tree,'Minimum booking charge (£)','60');await press(view.tree,'Save draft prices');
 assert.deepEqual(writtenPrice(h).charges,before.charges);await view.close();
});

test('inspection adjustment creation allows explicit vehicle types and retains package details', async () => {
 const h=harness(),view=await h.mount();await choose(view.tree,'Service prices to edit','inspection');await press(view.tree,'Add charge');
 await enter(view.tree,'Adjustment label','Large inspection');await enter(view.tree,'Adjustment amount in pounds','25');
 await choose(view.tree,'Charge and minimum booking price','INCLUDED');await choose(view.tree,'When this adjustment applies','MATCH');
 assert.equal(view.tree.root.findAllByProps({accessibilityLabel:'Damaged'}).length,0);
 await act(async()=>field(view.tree,'Vans').props.onPress());await press(view.tree,'Apply adjustment');
 await choose(view.tree,'When Large vehicle applies','ALWAYS');await choose(view.tree,'When Small vehicle saving applies','ALWAYS');
 await press(view.tree,'Save draft prices');const body=JSON.parse(h.state.calls.find(c=>c.kind==='write').request.body),pkg=body.configuration.inspectionPackages[0];
 assert.equal(pkg.durationMinutes,60);assert.deepEqual(pkg.includedChecks,['Mechanics']);
 assert.deepEqual(pkg.pricing.adjustmentApplicability.charges.find(item=>item.id==='charge-1').when,{kind:'MATCH',vehicleTypes:['VAN']});await view.close();
});

test('existing native VAT changes require an explicit rate when none is saved and preserve other facts', async () => {
 const h=harness();onlyDelivery(h);h.state.rows[0].configuration.pricing.tax={mode:'NONE'};const view=await h.mount();
 await press(view.tree,'Edit VAT treatment');await choose(view.tree,'Provider VAT treatment','EXCLUSIVE');
 assert.equal(field(view.tree,'VAT rate percent').props.value,'');assert.equal(button(view.tree,'Apply VAT treatment').props.disabled,true);assert.equal(button(view.tree,'Save draft prices').props.disabled,true);
 await enter(view.tree,'VAT rate percent','20');await press(view.tree,'Apply VAT treatment');await press(view.tree,'Save draft prices');
 const saved=writtenPrice(h);assert.deepEqual(saved.tax,{mode:'EXCLUSIVE',basisPoints:2000});assert.deepEqual(saved.charges,rule().charges);assert.equal(saved.adjustmentApplicability,undefined);await view.close();
});

test('native VAT draft cancellation and refocus retain raw input without changing saved treatment', async () => {
 const h=harness(),view=await h.mount();await enter(view.tree,'Additional base / call-out (£)','7');
 await press(view.tree,'Edit VAT treatment');await choose(view.tree,'Provider VAT treatment','EXCLUSIVE');await enter(view.tree,'VAT rate percent','20.001');
 h.state.focused=false;await view.update();h.state.focused=true;await view.update();
 assert.equal(field(view.tree,'VAT rate percent').props.value,'20.001');assert.equal(button(view.tree,'Apply VAT treatment').props.disabled,true);
 await press(view.tree,'Cancel VAT changes');await press(view.tree,'Save draft prices');
 assert.deepEqual(writtenPrice(h).tax,rule().tax);assert.equal(writtenPrice(h).basePence,700);await view.close();
});

test('native VAT rejects invalid rates and stale apply callbacks, and no-VAT is an explicit supported choice', async () => {
 const h=harness(),view=await h.mount();await press(view.tree,'Edit VAT treatment');
 const oldApply=button(view.tree,'Apply VAT treatment').props.onPress;
 await act(async()=>{field(view.tree,'VAT rate percent').props.onChangeText('100.01');oldApply();button(view.tree,'Save draft prices').props.onPress()});
 assert.equal(h.state.calls.filter(call=>call.kind==='write').length,0);assert.equal(field(view.tree,'VAT rate percent').props.value,'100.01');
 for(const raw of ['-1','1.001','']){await enter(view.tree,'VAT rate percent',raw);assert.equal(button(view.tree,'Apply VAT treatment').props.disabled,true)}
 await choose(view.tree,'Provider VAT treatment','NONE');await press(view.tree,'Apply VAT treatment');await press(view.tree,'Save draft prices');
 assert.deepEqual(writtenPrice(h).tax,{mode:'NONE'});await view.close();
});

test('native VAT preserves future tax fields instead of rewriting an unsupported tax shape', async () => {
 const h=harness();onlyDelivery(h);h.state.rows[0].configuration.pricing.tax={mode:'INCLUSIVE',basisPoints:2000,futureJurisdiction:'retain'};
 const view=await h.mount();assert.equal(button(view.tree,'Edit VAT treatment'),undefined);assert.match(texts(view.tree),/saved VAT settings cannot be edited here/);
 await enter(view.tree,'Minimum booking charge (£)','60');await press(view.tree,'Save draft prices');
 assert.deepEqual(writtenPrice(h).tax,{mode:'INCLUSIVE',basisPoints:2000,futureJurisdiction:'retain'});await view.close();
});


test('applying a native adjustment cannot race a stale Save into persisting the previous rule', async () => {
 const h=harness();onlyDelivery(h);h.state.rows[0].configuration.pricing.charges=[];h.state.rows[0].configuration.pricing.discounts=[];
 const view=await h.mount();await press(view.tree,'Add charge');
 await enter(view.tree,'Adjustment label','Exact applied charge');await enter(view.tree,'Adjustment amount in pounds','9.87');
 await choose(view.tree,'Charge and minimum booking price','INCLUDED');await choose(view.tree,'When this adjustment applies','ALWAYS');
 const staleSave=button(view.tree,'Save draft prices').props.onPress;
 await act(async()=>{button(view.tree,'Apply adjustment').props.onPress();staleSave()});
 assert.equal(h.state.calls.filter(call=>call.kind==='write').length,0);
 await press(view.tree,'Save draft prices');assert.equal(writtenPrice(h).charges[0].amountPence,987);await view.close();
});


const legValues=['BASE_TO_COLLECTION','COLLECTION_TO_DESTINATION','DESTINATION_TO_BASE'];
const legLabels=['Operating base to collection','Collection to destination','Destination to operating base'];
const toggleLeg=async(tree,index)=>act(async()=>field(tree,legLabels[index]).props.onPress());
async function pricingEditor(initial,extra={}) {
 const h=harness(),{NativePriceRuleEditor}=h.load('src/components/tradexchange/NativePriceRuleEditor.tsx');
 const state={value:clone(initial),writes:[],invalid:{},focusTags:h.state.focusTags,...extra};let update;
 function Host(){const [value,setValue]=React.useState(state.value);update=next=>{state.value=next;setValue(next)};return React.createElement(NativePriceRuleEditor,{value,inspection:!!state.inspection,disabled:!!state.disabled,onChange:next=>{state.writes.push(clone(next));update(next)},onInvalid:(key,value)=>{state.invalid[key]=value}})}
 let tree;await act(async()=>{tree=create(React.createElement(Host),{createNodeMock:element=>element.type==='Text'&&element.props.accessibilityRole==='header'?{fixtureNativeTag:7}:null})});
 return {tree,state,async update(next){await act(async()=>update(clone(next)))},async close(){await act(async()=>tree.unmount())}};
}
test('all seven journey-leg sets stay exact and editable for all three native mileage models',async()=>{
 for(const model of [{kind:'MILEAGE',pencePerMile:125},{kind:'TIERED_MILEAGE',tiers:[{upToMiles:10,pencePerMile:200},{upToMiles:null,pencePerMile:100}]},{kind:'BANDED_MILEAGE',bands:[{upToMiles:10,pencePerMile:200},{upToMiles:null,pencePerMile:100}]}]){
  for(let mask=1;mask<8;mask++){
   const legs=legValues.filter((_,index)=>mask&(1<<index)).reverse(),initial={...rule(),model,billableLegs:legs,futureOwnerNote:{retain:'exact'}};
   const view=await pricingEditor(initial);assert.equal(view.state.writes.length,0);assert.ok(button(view.tree,'Edit billable journey legs'));
   await enter(view.tree,'Minimum booking charge (£)','65.43');
   assert.deepEqual(view.state.value,{...initial,minimumPence:6543});assert.deepEqual(view.state.value.billableLegs,legs);
   await press(view.tree,'Edit billable journey legs');
   for(let index=0;index<3;index++){const check=field(view.tree,legLabels[index]);assert.equal(check.props.accessibilityRole,'checkbox');assert.equal(check.props.accessibilityState.checked,legs.includes(legValues[index]));assert.ok(check.props.style.some(style=>style?.minHeight>=44));}
   await press(view.tree,'Cancel journey leg changes');assert.deepEqual(view.state.value,{...initial,minimumPence:6543});await view.close();
  }
 }
});
test('native journey drafts block Save and competing editors without an implicit rule change',async()=>{
 const h=harness();onlyDelivery(h);const initial=clone(h.state.rows[0].configuration.pricing),view=await h.mount();
 const staleMethod=button(view.tree,'Change pricing method or distance rates').props.onPress;
 await press(view.tree,'Edit billable journey legs');assert.equal(button(view.tree,'Save draft prices').props.disabled,true);
 for(const label of ['Change pricing method or distance rates','Edit VAT treatment','Add charge','Add discount'])assert.equal(button(view.tree,label).props.disabled,true,label);
 await act(async()=>staleMethod());assert.equal(button(view.tree,'Apply replacement'),undefined);
 await toggleLeg(view.tree,1);assert.equal(button(view.tree,'Apply journey legs').props.disabled,true);assert.match(texts(view.tree),/Choose at least one journey leg/);
 await press(view.tree,'Cancel journey leg changes');assert.deepEqual(h.state.rows[0].configuration.pricing,initial);assert.equal(h.state.calls.filter(call=>call.kind==='write').length,0);await view.close();
});
test('native provider-only leg apply retains latest unrelated fields and unknown configuration',async()=>{
 const initial={...rule(),futurePricingNote:{retain:true}},view=await pricingEditor(initial);
 await press(view.tree,'Edit billable journey legs');await toggleLeg(view.tree,1);await toggleLeg(view.tree,2);await toggleLeg(view.tree,0);
 const latest={...initial,minimumPence:6789,tax:{mode:'NONE'},futurePricingNote:{retain:'updated'}};
 await view.update(latest);await press(view.tree,'Apply journey legs');
 assert.deepEqual(view.state.value,{...latest,billableLegs:['DESTINATION_TO_BASE','BASE_TO_COLLECTION']});
 assert.equal(view.state.invalid.billableLegDraft,false);await view.close();
});
test('native leg edits fail closed if the parent changes the saved model or leg binding',async()=>{
 for(const change of ['model','legs']){
  const view=await pricingEditor(rule());await press(view.tree,'Edit billable journey legs');await toggleLeg(view.tree,0);
  const latest=change==='model'?{...rule(),model:{kind:'MILEAGE',pencePerMile:999}}:{...rule(),billableLegs:['DESTINATION_TO_BASE']};
  await view.update(latest);assert.equal(button(view.tree,'Apply journey legs').props.disabled,true);
  await press(view.tree,'Apply journey legs');assert.equal(view.state.writes.length,0);assert.deepEqual(view.state.value,latest);assert.match(texts(view.tree),/changed. Cancel and reopen/);
  await press(view.tree,'Cancel journey leg changes');await view.close();
 }
});
test('native leg callbacks cannot apply an empty draft, duplicate apply, cancelled draft or unmounted draft',async()=>{
 const view=await pricingEditor(rule());await press(view.tree,'Edit billable journey legs');
 const oldApply=button(view.tree,'Apply journey legs').props.onPress;
 await act(async()=>{field(view.tree,legLabels[1]).props.onPress();oldApply()});assert.equal(view.state.writes.length,0);
 await toggleLeg(view.tree,0);await act(async()=>{oldApply();oldApply()});assert.equal(view.state.writes.length,1);assert.deepEqual(view.state.value.billableLegs,['BASE_TO_COLLECTION']);
 await press(view.tree,'Edit billable journey legs');const cancelled=button(view.tree,'Apply journey legs').props.onPress;await press(view.tree,'Cancel journey leg changes');await act(async()=>cancelled());assert.equal(view.state.writes.length,1);
 await press(view.tree,'Edit billable journey legs');const unmounted=button(view.tree,'Apply journey legs').props.onPress;await view.close();await act(async()=>unmounted());assert.equal(view.state.writes.length,1);
});
test('native leg apply cannot race a stale Save into writing the preceding rule',async()=>{
 const h=harness();onlyDelivery(h);const view=await h.mount();await enter(view.tree,'Minimum booking charge (£)','60');
 const staleSave=button(view.tree,'Save draft prices').props.onPress;
 await press(view.tree,'Edit billable journey legs');await toggleLeg(view.tree,1);await toggleLeg(view.tree,0);
 await act(async()=>{button(view.tree,'Apply journey legs').props.onPress();staleSave()});assert.equal(h.state.calls.filter(call=>call.kind==='write').length,0);
 await press(view.tree,'Save draft prices');assert.deepEqual(writtenPrice(h).billableLegs,['BASE_TO_COLLECTION']);assert.equal(writtenPrice(h).minimumPence,6000);await view.close();
});
test('native replacement preserves provider legs through temporary FIXED and mileage mode switches',async()=>{
 const initial={...rule(),billableLegs:['DESTINATION_TO_BASE','BASE_TO_COLLECTION'],futurePricingNote:{retain:true}},view=await pricingEditor(initial);
 await press(view.tree,'Change pricing method or distance rates');assert.equal(button(view.tree,'Edit billable journey legs').props.disabled,true);
 await choose(view.tree,'Pricing method','FIXED');await enter(view.tree,'New price in pounds','99');assert.match(texts(view.tree),/Applying a fixed price removes all billable distance legs/);
 await choose(view.tree,'Pricing method','BANDED_MILEAGE');await enter(view.tree,'Distance rate 1 in pounds','2.50');
 for(const index of [0,2])assert.equal(field(view.tree,legLabels[index]).props.accessibilityState.checked,true);
 assert.equal(field(view.tree,legLabels[1]).props.accessibilityState.checked,false);
 await press(view.tree,'Apply replacement');assert.deepEqual(view.state.value,{...initial,model:{kind:'BANDED_MILEAGE',bands:[{upToMiles:null,pencePerMile:250}]}});await view.close();
});
test('native FIXED-to-mileage replacement requires explicit leg choice and applying FIXED clears legs',async()=>{
 const initial={...rule(),model:{kind:'FIXED',pricePence:5000},billableLegs:[]},view=await pricingEditor(initial);
 assert.equal(button(view.tree,'Edit billable journey legs'),undefined);
 await press(view.tree,'Change pricing method or distance rates');await choose(view.tree,'Pricing method','MILEAGE');await enter(view.tree,'New price in pounds','1.25');
 assert.equal(button(view.tree,'Apply replacement').props.disabled,true);for(const label of legLabels)assert.equal(field(view.tree,label).props.accessibilityState.checked,false);
 await toggleLeg(view.tree,2);await press(view.tree,'Apply replacement');assert.deepEqual(view.state.value.billableLegs,['DESTINATION_TO_BASE']);
 await press(view.tree,'Change pricing method or distance rates');await choose(view.tree,'Pricing method','FIXED');await enter(view.tree,'New price in pounds','70');await press(view.tree,'Apply replacement');
 assert.deepEqual(view.state.value,{...initial,model:{kind:'FIXED',pricePence:7000}});await view.close();
});
test('native new mileage rules require explicit legs and preserve selection across fixed drafts',async()=>{
 for(const kind of ['MILEAGE','TIERED_MILEAGE','BANDED_MILEAGE']){
  const view=await pricingEditor(null);await choose(view.tree,'Pricing method',kind);
  if(kind==='MILEAGE')await enter(view.tree,'New price in pounds','1.25');else{await enter(view.tree,'Distance rate 1 in pounds','1.25');await enter(view.tree,'New minimum booking charge in pounds','50');await enter(view.tree,'New base charge in pounds','0')}
  await choose(view.tree,'Provider VAT treatment','NONE');assert.equal(button(view.tree,'Set draft price').props.disabled,true);
  await toggleLeg(view.tree,0);await choose(view.tree,'Pricing method','FIXED');await enter(view.tree,'New price in pounds','50');await choose(view.tree,'Pricing method',kind);
  assert.equal(field(view.tree,legLabels[0]).props.accessibilityState.checked,true);assert.equal(field(view.tree,legLabels[1]).props.accessibilityState.checked,false);
  await press(view.tree,'Set draft price');assert.deepEqual(view.state.value.billableLegs,['BASE_TO_COLLECTION']);assert.equal(view.state.value.model.kind,kind);
  assert.equal('mileageBasis' in view.state.value,false);assert.equal('minimumIncludesBase' in view.state.value,false);await view.close();
 }
});
test('native new rule and model replacement use latest leg choices when stale Apply callbacks run',async()=>{
 for(const initial of [null,rule()]){
  const view=await pricingEditor(initial);if(initial)await press(view.tree,'Change pricing method or distance rates');
  else{await choose(view.tree,'Pricing method','MILEAGE');await enter(view.tree,'New price in pounds','1.25');await choose(view.tree,'Provider VAT treatment','NONE');await toggleLeg(view.tree,1)}
  const label=initial?'Apply replacement':'Set draft price',stale=button(view.tree,label).props.onPress;
  await act(async()=>{field(view.tree,legLabels[1]).props.onPress();stale()});assert.equal(view.state.writes.length,0);
  await toggleLeg(view.tree,0);await press(view.tree,label);assert.deepEqual(view.state.value.billableLegs,['BASE_TO_COLLECTION']);await view.close();
 }
});
test('native replacement preserves latest unrelated fields and rejects a changed structural binding',async()=>{
 const view=await pricingEditor(rule());await press(view.tree,'Change pricing method or distance rates');await choose(view.tree,'Pricing method','BANDED_MILEAGE');await enter(view.tree,'Distance rate 1 in pounds','2.50');
 await view.update({...rule(),basePence:999,futureValue:{keep:true}});await press(view.tree,'Apply replacement');assert.equal(view.state.value.basePence,999);assert.deepEqual(view.state.value.futureValue,{keep:true});
 await press(view.tree,'Change pricing method or distance rates');const latest={...view.state.value,billableLegs:['BASE_TO_COLLECTION']};await view.update(latest);assert.equal(button(view.tree,'Apply replacement').props.disabled,true);await press(view.tree,'Apply replacement');assert.equal(view.state.writes.length,1);assert.deepEqual(view.state.value,latest);await view.close();
});
test('native malformed and future leg shapes remain read-only without normalization',async()=>{
 for(const legs of [[],['BASE_TO_COLLECTION','BASE_TO_COLLECTION'],['FUTURE_LEG'],null,undefined]){
  const initial={...rule(),billableLegs:legs},view=await pricingEditor(initial);assert.equal(button(view.tree,'Edit billable journey legs'),undefined);assert.equal(button(view.tree,'Change pricing method or distance rates'),undefined);assert.equal(view.state.writes.length,0);assert.match(texts(view.tree),/cannot be edited here/);await view.close();
 }
 const fixed=await pricingEditor({...rule(),model:{kind:'FIXED',pricePence:1000}});assert.equal(button(fixed.tree,'Change pricing method or distance rates'),undefined);await fixed.close();
});
test('native inspection remains fixed-only and never renders journey leg choices',async()=>{
 const initial={...rule(),model:{kind:'FIXED',pricePence:10000},billableLegs:[]},view=await pricingEditor(initial,{inspection:true});
 assert.equal(button(view.tree,'Change pricing method or distance rates'),undefined);assert.equal(button(view.tree,'Edit billable journey legs'),undefined);
 await enter(view.tree,'Fixed service price (£)','120');assert.deepEqual(view.state.value,{...initial,model:{kind:'FIXED',pricePence:12000}});await view.close();
 const fresh=await pricingEditor(null,{inspection:true});assert.deepEqual(choice(fresh.tree,'Pricing method').props.options.map(option=>option.value),['FIXED']);assert.equal(fresh.tree.root.findAllByProps({accessibilityRole:'checkbox'}).length,0);await fresh.close();
});
test('native adjustment and VAT drafts prevent journey and model replacement while retaining their raw input',async()=>{
 for(const kind of ['adjustment','vat']){
  const view=await pricingEditor(rule());await press(view.tree,kind==='adjustment'?'Add charge':'Edit VAT treatment');
  const inputLabel=kind==='adjustment'?'Adjustment amount in pounds':'VAT rate percent';await enter(view.tree,inputLabel,'1.999');
  assert.equal(button(view.tree,'Edit billable journey legs').props.disabled,true);assert.equal(button(view.tree,'Change pricing method or distance rates').props.disabled,true);
  assert.equal(field(view.tree,inputLabel).props.value,'1.999');await press(view.tree,kind==='adjustment'?'Cancel adjustment':'Cancel VAT changes');
  assert.equal(button(view.tree,'Edit billable journey legs').props.disabled,false);await view.close();
 }
});

test('native retained editor openers cannot create competing drafts before React commits',async()=>{
 const openers=[['Edit billable journey legs','billableLegDraft'],['Change pricing method or distance rates','modelDraft'],['Add charge','adjustmentDraft'],['Edit VAT treatment','vatDraft']];
 for(const [first,fieldName]of openers){
  const view=await pricingEditor(rule()),callbacks=openers.map(([label])=>button(view.tree,label).props.onPress);
  await act(async()=>{button(view.tree,first).props.onPress();callbacks.forEach(callback=>callback())});
  assert.deepEqual(Object.entries(view.state.invalid).filter(([,value])=>value).map(([key])=>key),[fieldName],first);
  await view.close();
 }
});
test('retained native Apply callbacks preserve newer parent amounts VAT and pricing version',async()=>{
 for(const replacement of [false,true]){
  const view=await pricingEditor(rule());await press(view.tree,replacement?'Change pricing method or distance rates':'Edit billable journey legs');
  await toggleLeg(view.tree,0);const retainedApply=button(view.tree,replacement?'Apply replacement':'Apply journey legs').props.onPress;
  const latest={...rule(),basePence:1001,minimumPence:6789,tax:{mode:'EXCLUSIVE',basisPoints:1750},version:'new-owner-revision',futureNote:{retained:true}};
  await view.update(latest);await act(async()=>retainedApply());
  assert.deepEqual(view.state.value,{...latest,billableLegs:['COLLECTION_TO_DESTINATION','BASE_TO_COLLECTION']});
  await view.close();
 }
});

test('native journey leg Apply and Cancel return accessibility focus to the section heading',async()=>{
 const view=await pricingEditor(rule());await press(view.tree,'Edit billable journey legs');await press(view.tree,'Cancel journey leg changes');
 assert.deepEqual(view.state.focusTags,[7]);await press(view.tree,'Edit billable journey legs');await toggleLeg(view.tree,0);await press(view.tree,'Apply journey legs');
 assert.deepEqual(view.state.focusTags,[7,7]);await view.close();
});
