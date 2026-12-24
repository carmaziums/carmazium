import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createMutableStore, workspaceAuthModules } from './helpers/native-workspace-harness.mjs';
import { decode } from 'base64-arraybuffer';
import React, { useEffect } from 'react';
import renderer, { act } from 'react-test-renderer';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const tick = () => new Promise(setImmediate);
const deferred = () => { let resolve, reject; const promise = new Promise((a,b) => { resolve=a; reject=b; }); return {promise,resolve,reject}; };
const token = id => 'header.'+Buffer.from(JSON.stringify({sub:id})).toString('base64url')+'.signature';
const profile = (id='actor') => ({id,role:'DEALER',email:id+'@example.invalid',firstName:'Example',lastName:'User',
  phone:'000',postcode:'B1 1AA',location:'Birmingham',dealerStaffMemberships:[{role:'SALES_AGENT',isActive:true,dealerProfile:{id:'a',companyName:'Business A',isVerified:true}}]});
const session = (id='actor') => ({user:{id,email_confirmed_at:'2026-01-01'},access_token:token(id)});
const ok = data => ({ok:true,status:200,text:async()=>JSON.stringify(data),json:async()=>data});
function compile(file, modules={},globals={}) {
  const exports={};
  runInNewContext(ts.transpileModule(readFileSync(new URL('../src/'+file,import.meta.url),'utf8'),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.React,esModuleInterop:true},
  }).outputText,{exports,require:name=>{assert.ok(name in modules,name);return modules[name];},console:{warn(){},error(){}},
    atob,Headers,AbortController,FormData,setTimeout,clearTimeout,Date,process:{env:{}},...globals});
  return exports;
}
function harness() {
  let state, currentSession=session(), handler, reads=0, signIns=0, responseProfile=profile();
  const calls=[], signOuts=[];
  let detach=async()=>{};
  let serve = async url => ok(url.endsWith('/users/me') ? {success:true,data:responseProfile} : {success:true});
  const modules=workspaceAuthModules(compile),w=modules['../lib/tradeWorkspaceAdapter'],workspace=modules['./workspaceStore'],events=compile('lib/authEvents.ts');
  const auth={
    async getSession(){reads++;return {data:{session:currentSession}};},
    async signInWithPassword({email}){signIns++;currentSession=session(email.split('@')[0]);return {data:{user:currentSession.user,session:currentSession}};},
    async signOut(options){signOuts.push(options);currentSession=null;},
  };
  const {apiClient}=compile('lib/apiClient.ts',{
    '../store/workspaceStore':workspace,'./workspaceCompatibility':{ensureNativeWorkspaceSupport:async()=>{}},'base64-arraybuffer':{decode},
    './supabase':{getAccessToken:async()=>currentSession?.access_token??null},'./authEvents':events,'./network':{isOnline:()=>true},
  },{fetch:async(url,options)=>{calls.push({url,options});return serve(url,options);}});
  const {useAuthStore}=compile('store/authStore.ts',{
    ...modules,zustand:{create(factory){const store=createMutableStore(factory);state=store.getState();return store;}},
    '../lib/supabase':{supabase:{auth},hybridStorageAdapter:{}},
    '../lib/apiClient':{apiClient},'../lib/authEvents':events,
    '../lib/authSubscription':{subscribeDeferredAuthChanges(fn){handler=fn;return()=>{};}},
    'expo-secure-store':{getItemAsync:async()=>'1',setItemAsync:async()=>{}},
    '../lib/navigationRef':{navigationRef:{isReady:()=>false}},
    '../lib/sellWizardStore':{detachSellWizardDraft:()=>detach()},
  },{setTimeout:fn=>{queueMicrotask(fn);return 1;},clearTimeout(){}});
  useAuthStore.getState().subscribeToAuthChanges();
  return {state,w,workspace,apiClient,calls,signOuts,auth,
    setDetach(fn){detach=fn;},serve(fn){serve=fn;},setProfile(p){responseProfile=p;},setSession(s){currentSession=s;},
    emit:(event,s=currentSession)=>handler(event,s),
    get session(){return currentSession;},get signIns(){return signIns;},get reads(){return reads;}};
}
const timeout = () => { throw Object.assign(Error('aborted'),{name:'AbortError'}); };

