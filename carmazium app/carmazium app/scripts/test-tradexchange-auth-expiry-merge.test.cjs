const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {runInNewContext}=require('node:vm');
const path=require('node:path');
const ts=require('typescript');
const src=readFileSync(path.join(__dirname,'../src/store/authStore.ts'),'utf8');
const start=src.indexOf('  forceLogout: async () => {');
const end=src.indexOf('  subscribeToAuthChanges:',start);
assert.ok(start>=0 && end>start);
const fragment='const methods = ({'+src.slice(start,end)+'}); globalThis.methods=methods;';
const compiled=ts.transpileModule(fragment,{compilerOptions:{target:ts.ScriptTarget.ES2022},reportDiagnostics:true});
assert.equal(compiled.diagnostics.length,0);
function harness({verified=true,authenticated=true,recovering=false}={}){
 let state={isAuthenticated:authenticated,authRecovery:recovering?'retry':null,isLoading:false,user:authenticated?{id:'actor'}:null};
 let snapshot={userId:verified?'actor':null,selected:verified?'dealer:a':null};
 let release;
 const calls=[];
 const pending=new Promise(r=>release=r);
 const ctx={Date,Promise,console:{warn(){}},authGeneration:0,authOperationRevision:0,passwordRecoveryActive:false,signingOutUntil:0,pendingSignOutCleanup:null,
 get:()=>state,set:update=>{state={...state,...update};},
 clearWorkspace:()=>{calls.push('clear');snapshot={userId:null,selected:null};},
 getWorkspaceSnapshot:()=>snapshot,
 navigationRef:{isReady:()=>true,getCurrentRoute:()=>({name:'CustomerServiceJobDetail',params:{id:'job'}})},
 supabase:{auth:{signOut:async options=>{calls.push('signOut:'+options.scope);await pending;}}},
 detachSellWizardDraft:async()=>{calls.push('detach');}};
 runInNewContext(compiled.outputText,ctx);
 return {ctx,calls,release,state:()=>state,restore:(id,scope)=>{state={...state,user:{id}};snapshot={userId:id,selected:scope};}};
}
test('session expiry clears private workspace immediately and blocks new cleanup until the first finishes',async()=>{
 const h=harness();const p=h.ctx.methods.forceLogout();
 assert.equal(h.state().isAuthenticated,false);
 assert.equal(h.state().authRecovery,null);
 assert.equal(h.ctx.authGeneration,1);assert.equal(h.ctx.authOperationRevision,1);
 assert.ok(h.ctx.pendingSignOutCleanup);
 assert.deepEqual(h.calls,['clear']);
 await Promise.resolve();assert.deepEqual(h.calls,['clear','signOut:local']);
 const second=h.ctx.methods.forceLogout();await second;
 assert.equal(h.ctx.authOperationRevision,1);
 h.release();await p;
 assert.deepEqual(h.calls,['clear','signOut:local','detach']);
 assert.equal(h.ctx.pendingSignOutCleanup,null);
});
test('expiry return is restricted to the original verified actor and workspace',async()=>{
 for(const [id,scope,allowed] of [['actor','dealer:a',true],['different','dealer:a',false],['actor','personal',false]]){
 const h=harness();const p=h.ctx.methods.forceLogout();h.release();await p;h.restore(id,scope);
 const target=h.ctx.methods.consumePostLoginRedirect();
 assert.equal(Boolean(target),allowed);
 if(allowed)assert.equal(target.params.id,'job');
 assert.equal(h.state().postLoginRedirect,null);
 }
});
test('unverified scope is not saved as a private return destination',async()=>{
 const h=harness({verified:false});const p=h.ctx.methods.forceLogout();h.release();await p;
 assert.equal(h.state().postLoginRedirect,null);
});
test('password recovery revokes workspace and invalidates both operation counters',()=>{
 const h=harness();h.ctx.methods.preparePasswordRecovery();
 assert.equal(h.state().isAuthenticated,false);assert.equal(h.state().user,null);
 assert.equal(h.state().postLoginRedirect,null);assert.equal(h.ctx.passwordRecoveryActive,true);
 assert.equal(h.ctx.authGeneration,1);assert.equal(h.ctx.authOperationRevision,1);
 assert.deepEqual(h.calls,['clear']);
});
test('already signed-out actor is not torn down again',async()=>{
 const h=harness({authenticated:false});await h.ctx.methods.forceLogout();
 assert.deepEqual(h.calls,[]);assert.equal(h.ctx.authOperationRevision,0);
});
test('recovery without authenticated UI still tears down local authority',async()=>{
 const h=harness({authenticated:false,recovering:true});const p=h.ctx.methods.forceLogout();h.release();await p;
 assert.equal(h.state().authRecovery,null);assert.deepEqual(h.calls,['clear','signOut:local','detach']);
});


