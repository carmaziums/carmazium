import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import React from 'react';
import {act,create} from 'react-test-renderer';
import ts from 'typescript';
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return{promise,resolve,reject}};
const grant={staffId:'staff',name:'Test Staff',email:'staff@invalid.example',canBook:false,canPay:false,revision:0};
const team=(businessId='business',g=grant)=>({businessId,businessName:businessId,ownerUserId:'owner',delegationActive:false,members:[{...g}]});
const compile=(source,modules)=>{const exports={};runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.React,esModuleInterop:true,target:ts.ScriptTarget.ES2022}}).outputText,{exports,React,Error,require:n=>{assert.ok(n in modules,'Unknown '+n);return modules[n]}});return exports};
const source=readFileSync(new URL('../src/lib/useServiceCustomerPermissions.ts',import.meta.url),'utf8');
test('native and web use identical permission contracts',()=>assert.equal(source,readFileSync(new URL('../../../src/lib/useServiceCustomerPermissions.ts',import.meta.url),'utf8')));
async function harness(t,native,override,enabled=true){
 let renderer,business='business',saved={...grant};const calls=[];
 const api=async(path,options={})=>{const body=options.body?JSON.parse(options.body):undefined;calls.push({path,method:options.method||'GET',body});
 const result=override?.(path,options,calls,business);if(result!==undefined)return await result;
 if(options.method==='PUT'){saved={...saved,...body,revision:body.expectedRevision+1};return{data:{...saved,businessId:business,delegationActive:false}}}
 return{data:team(business,saved)}};
 const hooks=compile(source,{'react':React,'./apiClient':{apiClient:api}});
 const component=readFileSync(new URL(native?'../src/components/dealer/CustomerPurchasePermissions.tsx':'../../../src/components/dealer/CustomerPurchasePermissions.tsx',import.meta.url),'utf8');
 const mods=native?{'react-native':{View:'View',Text:'Text',Switch:'Switch',StyleSheet:{create:x=>x}},'../Button':{Button:p=>React.createElement('Button',p,p.label)},'../../constants/colors':{Colors:{}},'../../lib/tradeMarketplace':{marketplaceExperienceEnabled:enabled},'../../lib/useServiceCustomerPermissions':hooks}:{'@/components/ui/Button':{Button:p=>React.createElement('button',p,p.children)},'@/lib/tradeMarketplace':{marketplaceExperienceEnabled:enabled},'@/lib/useServiceCustomerPermissions':hooks};
 const Component=compile(component,{react:React,...mods}).CustomerPurchasePermissions;
 await act(async()=>{renderer=create(React.createElement(Component,{businessId:business}))});t.after(async()=>act(async()=>renderer.unmount()));
 const buttons=()=>renderer.root.findAllByType(native?'Button':'button');
 const button=label=>buttons().find(n=>(n.props.label||n.props.children).includes(label));
 const toggles=()=>renderer.root.findAllByType(native?'Switch':'input');
 const click=label=>{const n=button(label);assert.ok(n,label);assert.ok(!n.props.disabled);return n.props[native?'onPress':'onClick']()};
 const toggle=(index,value)=>{const n=toggles()[index];assert.ok(!n.props.disabled);n.props[native?'onValueChange':'onChange'](native?value:{target:{checked:value}})};
 return{calls,renderer,button,toggles,click,toggle,text:()=>JSON.stringify(renderer.toJSON()),switchBusiness:async id=>{business=id;await act(async()=>renderer.update(React.createElement(Component,{businessId:id})))},unmount:()=>renderer.unmount()};
}
for(const native of [false,true]){
 const p=native?'native':'web';
 test(p+': default-off, dependent payment toggle and explicit save/reload',async t=>{
  const h=await harness(t,native);assert.match(h.text(),/not active yet/);
  assert.equal(h.toggles()[0].props[native?'value':'checked'],false);assert.equal(h.toggles()[1].props.disabled,true);
  await act(async()=>h.toggle(0,true));await act(async()=>h.toggle(1,true));
  assert.equal(h.calls.filter(c=>c.method==='PUT').length,0);
  await act(async()=>h.click('Save'));assert.deepEqual(h.calls.find(c=>c.method==='PUT').body,{canBook:true,canPay:true,expectedRevision:0});
  await act(async()=>h.toggle(0,false));assert.equal(h.toggles()[1].props[native?'value':'checked'],false);
  await act(async()=>h.click('Save'));assert.deepEqual(h.calls.filter(c=>c.method==='PUT')[1].body,{canBook:false,canPay:false,expectedRevision:1});
 });
 test(p+': duplicate saves and refresh during save send one write',async t=>{
  const pending=deferred();const h=await harness(t,native,(_,o)=>o.method==='PUT'?pending.promise:undefined);
  const save=h.button('Save').props[native?'onPress':'onClick'],refresh=h.button('Refresh').props[native?'onPress':'onClick'];
  await act(async()=>{save();save();refresh()});assert.equal(h.calls.length,2);
  await act(async()=>pending.resolve({data:{...grant,businessId:'business',revision:1,delegationActive:false}}));
  assert.equal(h.calls.length,3);
 });
 test(p+': mismatched save clears editing until verified reload',async t=>{
  const h=await harness(t,native,(_,o)=>o.method==='PUT'?{data:{...grant,businessId:'other',revision:1,delegationActive:false}}:undefined);
  await act(async()=>h.click('Save'));assert.match(h.text(),/could not be verified/);assert.equal(h.toggles().length,0);
  await act(async()=>h.click('Refresh'));assert.equal(h.toggles().length,2);
 });
 test(p+': failed response never invents grants',async t=>{
  const h=await harness(t,native,()=>({success:false,data:team()}));assert.equal(h.toggles().length,0);assert.match(h.text(),/Could not load/);
 });
 test(p+': malformed team cannot enable controls',async t=>{
  const h=await harness(t,native,()=>({data:team('business',{...grant,canBook:'false'})}));assert.equal(h.toggles().length,0);
 });
 test(p+': stale read cannot cross business switch',async t=>{
  const pending=deferred();const h=await harness(t,native,(_,o,c,b)=>b==='business'?pending.promise:undefined);
  await h.switchBusiness('second');assert.equal(h.toggles().length,2);
  await act(async()=>pending.resolve({data:team('business',{...grant,name:'Obsolete'})}));assert.doesNotMatch(h.text(),/Obsolete/);
 });
 test(p+': stale save after business switch cannot reload or overwrite',async t=>{
  const pending=deferred();const h=await harness(t,native,(_,o)=>o.method==='PUT'?pending.promise:undefined);
  await act(async()=>h.click('Save'));await h.switchBusiness('second');const count=h.calls.length;
  await act(async()=>pending.resolve({data:{...grant,businessId:'business',revision:1,delegationActive:false}}));assert.equal(h.calls.length,count);
  assert.equal(h.toggles()[0].props[native?'value':'checked'],false);
 });
 test(p+': unmounted save cannot refresh',async t=>{
  const pending=deferred();const h=await harness(t,native,(_,o)=>o.method==='PUT'?pending.promise:undefined);
  await act(async()=>h.click('Save'));await act(async()=>h.unmount());const count=h.calls.length;
  await act(async()=>pending.resolve({data:{...grant,businessId:'business',revision:1,delegationActive:false}}));assert.equal(h.calls.length,count);
 });
 test(p+': feature disabled makes no requests',async t=>{const h=await harness(t,native,undefined,false);assert.equal(h.calls.length,0);assert.equal(h.renderer.toJSON(),null)});
}