test('timeout preserves the session and remembered workspace, blocking private reads/writes until retry',async()=>{
  const h=harness();await h.state.initializeAuth();h.state.chooseWorkspace('dealer:a');
  h.serve(async url=>url.endsWith('/users/me')?timeout():ok({success:true}));
  await h.state.initializeAuth();
  assert.equal(h.state.isAuthenticated,true);assert.equal(h.state.user.id,'actor');
  assert.equal(h.state.authRecovery,'retry');assert.equal(h.w.getWorkspaceSnapshot().selected,null);assert.equal(h.workspace.useWorkspaceStore.getState().selected?.id,'dealer:a');assert.equal(h.workspace.useWorkspaceStore.getState().profileVerified,false);
  assert.equal(h.signOuts.length,0);assert.equal(h.session.user.id,'actor');
  const count=h.calls.length;
  for(const method of ['GET','POST','PUT','DELETE'])await assert.rejects(h.apiClient('/services/jobs',{method}),/AUTH_RECOVERY_REQUIRED/);
  assert.equal(h.calls.length,count);
  assert.throws(()=>h.state.chooseWorkspace('personal'),/Retry account verification/);
  h.serve(async url=>ok(url.endsWith('/users/me')?{success:true,data:profile()}:{success:true}));
  await h.state.initializeAuth();
  assert.equal(h.state.authRecovery,null);assert.equal(h.w.getWorkspaceSnapshot().selected,'dealer:a');
  await h.apiClient('/services/jobs');assert.equal(h.signIns,0);
});

test('cold restore timeout shows recovery without presenting a guest account',async()=>{
  const h=harness();h.serve(async()=>timeout());await h.state.initializeAuth();
  assert.equal(h.state.authRecovery,'retry');assert.equal(h.state.authInitialized,true);
  assert.equal(h.state.user,null);assert.equal(h.signOuts.length,0);
});

test('a failed cookie bridge can recover through the real bearer profile',async()=>{
  const h=harness();h.serve(async url=>url.endsWith('/auth/supabase-session')?timeout():ok({success:true,data:profile()}));
  await h.state.initializeAuth();assert.equal(h.state.isAuthenticated,true);assert.equal(h.state.authRecovery,null);
  for(const c of h.calls)assert.equal(c.options.headers.get('Authorization'),'Bearer '+token('actor'));
});

for(const status of [401,403])test('definitive profile '+status+' clears authority and signs out only this device',async()=>{
  const h=harness();await h.state.initializeAuth();
  h.serve(async url=>url.endsWith('/users/me')?{ok:false,status,text:async()=>'Access denied'}:ok({success:true}));
  await h.state.initializeAuth();
  assert.equal(h.state.isAuthenticated,false);assert.equal(h.state.authRecovery,null);
  assert.equal(h.w.getWorkspaceSnapshot().userId,null);
  assert.equal(h.signOuts.length,1);assert.equal(h.signOuts[0].scope,'local');
});

test('an absent saved session clears remembered authority without network calls',async()=>{
  const h=harness();await h.state.initializeAuth();h.setSession(null);const count=h.calls.length;
  await h.state.initializeAuth();assert.equal(h.state.isAuthenticated,false);assert.equal(h.state.authRecovery,null);
  assert.equal(h.calls.length,count);assert.equal(h.w.getWorkspaceSnapshot().userId,null);
});

test('a foreign backend identity cannot hydrate or retain private authority',async()=>{
  const h=harness();h.setProfile(profile('other'));await h.state.initializeAuth();
  assert.equal(h.state.isAuthenticated,false);assert.equal(h.state.authRecovery,null);
  assert.equal(h.w.getWorkspaceSnapshot().userId,null);assert.equal(h.signOuts[0].scope,'local');
});

