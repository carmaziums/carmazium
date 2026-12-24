const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const path = require('node:path');
const ts = require('typescript');
const { create } = require('zustand');
function read(file) { return readFileSync(path.join(__dirname, '../src',file),'utf8'); }
function compile(file,modules={}) {
  const exports={};
  const result=ts.transpileModule(read(file),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},reportDiagnostics:true});
  assert.equal(result.diagnostics.length,0);
  runInNewContext(result.outputText,{exports,require:n=>{assert.ok(n in modules,n);return modules[n];},Error});
  return exports;
}
const source=read('components/WebsiteTopBar.tsx');
const ast=ts.createSourceFile('WebsiteTopBar.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
assert.equal(ast.parseDiagnostics.length,0);
function callback(name) {
  const found=[];
  function visit(node) { if(ts.isVariableDeclaration(node)&&node.name.getText(ast)===name&&node.initializer&&ts.isArrowFunction(node.initializer))found.push(node.initializer);ts.forEachChild(node,visit); }
  visit(ast);assert.equal(found.length,1);
  return ts.transpileModule('exports.fn='+found[0].getText(ast),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
}
function harness() {
  const model=compile('lib/nativeWorkspace.ts'), workspace=compile('store/workspaceStore.ts',{'zustand':{create},'../lib/nativeWorkspace':model});
  const store=workspace.useWorkspaceStore;
  const profile={id:'actor',role:'DEALER',dealerProfile:{id:'business',companyName:'Business',isVerified:true}};
  store.getState().reconcileProfile(profile);
  const pending=[],alerts=[],routes=[];let logoutCalls=0;
  const context={exports:{}, renderedScope:workspace.captureWorkspace(),workspace:store.getState().selected,workspaceIsCurrent:workspace.workspaceIsCurrent,
    setAccountOpen:()=>{},closeDrawer:()=>{},setTimeout:fn=>pending.push(fn),
    logout:()=>{logoutCalls++;}, Alert:{alert:(_title,_message,buttons)=>alerts.push(buttons)},
    navigation:{navigate:(...args)=>routes.push(args)}};
  function make(name){runInNewContext(callback(name),context);return context.exports.fn;}
  context.goAccount=make('goAccount');
  return {goAccount:context.goAccount,confirmSignOut:make('confirmSignOut'),openDashboard:make('openDashboard'),
    store,profile,flush:()=>{for(const fn of pending.splice(0))fn();},pending,alerts,routes,logoutCalls:()=>logoutCalls};
}
test('header dashboard target follows the captured verified dealership',()=>{
  const h=harness();h.openDashboard();h.flush();assert.equal(h.routes.length,1);assert.equal(h.routes[0][1].params.screen,'DealerHome');
});
test('navigation queued in one workplace is cancelled if the customer switches or recovery begins',()=>{
  for(const change of [h=>h.store.getState().selectWorkspace('personal'),h=>h.store.getState().suspend()]){
    const h=harness();h.openDashboard();change(h);h.flush();assert.equal(h.routes.length,0);
    h.openDashboard();assert.equal(h.pending.length,0,'old mounted menu must not capture new scope');
  }
});
test('old sign-out confirmation cannot log out a different signed-in customer',()=>{
  const h=harness();h.confirmSignOut();assert.equal(h.alerts.length,1);
  h.store.getState().reconcileProfile({...h.profile,id:'another'});h.alerts[0][1].onPress();assert.equal(h.logoutCalls(),0);
  h.confirmSignOut();assert.equal(h.alerts.length,1);
});
test('current sign-out confirmation continues to work',()=>{
  const h=harness();h.confirmSignOut();h.alerts[0][1].onPress();assert.equal(h.logoutCalls(),1);
});