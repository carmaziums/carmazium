import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const renderedText=n=>n==null?'':typeof n==='string'?n:Array.isArray(n)?n.map(renderedText).join(' '):renderedText(n.children);
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}};
const staff=[{id:'staff-member',role:'SALES_AGENT',isActive:true,createdAt:'2026-01-01',user:{id:'staff',email:'staff@invalid.example',firstName:'Test',lastName:'Staff'}}];
const blank={email:'staff@invalid.example',deliveryEnabled:false,inspectionEnabled:false,canView:false,canChat:false,canQuote:false,canManage:false,canComplete:false};
const team=(name='Current business')=>({dealerProfileId:'business',companyName:name,stripeConnect:{connected:false,complete:false},capabilities:[],permissions:[],payoutPolicy:'Synthetic fixture'});
const transpile=source=>ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.React,esModuleInterop:true,target:ts.ScriptTarget.ES2022}}).outputText;
const guardSource=readFileSync(new URL('../src/lib/tradeTeamResponses.ts',import.meta.url),'utf8'),guards={};
runInNewContext(transpile(guardSource),{exports:guards});
test('web and native validate the identical team response contract',()=>{
 assert.equal(guardSource,readFileSync(new URL('../../../src/lib/tradeTeamResponses.ts',import.meta.url),'utf8'));
 for(const value of [null,{}, {...team(),permissions:[{...blank,id:'p',canManage:'false'}]}, {...team(),capabilities:[{id:'bad/path',serviceType:'DELIVERY',status:'PENDING'}]}])assert.throws(()=>guards.validatedTradeTeam(value));
 assert.equal(guards.validatedTradeTeam(team()).dealerProfileId,'business');
 for(const value of [undefined,{id:'cap',serviceType:'INSPECTION',status:'PENDING'},{id:'cap',serviceType:'DELIVERY',status:'SUSPENDED'}])assert.throws(()=>guards.validatedTradeApplication(value,'DELIVERY'));
 for(const value of [{...blank,id:'p',dealerProfileId:'other'},{...blank,id:'p',dealerProfileId:'business',canManage:true}])assert.throws(()=>guards.validatedTradePermission(value,blank,'business'));
});
async function harness(t,native,override){
 let renderer,focusCleanup,focusCallback;const calls=[],alerts=[];
 const api=async(path,options={})=>{
  const body=options.body?JSON.parse(options.body):undefined;calls.push({path,method:options.method||'GET',body});
  const overridden=override?.(path,options,calls);if(overridden!==undefined)return await overridden;
  if(path==='/dealers/staff')return {success:true,data:{active:staff,pending:[]}};
  if(path==='/services/team')return {data:team()};
  if(path==='/services/team/permissions')return {data:{...body,id:'permission',dealerProfileId:'business'}};
  if(path.startsWith('/services/team/capabilities/'))return {data:{id:'capability',serviceType:path.split('/').at(-1),status:'PENDING'}};
  throw Error('Unexpected '+path);
 };
 const filename=native?'../src/screens/main/DealerTeamScreen.tsx':'../../../src/components/dealer/TradeExchangeTeamAccess.tsx';
 const source=readFileSync(new URL(filename,import.meta.url),'utf8');
 const host=name=>props=>React.createElement(name,props,props.children);
 const nativeModules={
  '../../components/dealer/CustomerPurchasePermissions':{CustomerPurchasePermissions:()=>null},
  'react-native':{...Object.fromEntries(['ActivityIndicator','View','Text','TextInput','TouchableOpacity','StatusBar','Switch','RefreshControl'].map(n=>[n,n])),
   StyleSheet:{create:x=>x,absoluteFillObject:{}},Dimensions:{get:()=>({width:390})},Alert:{alert:(...a)=>alerts.push(a)},
   FlatList:p=>React.createElement('FlatList',{refreshControl:p.refreshControl},p.ListHeaderComponent,p.data.length?p.data.map((item,index)=>React.createElement(React.Fragment,{key:item.id},p.renderItem({item,index}))):p.ListEmptyComponent?React.createElement(p.ListEmptyComponent):null,p.ListFooterComponent?React.createElement(p.ListFooterComponent):null)},
  '@react-navigation/native':{useFocusEffect:cb=>{focusCallback=cb;React.useEffect(()=>{focusCleanup=cb();return()=>focusCleanup?.()},[cb])}},
  'expo-linear-gradient':{LinearGradient:host('Gradient')},'@/components/BrandIcon':{Ionicons:host('Icon')},
  '../../lib/apiClient':{apiClient:api},'../../lib/tradeTeamResponses':guards,
  '../../lib/servicesApi':{getPartnerTeam:async()=>(await api('/services/team')).data,
   applyPartnerCapability:async type=>(await api('/services/team/capabilities/'+type,{method:'POST'})).data,
   updatePartnerTeamPermissions:async input=>(await api('/services/team/permissions',{method:'PUT',body:JSON.stringify(input)})).data},
  '../../constants/colors':{Colors:{},themeStatusBarStyle:'dark-content'},'../../constants/typography':{FontFamily:{},FontSize:{}},'../../constants/spacing':{Radius:{}},
  '../../components/PrimaryCTA':{PrimaryCTA:host('CTA')},'../../components/BottomSheet':{BottomSheet:()=>null},
  '../../components/ui/Skeleton':{Skeleton:host('Skeleton')},'../../components/ui/EmptyState':{EmptyState:host('EmptyState')},
  '../../components/dealer/DealerPageTabs':{DealerPageTabs:()=>null},'../../components/WebsiteTopBar':{WebsiteTopBar:()=>null},
  '../../components/Button':{Button:p=>React.createElement('Button',p,p.label)},
 };
 const webModules={'./CustomerPurchasePermissions':{CustomerPurchasePermissions:()=>null},'@/lib/apiClient':{apiClient:api},'@/lib/tradeTeamResponses':guards,'@/components/ui/Button':{Button:host('button')},'lucide-react':Object.fromEntries(['Loader2','RefreshCw','Save','ShieldCheck','Truck','Wrench'].map(n=>[n,()=>null]))};
 const exports={};
 runInNewContext(transpile(source),{exports,React,require:name=>{if(name==='react')return React;const mods=native?nativeModules:webModules;assert.ok(name in mods,'Unknown '+name);return mods[name]}});
 const Component=native?exports.DealerTeamScreen:exports.TradeExchangeTeamAccess;
 await act(async()=>{renderer=create(React.createElement(Component,native?{}:{staff,pendingInvites:[]}))});
 t.after(async()=>act(async()=>renderer.unmount()));
 const buttons=()=>renderer.root.findAll(n=>['button','Button','TouchableOpacity'].includes(n.type));
 const label=n=>n.props.label||JSON.stringify(n.children.map(c=>typeof c==='string'?c:c.props?.children));
 const button=(text,index=0)=>buttons().filter(n=>label(n).includes(text))[index];
 return {renderer,calls,alerts,text:()=>renderedText(renderer.toJSON()),button,
  press:(text,index=0)=>{const n=button(text,index);assert.ok(n,text);assert.ok(!n.props.disabled,'disabled '+text);return (n.props.onPress||n.props.onClick)()},
  blur:()=>focusCleanup?.(),focus:()=>{focusCleanup=focusCallback()},
  unmount:()=>renderer.unmount()};
}
for(const native of [false,true]){
 const platform=native?'native':'web';
 test(platform+': unavailable team never invents capability or payout state',async t=>{
  const h=await harness(t,native,path=>path==='/services/team'?Promise.reject(Error('Owner-only service setup')):undefined);
  assert.doesNotMatch(h.text(),/Not applied|NOT APPLIED|Not connected|Ready for payouts/);
  assert.ok(!h.button('Apply for approval'));assert.ok(!h.button('Save'));
 });
 test(platform+': immediate duplicate apply taps send one request',async t=>{
  const pending=deferred();const h=await harness(t,native,path=>path.includes('/capabilities/')?pending.promise:undefined);
  const action=h.button('Apply for approval').props[native?'onPress':'onClick'];
  await act(async()=>{action();action()});
  assert.equal(h.calls.filter(x=>x.method==='POST').length,1);
  await act(async()=>pending.resolve({data:{id:'cap',serviceType:'DELIVERY',status:'PENDING'}}));
  assert.match(h.text(),/application submitted/);
 });
 test(platform+': immediate duplicate saves send one permission request',async t=>{
  const pending=deferred();const h=await harness(t,native,(path,options)=>options.method==='PUT'?pending.promise:undefined);
  const action=h.button('Save').props[native?'onPress':'onClick'];
  await act(async()=>{action();action()});assert.equal(h.calls.filter(x=>x.method==='PUT').length,1);
  await act(async()=>pending.resolve({data:{...blank,id:'permission',dealerProfileId:'business'}}));
  assert.match(h.text(),/saved|updated/);
 });
 test(platform+': newer refresh wins over delayed older data',async t=>{
  const old=deferred();let reads=0;
  const h=await harness(t,native,path=>path==='/services/team'?(++reads===2?old.promise:{data:team(reads===1?'Initial':'Newest')}):undefined);
  const refresh=h.button('Refresh').props[native?'onPress':'onClick'];
  await act(async()=>{refresh();refresh()});
  assert.match(h.text(),/Newest/);
  await act(async()=>old.resolve({data:team('Obsolete')}));
  assert.match(h.text(),/Newest/);assert.doesNotMatch(h.text(),/Obsolete/);
 });
 test(platform+': malformed application cannot announce success and requires refresh',async t=>{
  const h=await harness(t,native,path=>path.includes('/capabilities/')?Promise.resolve({data:{id:'cap',serviceType:'INSPECTION',status:'PENDING'}}):undefined);
  await act(async()=>{h.press('Apply for approval')});
  assert.doesNotMatch(h.text(),/application submitted/);assert.match(h.text(),/could not be verified/);
  assert.ok(h.button(native?'Retry service permissions':'Refresh'));
 });
 test(platform+': mismatched saved permission cannot announce success',async t=>{
  const h=await harness(t,native,(path,options)=>options.method==='PUT'?Promise.resolve({data:{...blank,id:'permission',dealerProfileId:'another-business'}}):undefined);
  await act(async()=>{h.press('Save')});
  assert.doesNotMatch(h.text(),/permissions saved|access updated/);assert.match(h.text(),/could not be verified/);
 });
 test(platform+': failed refresh prevents editing stale permissions',async t=>{
  let reads=0;const h=await harness(t,native,path=>path==='/services/team'&&++reads===2?Promise.reject(Error('Offline fixture')):undefined);
  await act(async()=>h.press('Refresh'));
  assert.ok(!h.button('Save')||h.button('Save').props.disabled);
  assert.ok(!h.button('Apply for approval')||h.button('Apply for approval').props.disabled);
 });
 test(platform+': late application after unmount cannot refresh or announce',async t=>{
  const pending=deferred();const h=await harness(t,native,path=>path.includes('/capabilities/')?pending.promise:undefined);
  await act(async()=>{h.press('Apply for approval')});const calls=h.calls.length;
  await act(async()=>h.unmount());
  await act(async()=>pending.resolve({data:{id:'cap',serviceType:'DELIVERY',status:'PENDING'}}));
  assert.equal(h.calls.length,calls);assert.equal(h.alerts.length,0);
 });
 test(platform+': refreshing during a save cannot discard the current draft',async t=>{
  const pending=deferred();const h=await harness(t,native,(path,options)=>options.method==='PUT'?pending.promise:undefined);
  const refresh=h.button('Refresh').props[native?'onPress':'onClick'];
  await act(async()=>{h.press('Save')});const reads=h.calls.filter(x=>x.path==='/services/team').length;
  await act(async()=>refresh());assert.equal(h.calls.filter(x=>x.path==='/services/team').length,reads);
  await act(async()=>pending.resolve({data:{...blank,id:'permission',dealerProfileId:'business'}}));
 });
}
test('native: blur invalidates an old application before a new focus',async t=>{
 const pending=deferred();const h=await harness(t,true,path=>path.includes('/capabilities/')?pending.promise:undefined);
 await act(async()=>{h.press('Apply for approval')});
 await act(async()=>{h.blur();h.focus()});
 const calls=h.calls.length;
 await act(async()=>pending.resolve({data:{id:'cap',serviceType:'DELIVERY',status:'PENDING'}}));
 assert.equal(h.calls.length,calls);assert.doesNotMatch(h.text(),/application submitted/);
});