test('logout while profile hydration is pending cannot be undone by the late response',async()=>{
  const h=harness();await h.state.initializeAuth();const pending=deferred();
  h.serve(url=>url.endsWith('/users/me')?pending.promise:Promise.resolve(ok({success:true})));
  const restore=h.state.initializeAuth();await tick();
  await h.state.logout();pending.resolve(ok({success:true,data:profile()}));await restore;
  assert.equal(h.state.isAuthenticated,false);assert.equal(h.state.authRecovery,null);
  assert.equal(h.state.user,null);assert.equal(h.w.getWorkspaceSnapshot().userId,null);
});

test('a late failed restore cannot overwrite a newer successful login',async()=>{
  const h=harness();await h.state.initializeAuth();const pending=deferred();let first=true;
  h.serve(url=>url.endsWith('/users/me')&&first?(first=false,pending.promise):Promise.resolve(ok({success:true,data:profile('new')})));
  const old=h.state.initializeAuth();await tick();
  await h.state.login('new@example.invalid','synthetic');
  pending.reject(Object.assign(Error('aborted'),{name:'AbortError'}));await old;
  assert.equal(h.state.user.id,'new');assert.equal(h.state.isAuthenticated,true);
  assert.equal(h.state.authRecovery,null);assert.equal(h.state.isLoading,false);
});

test('a late successful restore cannot overwrite a newer failed login',async()=>{
  const h=harness();await h.state.initializeAuth();const pending=deferred();
  h.serve(url=>url.endsWith('/users/me')?pending.promise:Promise.resolve(ok({success:true})));
  const old=h.state.initializeAuth();await tick();
  h.auth.signInWithPassword=async()=>({data:{},error:Error('Invalid credentials')});
  await assert.rejects(h.state.login('new@example.invalid','synthetic'),/Invalid credentials/);
  pending.resolve(ok({success:true,data:profile()}));await old;
  assert.equal(h.state.user,null);assert.equal(h.state.isAuthenticated,false);
  assert.equal(h.state.authRecovery,null);assert.equal(h.state.isLoading,false);
});

test('a workspace reset during hydration discards the old profile and requires fresh recovery',async()=>{
  const h=harness();await h.state.initializeAuth();const pending=deferred();
  h.serve(url=>url.endsWith('/users/me')?pending.promise:Promise.resolve(ok({success:true})));
  const restore=h.state.initializeAuth();await tick();h.w.clearWorkspace();
  pending.resolve(ok({success:true,data:profile()}));await restore;
  assert.equal(h.state.authRecovery,'retry');assert.equal(h.w.getWorkspaceSnapshot().userId,null);
  await assert.rejects(h.apiClient('/services/jobs'),/AUTH_RECOVERY_REQUIRED/);
});

test('retry removes a business that is no longer present in the fresh profile',async()=>{
  const h=harness();await h.state.initializeAuth();h.state.chooseWorkspace('dealer:a');
  h.setProfile({...profile(),dealerStaffMemberships:[]});await h.state.initializeAuth();
  assert.equal(h.state.authRecovery,null);assert.notEqual(h.w.getWorkspaceSnapshot().selected,'dealer:a');
  assert.throws(()=>h.state.chooseWorkspace('dealer:a'),/available account/);
});

test('private responses already in flight are discarded when verification pauses',async()=>{
  const h=harness();await h.state.initializeAuth();const pending=deferred();
  h.serve(async()=>pending.promise);const request=h.apiClient('/services/jobs');await tick();
  h.w.suspendWorkspace();pending.resolve(ok({private:'old'}));
  await assert.rejects(request,/WORKSPACE_CHANGED/);
});

