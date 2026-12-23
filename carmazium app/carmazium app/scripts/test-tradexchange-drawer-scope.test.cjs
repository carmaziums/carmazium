const assert = require('node:assert/strict');
const {test}=require('node:test');
const {readFileSync}=require('node:fs');
const {runInNewContext}=require('node:vm');
const path=require('node:path'), ts=require('typescript'), {create}=require('zustand');
function read(f){return readFileSync(path.join(__dirname,'../src',f),'utf8')}
function load(f,modules={}){const exports={};const r=ts.transpileModule(read(f),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},reportDiagnostics:true});assert.equal(r.diagnostics.length,0);runInNewContext(r.outputText,{exports,require:n=>{assert.ok(n in modules,n);return modules[n]},Error});return exports}
const ast=ts.createSourceFile('GlobalDrawer.tsx',read('components/GlobalDrawer.tsx'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
assert.equal(ast.parseDiagnostics.length,0);
function callback(name){const found=[];function visit(n){if(ts.isVariableDeclaration(n)&&n.name.getText(ast)===name&&n.initializer&&ts.isArrowFunction(n.initializer))found.push(n.initializer);ts.forEachChild(n,visit)}visit(ast);assert.equal(found.length,1,name);return ts.transpileModule('exports.fn='+found[0].getText(ast),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText}
function harness(guest=false){
 const model=load('lib/nativeWorkspace.ts'), workspace=load('store/workspaceStore.ts',{zustand:{create},'../lib/nativeWorkspace':model}), store=workspace.useWorkspaceStore;
 const profile={id:'actor',role:'DEALER',dealerProfile:{id:'business',companyName:'Business',isVerified:true}};
 if(!guest)store.getState().reconcileProfile(profile);
 const user=guest?null:{id:'actor'}, state={user,isAuthenticated:!guest,authRecovery:null};
 let resolve,logouts=0,supportRequests=0,closes=0;
 const routes=[],alerts=[],timers=[],loading=[];
 const ctx={exports:{},user,isAuthenticated:!guest,isGuest:guest,scopeVerified:!guest,renderedScope:workspace.captureWorkspace(),workspaceIsCurrent:workspace.workspaceIsCurrent,useAuthStore:{getState:()=>state},supportLoading:false,
 setSupportLoading:v=>loading.push(v),getOrCreateSupportRoom:()=>{supportRequests++;return new Promise(r=>{resolve=r})},closeDrawer:()=>closes++,navigation:{navigate:(...a)=>routes.push(a)},Alert:{alert:(...a)=>alerts.push(a)},logout:()=>logouts++,setTimeout:fn=>timers.push(fn)};
 function make(n){runInNewContext(callback(n),ctx);return ctx.exports.fn}
 ctx.canAct=make('canAct');
 return {state,store,profile,routes,alerts,timers,loading,flush:()=>timers.splice(0).forEach(fn=>fn()),item:make('handleItem'),site:make('navigateSite'),signout:make('handleSignOut'),support:make('handleContactSupport'),resolve:v=>resolve(v),logouts:()=>logouts,supportRequests:()=>supportRequests,closes:()=>closes};
}
test('current verified workplace navigation remains usable',()=>{const h=harness();h.item({stackScreen:'CustomerServiceJobs'});h.flush();assert.equal(h.routes[0][1].screen,'CustomerServiceJobs')});
test('deferred private navigation and old menu cannot cross workplace change',()=>{const h=harness();h.item({stackScreen:'CustomerServiceJobs'});h.store.getState().selectWorkspace('personal');h.flush();h.item({stackScreen:'ProviderJobs'});assert.equal(h.routes.length,0);assert.equal(h.timers.length,0)});
test('suspension cancels queued navigation',()=>{const h=harness();h.item({stackScreen:'Messages'});h.store.getState().suspend();h.flush();assert.equal(h.routes.length,0)});
test('stale sign-out confirmation cannot log out new account',()=>{const h=harness();h.signout();assert.equal(h.alerts.length,1);h.store.getState().reconcileProfile({...h.profile,id:'other'});h.state.user={id:'other'};h.alerts[0][2][1].onPress();assert.equal(h.logouts(),0)});
test('valid sign-out confirmation works',()=>{const h=harness();h.signout();h.alerts[0][2][1].onPress();assert.equal(h.logouts(),1)});
test('late support response cannot open old business thread or reset newer loading state',async()=>{const h=harness();const pending=h.support();assert.equal(h.supportRequests(),1);h.store.getState().selectWorkspace('personal');h.resolve({id:'private'});await pending;assert.equal(h.routes.length,0);assert.deepEqual(h.loading,[true])});
test('current support response opens its thread',async()=>{const h=harness();const pending=h.support();h.resolve({id:'support'});await pending;assert.equal(h.routes[0][1].params.threadId,'support');assert.deepEqual(h.loading,[true,false])});
test('guest public route remains available but stale guest link is rejected after login',()=>{const h=harness(true);h.site({tab:'Search'});h.flush();assert.equal(h.routes.length,1);h.site({tab:'Search'});h.state.isAuthenticated=true;h.state.user={id:'actor'};h.store.getState().reconcileProfile(h.profile);h.flush();assert.equal(h.routes.length,1)});