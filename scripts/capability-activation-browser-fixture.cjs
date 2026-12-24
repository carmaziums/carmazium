// Isolated adapter around the existing provider documents and admin review UI.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const root=path.resolve(__dirname,'..'),target=fs.mkdtempSync(path.join(os.tmpdir(),'carmazium-capability-ui-'));
const {webpack}=require('next/dist/compiled/webpack/webpack');
fs.writeFileSync(path.join(target,'adapter.tsx'),`
import React from 'react';
export const Context=React.createContext<any>(null);
export const session={token:'',businessId:''};
export async function qa(path:string,options:any={}){
 const r=await fetch(path,{...options,headers:{...(options.body instanceof FormData?{}:{'Content-Type':'application/json'}),...(session.token?{Authorization:'Bearer '+session.token}:{}),...(session.businessId?{'x-carmazium-workspace':'dealer:'+session.businessId}:{}),...options.headers}});
 const value=await r.json().catch(()=>({}));if(!r.ok)throw Error(typeof value.message==='string'?value.message:'Request denied ('+r.status+')');return value;
}
export const apiClient=qa;
export function useAuth(){const c=React.useContext(Context);return {user:c?.user,profile:null}}
export function useParams(){const c=React.useContext(Context);return {id:c?.capabilityId}}
export const DashboardSidebar=()=>null;
export default function Link(p:any){return <a {...p}/>}
`);
fs.writeFileSync(path.join(target,'loader.cjs'),'const ts=require('+JSON.stringify(require.resolve('typescript'))+');module.exports=function(s){return ts.transpileModule(s,{compilerOptions:{module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText};');
fs.writeFileSync(path.join(target,'entry.tsx'),`
import React,{useState} from 'react';import{createRoot}from'react-dom/client';
import{ProviderDocumentsSection}from'@/components/tradexchange/ProviderDocumentsSection';
import{TradeExchangeTeamAccess}from'@/components/dealer/TradeExchangeTeamAccess';
import{ProviderBusinessPaymentsSection,ProviderJobPreferencesSection}from'@/components/tradexchange/ProviderSettingsSections';
import AdminReview from '@/app/dashboard/admin/services/providers/[id]/page';
import{Context,qa,session}from './adapter';
function App(){
 const [context,setContext]=useState<any>(null),[email,setEmail]=useState(''),[password,setPassword]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false),[selected,setSelected]=useState('DELIVERY');
 const refresh=async()=>{const c=await qa('/qa/bootstrap');session.businessId=c.businessId;setContext(c)};
 const cap=context?.capabilities.find((c:any)=>c.serviceType===selected);
 return <main style={{maxWidth:1200,margin:'0 auto',padding:20}}>
 <h1 style={{fontSize:24,fontWeight:700}}>Isolated service activation verification</h1>
 <p>Actual sign-in and private storage. Synthetic local business/paid KYC and QA documents. Existing Stripe sandbox account is read only. No production approval or payments.</p>
 <button style={{minHeight:48}} onClick={()=>document.documentElement.classList.toggle('dark')}>Toggle light / dark</button>
 {error&&<p role="alert">{error}</p>}
 {!context?<form onSubmit={async e=>{e.preventDefault();if(busy)return;setBusy(true);setError('');try{const result=await qa('/qa/login',{method:'POST',body:JSON.stringify({email,password})});setPassword('');session.token=result.access_token;await refresh()}catch(e:any){setPassword('');setError(e.message)}finally{setBusy(false)}} style={{display:'grid',gap:12,maxWidth:440}}>
 <label>Email<input aria-label="Email" type="email" value={email} onChange={e=>setEmail(e.target.value)} style={{minHeight:48,display:'block',width:'100%',background:'#fff',color:'#111827'}}/></label>
 <label>Password<input aria-label="Password" type="password" value={password} onChange={e=>setPassword(e.target.value)} style={{minHeight:48,display:'block',width:'100%',background:'#fff',color:'#111827'}}/></label>
 <button type="submit" disabled={busy} style={{minHeight:48}}>{busy?'Signing in':'Sign in to isolated QA'}</button></form>:
 <Context.Provider value={{...context,capabilityId:cap?.id}}>
 <p>Authenticated actor: {context.role}</p>
 <button style={{minHeight:48}} onClick={()=>{session.token='';setContext(null);setError('')}}>Switch test account</button>
 {context.role==='admin'?<><div>{context.capabilities.map((c:any)=><button key={c.id} style={{minHeight:48,padding:12}} onClick={()=>setSelected(c.serviceType)}>{c.serviceType} review</button>)}</div><AdminReview key={cap?.id}/></>:<><TradeExchangeTeamAccess staff={[]} pendingInvites={[]}/><button style={{minHeight:48}} onClick={()=>void refresh()}>Refresh shared service state</button><ProviderBusinessPaymentsSection capabilities={context.capabilities} dealer={context.dealer} stripeComplete={context.stripeComplete} onSaved={refresh}/><ProviderJobPreferencesSection capabilities={context.capabilities}/><ProviderDocumentsSection key={context.capabilities.map((c:any)=>c.id+c.status).join()} capabilities={context.capabilities}/></>}
 <button style={{minHeight:48}} onClick={async()=>{try{const e=await qa('/qa/evidence');setError('Evidence checked: '+e.documents.length+' documents; capabilities remain '+e.capabilities.map((c:any)=>c.status).join('/'))}catch(e:any){setError(e.message)}}}>Check retained evidence</button>
 {context.role==='admin'&&<button style={{minHeight:48}} onClick={async()=>{try{await qa('/qa/evidence');await qa('/qa/finish',{method:'POST'});session.token='';setContext(null);setError('Verification ended. Host verifies cleanup, rollback and session sign-out.')}catch(e:any){setError(e.message)}}}>Finish verification and clean up</button>}
 </Context.Provider>}</main>;
}
createRoot(document.getElementById('root')!).render(<App/>);
`);
fs.writeFileSync(path.join(target,'index.html'),'<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>CarMazium isolated capability QA</title><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>');

const adapter=path.join(target,'adapter.tsx');
webpack({mode:'development',devtool:false,entry:path.join(target,'entry.tsx'),output:{path:target,filename:'bundle.js'},resolve:{extensions:['.tsx','.ts','.js'],modules:[path.join(root,'node_modules'),'node_modules'],alias:{'./apiClient$':adapter,'@/lib/apiClient$':adapter,'@/context/AuthContext$':adapter,'@/components/dashboard/DashboardSidebar$':adapter,'next/navigation$':adapter,'next/link$':adapter,'@':path.join(root,'src')}},module:{rules:[{test:/\.tsx?$/,exclude:/node_modules/,use:path.join(target,'loader.cjs')}]},optimization:{minimize:false}},async(error,stats)=>{
 if(error||stats.hasErrors()){console.error(error?.message||stats.toString({all:false,errors:true}));process.exitCode=1;return}
 try {
 const css=await require('postcss')([require('@tailwindcss/postcss')({base:root})]).process(fs.readFileSync(path.join(root,'src/app/globals.css'),'utf8'),{from:path.join(root,'src/app/globals.css')});
 fs.writeFileSync(path.join(target,'style.css'),css.css);
 } catch(error) { console.error('Application CSS build failed');process.exitCode=1;return; }
 fs.writeFileSync(path.join(os.tmpdir(),'cm-activation-ui-assets-path.txt'),target);console.log(JSON.stringify({prepared:true,target,productionChanged:false}));
});