test('native: denied staff read never invents empty counts or offers invitations',async t=>{
 const h=await harness(t,true,path=>path==='/dealers/staff'?Promise.reject(Error('Forbidden')):undefined);
 assert.match(h.text(),/Team members could not be loaded/);
 assert.doesNotMatch(h.text(),/ACTIVE|TEAM ADMINS|SALES AGENTS|FINANCE MANAGERS/);
 assert.equal(h.renderer.root.findAllByType('EmptyState').length,0);
 assert.ok(!h.button('Invite team member'));assert.ok(h.button('Retry team'));
});
test('native: failed refresh hides previous staff and retry restores verified data',async t=>{
 let reads=0;
 const h=await harness(t,true,path=>path==='/dealers/staff'&&++reads===2?Promise.reject(Error('Offline')):undefined);
 assert.match(h.text(),/Test Staff/);assert.ok(h.button('Invite team member'));
 await act(async()=>h.press('Refresh'));
 assert.doesNotMatch(h.text(),/Test Staff|TEAM ADMINS/);assert.ok(!h.button('Invite team member'));
 assert.equal(h.renderer.root.findAllByType('EmptyState').length,0);
 await act(async()=>h.press('Retry team'));
 assert.match(h.text(),/Test Staff|TEAM ADMINS/);assert.ok(h.button('Invite team member'));
});
test('native: a successful empty staff response can show the empty state',async t=>{
 const h=await harness(t,true,path=>path==='/dealers/staff'?{success:true,data:{active:[],pending:[]}}:undefined);
 assert.equal(h.renderer.root.findAllByType('EmptyState').length,1);
 assert.match(h.text(),/TEAM ADMINS/);assert.ok(h.button('Invite team member'));
});
