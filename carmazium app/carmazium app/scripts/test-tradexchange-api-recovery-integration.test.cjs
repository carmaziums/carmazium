const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const path = require('node:path');
const ts = require('typescript');
const { create } = require('zustand');
const { decode } = require('base64-arraybuffer');
function load(file, modules = {}, globals = {}) {
  const text = readFileSync(path.join(__dirname, '../src', file), 'utf8');
  const code = ts.transpileModule(text, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }, reportDiagnostics: true });
  assert.equal(code.diagnostics.length, 0);
  const exports = {};
  runInNewContext(code.outputText, { exports, require(name) { assert.ok(name in modules, name); return modules[name]; },
    Date, Error, TypeError, Headers, AbortController, FormData, Uint8Array, setTimeout, clearTimeout, process: {env:{}}, ...globals });
  return exports;
}
const jwt = id => 'fixture.' + Buffer.from(JSON.stringify({ sub: id })).toString('base64url') + '.fixture';
const profile = { id: 'actor', role: 'DEALER', dealerProfile: { id: 'business', companyName: 'Business', isVerified: true } };
function harness() {
  const model = load('lib/nativeWorkspace.ts');
  const workspace = load('store/workspaceStore.ts', {'zustand': {create}, '../lib/nativeWorkspace':model});
  const store = workspace.useWorkspaceStore;
  store.getState().reconcileProfile(profile);
  let token = jwt('actor'), reads = 0, redirects = 0, probeCount = 0;
  let reply = async () => ({ok:true,status:200,text:async()=> '{"success":true}'});
  const calls = [];
  const api = load('lib/apiClient.ts', {
    './supabase': {getAccessToken: async () => {reads++;return token;}},
    './authEvents': {emitAuthRedirect(){redirects++;}},
    './network': {isOnline:()=>true},
    '../store/workspaceStore':workspace,
    './workspaceCompatibility': {ensureNativeWorkspaceSupport:async()=>{probeCount++;}},
    'base64-arraybuffer': {decode}
  }, {fetch:async (url, config)=>{calls.push({url,config});return reply();}}).apiClient;
  return {store, workspace, api, calls, changeToken:t=>{token=t;}, setReply:r=>{reply=r;}, reads:()=>reads, redirects:()=>redirects, probes:()=>probeCount};
}
test('suspension invalidates all pending work and prevents selection; verified hydration restores scope',()=>{
  const h=harness(), before=h.workspace.captureWorkspace();
  h.store.getState().suspend();
  assert.equal(h.workspace.workspaceIsCurrent(before),false);
  assert.equal(h.workspace.captureWorkspace().header,null);
  assert.equal(h.store.getState().selectWorkspace('personal'),false);
  h.store.getState().reconcileProfile(profile);
  assert.equal(h.workspace.captureWorkspace().header,'dealer:business');
  assert.equal(h.workspace.captureWorkspace().profileVerified,true);
  assert.ok(h.workspace.captureWorkspace().generation>before.generation);
});
test('private requests stop during recovery and account bootstrap still works without workspace header',async()=>{
  const h=harness();h.store.getState().suspend();
  await assert.rejects(h.api('/services/marketplace/saved-providers'),/AUTH_RECOVERY_REQUIRED/);
  assert.equal(h.calls.length,0);
  await h.api('/users/me');
  assert.equal(h.calls.length,1);
  assert.equal(h.calls[0].config.headers.get('X-Carmazium-Workspace'),null);
});
test('expected actor mismatch stops before compatibility probe or mutation',async()=>{
  const h=harness();
  await assert.rejects(h.api('/services/marketplace/saved-providers/a',{method:'PUT',expectedActorId:'another'}),/WORKSPACE_CHANGED/);
  assert.equal(h.calls.length,0);assert.equal(h.probes(),0);
});
test('stale authentication bridge cannot send another account token',async()=>{
  const h=harness();
  await assert.rejects(h.api('/auth/supabase-session',{method:'POST',body:JSON.stringify({token:jwt('other')})}),/WORKSPACE_CHANGED/);
  assert.equal(h.calls.length,0);
});
test('signed private request retains scope and no-store headers without leaking custom fetch options',async()=>{
  const h=harness();
  await h.api('/services/marketplace/saved-providers',{cache:'no-store',expectedActorId:'actor',headers:{'X-Carmazium-Workspace':'dealer:wrong'}});
  const c=h.calls[0].config;
  assert.equal(c.headers.get('X-Carmazium-Workspace'),'dealer:business');
  assert.equal(c.headers.get('Cache-Control'),'no-store');
  assert.equal(c.headers.get('Pragma'),'no-cache');
  assert.equal('cache' in c,false);assert.equal('expectedActorId' in c,false);
});
test('a late old-token 401 cannot trigger logout for a newer token',async()=>{
  const h=harness();
  h.setReply(async()=>{h.changeToken(jwt('other'));return {ok:false,status:401,text:async()=> 'session invalid'};});
  await assert.rejects(h.api('/services/jobs'),/WORKSPACE_CHANGED/);
  assert.equal(h.redirects(),0);
});
test('HTTP conflict status remains available for booking recovery',async()=>{
  const h=harness();
  h.setReply(async()=>({ok:false,status:409,text:async()=> 'capacity changed'}));
  await assert.rejects(h.api('/services/jobs'),error=>error.status===409&&error.message==='capacity changed');
});
test('same-account real 401 triggers one redirect',async()=>{
  const h=harness();h.setReply(async()=>({ok:false,status:401,text:async()=> 'session invalid'}));
  await assert.rejects(h.api('/services/jobs'),/AUTH_REDIRECT/);assert.equal(h.redirects(),1);
});
function realProbeHarness() {
  const model=load('lib/nativeWorkspace.ts');
  const workspace=load('store/workspaceStore.ts', {'zustand':{create}, '../lib/nativeWorkspace':model});
  const store=workspace.useWorkspaceStore;
  store.getState().reconcileProfile(profile);
  let token=jwt('actor'), redirects=0;
  const calls=[];
  let probe=async (_url,config)=>({ok:true,status:200,json:async()=>({data:{version:1,workspace:config.headers['X-Carmazium-Workspace']}})});
  const fetch=async(url,config)=>{
    calls.push({url,config});
    if(url.endsWith('/dealers/workspace-context'))return probe(url,config);
    return {ok:true,status:200,text:async()=> '{"success":true}'};
  };
  const compatibility=load('lib/workspaceCompatibility.ts',{'../store/workspaceStore':workspace},{fetch});
  const api=load('lib/apiClient.ts',{
    './supabase':{getAccessToken:async()=>token},
    './authEvents':{emitAuthRedirect(){redirects++;}},
    './network':{isOnline:()=>true},
    '../store/workspaceStore':workspace,
    './workspaceCompatibility':compatibility,
    'base64-arraybuffer':{decode}
  },{fetch}).apiClient;
  return {store,api,calls,setProbe:p=>{probe=p;},setToken:t=>{token=t;},redirects:()=>redirects};
}
test('actual compatibility probe 401 redirects only the current session and never dispatches a booking',async()=>{
  const h=realProbeHarness();
  h.setProbe(async()=>({ok:false,status:401}));
  await assert.rejects(h.api('/services/jobs',{method:'POST',body:'{}'}),/AUTH_REDIRECT/);
  assert.equal(h.redirects(),1);
  assert.equal(h.calls.length,1);
  assert.ok(h.calls[0].url.endsWith('/dealers/workspace-context'));
});
test('actual probe 401 from a replaced token cannot redirect the newer session',async()=>{
  const h=realProbeHarness();
  h.setProbe(async()=>{h.setToken(jwt('new-actor'));return {ok:false,status:401};});
  await assert.rejects(h.api('/services/jobs',{method:'POST'}),/WORKSPACE_CHANGED/);
  assert.equal(h.calls.length,1);
  assert.equal(h.redirects(),0);
});
test('actual probe 401 from a previous workspace cannot redirect the current workspace',async()=>{
  const h=realProbeHarness();
  h.setProbe(async()=>{h.store.getState().selectWorkspace('personal');return {ok:false,status:401};});
  await assert.rejects(h.api('/services/jobs',{method:'POST'}),/WORKSPACE_CHANGED/);
  assert.equal(h.calls.length,1);
  assert.equal(h.redirects(),0);
});
test('actual probe 403 denies action but keeps the personal account signed in',async()=>{
  const h=realProbeHarness();
  h.setProbe(async()=>({ok:false,status:403}));
  await assert.rejects(h.api('/services/jobs',{method:'POST'}),/workplace is no longer available/);
  assert.equal(h.calls.length,1);
  assert.equal(h.redirects(),0);
});
test('successful compatibility probe cannot dispatch an old mutation after token replacement',async()=>{
  const h=realProbeHarness();
  h.setProbe(async(_url,config)=>{
    h.setToken(jwt('new-actor'));
    return {ok:true,status:200,json:async()=>({data:{version:1,workspace:config.headers['X-Carmazium-Workspace']}})};
  });
  await assert.rejects(h.api('/services/jobs',{method:'POST'}),/WORKSPACE_CHANGED/);
  assert.equal(h.calls.length,1);
  assert.equal(h.redirects(),0);
});
test('failed compatibility probe is not cached; a later verified explicit action dispatches once',async()=>{
  const h=realProbeHarness();
  h.setProbe(async()=>({ok:false,status:403}));
  await assert.rejects(h.api('/services/jobs',{method:'POST'}),/workplace is no longer available/);
  h.setProbe(async(_url,config)=>({ok:true,status:200,json:async()=>({data:{version:1,workspace:config.headers['X-Carmazium-Workspace']}})}));
  await h.api('/services/jobs',{method:'POST'});
  assert.equal(h.calls.length,3);
  assert.equal(h.calls.filter(x=>x.url.endsWith('/services/jobs')).length,1);
});
