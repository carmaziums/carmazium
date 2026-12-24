import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { decode } from 'base64-arraybuffer';
import { createMutableStore, workspaceAuthModules } from './helpers/native-workspace-harness.mjs';
import React from 'react';
import renderer, { act } from 'react-test-renderer';
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
function compile(path, modules = {}, globals = {}) {
  const exports = {};
  runInNewContext(ts.transpileModule(readFileSync(new URL('../src/' + path, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true },
  }).outputText, { exports, require: n => { assert.ok(n in modules, n); return modules[n]; },
    atob, Headers, AbortController, FormData, setTimeout, clearTimeout, console, process: { env: {} }, ...globals });
  return exports;
}
const member = id => ({ role: 'SALES_AGENT', isActive: true, dealerProfile: { id, companyName: 'Business ' + id } });
const profile = { id: 'actor', role: 'BUYER', dealerStaffMemberships: [member('a'), member('b')] };
const token = id => 'header.' + Buffer.from(JSON.stringify({ sub: id })).toString('base64url') + '.signature';
const deferred = () => { let resolve, reject; const promise = new Promise((a,b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const tick = () => new Promise(setImmediate);
function workspaceHarness() {
  const modules = workspaceAuthModules(compile);
  const w = modules['../lib/tradeWorkspaceAdapter'];
  const canonical = modules['./workspaceStore'];
  return { w, canonical, modules };
}
function workspace() { const {w,canonical}=workspaceHarness(); w.hydrateWorkspaceProfile(profile); return {...w, canonical}; }
test('mixed accounts default to personal and retain only available account-bound choices', () => {
  const w = workspace();
  assert.equal(w.getWorkspaceSnapshot().selected, 'personal');
  w.selectWorkspace('actor', 'dealer:b');
  const version = w.getWorkspaceSnapshot().version;
  w.hydrateWorkspaceProfile(profile);
  assert.equal(w.getWorkspaceSnapshot().version, version);
  w.hydrateWorkspaceProfile({ ...profile, dealerStaffMemberships: [member('a')] });
  assert.equal(w.getWorkspaceSnapshot().selected, 'personal');
  assert.throws(() => w.selectWorkspace('actor', 'dealer:b'));
  w.hydrateWorkspaceProfile({ ...profile, id: 'new-user' });
  assert.throws(() => w.selectWorkspace('actor', 'dealer:a'));
  assert.equal(w.getWorkspaceSnapshot().selected, 'personal');
});
test('owners retain their business default; duplicate memberships do not duplicate choices', () => {
  const w = workspace();
  w.hydrateWorkspaceProfile({ id: 'owner', role: 'DEALER', dealerProfile: { id: 'own', companyName: 'Own business' } });
  assert.equal(w.getWorkspaceSnapshot().selected, 'dealer:own');
  w.hydrateWorkspaceProfile({ ...profile, dealerStaffMemberships: [member('a'), member('a')] });
  assert.equal(w.getWorkspaceSnapshot().choices.length, 2);
});
test('provider and personal remain distinct without granting a dealer identity', () => {
  const w = workspace();
  w.hydrateWorkspaceProfile({ id: 'provider', role: 'CONTRACTOR' });
  assert.equal(w.getWorkspaceSnapshot().selected, 'provider');
  assert.equal(w.workspaceHeaders(token('provider'))['X-Carmazium-Workspace'], 'personal');
  w.selectWorkspace('provider', 'personal');
  assert.equal(w.workspaceHeaders(token('provider'))['X-Carmazium-Workspace'], 'personal');
  w.hydrateWorkspaceProfile({ id: 'admin', role: 'ADMIN' });
  assert.equal(w.getWorkspaceSnapshot().choices.length, 0);
});
test('JWT subject binding, role-preview ambiguity and logout fail closed', () => {
  const w = workspace();
  assert.throws(() => w.selectPreviewWorkspace('dealer'), /Choose the business/);
  assert.throws(() => w.workspaceHeaders(token('another')), /WORKSPACE_CHANGED/);
  assert.throws(() => w.workspaceHeaders('invalid'), /WORKSPACE_CHANGED/);
  w.selectWorkspace('actor', 'dealer:a');
  assert.equal(w.workspaceHeaders(token('actor'))['X-Carmazium-Workspace'], 'dealer:a');
  const version = w.getWorkspaceSnapshot().version; w.clearWorkspace();
  assert.throws(() => w.assertWorkspaceVersion(version), /WORKSPACE_CHANGED/);
});
function apiHarness({ fetch, getToken, probe, probeResponse } = {}) {
  const w = workspace(); w.selectWorkspace('actor','dealer:a');
  const calls = []; let redirects = 0;
  const request = fetch || (async () => ({ ok:true, status:200, text:async()=>'{"success":true}' }));
  const compatibility = probe ? { ensureNativeWorkspaceSupport: probe } : compile('lib/workspaceCompatibility.ts', {'../store/workspaceStore':w.canonical}, {
    fetch: async (...args) => { calls.push(args); return probeResponse || { ok:true, json:async()=>({data:{version:1,workspace:args[1].headers['X-Carmazium-Workspace']}}) }; },
  });
  const { apiClient } = compile('lib/apiClient.ts', {
    '../store/workspaceStore':w.canonical, './workspaceCompatibility':compatibility, 'base64-arraybuffer':{decode},
    './supabase':{getAccessToken:getToken || (async()=>token('actor'))}, './authEvents':{emitAuthRedirect(){redirects++;}},
    './network':{isOnline:()=>true},
  }, { fetch:async(...args)=>{calls.push(args); return request(...args);} });
  return { w, apiClient, calls, get redirects(){return redirects;} };
}
test('every scoped request verifies the server and overrides caller-supplied workspace headers', async () => {
  const h=apiHarness(); await h.apiClient('/services/quotes',{method:'POST',headers:{'x-carmazium-workspace':'dealer:wrong'},body:'{}'});
  assert.equal(h.calls.length,2);
  assert.ok(h.calls[0][0].endsWith('/dealers/workspace-context'));
  assert.equal(h.calls[1][1].headers.get('X-Carmazium-Workspace'),'dealer:a');
});
test('switch while obtaining token prevents any dispatch',async()=>{
  const pending=deferred(),h=apiHarness({getToken:()=>pending.promise});
  const request=h.apiClient('/services/quotes',{method:'POST'}); h.w.selectWorkspace('actor','dealer:b');pending.resolve(token('actor'));
  await assert.rejects(request,/WORKSPACE_CHANGED/);assert.equal(h.calls.length,0);
});
test('switch during compatibility check prevents the write',async()=>{
  const pending=deferred(),h=apiHarness({probe:()=>pending.promise});
  const request=h.apiClient('/services/quotes',{method:'POST'});await tick();h.w.selectWorkspace('actor','dealer:b');pending.resolve();
  await assert.rejects(request,/WORKSPACE_CHANGED/);assert.equal(h.calls.length,0);
});
test('late old-workspace auth errors never sign out the current account',async()=>{
  const pending=deferred(),h=apiHarness({fetch:()=>pending.promise});
  const request=h.apiClient('/services/jobs');await tick();h.w.selectWorkspace('actor','dealer:b');
  pending.resolve({ok:false,status:401,text:async()=> 'session invalid'});
  await assert.rejects(request,/WORKSPACE_CHANGED/);assert.equal(h.redirects,0);
});
test('switch during response-body parsing discards old data',async()=>{
  const pending=deferred(),h=apiHarness({fetch:async()=>({ok:true,status:200,text:()=>pending.promise})});
  const request=h.apiClient('/services/jobs');await tick();h.w.clearWorkspace();pending.resolve('{"private":"old-business"}');
  await assert.rejects(request,/WORKSPACE_CHANGED/);
});
test('bootstrap omits workspace but still rejects a response after logout',async()=>{
  const pending=deferred(),h=apiHarness({fetch:()=>pending.promise});
  const request=h.apiClient('/users/me');await tick();
  assert.equal(h.calls.length,1);assert.equal(h.calls[0][1].headers.has('X-Carmazium-Workspace'),false);
  h.w.clearWorkspace();pending.resolve({ok:true,status:200,text:async()=>'{}'});
  await assert.rejects(request,/WORKSPACE_CHANGED/);
});
for(const [label,response] of [
 ['revoked',{ok:false,status:403}],['older server',{ok:true,json:async()=>({data:{version:0,workspace:'dealer:a'}})}],
 ['wrong business',{ok:true,json:async()=>({data:{version:1,workspace:'dealer:b'}})}],
]){
 test('compatibility rejects '+label,async()=>{
  const h=apiHarness({probeResponse:response});
  await assert.rejects(h.apiClient('/services/jobs'));
  assert.equal(h.calls.length,1,'failed compatibility must prevent business API dispatch');
  assert.equal(h.redirects,0);
 });
}
test('permission cache cannot cross selections or accept a mismatched business',async()=>{
 const w=workspace();w.selectWorkspace('actor','dealer:a');let calls=0;
 const {getDealerAccess}=compile('lib/dealerAccessApi.ts',{'../store/workspaceStore':w.canonical,'./apiClient':{apiClient:async()=>{calls++;return{success:true,data:{dealerProfileId:'a',permissions:['MANAGE_TEAM']}}}}});
 await getDealerAccess();await getDealerAccess();assert.equal(calls,1);
 w.selectWorkspace('actor','dealer:b');await assert.rejects(getDealerAccess(),/could not be confirmed/);assert.equal(calls,2);
});
test('pending permission response is never cached after a selection change',async()=>{
 const w=workspace();w.selectWorkspace('actor','dealer:a');const pending=deferred();
 const {getDealerAccess}=compile('lib/dealerAccessApi.ts',{'../store/workspaceStore':w.canonical,'./apiClient':{apiClient:()=>pending.promise}});
 const request=getDealerAccess();w.selectWorkspace('actor','dealer:b');pending.resolve({success:true,data:{dealerProfileId:'a'}});
 await assert.rejects(request,/WORKSPACE_CHANGED/);
});
function reactHarness(w) {
 const hook=compile('lib/useNativeWorkspace.ts',{react:React,'./tradeWorkspaceAdapter':w});
 return {'../lib/useNativeWorkspace':hook,'../store/workspaceStore':w.canonical};
}
test('actual chooser labels each business, selects it and ignores a stale account callback',async()=>{
 const w=workspace();let account={id:'actor'},closed=0;
 const store=selector=>selector({user:account,chooseWorkspace:id=>w.selectWorkspace(account.id,id)});
 store.getState=()=>({user:account});
 const {NativeWorkspaceSelector}=compile('components/NativeWorkspaceSelector.tsx',{
  react:React,'react-native':{View:'View',Text:'Text',ScrollView:'ScrollView',TouchableOpacity:'Button',StyleSheet:{create:x=>x},Alert:{alert(){throw Error('unexpected alert');}}},
  '../store/authStore':{useAuthStore:store},...reactHarness(w),'../constants/colors':{Colors:{}},'../constants/typography':{FontFamily:{},FontSize:{}},
 });
 let tree;await act(async()=>{tree=renderer.create(React.createElement(NativeWorkspaceSelector,{onSelected:()=>closed++}));});
 const button=tree.root.findAllByType('Button').find(n=>n.props.accessibilityLabel==='Work · Business b');
 await act(async()=>button.props.onPress());assert.equal(w.getWorkspaceSnapshot().selected,'dealer:b');assert.equal(closed,1);
 account={id:'new-user'};await act(async()=>button.props.onPress());assert.equal(closed,1);
 await act(async()=>tree.unmount());
});
test('permission hook removes old grants immediately and ignores late/unmounted requests',async()=>{
 const w=workspace();const pendingA=deferred(),pendingB=deferred();let count=0,latest;
 const {useDealerAccess}=compile('hooks/useDealerAccess.ts',{react:React,...reactHarness(w),'../lib/dealerAccessApi':{getDealerAccess:()=>++count===1?pendingA.promise:pendingB.promise}});
 function Probe({enabled}){latest=useDealerAccess(enabled);return null;}
 let tree;await act(async()=>{tree=renderer.create(React.createElement(Probe,{enabled:true}));});
 await act(async()=>w.selectWorkspace('actor','dealer:b'));
 await act(async()=>pendingA.resolve({permissions:['MANAGE_TEAM']}));
 assert.equal(latest.hasPermission('MANAGE_TEAM'),false);assert.equal(latest.loading,true);
 await act(async()=>pendingB.resolve({permissions:['VIEW_TRADE']}));
 assert.equal(latest.hasPermission('VIEW_TRADE'),true);
 await act(async()=>tree.update(React.createElement(Probe,{enabled:false})));
 assert.equal(latest.access,null);assert.equal(latest.hasPermission('VIEW_TRADE'),false);
 await act(async()=>tree.unmount());
});

function authHarness({ backendProfile, detach = async()=>{}, signOut = async()=>{} }={}) {
 const {w,modules}=workspaceHarness();
 const sessionUser={id:'actor',email_confirmed_at:'2026-01-01'};
 const p=backendProfile||{...profile,firstName:'Example',lastName:'Staff',phone:'000',postcode:'AB1 2CD',location:'Example',email:'fixture@example.invalid'};
 const {useAuthStore}=compile('store/authStore.ts',{
  ...modules, zustand:{create:createMutableStore},
  '../lib/supabase':{supabase:{auth:{getSession:async()=>({data:{session:{user:sessionUser,access_token:token('actor')}}}),
   signInWithPassword:async()=>({data:{user:sessionUser,session:{user:sessionUser,access_token:token('actor')}}}),
   signOut}},hybridStorageAdapter:{}},
  '../lib/apiClient':{apiClient:async path=>path==='/users/me'?{success:true,data:p}:{success:true}},
  '../lib/authSubscription':{subscribeDeferredAuthChanges:()=>()=>{}},
  'expo-secure-store':{getItemAsync:async()=>null,setItemAsync:async()=>{}},
  '../lib/authEvents':{setAuthRedirectHandler(){},resetAuthRedirectLatch(){}},
  '../lib/navigationRef':{navigationRef:{isReady:()=>false}},
  '../lib/sellWizardStore':{detachSellWizardDraft:detach},
 },{console:{warn(){},error(){}},setTimeout:fn=>{queueMicrotask(fn);return 1;},clearTimeout(){}});
 useAuthStore.getState().subscribeToAuthChanges();
 return{w,store:useAuthStore.getState()};
}
test('real auth hydration and chooser retain canonical business selection on same-account refresh',async()=>{
 const h=authHarness();await h.store.initializeAuth();
 assert.equal(h.store.isAuthenticated,true);assert.equal(h.store.role,'buyer');
 assert.equal(h.w.getWorkspaceSnapshot().choices.length,3);
 h.store.chooseWorkspace('dealer:b');assert.equal(h.store.role,'dealer');
 await h.store.initializeAuth();assert.equal(h.w.getWorkspaceSnapshot().selected,'dealer:b');
 h.store.setRole('buyer');assert.equal(h.w.getWorkspaceSnapshot().selected,'personal');
});
test('a backend profile for another JWT subject cannot hydrate native workspaces',async()=>{
 const h=authHarness({backendProfile:{...profile,id:'foreign'}});
 await h.store.initializeAuth();assert.equal(h.store.isAuthenticated,false);assert.equal(h.w.getWorkspaceSnapshot().userId,null);
 await assert.rejects(h.store.login('fixture@example.invalid','synthetic'),/AUTH_IDENTITY_MISMATCH/);
 assert.equal(h.w.getWorkspaceSnapshot().userId,null);
});
test('explicit logout clears user and workspace before asynchronous draft detachment',async()=>{
 const pending=deferred(),h=authHarness({detach:()=>pending.promise});await h.store.initializeAuth();
 h.store.chooseWorkspace('dealer:a');const result=h.store.logout();
 assert.equal(h.store.isAuthenticated,false);assert.equal(h.store.user,null);assert.equal(h.w.getWorkspaceSnapshot().selected,null);
 pending.resolve();await result;
});

test('account dropdown keeps Personal/Work dashboard entry and sign-out in one height-bounded scroll area',async()=>{
 const auth={user:{id:'actor',email:'fixture@example.invalid'},isAuthenticated:true,accountRole:'buyer',role:'buyer',logout:async()=>{}};
 const w=workspace();
 const {WebsiteTopBar}=compile('components/WebsiteTopBar.tsx',{
  '../store/workspaceStore':w.canonical,
  react:React,'react-native':{View:'View',Text:'Text',ScrollView:'ScrollView',TouchableOpacity:'Button',Pressable:'Pressable',
   Modal:({visible,children})=>visible?React.createElement('Modal',null,children):null,
   StyleSheet:{create:x=>x,absoluteFill:{}},Alert:{alert(){}},useWindowDimensions:()=>({width:320,height:480})},
  '@react-navigation/native':{useNavigation:()=>({getState:()=>({type:'tab'}),canGoBack:()=>false,navigate(){}})},
  'react-native-safe-area-context':{useSafeAreaInsets:()=>({top:24,bottom:16})},'@/components/BrandIcon':{Ionicons:'Icon'},
  '../constants/colors':{Colors:{}},'../constants/typography':{FontFamily:{},FontSize:{}},'../constants/spacing':{Elevation:{},Radius:{}},
  '../store/authStore':{useAuthStore:fn=>fn(auth)},'./HamburgerButton':{HamburgerButton:()=>null},'./Logo':{Logo:()=>null},
  './SignInRequired':{openSignIn(){}},'../context/DrawerContext':{useDrawer:()=>({setSiteMenuTop(){},closeDrawer(){}})},
  '../lib/themePreference':{getThemePreference:()=> 'light',resolveThemeMode:x=>x,promptThemeChange(){}},
  './NativeWorkspaceSelector':{NativeWorkspaceSelector:props=>React.createElement('Chooser',props)},
 });
 let tree;await act(async()=>{tree=renderer.create(React.createElement(WebsiteTopBar));});
 await act(async()=>tree.root.findAllByType('View').find(n=>n.props.onLayout).props.onLayout({nativeEvent:{layout:{y:0,height:96}}}));
 await act(async()=>tree.root.findAllByType('Button').find(n=>n.props.accessibilityLabel==='Account menu').props.onPress());
 const scroll=tree.root.findByType('ScrollView');assert.equal(scroll.props.style.maxHeight,348);
 assert.ok(scroll.findAllByType('Text').some(n=>n.props.children==='Personal and Work workspaces'));
 assert.ok(scroll.findAllByType('Text').some(n=>n.props.children==='Sign Out'));
 assert.ok(scroll.findAllByType('Button').some(n=>n.props.accessibilityLabel==='Open all account settings'));
 await act(async()=>tree.unmount());
});

test('forced logout removes workspace and screen authority before network revocation completes',async()=>{
 const pending=deferred(),h=authHarness({signOut:()=>pending.promise});await h.store.initializeAuth();
 h.store.chooseWorkspace('dealer:a');const result=h.store.forceLogout();
 assert.equal(h.store.isAuthenticated,false);assert.equal(h.store.user,null);assert.equal(h.w.getWorkspaceSnapshot().selected,null);
 pending.resolve();await result;
});

test('platform admin with staff memberships never inherits a personal or business workspace',()=>{
 const w=workspace();w.hydrateWorkspaceProfile({...profile,role:'ADMIN'});
 assert.equal(w.getWorkspaceSnapshot().selected,null);assert.equal(w.getWorkspaceSnapshot().choices.length,0);
});
test('expired compatibility session redirects only the still-current account',async()=>{
 const h=apiHarness({probeResponse:{status:401,ok:false}});
 await assert.rejects(h.apiClient('/services/jobs'),/AUTH_REDIRECT/);assert.equal(h.redirects,1);
 const pending=deferred(),changed=apiHarness({probe:()=>pending.promise});
 const request=changed.apiClient('/services/jobs');await tick();changed.w.clearWorkspace();
 pending.reject(Object.assign(Error('Please sign in again'),{code:'WORKSPACE_SESSION_EXPIRED'}));await assert.rejects(request,/WORKSPACE_CHANGED/);assert.equal(changed.redirects,0);
});

test('selected and unselected chooser text retains readable contrast in both actual themes',async()=>{
 const palettes=compile('constants/colors.ts').palettes;
 const luminance=hex=>{
  const rgb=hex.replace('#','').match(/../g).slice(0,3).map(v=>parseInt(v,16)/255).map(v=>v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4);
  return rgb[0]*0.2126+rgb[1]*0.7152+rgb[2]*0.0722;
 };
 for(const colors of Object.values(palettes)){
  const w=workspace();w.selectWorkspace('actor','dealer:b');
  const store=fn=>fn({user:{id:'actor'},chooseWorkspace:()=>{}});store.getState=()=>({user:{id:'actor'}});
  const {NativeWorkspaceSelector}=compile('components/NativeWorkspaceSelector.tsx',{react:React,
   'react-native':{View:'View',Text:'Text',ScrollView:'ScrollView',TouchableOpacity:'Button',StyleSheet:{create:x=>x},Alert:{}},
   '../store/authStore':{useAuthStore:store},...reactHarness(w),'../constants/colors':{Colors:colors},'../constants/typography':{FontFamily:{},FontSize:{}},
  });
  let tree;await act(async()=>{tree=renderer.create(React.createElement(NativeWorkspaceSelector));});
  for(const node of tree.root.findAllByType('Text')){
   const style=Object.assign({},...[node.props.style].flat().filter(Boolean));
   const a=luminance(style.color),b=luminance(colors.bgCard);
   assert.ok((Math.max(a,b)+0.05)/(Math.min(a,b)+0.05)>=4.5,'chooser text contrast '+node.props.children);
  }
  await act(async()=>tree.unmount());
 }
});

test('private native reads retain cache protection without polyfill query mutation', async () => {
  const { Request: NativeRequest } = await import('whatwg-fetch');
  const endpoints = ['/services/marketplace/saved-providers',
    '/services/marketplace/saved-providers/providers?category=delivery&page=1'];
  for (const cache of ['no-store', 'no-cache']) {
    for (const endpoint of endpoints) {
      const h = apiHarness({ fetch: async (url, options) => {
        // Node's Headers is a different class from the native polyfill's.
        const actual = new NativeRequest(url, { ...options, headers: Object.fromEntries(options.headers.entries()) });
        assert.equal(actual.url, url, 'Native fetch must preserve strict query contracts');
        assert.equal(actual.headers.get('Cache-Control'), cache);
        assert.equal(actual.headers.get('Pragma'), 'no-cache');
        assert.equal(actual.headers.get('X-Carmazium-Workspace'), 'dealer:a');
        assert.equal(actual.headers.get('Authorization'), 'Bearer ' + token('actor'));
        return { ok: true, status: 200, text: async () => '{"success":true}' };
      } });
      await h.apiClient(endpoint, { cache, headers: { 'Cache-Control': 'public, max-age=600' } });
    }
  }
});

test('native cache normalization preserves ordinary requests and mutation bodies', async () => {
  const h = apiHarness();
  await h.apiClient('/services/jobs', { cache: 'reload', headers: { 'X-Test': 'retained' } });
  let options = h.calls.at(-1)[1];
  assert.equal(options.cache, 'reload');
  assert.equal(options.headers.has('Cache-Control'), false);
  assert.equal(options.headers.get('X-Test'), 'retained');
  await h.apiClient('/services/marketplace/saved-providers/target', {
    method: 'PUT', body: '{"expectedActorId":"actor"}', cache: 'no-store',
  });
  options = h.calls.at(-1)[1];
  assert.equal(options.method, 'PUT');
  assert.equal(options.body, '{"expectedActorId":"actor"}');
  assert.equal(options.headers.get('Cache-Control'), 'no-store');
  assert.equal(options.cache, undefined);
});

test('navigation and service-request action/error labels meet small-text contrast in both real themes', () => {
  const { palettes } = compile('constants/colors.ts');
  const luminance = hex => {
    const c = hex.slice(1).match(/../g).map(x => parseInt(x, 16) / 255)
      .map(x => x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
    return c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;
  };
  for (const [theme, Colors] of Object.entries(palettes)) {
    for (const [file, background, labels] of [
      ['navigation/TabNavigator.tsx', 'tabBarGlass', ['tabLabelActive', 'tabLabelInactive']],
      ['components/PersonalDashboardBottomNav.tsx', 'bar', ['labelActive', 'label']],
      ['components/AdminBottomNav.tsx', 'bar', ['activeText', 'tabText']],
      ['screens/main/CustomerServiceJobsScreen.tsx', 'card', ['openText', 'inlineError']],
    ]) {
      const source = ts.createSourceFile(file, readFileSync(new URL('../src/' + file, import.meta.url), 'utf8'),
        ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      let declaration;
      function visit(node) {
        if (ts.isVariableDeclaration(node) && node.name.getText(source) === 'styles') declaration = node;
        ts.forEachChild(node, visit);
      }
      visit(source); assert.ok(declaration, file);
      const styles = runInNewContext(declaration.initializer.getText(source), {
        StyleSheet: { create: x => x }, Colors, Elevation: { card: {} },
        Radius: { pill: 99 }, TextPresets: { tabLabel: {} }, FontFamily: {}, FontSize: {},
      });
      const tab = styles.tabLabel ?? styles.tabText ?? styles.label;
      if (file.endsWith('Nav.tsx') || file.endsWith('Navigator.tsx')) {
        assert.equal(tab.width, '100%', file + ' must reserve the whole tab for changing system text sizes');
        assert.equal(tab.textAlign, 'center');
      }
      for (const label of labels) {
        const a = luminance(styles[label].color), b = luminance(styles[background].backgroundColor);
        const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        assert.ok(ratio >= 4.5, theme + ' ' + file + ' ' + label + ': ' + ratio);
      }
    }
  }
});