test('account-global bootstrap keeps bearer authentication while private calls are suspended',async()=>{
  const h=harness();await h.state.initializeAuth();h.state.chooseWorkspace('dealer:a');h.w.suspendWorkspace();
  await h.apiClient('/users/me');const call=h.calls.at(-1);
  assert.equal(call.options.headers.get('Authorization'),'Bearer '+token('actor'));
  assert.equal(call.options.headers.has('X-Carmazium-Workspace'),false);
  await assert.rejects(h.apiClient('/services/jobs'),/AUTH_RECOVERY_REQUIRED/);
});

test('ordinary login backend timeout can retry the saved session without another password login',async()=>{
  const h=harness();h.serve(async url=>url.endsWith('/users/me')?timeout():ok({success:true}));
  await h.state.login('actor@example.invalid','synthetic');
  assert.equal(h.state.authRecovery,'retry');assert.equal(h.signIns,1);assert.equal(h.signOuts.length,0);
  h.serve(async url=>ok(url.endsWith('/users/me')?{success:true,data:profile()}:{success:true}));
  await h.state.initializeAuth();assert.equal(h.state.isAuthenticated,true);assert.equal(h.signIns,1);
});

test('remote sign-out while recovering clears the session locally and stops recovery',async()=>{
  const h=harness();await h.state.initializeAuth();h.serve(async()=>timeout());await h.state.initializeAuth();
  await h.emit('SIGNED_OUT');assert.equal(h.state.authRecovery,null);assert.equal(h.state.isAuthenticated,false);
  assert.equal(h.signOuts[0].scope,'local');
});

test('recovery boundary unmounts private subscriptions, removes actions and restores them only after confirmation',async()=>{
  const {AuthRecoveryBoundary}=compile('components/AuthRecoveryBoundary.tsx',{
    react:React,'react-native':{View:'View',ScrollView:'ScrollView',Text:'Text',Pressable:'Button',ActivityIndicator:'Spinner',StyleSheet:{create:x=>x}},
    '../constants/colors':{Colors:{}},
    'react-native-safe-area-context':{SafeAreaProvider:'SafeAreaProvider',SafeAreaView:'SafeAreaView'},
  });
  let connections=0,closes=0,retries=0,signouts=0;
  function Private(){useEffect(()=>{connections++;return()=>{closes++;};},[]);return React.createElement('PrivateAction');}
  const view=state=>React.createElement(AuthRecoveryBoundary,{state,onRetry:()=>retries++,onSignOut:()=>signouts++},React.createElement(Private));
  let tree;await act(async()=>{tree=renderer.create(view(null));});assert.equal(connections,1);
  await act(async()=>tree.update(view('checking')));assert.equal(closes,1);assert.equal(tree.root.findAllByType('PrivateAction').length,0);
  await act(async()=>tree.update(view('retry')));assert.equal(connections,1);
  const scroll=tree.root.findByType('ScrollView');assert.equal(scroll.props.contentContainerStyle.flexGrow,1);
  assert.equal(scroll.props.contentContainerStyle.height,undefined);
  const buttons=tree.root.findAllByType('Button');await act(async()=>buttons[0].props.onPress());assert.equal(retries,1);
  await act(async()=>buttons[1].props.onPress());assert.equal(signouts,1);
  await act(async()=>tree.update(view(null)));assert.equal(connections,2);
  await act(async()=>tree.unmount());assert.equal(closes,2);
});

test('a saved session changing during validation is preserved for fresh recovery, never revoked as the old actor',async()=>{
  const h=harness();await h.state.initializeAuth();const pending=deferred();
  h.serve(url=>url.endsWith('/users/me')?pending.promise:Promise.resolve(ok({success:true})));
  const restore=h.state.initializeAuth();await tick();h.setSession(session('new'));
  pending.resolve(ok({success:true,data:profile()}));await restore;
  assert.equal(h.state.authRecovery,'retry');assert.equal(h.signOuts.length,0);assert.equal(h.session.user.id,'new');
  h.serve(async url=>ok(url.endsWith('/users/me')?{success:true,data:profile('new')}:{success:true}));
  await h.state.initializeAuth();assert.equal(h.state.user.id,'new');assert.equal(h.state.authRecovery,null);
});

