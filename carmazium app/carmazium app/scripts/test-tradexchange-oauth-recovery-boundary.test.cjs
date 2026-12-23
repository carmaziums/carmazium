const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {runInNewContext}=require('node:vm');
const path=require('node:path');
const ts=require('typescript');
const src=readFileSync(path.join(__dirname,'../src/lib/nativeOAuth.ts'),'utf8');
const transpiled=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},reportDiagnostics:true});
assert.equal(transpiled.diagnostics.length,0);
function harness({reject=false}={}){
  const events=[];
  let state={isAuthenticated:true,user:{id:'old'},pendingEmailVerification:false};
  const auth={
    getState:()=>({...state,
      beginOAuthSignIn:async()=>events.push('begin'),
      preparePasswordRecovery:()=>{events.push('suspend');state={isAuthenticated:false,user:null,pendingEmailVerification:false};},
      endOAuthSignIn:()=>events.push('end'),
      initializeAuth:async()=>{events.push('initialize');state={isAuthenticated:true,user:{id:'new'},pendingEmailVerification:false};},
      logout:async()=>events.push('logout')
    })
  };
  const install=async(kind)=>{
    events.push(kind);
    if(kind==='recovery-install'||kind==='recovery-exchange')assert.equal(state.isAuthenticated,false,'private UI must be suspended before installation');
    return reject?{error:new Error('invalid recovery'),data:{session:null}}:{error:null,data:{session:{user:{id:'new'}}}};
  };
  let sessionMode='recovery';
  const supabase={auth:{
    setSession:()=>install(sessionMode==='recovery'?'recovery-install':'normal-install'),
    exchangeCodeForSession:()=>install('recovery-exchange'),
    getSession:async()=>({data:{session:null}})
  }};
  const exports={};
  runInNewContext(transpiled.outputText,{exports,URLSearchParams,Date,setTimeout:()=>1,clearTimeout:()=>{},require(name){
    if(name==='expo-web-browser')return {};
    if(name==='./supabase')return {supabase};
    if(name==='../store/authStore')return {useAuthStore:auth};
    throw Error('Unexpected module '+name);
  }});
  return {events,callback:exports.completeNativeAuthCallback,normal:()=>{sessionMode='normal';}};
}
for(const [url,kind] of [
 ['carmazium://reset-password#access_token=a&refresh_token=b','recovery-install'],
 ['carmazium://auth/callback#type=recovery&access_token=a&refresh_token=b','recovery-install'],
 ['carmazium://reset-password?code=recovery-code','recovery-exchange']
])test('restricted recovery pauses the old dashboard before '+kind+' '+url.split(/[?#]/)[0],async()=>{
  const h=harness();
  assert.equal(await h.callback(url),'recovery');
  assert.deepEqual(h.events,['begin','suspend',kind,'end']);
  assert.equal(await h.callback(url),'ignored');
});
test('invalid recovery never hydrates the dashboard or treats an old session as success',async()=>{
  const h=harness({reject:true});
  await assert.rejects(h.callback('carmazium://reset-password?code=invalid'),/invalid recovery/);
  assert.deepEqual(h.events,['begin','suspend','recovery-exchange','end']);
});
test('normal verification callback does not set the password-recovery barrier',async()=>{
  const h=harness();h.normal();
  assert.equal(await h.callback('carmazium://auth/callback#type=signup&access_token=a&refresh_token=b'),'signed-in');
  assert.deepEqual(h.events,['begin','normal-install','initialize','end']);
});
test('malformed or unrelated URL cannot suspend the signed-in account',async()=>{
  const h=harness();
  assert.equal(await h.callback('https://example.invalid/reset-password?code=x'),'ignored');
  await assert.rejects(h.callback('carmazium://reset-password#access_token=a'),/incomplete/);
  assert.deepEqual(h.events,[]);
});