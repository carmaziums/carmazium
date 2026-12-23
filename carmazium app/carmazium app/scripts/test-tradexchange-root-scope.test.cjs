const assert = require('node:assert/strict');
const {test}=require('node:test');
const {readFileSync}=require('node:fs');
const {runInNewContext}=require('node:vm');
const path=require('node:path');
const ts=require('typescript');
const React=require('react');
const {act,create:render}=require('react-test-renderer');
const {create}=require('zustand');
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
function compile(file,modules={},globals={}) {
  const exports={};
  const code=ts.transpileModule(readFileSync(path.join(__dirname,'../src',file),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.React,esModuleInterop:true},reportDiagnostics:true});
  assert.equal(code.diagnostics.length,0);
  runInNewContext(code.outputText,{exports,require:n=>{assert.ok(n in modules,n);return modules[n];},...globals});
  return exports;
}
const model=compile('lib/nativeWorkspace.ts');
const owner=id=>({id,role:'DEALER',dealerProfile:{id:'business-'+id,companyName:'Business',isVerified:true}});
const staff={id:'staff',role:'BUYER',dealerStaffMemberships:[{role:'ADMIN',isActive:true,dealerProfile:{id:'employer',companyName:'Employer',isVerified:true}}]};
async function harness(profile=owner('one'), redirect=null){
  const workspace=compile('store/workspaceStore.ts',{zustand:{create},'../lib/nativeWorkspace':model});
  const store=workspace.useWorkspaceStore; if(profile)store.getState().reconcileProfile(profile);
  let consumed=0;
  const makeAuth=p=>({isAuthenticated:!!p,accountRole:p?.role.toLowerCase()??'buyer',user:p?{id:p.id}:null,authRecovery:null,hasCompletedOnboarding:!!p,pendingEmailVerification:false,hasSeenIntro:true,postLoginRedirect:redirect});
  const auth=create(()=>({...makeAuth(profile),consumePostLoginRedirect:()=>{consumed++;return redirect;},logout:()=>{}}));
  const pending=[],timers=[],navigation=[];
  let ready=true;
  const Stack={Navigator:({children})=>React.createElement('Navigator',null,children),Screen:({name,children})=>React.createElement('Screen',{name},typeof children==='function'?children():null)};
  const noop=()=>null;
  const modules={
    react:React,'@react-navigation/native-stack':{createNativeStackNavigator:()=>Stack},
    '../store/authStore':{useAuthStore:auth},'../store/workspaceStore':workspace,
    './AuthNavigator':{AuthNavigator:noop},'./MainStackNavigator':{MainStackNavigator:noop},
    '../screens/auth/PostSignupOnboardingScreen':{PostSignupOnboardingScreen:noop},
    '../screens/auth/VerifyEmailScreen':{VerifyEmailScreen:noop},
    '../constants/colors':{Colors:{}},'../lib/navigationRef':{navigationRef:{isReady:()=>ready,navigate:(...a)=>navigation.push(a),reset:a=>navigation.push(a)}},
    '../lib/partnerAgreementApi':{fetchPartnerAgreementStatus:()=>new Promise(resolve=>pending.push(resolve))},
    '../screens/main/PartnerAgreementScreen':{PartnerAgreementScreen:props=>React.createElement('Agreement',props)},
  };
  const Root=compile('navigation/RootNavigator.tsx',modules,{setTimeout:(cb,delay)=>{timers.push({cb,delay});return timers.length-1;},clearTimeout:i=>{timers[i].cleared=true;}}).RootNavigator;
  let tree;
  await act(async()=>{tree=render(React.createElement(Root));});
  return {store,auth,pending,timers,navigation,consumed:()=>consumed,setReady:value=>{ready=value;},
    change:p=>{store.getState().reconcileProfile(p);auth.setState(makeAuth(p));},
    screens:()=>tree.root.findAllByType('Screen').map(x=>x.props.name),
    accept:()=>tree.root.findByType('Agreement').props.onAccepted,close:async()=>act(async()=>tree.unmount())};
}
test('staff work and personal owner do not enter the owner-only agreement gate',async()=>{
 const h=await harness(staff);await act(async()=>h.store.getState().selectWorkspace('dealer:employer'));
 assert.deepEqual(h.screens(),['Main']);assert.equal(h.pending.length,0);
 await act(async()=>h.change(owner('one')));assert.deepEqual(h.screens(),['PartnerAgreement']);
 await act(async()=>h.store.getState().selectWorkspace('personal'));assert.deepEqual(h.screens(),['Main']);
 await h.close();
});
test('new owner cannot inherit accepted agreement from previous owner',async()=>{
 const h=await harness();await act(async()=>h.pending[0]({accepted:true}));assert.deepEqual(h.screens(),['Main']);
 await act(async()=>h.change(owner('two')));assert.deepEqual(h.screens(),['PartnerAgreement']);
 await act(async()=>h.pending[1]({accepted:true}));assert.deepEqual(h.screens(),['Main']);await h.close();
});
test('stale agreement response and old sign callback cannot release new owner gate',async()=>{
 const h=await harness();const old=h.accept();await act(async()=>h.change(owner('two')));
 await act(async()=>{h.pending[0]({accepted:true});old();});
 assert.deepEqual(h.screens(),['PartnerAgreement']);await h.close();
});
test('recovery suspends private navigation and late agreement cannot restore it',async()=>{
 const h=await harness();const old=h.accept();await act(async()=>{h.store.getState().suspend();h.auth.setState({authRecovery:'retry'});});
 assert.equal(h.screens().length,0);await act(async()=>{old();h.pending[0]({accepted:true});});
 assert.equal(h.screens().length,0);await h.close();
});
test('old deferred booking navigation never consumes redirect after workspace changes',async()=>{
 const h=await harness({id:'one',role:'BUYER'},{name:'ServiceJob',params:{id:'job'}});
 const old=h.timers.find(t=>t.delay===300);assert.ok(old);
 await act(async()=>h.change({id:'two',role:'BUYER'}));old.cb();
 assert.equal(h.consumed(),0);assert.equal(h.navigation.length,0);await h.close();
});
test('current verified redirect navigates exactly when ready, does not consume when unavailable',async()=>{
 const h=await harness({id:'one',role:'BUYER'},{name:'ServiceJob',params:{id:'job'}});
 const timer=h.timers.find(t=>t.delay===300);h.setReady(false);timer.cb();
 assert.equal(h.consumed(),0);h.setReady(true);timer.cb();
 assert.equal(h.consumed(),1);assert.equal(h.navigation[0][1].screen,'ServiceJob');await h.close();
});
test('signed-out public browsing stays available',async()=>{
 const h=await harness(null);assert.deepEqual(h.screens(),['Main','Auth']);await h.close();
});