test('permission contracts accept only exact boolean delegation status in team and save responses',()=>{
 const hooks=compile(source,{'react':React,'./apiClient':{apiClient:()=>{throw Error('No request expected')}}});
 for(const active of [false,true]){
  assert.equal(hooks.validateCustomerTeam({...team(),delegationActive:active},'business').delegationActive,active);
  assert.doesNotThrow(()=>hooks.validateCustomerGrant({...grant,businessId:'business',revision:1,delegationActive:active},'business',grant));
 }
 for(const invalid of [undefined,null,'true','false',0,1,{},[]]){
  assert.throws(()=>hooks.validateCustomerTeam({...team(),delegationActive:invalid},'business'),/could not be verified/);
  assert.throws(()=>hooks.validateCustomerGrant({...grant,businessId:'business',revision:1,delegationActive:invalid},'business',grant),/could not be verified/);
 }
});
for(const native of [false,true]){
 const p=native?'native':'web',status=/not active yet|Owner-granted staff access is enabled/;
 test(p+': enabled delegation remains explicit, separate from booking and payment availability',async t=>{
  let saved={...grant};
  const h=await harness(t,native,(_,o)=>{
   if(o.method==='PUT'){const body=JSON.parse(o.body);saved={...saved,...body,revision:body.expectedRevision+1};return{data:{...saved,businessId:'business',delegationActive:true}}}
   return{data:{...team('business',saved),delegationActive:true}};
  });
  assert.match(h.text(),/Owner-granted staff access is enabled/);
  assert.match(h.text(),/booking and payment availability is checked separately/);
  assert.doesNotMatch(h.text(),/not active yet/);
  assert.equal(h.toggles()[0].props[native?'value':'checked'],false);
  assert.equal(h.toggles()[1].props.disabled,true);
  await act(async()=>h.toggle(0,true));await act(async()=>h.click('Save'));
  assert.deepEqual(h.calls.find(c=>c.method==='PUT').body,{canBook:true,canPay:false,expectedRevision:0});
  assert.equal(h.toggles()[1].props[native?'value':'checked'],false);
  assert.match(h.text(),/Owner-granted staff access is enabled/);
 });
 test(p+': loading and failed refresh never retain a stale delegation status',async t=>{
  const pending=deferred();let reads=0;
  const h=await harness(t,native,()=>++reads===1?{data:{...team(),delegationActive:true}}:pending.promise);
  assert.match(h.text(),/Owner-granted staff access is enabled/);
  await act(async()=>h.click('Refresh'));assert.doesNotMatch(h.text(),status);
  await act(async()=>pending.reject(new Error('Synthetic permission refresh failed')));
  assert.match(h.text(),/Synthetic permission refresh failed/);assert.doesNotMatch(h.text(),status);
  assert.equal(h.toggles().length,0);
 });
 test(p+': initial loading makes no claim until a verified inactive response arrives',async t=>{
  const pending=deferred(),h=await harness(t,native,()=>pending.promise);
  assert.match(h.text(),/Loading permissions/);assert.doesNotMatch(h.text(),status);assert.equal(h.toggles().length,0);
  await act(async()=>pending.resolve({data:team()}));assert.match(h.text(),/not active yet/);
 });
 test(p+': malformed delegation status never displays enabled or inactive access',async t=>{
  const h=await harness(t,native,()=>({data:{...team(),delegationActive:'true'}}));
  assert.match(h.text(),/could not be verified/);assert.doesNotMatch(h.text(),status);assert.equal(h.toggles().length,0);
 });
 test(p+': save acknowledgement cannot override the fresh team execution status',async t=>{
  let reads=0;
  const h=await harness(t,native,(_,o)=>o.method==='PUT'
   ?{data:{...grant,businessId:'business',revision:1,delegationActive:true}}
   :{data:{...team('business',{...grant,revision:reads++?1:0}),delegationActive:reads===1}});
  assert.match(h.text(),/Owner-granted staff access is enabled/);
  await act(async()=>h.click('Save'));
  assert.match(h.text(),/not active yet/);assert.doesNotMatch(h.text(),/Owner-granted staff access is enabled/);
  assert.equal(h.toggles().length,2);
 });
}