test('old logout cleanup cannot remove a newly signed-in account',async()=>{
  const h=harness();await h.state.initializeAuth();const pending=deferred();h.setDetach(()=>pending.promise);
  const oldLogout=h.state.logout();
  h.serve(async url=>ok(url.endsWith('/users/me')?{success:true,data:profile('new')}:{success:true}));
  await assert.rejects(h.state.login('new@example.invalid','synthetic'),/Sign-out is still finishing/);assert.equal(h.signIns,0);assert.equal(h.w.getWorkspaceSnapshot().userId,null);pending.resolve();await oldLogout;await tick();await h.state.login('new@example.invalid','synthetic');
  assert.equal(h.state.user.id,'new');assert.equal(h.session.user.id,'new');assert.equal(h.signOuts.length,1);assert.equal(h.signOuts[0].scope,'local');
});

test('removing an unconfirmed saved session retains email verification instead of treating it as expiry',async()=>{
  const h=harness();h.setSession({...session(),user:{id:'actor',email:'actor@example.invalid'}});
  h.auth.signOut=async()=>{h.setSession(null);await h.emit('SIGNED_OUT',null);};
  await h.state.initializeAuth();
  assert.equal(h.state.pendingEmailVerification,true);assert.equal(h.state.isAuthenticated,false);
  assert.equal(h.state.authRecovery,null);assert.equal(h.state.user.id,'actor');
});

test('malformed successful profile response pauses private work instead of silently presenting a guest',async()=>{
  const h=harness();h.serve(async()=>ok({success:false}));
  await h.state.login('actor@example.invalid','synthetic');
  assert.equal(h.state.authRecovery,'retry');assert.equal(h.signOuts.length,0);
  await assert.rejects(h.apiClient('/services/jobs'),/AUTH_RECOVERY_REQUIRED/);
});

for(const operation of ['login','signup'])test(operation+' cannot hydrate an old actor after an external account change during profile retrieval',async()=>{
  const h=harness();const pending=deferred();
  h.auth.signUp=async()=>({data:{user:h.session.user,session:h.session}});
  h.serve(url=>url.endsWith('/users/me')?pending.promise:Promise.resolve(ok({success:true})));
  const request=operation==='login'?h.state.login('actor@example.invalid','synthetic'):h.state.signup('actor@example.invalid','synthetic','Example User');
  await tick();h.setSession(session('external'));await h.emit('SIGNED_IN',h.session);
  pending.resolve(ok({success:true,data:profile()}));await assert.rejects(request,/AUTH_STATE_CHANGED/);
  assert.equal(h.state.user,null);assert.equal(h.state.authRecovery,'retry');assert.equal(h.signOuts.length,0);
  assert.equal(h.session.user.id,'external');
  h.serve(async url=>ok(url.endsWith('/users/me')?{success:true,data:profile('external')}:{success:true}));
  await h.state.initializeAuth();assert.equal(h.state.user.id,'external');assert.equal(h.state.authRecovery,null);
});

test('optional partner role permission denial retains the verified buyer session',async()=>{
  const h=harness(), buyer={...profile(),role:'BUYER'};
  h.serve(async url=>url.endsWith('/users/elevate')?{ok:false,status:403,text:async()=>'Role upgrade is not available'}:
    ok(url.endsWith('/users/me')?{success:true,data:buyer}:{success:true}));
  await h.state.initializeAuth('DEALER');
  assert.equal(h.state.isAuthenticated,true);assert.equal(h.state.authRecovery,null);
  assert.equal(h.state.accountRole,'buyer');assert.equal(h.signOuts.length,0);
});

