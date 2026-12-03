import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
const root=path.resolve(import.meta.dirname,'..'),require=createRequire(path.join(root,'package.json'));
const work=fs.mkdtempSync(path.join(os.tmpdir(),'cm-quotation-browser-'));
const put=(name,text)=>{const p=path.join(work,name);fs.writeFileSync(p,text);return p;};
const auth=put('auth.ts', "export const useAuth=()=>({user:{id:'synthetic-customer'}})");
const router=put('router.ts', "export const useRouter=()=>({push:(path:string)=>{document.getElementById('outcome')!.textContent='Synthetic booking opened: '+path}})");
const api=put('api.ts', `
let date='2026-12-10';
export async function apiClient(url:string, options:any={}) {
 const q=(window as any).fixtureQuote;
 if((window as any).failFixture)throw new Error('Synthetic connection interrupted. Retry to recover the same request.');
 if(url.includes('/availability?')){date=new URL('http://localhost'+url).searchParams.get('date')!;return {data:{date,timeZone:'Europe/London',windows:[{startMinute:540,endMinute:1020,remaining:1}]}};}
 if(url.endsWith('/holds'))return {data:{id:'fixture-hold',quotationId:q.id,date,startMinute:540,endMinute:1020,expiresAt:q.expiresAt,status:'HELD',bookingAvailable:true,message:'Synthetic capacity held; no real booking or payment.'}};
 if(url.endsWith('/booking'))return {data:{jobId:'fixture-job',href:'/services/jobs/fixture-job',viewer:'customer',grossPence:6250}};
 if(url.endsWith('/cancel'))return {data:{id:'fixture-hold',status:'CANCELLED'}};
 if(url.endsWith('/quotations'))return {data:{...q,precision:'ADDRESS_ESTIMATE'}};
 throw new Error('Unexpected fixture request');
}`);
const entry=put('entry.tsx', `
import React from 'react';
import {createRoot} from 'react-dom/client';
import {QuotationAvailability} from '@/components/tradexchange/marketplace/QuotationAvailability';
import {AddressQuotationForm} from '@/components/tradexchange/marketplace/AddressQuotationForm';
const q={id:'fixture-quote',expiresAt:new Date(Date.now()+600000).toISOString(),precision:'ADDRESS_ESTIMATE',reservationAvailable:true,price:{grossPence:6250}};
(window as any).fixtureQuote=q;
function Fixture(){const [quote,setQuote]=React.useState({...q,precision:'POSTCODE_ESTIMATE',reservationAvailable:false});
return <main className="mx-auto max-w-2xl space-y-6 p-4 text-base"><h1 className="text-2xl font-bold">Quotation controls — isolated fixture</h1><p>Synthetic responses. No account, routing, storage, payment or production connection.</p><div id="outcome" role="status"></div><div className="rounded-2xl bg-[var(--bg-card)] p-4"><QuotationAvailability quote={q as any}/></div><div className="rounded-2xl bg-[var(--bg-card)] p-4"><AddressQuotationForm revisionId="fixture-revision" inspection={false} details={{collectionPostcode:'B19 1ES',destinationPostcode:'B1 1AA',vehicleType:'CAR'}} quote={quote as any} onQuote={setQuote as any}/></div></main>}
createRoot(document.getElementById('root')!).render(<Fixture/>);`);
const loader=put('loader.cjs', `const ts=require(`+JSON.stringify(require.resolve('typescript'))+`);module.exports=function(source){return ts.transpileModule(source,{compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2020}}).outputText}`);
const {webpack,DefinePlugin}=require('next/dist/compiled/webpack/webpack');
await new Promise((resolve,reject)=>webpack({
 mode:'development',devtool:false,entry,plugins:[new webpack.DefinePlugin({'process.env.NEXT_PUBLIC_TRADEXCHANGE_PROVIDER_DRAFTS_ENABLED':'false','process.env.NEXT_PUBLIC_TRADEXCHANGE_MARKETPLACE_ENABLED':'false'})],output:{path:work,filename:'bundle.js'},
 resolve:{extensions:['.tsx','.ts','.js'],modules:[path.join(root,'node_modules'),'node_modules'],alias:{'@/context/AuthContext':auth,'@/lib/apiClient':api,'./apiClient':api,'next/navigation':router,'@':path.join(root,'src')}},
 module:{rules:[{test:/\.tsx?$/,use:loader}]},
},(error,stats)=>error?reject(error):stats.hasErrors()?reject(Error(stats.toString({all:false,errors:true}))):resolve()));
const postcss=require('postcss'),tailwind=require('@tailwindcss/postcss');
const css=await postcss([tailwind({base:root})]).process(fs.readFileSync(path.join(root,'src/app/globals.css'),'utf8'),{from:path.join(root,'src/app/globals.css')});
fs.writeFileSync(path.join(work,'style.css'),css.css);
const html='<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>';
const server=http.createServer((req,res)=>{
 res.setHeader('Content-Security-Policy',"default-src 'self'; connect-src 'none'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; font-src 'self'; frame-src 'none'");
 if(req.url==='/'){res.setHeader('Content-Type','text/html');res.end(html);}
 else if(['/bundle.js','/style.css'].includes(req.url)){res.setHeader('Content-Type',req.url.endsWith('.css')?'text/css':'application/javascript');res.end(fs.readFileSync(path.join(work,req.url.slice(1))));}
 else{res.writeHead(404);res.end();}
});
server.listen(3114,'127.0.0.1',()=>console.log('Synthetic quotation fixture ready at http://127.0.0.1:3114'));
const cleanup=()=>server.close(()=>{fs.rmSync(work,{recursive:true,force:true});process.exit(0)});
process.on('SIGINT',cleanup);process.on('SIGTERM',cleanup);