const roleStart=src.indexOf('  setRole: (role: PreviewRole) => {');
const roleEnd=src.indexOf('  updateUser:',roleStart);
const roleCode=ts.transpileModule('globalThis.methods=({'+src.slice(roleStart,roleEnd)+'});',{compilerOptions:{target:ts.ScriptTarget.ES2022},reportDiagnostics:true});
assert.equal(roleCode.diagnostics.length,0);
test('workspace controls delegate to canonical store without granting a presentation role',()=>{
 let state={isAuthenticated:true,user:{id:'actor'},authRecovery:null,role:'buyer'};
 const calls=[];const ctx={get:()=>state,set:()=>assert.fail('must not set role directly'),selectPreviewWorkspace:role=>calls.push(['preview',role]),selectWorkspace:(actor,id)=>calls.push(['choose',actor,id])};
 runInNewContext(roleCode.outputText,ctx);
 ctx.methods.setRole('dealer');ctx.methods.chooseWorkspace('dealer:a');
 assert.deepEqual(calls,[['preview','dealer'],['choose','actor','dealer:a']]);
 state={...state,authRecovery:'retry'};
 assert.throws(()=>ctx.methods.setRole('dealer'),/Retry account verification/);
 assert.throws(()=>ctx.methods.chooseWorkspace('dealer:a'),/Retry account verification/);
 state={...state,authRecovery:null,isAuthenticated:false,user:null};
 ctx.methods.setRole('dealer');assert.throws(()=>ctx.methods.chooseWorkspace('dealer:a'),/Sign in/);
 assert.equal(calls.length,2);
});
const subscribeStart=src.indexOf('  subscribeToAuthChanges: () => {');
const subscribeEnd=src.indexOf('  beginOAuthSignIn:',subscribeStart);
const subscribeCode=ts.transpileModule('globalThis.methods=({'+src.slice(subscribeStart,subscribeEnd)+'});',{compilerOptions:{target:ts.ScriptTarget.ES2022},reportDiagnostics:true});
assert.equal(subscribeCode.diagnostics.length,0);
test('deferred logout notification filters local cleanup but still handles remote recovery expiry',async()=>{
 let state={isAuthenticated:false,authRecovery:'retry',isLoading:false,pendingEmailVerification:false};
 let signingOut=false, filter, handler, logouts=0;
 state.forceLogout=async()=>{logouts++;};
 const ctx={get:()=>state,isSigningOut:()=>signingOut,passwordRecoveryActive:false,oauthSignInInProgress:false,
 subscribeDeferredAuthChanges:(h,f)=>{handler=h;filter=f;return()=>{};}};
 runInNewContext(subscribeCode.outputText,ctx);
 ctx.methods.subscribeToAuthChanges();
 assert.equal(filter('SIGNED_OUT'),true);
 await handler('SIGNED_OUT',null);assert.equal(logouts,1);
 signingOut=true;assert.equal(filter('SIGNED_OUT'),false);
 signingOut=false;state.pendingEmailVerification=true;assert.equal(filter('SIGNED_OUT'),false);
 state.pendingEmailVerification=false;state.authRecovery=null;assert.equal(filter('SIGNED_OUT'),false);
});
