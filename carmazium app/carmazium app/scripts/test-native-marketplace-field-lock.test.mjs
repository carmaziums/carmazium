import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import React from 'react';
import {act,create} from 'react-test-renderer';
import ts from 'typescript';
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const exports={};
const source=readFileSync(new URL('../src/components/marketplace/MarketplaceFields.tsx',import.meta.url),'utf8');
const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.React,esModuleInterop:true,target:ts.ScriptTarget.ES2022}}).outputText;
const modules={react:React,'react-native':{Text:'Text',View:'View',TextInput:'Input',StyleSheet:{create:x=>x}},'../Button':{Button:p=>React.createElement('Button',p)},'../filters/ListPickerSheet':{ListPickerSheet:p=>React.createElement('Picker',p)},'../../constants/colors':{Colors:{}},'../../lib/tradeMarketplace':{}};
runInNewContext(code,{exports,require:name=>{assert.ok(Object.hasOwn(modules,name),name);return modules[name]}});
async function render(t,Component,props){
 let tree;await act(async()=>{tree=create(React.createElement(Component,props))});
 t.after(async()=>act(async()=>tree.unmount()));
 return {tree,update:async next=>{props={...props,...next};await act(async()=>tree.update(React.createElement(Component,props)))}};
}
test('locked native quotation field announces its disabled state',async t=>{
 const h=await render(t,exports.MarketField,{label:'Service date',value:'2026-12-24',onChange(){},disabled:true});
 const input=()=>h.tree.root.findByType('Input');
 assert.equal(input().props.editable,false);assert.equal(input().props.accessibilityState?.disabled,true);
 await h.update({disabled:false});assert.equal(input().props.editable,true);assert.equal(input().props.accessibilityState?.disabled,false);
});
test('a locked service-window picker stays closed when controls become available again',async t=>{
 const h=await render(t,exports.MarketChoice,{label:'Service window',value:'540',options:[{value:'540',label:'09:00'},{value:'600',label:'10:00'}],onChange(){}});
 const picker=()=>h.tree.root.findByType('Picker');
 await act(async()=>h.tree.root.findByType('Button').props.onPress());assert.equal(picker().props.visible,true);
 await h.update({disabled:true});assert.equal(picker().props.visible,false);
 await h.update({disabled:false});assert.equal(picker().props.visible,false);
 await act(async()=>h.tree.root.findByType('Button').props.onPress());assert.equal(picker().props.visible,true);
});
test('a late picker callback cannot change the selected service window while locked',async t=>{
 const changes=[];
 const h=await render(t,exports.MarketChoice,{label:'Service window',value:'540',options:[{value:'540',label:'09:00'},{value:'600',label:'10:00'}],onChange:v=>changes.push(v)});
 await act(async()=>h.tree.root.findByType('Button').props.onPress());
 const late=h.tree.root.findByType('Picker').props.onChange;
 await h.update({disabled:true});
 await act(async()=>late(['10:00']));assert.deepEqual(changes,[]);
 await h.update({disabled:false});await act(async()=>h.tree.root.findByType('Button').props.onPress());
 await act(async()=>h.tree.root.findByType('Picker').props.onChange(['10:00']));assert.deepEqual(changes,['600']);
});