test('late forced-logout cleanup cannot detach the next account draft',async()=>{
  const h=harness();await h.state.initializeAuth();const pending=deferred();let detaches=0;
  h.setDetach(async()=>{detaches++;});h.auth.signOut=()=>pending.promise;
  const old=h.state.forceLogout();
  h.serve(async url=>ok(url.endsWith('/users/me')?{success:true,data:profile('new')}:{success:true}));
  await assert.rejects(h.state.login('new@example.invalid','synthetic'),/Sign-out is still finishing/);assert.equal(h.signIns,0);assert.equal(h.w.getWorkspaceSnapshot().userId,null);assert.equal(detaches,1);pending.resolve();await old;await tick();assert.equal(detaches,2);await h.state.login('new@example.invalid','synthetic');const afterLogin=detaches;await tick();assert.equal(detaches,afterLogin);
  assert.equal(h.state.user.id,'new');assert.equal(h.session.user.id,'new');assert.equal(h.w.getWorkspaceSnapshot().userId,'new');
});

test('an old-token 401 cannot revoke a newer externally changed session',async()=>{
  const h=harness();await h.state.initializeAuth();const pending=deferred();
  h.serve(url=>url.endsWith('/users/me')?pending.promise:Promise.resolve(ok({success:true})));
  const old=h.state.initializeAuth();await tick();h.setSession(session('new'));
  pending.resolve({ok:false,status:401,text:async()=>'Session invalid'});await old;
  assert.equal(h.signOuts.length,0);assert.equal(h.session.user.id,'new');assert.equal(h.state.authRecovery,'retry');
});

test('a profile from a newly changed saved account is not mistaken for a forged old identity',async()=>{
  const h=harness();await h.state.initializeAuth();const pending=deferred();
  h.serve(url=>url.endsWith('/users/me')?pending.promise:Promise.resolve(ok({success:true})));
  const old=h.state.initializeAuth();await tick();h.setSession(session('new'));
  pending.resolve(ok({success:true,data:profile('new')}));await old;
  assert.equal(h.signOuts.length,0);assert.equal(h.state.authRecovery,'retry');assert.equal(h.session.user.id,'new');
});

test('a bridge body from an earlier account never dispatches with the new bearer',async()=>{
  const h=harness();h.setSession(session('new'));
  await assert.rejects(h.apiClient('/auth/supabase-session',{method:'POST',body:JSON.stringify({token:token('actor')})}),/WORKSPACE_CHANGED/);
  assert.equal(h.calls.length,0);assert.equal(h.signOuts.length,0);
});

test('password recovery exits the paused private tree without bridging the restricted session',async()=>{
  const h=harness();await h.state.initializeAuth();h.serve(async()=>timeout());await h.state.initializeAuth();
  const count=h.calls.length;await h.emit('PASSWORD_RECOVERY');
  assert.equal(h.state.authRecovery,null);assert.equal(h.state.isAuthenticated,false);
  assert.equal(h.state.authInitialized,true);assert.equal(h.state.user,null);assert.equal(h.w.getWorkspaceSnapshot().userId,null);
  assert.equal(h.calls.length,count);assert.equal(h.signOuts.length,0);
  await assert.rejects(h.apiClient('/services/jobs'),/AUTH_RECOVERY_REQUIRED/);
});

test('canonical checkout returns retain only a job ID and replay once for the same actor/workspace',()=>{
  const {createPendingServiceReturn}=compile('lib/pendingServiceReturn.ts',{}, {URL});
  const q=createPendingServiceReturn(),scope={actorId:'actor',workspace:'dealer:a'},id='11111111-2222-3333-4444-555555555555';
  assert.equal(q.capture('https://carmazium.com/services/jobs/'+id+'?paid=1&amount=999&session_id=private-session',scope),true);
  const target=q.take(scope);
  assert.equal(target.name,'CustomerServiceJobDetail');assert.equal(target.params.jobId,id);
  assert.deepEqual(Object.keys(target.params),['jobId']);assert.equal(JSON.stringify(target).includes('private-session'),false);
  assert.equal(target.actorId,'actor');assert.equal(target.workspace,'dealer:a');assert.equal(q.take(scope),null);
});

