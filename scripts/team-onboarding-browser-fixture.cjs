// Builds an isolated browser host around the actual existing team component.
// Login/bootstrap adapter only; real API operations target the opt-in QA server.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const root=path.resolve(__dirname,'..'),target=fs.mkdtempSync(path.join(os.tmpdir(),'carmazium-team-ui-'));
const {webpack}=require('next/dist/compiled/webpack/webpack');
const adapter=path.join(target,'api.ts');
fs.writeFileSync(adapter,`
export const session={token:'',businessId:''};
export async function qa(path:string,options:any={}){
 const r=await fetch(path,{...options,headers:{'Content-Type':'application/json',...(session.token?{Authorization:'Bearer '+session.token}:{}),...(session.businessId?{'x-carmazium-workspace':'dealer:'+session.businessId}:{})}});
 const value=await r.json().catch(()=>({}));if(!r.ok)throw Error(typeof value.message==='string'?value.message:'Request denied ('+r.status+')');return value;
}
export const apiClient=qa;
`);
fs.writeFileSync(path.join(target,'loader.cjs'),'const ts=require('+JSON.stringify(require.resolve('typescript'))+');module.exports=function(s){return ts.transpileModule(s,{compilerOptions:{module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText};');
fs.writeFileSync(path.join(target,'entry.tsx'),`
import React,{useState} from 'react';import{createRoot}from'react-dom/client';
import{TradeExchangeTeamAccess}from'@/components/dealer/TradeExchangeTeamAccess';
import{qa,session}from './api';
function App(){
 const [context,setContext]=useState<any>(null),[email,setEmail]=useState(''),[password,setPassword]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 return <main style={{maxWidth:1180,margin:'0 auto',padding:24}}>
 <h1 style={{fontSize:24,fontWeight:700}}>Isolated team onboarding verification</h1>
 <p>Actual account authentication; synthetic local business, KYC and membership. No production changes or outbound messages.</p>
 <button onClick={()=>document.documentElement.classList.toggle('dark')} style={{minHeight:48}}>Toggle light / dark</button>
 {error&&<p role="alert">{error}</p>}
 {!context?<form onSubmit={async e=>{e.preventDefault();if(busy)return;setBusy(true);setError('');try{const result=await qa('/qa/login',{method:'POST',body:JSON.stringify({email,password})});setPassword('');session.token=result.access_token;const data=await qa('/qa/bootstrap');session.businessId=data.businessId;setContext(data)}catch(e:any){setError(e.message)}finally{setBusy(false)}} style={{display:'grid',gap:12,maxWidth:420}}>
 <label>Email<input aria-label="Email" type="email" value={email} onChange={e=>setEmail(e.target.value)} style={{display:'block',minHeight:48,width:'100%',color:'#111827',background:'#fff',border:'1px solid #64748b'}}/></label>
 <label>Password<input aria-label="Password" type="password" value={password} onChange={e=>setPassword(e.target.value)} style={{display:'block',minHeight:48,width:'100%',color:'#111827',background:'#fff',border:'1px solid #64748b'}}/></label>
 <button type="submit" disabled={busy} style={{minHeight:48}}>{busy?'Signing in':'Sign in to isolated QA'}</button></form>:
 <><p>Authenticated local projection: {context.role}</p><button style={{minHeight:48}} onClick={()=>{session.token='';session.businessId='';setContext(null);setError('')}}>Switch test account</button>
 <TradeExchangeTeamAccess staff={context.staff} pendingInvites={[]}/>
 {context.role==='owner'&&<button style={{minHeight:48}} onClick={async()=>{try{await qa('/qa/evidence');await qa('/qa/finish',{method:'POST'});session.token='';session.businessId='';setContext(null);setError('Verification ended. Inspect host output for rollback and session cleanup.')}catch(e:any){setError(e.message)}}}>Finish verification and roll back</button>}</>}
 </main>;
}
createRoot(document.getElementById('root')!).render(<App/>);
`);
fs.writeFileSync(path.join(target,'index.html'),'<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>CarMazium isolated team QA</title><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>');
const css=path.join(root,'.next/dev/static/css/app/layout.css');
if(!fs.existsSync(css))throw Error('Existing application CSS build required');
fs.copyFileSync(css,path.join(target,'style.css'));
webpack({mode:'development',devtool:false,entry:path.join(target,'entry.tsx'),output:{path:target,filename:'bundle.js'},resolve:{extensions:['.tsx','.ts','.js'],modules:[path.join(root,'node_modules'),'node_modules'],alias:{'@/lib/apiClient$':adapter,'@':path.join(root,'src')}},module:{rules:[{test:/\.tsx?$/,exclude:/node_modules/,use:path.join(target,'loader.cjs')}]},optimization:{minimize:false}},(error,stats)=>{
 if(error||stats.hasErrors()){console.error(error?.message||stats.toString({all:false,errors:true}));process.exitCode=1;return}
 fs.writeFileSync(path.join(os.tmpdir(),'cm-team-ui-assets-path.txt'),target);
 console.log(JSON.stringify({prepared:true,target,actualComponent:'TradeExchangeTeamAccess',productionChanged:false}));
});
