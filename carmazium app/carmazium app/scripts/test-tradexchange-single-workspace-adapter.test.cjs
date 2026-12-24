const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const path = require('node:path');
const ts = require('typescript');
const React = require('react');
const { act, create: render } = require('react-test-renderer');
const { create } = require('zustand');
const { decode } = require('base64-arraybuffer');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
function load(file, modules = {}) {
  const src = readFileSync(path.join(__dirname, '../src', file), 'utf8');
  const out = ts.transpileModule(src, {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},reportDiagnostics:true});
  assert.equal(out.diagnostics.length,0);
  const exports={};
  runInNewContext(out.outputText,{exports,require(name){assert.ok(name in modules,name);return modules[name];},Error,Date,Uint8Array});
  return exports;
}
const jwt = id => 'fixture.'+Buffer.from(JSON.stringify({sub:id})).toString('base64url')+'.fixture';
const member=(id,role='SALES_AGENT',active=true)=>({role,isActive:active,dealerProfile:{id,companyName:id,isVerified:true}});
const profile={id:'actor',role:'DEALER',dealerProfile:{id:'own',companyName:'Own business',isVerified:true},dealerStaffMemberships:[member('a'),member('b','FINANCE_MANAGER'),member('expired','ADMIN',false),member('forged','OWNER')]};
function harness() {
  const model=load('lib/nativeWorkspace.ts');
  const canonical=load('store/workspaceStore.ts',{'zustand':{create},'../lib/nativeWorkspace':model});
  const adapter=load('lib/tradeWorkspaceAdapter.ts',{'base64-arraybuffer':{decode},'../store/workspaceStore':canonical,'./nativeWorkspace':model});
  const hook=load('lib/useNativeWorkspace.ts',{'react':React,'./tradeWorkspaceAdapter':adapter});
  adapter.hydrateWorkspaceProfile(profile);
  return {adapter,canonical,store:canonical.useWorkspaceStore,hook};
}
test('legacy consumers and canonical navigation use one account selection and generation',()=>{
  const h=harness(), a=h.adapter;
  const first=a.getWorkspaceSnapshot();
  assert.equal(first.selected,'personal');
  assert.deepEqual(Array.from(first.choices,c=>c.id),['personal','dealer:own','dealer:a','dealer:b']);
  assert.equal(first,a.getWorkspaceSnapshot());
  let notified=0;const stop=a.subscribeWorkspace(()=>notified++);
  h.store.getState().selectWorkspace('dealer:b');
  assert.equal(a.getWorkspaceSnapshot().selected,'dealer:b');
  assert.equal(a.getWorkspaceSnapshot().version,h.canonical.captureWorkspace().generation);
  a.selectWorkspace('actor','dealer:own');
  assert.equal(h.store.getState().selected.id,'dealer:own');
  assert.equal(notified,2);stop();
});
test('recovery hides legacy scope and invalidates old callbacks without discarding verified selection after refresh',()=>{
  const h=harness(), a=h.adapter;
  a.selectWorkspace('actor','dealer:a');
  const old=a.getWorkspaceSnapshot();
  a.suspendWorkspace();
  const waiting=a.getWorkspaceSnapshot();
  assert.equal(waiting.userId,null);assert.equal(waiting.selected,null);assert.equal(waiting.choices.length,0);
  assert.throws(()=>a.assertWorkspaceVersion(old.version),/WORKSPACE_CHANGED/);
  assert.throws(()=>a.selectWorkspace('actor','dealer:b'),/AUTH_RECOVERY_REQUIRED/);
  assert.throws(()=>a.workspaceHeaders(jwt('actor')),/AUTH_RECOVERY_REQUIRED/);
  a.hydrateWorkspaceProfile(profile);
  assert.equal(a.getWorkspaceSnapshot().selected,'dealer:a');
  assert.ok(a.getWorkspaceSnapshot().version>waiting.version);
});
test('scoped requests reject stale identities, revoked workspaces and forged headers',()=>{
  const h=harness(),a=h.adapter;
  a.selectWorkspace('actor','dealer:a');const old=a.getWorkspaceSnapshot();
  assert.equal(a.workspaceHeaders(jwt('actor'))['X-Carmazium-Workspace'],'dealer:a');
  assert.throws(()=>a.workspaceHeaders(jwt('other')),/WORKSPACE_CHANGED/);
  assert.throws(()=>a.workspaceHeaders(jwt('actor'),{...old,selected:'dealer:b'}),/WORKSPACE_CHANGED/);
  a.hydrateWorkspaceProfile({...profile,dealerStaffMemberships:[member('b')]});
  assert.equal(a.getWorkspaceSnapshot().selected,'personal');
  assert.throws(()=>a.workspaceHeaders(jwt('actor'),old),/WORKSPACE_CHANGED/);
  assert.throws(()=>a.selectWorkspace('actor','dealer:a'),/Choose an available account/);
  a.hydrateWorkspaceProfile({...profile,id:'new-actor'});
  assert.throws(()=>a.selectWorkspace('actor','dealer:b'),/Choose an available account/);
});
test('provider work is explicitly personal-scoped on the API and legacy preview cannot invent a workplace',()=>{
  const h=harness(),a=h.adapter;
  assert.throws(()=>a.selectPreviewWorkspace('dealer'),/Choose the business/);
  a.hydrateWorkspaceProfile({id:'provider',role:'CONTRACTOR'});
  assert.equal(a.getWorkspaceSnapshot().selected,'provider');
  assert.equal(a.workspaceHeaders(jwt('provider'))['X-Carmazium-Workspace'],'personal');
  a.selectPreviewWorkspace('dealer');
  assert.equal(a.getWorkspaceSnapshot().selected,'provider');
  a.clearWorkspace();
  assert.equal(a.getWorkspaceSnapshot().userId,null);
  assert.deepEqual(Object.keys(a.workspaceHeaders(null)),[]);
});
test('actual legacy hook re-renders on canonical selection and hides private scope during recovery',async()=>{
  const h=harness(), seen=[];
  function Probe(){const s=h.hook.useNativeWorkspace();seen.push([s.userId,s.selected,s.version]);return null;}
  let tree;
  await act(async()=>{tree=render(React.createElement(Probe));});
  await act(async()=>{h.store.getState().selectWorkspace('dealer:b');});
  assert.equal(seen.at(-1)[1],'dealer:b');
  await act(async()=>{h.store.getState().suspend();});
  assert.equal(seen.at(-1)[0],null);assert.equal(seen.at(-1)[1],null);
  await act(async()=>{tree.unmount();});
});