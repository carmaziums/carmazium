import {readFileSync,writeFileSync,mkdirSync,existsSync,mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {createRequire} from 'node:module'
import {spawn,execFileSync} from 'node:child_process'
import http from 'node:http'
import assert from 'node:assert/strict'
const root=path.resolve(import.meta.dirname,'../..'),req=createRequire(path.join(root,'package.json'))
const ref='7921f541dc8560c5ac2305c4c94e740d98bac7f4'
process.env.TRADEXCHANGE_UI_SOURCE=ref
const read=file=>execFileSync('git',['show',ref+':'+file],{cwd:root,encoding:'utf8'})
const readBytes=file=>execFileSync('git',['show',ref+':'+file],{cwd:root,maxBuffer:10*1024*1024})
const ts=req('typescript'),React=req('react'),{renderToStaticMarkup}=req('react-dom/server')
const chrome=process.env.TRADEXCHANGE_UI_CHROME
assert.ok(chrome&&existsSync(chrome),'set Chrome executable')
const out=path.join(root,'docs/trade-exchange-v2/evidence/ui-switch-responsive-7921f541')
assert.ok(!existsSync(out),'preserve previous evidence')
const code=ts.transpileModule(read('src/components/tradexchange/marketplace/TradeServicesHome.tsx'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText
const pages={}
for(const delivery of [true,false])for(const inspection of [true,false]){
 const exports={}
 const mods={'@/lib/featureFlags':{deliveryServiceEnabled:delivery,inspectionServiceEnabled:inspection,financeServiceEnabled:false,warrantyServiceEnabled:false},'@/components/seo/PageJsonLd':{SEO_SITE:'https://www.carmazium.com',SEO_TRADEXCHANGE:{},PageJsonLd:()=>null},'../TradeXchangeAccountActions':{TradeXchangeAccountActions:()=>null,TradeXchangePartnerAction:()=>null},'next/link':({children,...p})=>React.createElement('a',p,children),'next/image':({fill,priority,sizes,style,...p})=>React.createElement('img',{...p,style:fill?{position:'absolute',inset:0,width:'100%',height:'100%',...style}:style})}
 new Function('exports','require',code)(exports,name=>Object.hasOwn(mods,name)?mods[name]:req(name))
 pages[Number(delivery)+''+Number(inspection)]=renderToStaticMarkup(React.createElement(exports.TradeServicesHome))
}
const classes=[...new Set(Object.values(pages).flatMap(html=>[...html.matchAll(/class="([^"]+)"/g)].flatMap(m=>m[1].split(/\s+/))))].filter(Boolean)
const css=await req('postcss')([req('@tailwindcss/postcss')({base:root})]).process(read('src/app/globals.css')+'\n@source inline('+JSON.stringify(classes.join(' '))+');',{from:path.join(root,'src/app/globals.css')})
const photos=Object.fromEntries(['delivery','collection','recovery','inspection'].map(n=>['/assets/images/trade-exchange/'+n+'.webp',readBytes('public/assets/images/trade-exchange/'+n+'.webp')]))
const server=http.createServer((r,w)=>{if(r.url==='/style.css'){w.setHeader('Content-Type','text/css');return w.end(css.css+'\nbody{font-family:Arial,sans-serif}')}if(photos[r.url]){w.setHeader('Content-Type','image/webp');return w.end(photos[r.url])}const page=pages[r.url?.slice(1)];if(!page){w.statusCode=404;return w.end()}w.setHeader('Content-Type','text/html;charset=UTF-8');w.end('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body>'+page+'</body></html>')})
const profile=mkdtempSync(path.join(tmpdir(),'tx-ui-switch-chrome-'))
let browser,ws
mkdirSync(out,{recursive:true})
const report={source:ref,scope:'Actual integrated landing SSR, exact CSS and image bytes; link and Next Image adapters, static fixture flags; no authenticated or signed-device test',checks:[]}
try{
 await new Promise((r,j)=>{server.once('error',j);server.listen(0,'127.0.0.1',r)})
 browser=spawn(chrome,['--headless=new','--disable-gpu','--no-first-run','--disable-background-networking','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:'ignore'})
 let port
 for(let i=0;i<100;i++){try{port=Number(readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split('\n')[0]);if(port)break}catch{};await new Promise(r=>setTimeout(r,100))}
 assert.ok(port)
 const target=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json()
 ws=new WebSocket(target.find(t=>t.type==='page').webSocketDebuggerUrl)
 await new Promise((r,j)=>{ws.addEventListener('open',r,{once:true});ws.addEventListener('error',j,{once:true})})
 let seq=0;const pending=new Map()
 ws.addEventListener('message',e=>{const m=JSON.parse(String(e.data)),p=pending.get(m.id);if(!p)return;pending.delete(m.id);clearTimeout(p.timer);m.error?p.reject(Error(m.error.message)):p.resolve(m.result)})
 const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq,timer=setTimeout(()=>{pending.delete(id);reject(Error('CDP timeout '+method))},12000);pending.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params}))})
 const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value}
 await send('Page.enable')
 for(const flag of Object.keys(pages)){
  await send('Page.navigate',{url:'http://127.0.0.1:'+server.address().port+'/'+flag})
  for(let i=0;i<60;i++){if(await evaluate('document.readyState==="complete"&&!!document.querySelector("#request-services")'))break;await new Promise(r=>setTimeout(r,100))}
  await evaluate('Promise.all([...document.images].map(x=>x.decode()))')
  for(const [width,dark,scale] of [[1440,false,1],[1440,true,1],[390,false,1],[390,true,1],[320,false,1.3],[320,true,1.3]]){
   await send('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:false})
   await evaluate('document.documentElement.classList.toggle("dark",'+dark+');document.documentElement.style.fontSize="'+(16*scale)+'px";window.scrollTo(0,0)')
   const result=await evaluate('(()=>{const section=document.querySelector("#request-services"),cards=[...section.children];return {width:innerWidth,scrollWidth:document.documentElement.scrollWidth,cards:cards.map(c=>({tag:c.tagName,href:c.getAttribute("href"),label:c.querySelector("h2").textContent,cta:c.querySelector("span").textContent,inside:c.getBoundingClientRect().right<=innerWidth+1&&c.getBoundingClientRect().left>=-1,image:c.querySelector("img").naturalWidth>0})),disabledFocusable:[...section.querySelectorAll("article")].some(x=>x.matches("a,button,[tabindex]")||x.querySelector("a,button,[tabindex]"))}})()')
   const name=flag+'-'+width+(dark?'-dark':'-light')+'-'+Math.round(scale*100)
   const expected=[...Array(3).fill(flag[0]==='1'),flag[1]==='1']
   const passed=result.scrollWidth<=width+1&&result.cards.length===4&&!result.disabledFocusable&&result.cards.every((c,i)=>c.inside&&c.image&&(expected[i]?c.tag==='A'&&c.cta.includes('Browse Providers'):c.tag==='ARTICLE'&&c.href===null&&c.cta==='Temporarily unavailable'))
   report.checks.push({name,passed,...result});console.log(name,passed)
   if((flag==='00'||flag==='10')&&(width===320||width===1440)){const layout=await send('Page.getLayoutMetrics');const shot=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:{x:0,y:0,width,height:Math.ceil(layout.cssContentSize.height),scale:1}});writeFileSync(path.join(out,name+'.png'),Buffer.from(shot.data,'base64'))}
  }
 }
 report.passed=report.checks.length===24&&report.checks.every(x=>x.passed)
 writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2)+'\n')
 assert.ok(report.passed)
}finally{ws?.close();browser?.kill();server.closeAllConnections();await new Promise(r=>server.close(r))}
