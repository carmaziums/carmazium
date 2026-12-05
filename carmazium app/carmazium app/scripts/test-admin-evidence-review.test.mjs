import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const source=readFileSync(new URL('../../../src/app/dashboard/admin/services/providers/[id]/page.tsx',import.meta.url),'utf8');
const apiSource=readFileSync(new URL('../../../src/lib/serviceOperationsApi.ts',import.meta.url),'utf8');
const transpile=s=>ts.transpileModule(s,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.React,esModuleInterop:true,target:ts.ScriptTarget.ES2022}}).outputText;
const text=n=>n==null?'':typeof n==='string'?n:Array.isArray(n)?n.map(text).join(' '):text(n.children);
async function harness(t,{version='a'.repeat(64),reject=false}={}){
 const calls=[],user={email:'synthetic-admin@invalid.example'};
 const evidence={id:'document',scope:'CAPABILITY',entityId:'capability',kind:'DOCUMENT',label:'Synthetic policy',createdAt:'2026-12-01',evidenceType:'INSPECTION_PUBLIC_LIABILITY',evidenceStatus:'PENDING',evidenceExpiresAt:'2027-01-01',evidenceVersion:version};
 const detail={id:'capability',serviceType:'INSPECTION',status:'PENDING',appliedAt:'2026-12-01',contractor:{businessName:'Synthetic provider',user:{}},attachments:[evidence],auditEntries:[],statusHistory:[],verification:{ready:false,verificationStatus:'IN_REVIEW',requirements:[{type:evidence.evidenceType,title:'Public Liability',state:'PENDING',expiryRequired:true}]}};
 const apiClient=async(path,options={})=>{
  calls.push({path,method:options.method||'GET',body:options.body?JSON.parse(options.body):undefined});
  if(options.method==='PATCH'){
   if(reject)throw Error('Verification evidence changed. Reload the page and review the current document.');
   return {data:{evidence,verification:detail.verification}};
  }
  return {data:detail};
 };
 const apiExports={};runInNewContext(transpile(apiSource),{exports:apiExports,require:n=>{assert.equal(n,'./apiClient');return {apiClient}}});
 const host=name=>props=>React.createElement(name,props,props.children);
 const modules={'react':React,'next/link':host('a'),'next/navigation':{useParams:()=>({id:'capability'})},
  '@/context/AuthContext':{useAuth:()=>({user,profile:null})},'@/components/dashboard/DashboardSidebar':{DashboardSidebar:()=>null},
  '@/components/ui/Button':{Button:host('button')},'@/lib/servicesApi':{SERVICE_LABELS:{INSPECTION:'Inspection'},adminReviewCapability:()=>{throw Error('Unexpected capability approval')}},
  '@/components/tradexchange/AdminOperatingBasePanel':{AdminOperatingBasePanel:()=>null},
  '@/lib/tradeMarketplace':{marketplacePreparationEnabled:false},
  '@/lib/serviceOperationsApi':apiExports,'lucide-react':Object.fromEntries(['AlertCircle','ArrowLeft','Ban','CheckCircle','CreditCard','Edit3','ExternalLink','FileText','Loader2','Save','Upload','XCircle'].map(n=>[n,()=>null]))};
 const exports={};runInNewContext(transpile(source),{exports,React,prompt:()=> 'Synthetic review reason',require:n=>{assert.ok(n in modules,'Unexpected dependency '+n);return modules[n]}});
 let renderer;await act(async()=>{renderer=create(React.createElement(exports.default))});
 t.after(async()=>act(async()=>renderer.unmount()));
 const press=async label=>{const node=renderer.root.findAll(n=>n.type==='button').find(n=>text(n.toJSON?.()||{children:n.children.map(c=>typeof c==='string'?c:{children:c.props.children})}).includes(label));assert.ok(node,label);await act(async()=>node.props.onClick())};
 return {calls,press,text:()=>text(renderer.toJSON())};
}
for(const [label,status] of [['Approve evidence','APPROVED'],['Reject evidence','REJECTED']]){
 test('admin screen sends displayed evidence version for '+status+' without replaying its old expiry',async t=>{
  const h=await harness(t);await h.press(label);
  const writes=h.calls.filter(c=>c.method==='PATCH');assert.equal(writes.length,1);
  assert.equal(writes[0].body.expectedVersion,'a'.repeat(64));assert.equal(writes[0].body.status,status);
  assert.ok(!('expiresAt' in writes[0].body));assert.match(h.text(),status==='APPROVED'?/Evidence approved\./:/Evidence rejected\./);
 });
}
test('admin screen with a missing version requires reload without sending a review',async t=>{
 const h=await harness(t,{version:null});await h.press('Approve evidence');
 assert.equal(h.calls.filter(c=>c.method==='PATCH').length,0);assert.match(h.text(),/Reload this page/);
});
test('admin screen reports a stale-version conflict without false approval success',async t=>{
 const h=await harness(t,{reject:true});await h.press('Approve evidence');
 assert.match(h.text(),/Verification evidence changed/);assert.doesNotMatch(h.text(),/Evidence approved\./);
});
