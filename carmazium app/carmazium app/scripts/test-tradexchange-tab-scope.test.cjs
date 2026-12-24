const assert = require('node:assert/strict');
const {test}=require('node:test');
const {readFileSync}=require('node:fs');
const {runInNewContext}=require('node:vm');
const path=require('node:path');
const ts=require('typescript');
const {create}=require('zustand');
const read=f=>readFileSync(path.join(__dirname,'../src',f),'utf8');
function compile(file,modules={}) {
  const exports={};const code=ts.transpileModule(read(file),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},reportDiagnostics:true});
  assert.equal(code.diagnostics.length,0);
  runInNewContext(code.outputText,{exports,require:n=>{assert.ok(n in modules,n);return modules[n];},Error});
  return exports;
}
const source=read('navigation/TabNavigator.tsx');
const ast=ts.createSourceFile('TabNavigator.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
assert.equal(ast.parseDiagnostics.length,0);
function expressions(name) {
  const matches=[];
  function visit(node) {if(ts.isVariableDeclaration(node)&&node.name.getText(ast)===name&&node.initializer)matches.push(node.initializer);ts.forEachChild(node,visit);}
  visit(ast);return matches;
}
function evaluate(node,context){const exports={};runInNewContext(ts.transpileModule('exports.value='+node.getText(ast),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{...context,exports});return exports.value;}
const profile={id:'actor',role:'BUYER',dealerStaffMemberships:[{role:'SALES_AGENT',isActive:true,dealerProfile:{id:'business-a',companyName:'First workplace',isVerified:true}},{role:'ADMIN',isActive:true,dealerProfile:{id:'business-b',companyName:'Second workplace',isVerified:true}}]};
const routeNames=['Home','Search','Live','Saved','Profile','DealerHome','DealerStock','DealerCustomers','DealerBuyBid'];
function harness({guest=false,permissions=['VIEW_INVENTORY'],loading=false,onEmit}={}){
 const model=compile('lib/nativeWorkspace.ts'),workspace=compile('store/workspaceStore.ts',{zustand:{create},'../lib/nativeWorkspace':model});
 const store=workspace.useWorkspaceStore;if(!guest)store.getState().reconcileProfile(profile);
 let auth=guest?{isAuthenticated:false,user:null}:{isAuthenticated:true,user:{id:'actor'},role:'buyer',accountRole:'buyer'};
 const actorId=auth.user?.id;const useAuthStore={getState:()=>auth};
 const routes=routeNames.map(name=>({name,key:name}));const emitted=[],navigated=[];
 const state={routes,index:0};
 function render(){
 const context={actorId,useWorkspaceStore:fn=>fn(store.getState()),useAuthStore,authenticated:auth.isAuthenticated,renderedScope:workspace.captureWorkspace(),workspaceIsCurrent:workspace.workspaceIsCurrent,
 state,navigation:{emit:e=>{emitted.push(e);onEmit?.(store);return {defaultPrevented:false};},navigate:n=>navigated.push(n)},useMemo:fn=>fn(),dealerAccessLoading:loading,hasPermission:p=>permissions.includes(p)};
 const modes=expressions('dealerMode');assert.equal(modes.length,2);
 context.dealerMode=evaluate(modes[0],context);
 assert.equal(evaluate(modes[1],context),context.dealerMode);
 context.scopeCurrent=evaluate(expressions('scopeCurrent')[0],context);
 context.visibleRoutes=evaluate(expressions('visibleRoutes')[0],context);
 return {dealerMode:context.dealerMode,scopeVerified:evaluate(expressions('scopeVerified')[0],context),routes:context.visibleRoutes.map(r=>r.name),press:evaluate(expressions('pressHandlers')[0],context)};
 }
 return {store,render,emitted,navigated,changeAuth:a=>{auth=a;}};
}
test('BUYER employee obtains only authorised Work tabs from the verified selected business',()=>{
 const h=harness();assert.equal(h.render().dealerMode,false);
 h.store.getState().selectWorkspace('dealer:business-a');
 const r=h.render();assert.equal(r.dealerMode,true);assert.deepEqual(Array.from(r.routes),['DealerHome','DealerStock']);assert.equal(r.press.DealerCustomers,undefined);
 r.press.DealerStock();assert.deepEqual(h.navigated,['DealerStock']);
});
test('permission loading only allows dashboard shortcut',()=>{
 const h=harness({loading:true});h.store.getState().selectWorkspace('dealer:business-a');
 assert.deepEqual(Array.from(h.render().routes),['DealerHome']);
});
test('old tab callbacks cannot navigate after workplace switch or suspension',()=>{
 for(const change of [s=>s.selectWorkspace('dealer:business-b'),s=>s.suspend(),s=>s.reset()]){
 const h=harness();h.store.getState().selectWorkspace('dealer:business-a');const old=h.render();
 change(h.store.getState());old.press.DealerStock();assert.equal(h.emitted.length,0);assert.equal(h.navigated.length,0);}
});
test('tab press event changing scope synchronously cancels navigation',()=>{
 const h=harness({onEmit:s=>s.getState().selectWorkspace('personal')});h.store.getState().selectWorkspace('dealer:business-a');
 h.render().press.DealerStock();assert.equal(h.emitted.length,1);assert.equal(h.navigated.length,0);
});
test('actor mismatch suppresses Work tabs and invalidates an old callback',()=>{
 const h=harness();h.store.getState().selectWorkspace('dealer:business-a');const old=h.render();
 h.changeAuth({isAuthenticated:true,user:{id:'new-actor'}});old.press.DealerStock();assert.equal(h.emitted.length,0);
 // The source selectors explicitly compare authenticated actor and canonical owner.
 assert.equal(evaluate(expressions('dealerMode')[0],{actorId:'new-actor',useWorkspaceStore:fn=>fn(h.store.getState())}),false);
});
test('suspension prevents private profile mounting and disables signed-in tab callbacks',()=>{
 const h=harness();h.store.getState().selectWorkspace('dealer:business-a');h.store.getState().suspend();
 const r=h.render();assert.equal(r.dealerMode,false);assert.equal(r.scopeVerified,false);
 r.press.Search();assert.equal(h.navigated.length,0);
 assert.match(source,/if \(!scopeVerified\) return null;/);
});
test('guest public navigation remains available and existing route registrations survive',()=>{
 const h=harness({guest:true});const r=h.render();assert.equal(r.dealerMode,false);
 r.press.Search();assert.deepEqual(h.navigated,['Search']);
 for(const route of routeNames)assert.ok(source.includes('<Tab.Screen name="'+route+'"'));
});