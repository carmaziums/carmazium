const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {runInNewContext}=require('node:vm');
const path=require('node:path');
const ts=require('typescript');
const app=readFileSync(path.join(__dirname,'../App.tsx'),'utf8');
const source=ts.createSourceFile('App.tsx',app,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
const effects=[];
function visit(node){
 if(ts.isCallExpression(node)&&node.expression.getText(source)==='useEffect'&&node.arguments.length&&ts.isArrowFunction(node.arguments[0])) effects.push(node.arguments[0].getText(source));
 ts.forEachChild(node,visit);
}
visit(source);
const capture=effects.find(s=>s.includes('pendingServiceReturn.current.capture'));
const take=effects.find(s=>s.includes('pendingServiceReturn.current.take'));
assert.ok(capture&&take);
const compiled=ts.transpileModule(readFileSync(path.join(__dirname,'../src/lib/pendingServiceReturn.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const exportsFixture={};
runInNewContext(compiled,{exports:exportsFixture,URL});
const url='carmazium://services/jobs/11111111-2222-3333-4444-555555555555';
function harness(){
 let auth={authRecovery:'retry',user:{id:'a'},isAuthenticated:true};
 let scope={userId:'a',selected:{id:'dealer:a'},profileVerified:false};
 const pendingServiceReturn={current:exportsFixture.createPendingServiceReturn()};
 let handler,removed=0;const redirects=[];
 const shared={pendingServiceReturn,Linking:{addEventListener:(name,callback)=>{assert.equal(name,'url');handler=callback;return{remove(){removed++;}}}},
  useWorkspaceStore:{getState:()=>scope},useAuthStore:{getState:()=>({...auth,setPostLoginRedirect:x=>redirects.push(x)})}};
 const cleanup=runInNewContext('('+capture+')()',shared);
 return {setAuth:x=>auth={...auth,...x},setScope:x=>scope={...scope,...x},
  capture:(value=url)=>handler({url:value}),recover:(workspace,actorId=auth.user?.id)=>runInNewContext('('+take+')()',{...shared,authRecovery:auth.authRecovery,isAuthenticated:auth.isAuthenticated,actorId,workspace}),
  redirects,cleanup,removed:()=>removed};
}
test('App compiles syntactically and retains shared OAuth, recovery boundary, deletion notice and workspace remount',()=>{
 assert.equal(source.parseDiagnostics.length,0);
 assert.match(app,/await completeNativeAuthCallback\(url\)/);
 assert.doesNotMatch(app,/supabase\.auth\.(setSession|exchangeCodeForSession)/);
 assert.match(app,/<AuthRecoveryBoundary state=\{authRecovery\}/);
 assert.match(app,/<DeletionNotice\s*\/>/);
 assert.ok(app.includes('key={`workspace:${workspaceGeneration}`}'));
});
test('recovering account captures a canonical return and consumes it only after verified workspace is ready',()=>{
 const h=harness();h.capture();h.setAuth({authRecovery:null});
 h.recover({userId:null,selected:null});assert.equal(h.redirects.length,0);
 h.recover({userId:'a',selected:'dealer:a'});assert.equal(h.redirects.length,1);
 assert.equal(h.redirects[0].params.jobId,'11111111-2222-3333-4444-555555555555');
 h.recover({userId:'a',selected:'dealer:a'});assert.equal(h.redirects.length,1);
 h.cleanup();assert.equal(h.removed(),1);
});
test('different actor or workspace cannot restore another account booking',()=>{
 for(const [actor,selected] of [['b','dealer:a'],['a','dealer:b']]){
  const h=harness();h.capture();h.setAuth({authRecovery:null,user:{id:actor}});
  h.recover({userId:actor,selected});assert.equal(h.redirects.length,0);
 }
});
test('mismatched retained actor, malicious callback and signed-out transition never restore a booking',()=>{
 const a=harness();a.setScope({userId:'other'});a.capture();a.setAuth({authRecovery:null});a.recover({userId:'a',selected:'dealer:a'});assert.equal(a.redirects.length,0);
 const b=harness();b.capture(url+'?access_token=untrusted');b.setAuth({authRecovery:null});b.recover({userId:'a',selected:'dealer:a'});assert.equal(b.redirects.length,0);
 const c=harness();c.capture();c.setAuth({authRecovery:null,isAuthenticated:false,user:null});c.recover({userId:null,selected:null});c.setAuth({isAuthenticated:true,user:{id:'a'}});c.recover({userId:'a',selected:'dealer:a'});assert.equal(c.redirects.length,0);
});