test('checkout return queue rejects tokens, external origins, malformed IDs and cross-account/workspace replay',()=>{
  const {createPendingServiceReturn}=compile('lib/pendingServiceReturn.ts',{}, {URL});
  const q=createPendingServiceReturn(),scope={actorId:'actor',workspace:'personal'},id='11111111-2222-3333-4444-555555555555';
  for(const url of ['https://evil.example/services/jobs/'+id,'https://carmazium.com.evil.example/services/jobs/'+id,
    'carmazium://services/jobs/'+id+'#access_token=secret','https://carmazium.com/services/jobs/'+id+'?code=secret',
    'https://carmazium.com/services/jobs/not-an-id','https://user:secret@carmazium.com/services/jobs/'+id])
    assert.equal(q.capture(url,scope),false);
  for(const other of [{actorId:'other',workspace:'personal'},{actorId:'actor',workspace:'dealer:a'}]){
    assert.equal(q.capture('carmazium://services/jobs/'+id,scope),true);assert.equal(q.take(other),null);assert.equal(q.take(scope),null);
  }
  q.capture('https://carmazium.com/services/jobs/'+id,scope);q.clear();assert.equal(q.take(scope),null);
});

test('a queued checkout route cannot be consumed after the authenticated account or workspace changes',async()=>{
  const h=harness();await h.state.initializeAuth();
  const target={name:'CustomerServiceJobDetail',params:{jobId:'11111111-2222-3333-4444-555555555555'},actorId:'actor',workspace:'personal'};
  h.state.setPostLoginRedirect(target);h.state.chooseWorkspace('dealer:a');assert.equal(h.state.consumePostLoginRedirect(),null);
  h.state.chooseWorkspace('personal');h.state.setPostLoginRedirect(target);
  h.serve(async url=>ok(url.endsWith('/users/me')?{success:true,data:profile('new')}:{success:true}));
  await h.state.login('new@example.invalid','synthetic');assert.equal(h.state.consumePostLoginRedirect(),null);
});

test('implicit recovery sign-in and refresh events never bridge restricted tokens; explicit normal login still works',async()=>{
  const h=harness();await h.state.initializeAuth();
  h.state.preparePasswordRecovery();const count=h.calls.length;
  await h.emit('SIGNED_IN');await h.emit('TOKEN_REFRESHED');
  assert.equal(h.calls.length,count);assert.equal(h.state.isAuthenticated,false);
  assert.equal(h.w.getWorkspaceSnapshot().userId,null);
  await h.state.login('actor@example.invalid','synthetic');assert.equal(h.state.isAuthenticated,true);
});

test('account change during optional role elevation preserves the newer session and discards the old attempt',async()=>{
  const h=harness();h.serve(async url=>{
    if(url.endsWith('/users/elevate')){h.setSession(session('new'));return ok({success:true});}
    return ok(url.endsWith('/users/me')?{success:true,data:h.session.user.id==='actor'?{...profile(),role:'BUYER'}:profile('new')}:{success:true});
  });
  await h.state.beginOAuthSignIn();try { await assert.rejects(h.state.initializeAuth('DEALER'),/AUTH_STATE_CHANGED|WORKSPACE_CHANGED/); } finally { h.state.endOAuthSignIn(); }
  assert.equal(h.state.authRecovery,'retry');assert.equal(h.signOuts.length,0);assert.equal(h.session.user.id,'new');
  assert.equal(h.state.isAuthenticated,false);
});

test('optional account-global role mutation cannot dispatch as a different actor',async()=>{
  const h=harness();h.setSession(session('new'));
  await assert.rejects(h.apiClient('/users/elevate',{method:'POST',expectedActorId:'actor',body:'{"newRole":"DEALER"}'}),/WORKSPACE_CHANGED/);
  assert.equal(h.calls.length,0);
});
