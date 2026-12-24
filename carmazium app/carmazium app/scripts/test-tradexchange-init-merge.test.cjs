const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {runInNewContext}=require('node:vm');
const path=require('node:path');
const ts=require('typescript');
const src=readFileSync(path.join(__dirname,'../src/store/authStore.ts'),'utf8');
const helper=src.slice(src.indexOf('function beginAuthOperation('),src.indexOf('async function waitForSignOutCleanup('));
const method=src.slice(src.indexOf('  initializeAuth: async (signupRole) => {'),src.indexOf('  login: async (email, password) => {'));
assert.ok(helper.includes('authIdentityRevision')&&method.includes('assertAuthAttempt'));
const compiled=ts.transpileModule(helper+'\nglobalThis.methods=({'+method+'});',{compilerOptions:{target:ts.ScriptTarget.ES2022},reportDiagnostics:true});
assert.equal(compiled.diagnostics.length,0);
const actor=(id='actor',confirmed=true)=>({user:{id,email:id+'@example.invalid',email_confirmed_at:confirmed?'verified':null},access_token:'synthetic'});
function harness({initial=actor(),profile={id:'actor',role:'DEALER',dealerProfile:{id:'dealer-a',isVerified:true},dealerStaffMemberships:[{id:'staff-a'}]},oauth=false,recovery=false,oldActor=null}={}){
 let state={isAuthenticated:!!oldActor,user:oldActor?{id:oldActor}:null,authRecovery:null,isLoading:false,authInitialized:false};
 let version=0,verified=!!oldActor,selected=oldActor?'dealer:old':null;
 let session=initial,profileResult=profile,apiHook=null,readHook=null;
 const calls=[];let ctx;
 const write=u=>{const next={...state,...u};if(next.user?.id!==state.user?.id||next.isAuthenticated!==state.isAuthenticated)ctx.authIdentityRevision++;state=next;};
 ctx={Date,Promise,console:{warn(){}},authGeneration:0,authOperationRevision:0,authIdentityRevision:0,passwordRecoveryActive:recovery,oauthSignInInProgress:oauth,pendingSignOutCleanup:null,
  isSigningOut:()=>!!ctx.pendingSignOutCleanup,
  get:()=>({...state,forceLogout:async()=>{calls.push('logout');ctx.authOperationRevision++;ctx.authGeneration++;ctx.clearWorkspace();write({isAuthenticated:false,user:null,authRecovery:null,authInitialized:true,isLoading:false});}}),set:write,
  assertAuthAttempt:(generation,expected)=>{if(ctx.authGeneration!==generation||version!==expected||ctx.isSigningOut())throw Error('AUTH_STATE_CHANGED');},
  suspendWorkspace:()=>{verified=false;version++;calls.push('suspend');},
  clearWorkspace:()=>{verified=false;selected=null;version++;calls.push('clear');},
  getWorkspaceSnapshot:()=>({version,selected:verified?selected:null}),
  hydrateWorkspaceProfile:p=>{verified=true;version++;selected=p.role==='DEALER'?'dealer:a':'personal';calls.push('hydrate:'+p.id);},
  SecureStore:{getItemAsync:async()=>null},INTRO_SEEN_KEY:'intro',
  supabase:{auth:{getSession:async()=>{if(readHook)await readHook();return {data:{session},error:null};},signOut:async options=>{calls.push('signOut:'+options.scope);}}},
  verifySessionActor:async(expected,current)=>{current();if(session?.user.id!==expected)throw Error('AUTH_STATE_CHANGED');},
  apiClient:async(p,o)=>{calls.push(p);if(apiHook)await apiHook(p,o);return {success:true,data:profileResult};},
  mapAccountRole:r=>r.toLowerCase(),previewRoleForAccount:r=>r==='dealer'?'dealer':'buyer',hasRequiredAccountDetails:()=>true,resetAuthRedirectLatch:()=>{}};
 runInNewContext(compiled.outputText,ctx);
 return {ctx,calls,state:()=>state,verified:()=>verified,setSession:x=>session=x,setProfile:x=>profileResult=x,hook:f=>apiHook=f,readHook:f=>readHook=f,newActor:id=>{ctx.authOperationRevision++;ctx.authGeneration++;version++;verified=true;write({isAuthenticated:true,user:{id},authRecovery:null,isLoading:false});}};
}
test('confirmed session retains canonical business and staff memberships after bootstrap',async()=>{
 const h=harness();await h.ctx.methods.initializeAuth();assert.equal(h.state().isAuthenticated,true);assert.equal(h.state().authRecovery,null);assert.equal(h.state().authInitialized,true);assert.equal(h.state().user.dealerProfile.id,'dealer-a');assert.equal(h.state().user.dealerStaffMemberships[0].id,'staff-a');assert.ok(h.verified());
});
test('transient profile failure retains retry boundary and never hydrates private workspace',async()=>{
 const h=harness({oldActor:'actor'});h.hook(p=>{if(p==='/users/me')throw Error('network unavailable');});
 await h.ctx.methods.initializeAuth();assert.equal(h.state().authRecovery,'retry');assert.equal(h.state().user.id,'actor');assert.equal(h.verified(),false);assert.ok(!h.calls.includes('logout'));assert.ok(!h.calls.some(x=>x.startsWith('hydrate:')));
});
test('restricted password recovery cannot bootstrap a private account',async()=>{
 const h=harness({recovery:true});await h.ctx.methods.initializeAuth('DEALER');assert.equal(h.calls.length,0);assert.equal(h.state().isAuthenticated,false);
});
test('cold callback ignores role intent; owned OAuth alone may elevate',async()=>{
 const cold=harness({profile:{id:'actor',role:'BUYER'}});await cold.ctx.methods.initializeAuth('DEALER');assert.ok(!cold.calls.includes('/users/elevate'));
 const explicit=harness({oauth:true,profile:{id:'actor',role:'BUYER'}});explicit.hook((p,o)=>{if(p==='/users/elevate'){assert.equal(o.expectedActorId,'actor');explicit.setProfile({id:'actor',role:'DEALER'});}});await explicit.ctx.methods.initializeAuth('DEALER');assert.equal(explicit.state().accountRole,'dealer');assert.ok(explicit.calls.includes('/users/elevate'));
});
test('explicit OAuth role elevation failure is visible, with private work suspended',async()=>{
 const h=harness({oauth:true,profile:{id:'actor',role:'BUYER'}});h.hook(p=>{if(p==='/users/elevate')throw Error('role update unavailable');});await assert.rejects(h.ctx.methods.initializeAuth('DEALER'),/role update unavailable/);assert.equal(h.state().authRecovery,'retry');assert.equal(h.verified(),false);
});
test('unconfirmed session cleanup is local and blocks reauthentication until settled',async()=>{
 const h=harness({initial:actor('actor',false)});let release,entered;const ready=new Promise(r=>entered=r);const pending=new Promise(r=>release=r);h.ctx.supabase.auth.signOut=async options=>{assert.equal(options.scope,'local');entered();await pending;};
 const attempt=h.ctx.methods.initializeAuth();await ready;assert.ok(h.ctx.pendingSignOutCleanup);assert.equal(h.state().pendingEmailVerification,true);assert.equal(h.verified(),false);release();await attempt;assert.equal(h.ctx.pendingSignOutCleanup,null);assert.equal(h.state().isAuthenticated,false);assert.equal(h.state().pendingEmailVerification,true);assert.equal(h.state().authRecovery,null);
});
test('late bootstrap cannot replace or clear a newer account',async()=>{
 const h=harness();let release,entered;const ready=new Promise(r=>entered=r);const pending=new Promise(r=>release=r);h.hook(async p=>{if(p==='/users/me'){entered();await pending;}});
 const attempt=h.ctx.methods.initializeAuth();await ready;h.newActor('new');release();await attempt;assert.equal(h.state().user.id,'new');assert.equal(h.state().authRecovery,null);assert.ok(!h.calls.some(x=>x.startsWith('hydrate:')));
});
test('confirmed session identity mismatch fails closed',async()=>{
 const h=harness({profile:{id:'different',role:'DEALER'}});await h.ctx.methods.initializeAuth();assert.ok(h.calls.includes('logout'));assert.equal(h.state().isAuthenticated,false);assert.equal(h.verified(),false);
});
