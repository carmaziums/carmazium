import {render} from '../test-tradexchange-provider-card-visual.test.mjs'
import {readFileSync,writeFileSync,mkdirSync,existsSync,mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {createRequire} from 'node:module'
import {spawn} from 'node:child_process'
import http from 'node:http'
import assert from 'node:assert/strict'
const root=process.cwd(),req=createRequire(path.join(root,'package.json'))
const chrome=process.env.TRADEXCHANGE_UI_CHROME
if(!chrome||!existsSync(chrome))throw Error('Set TRADEXCHANGE_UI_CHROME to an installed Chrome executable.')
const out=path.join(root,'docs/trade-exchange-v2/evidence/ui-provider-cards-20261222')
if(existsSync(out))throw Error('Evidence directory exists; preserve previous result.')
mkdirSync(out,{recursive:true})
const css=await req('postcss')([req('@tailwindcss/postcss')({base:root})]).process(readFileSync(path.join(root,'src/app/globals.css'),'utf8'),{from:path.join(root,'src/app/globals.css')})
const saved={actorId:'synthetic-actor',authLoading:false,ready:true,loading:false,ids:new Set(),pending:new Set(),uncertain:new Set()}
const examples=[
 {businessName:'Synthetic Transport',description:'Synthetic example, not a published business.',logo:'/logo.svg'},
 {businessName:'Synthetic Collection Services with a long company name',category:'collection',customerServiceChargePercent:3,rating:{count:0,average:null},completedJobs:null,coverageRequiresAddress:false},
 {businessName:'Synthetic Recovery',category:'recovery',description:'Illustrative test card only',verified:false,collectionCoverage:{kind:'POSTCODE_AREAS',areas:['B','CV','DY','WS']},operatingArea:null},
 {businessName:'Synthetic Inspections',category:'inspection',pricing:null,inspectionPackages:[{pricing:{model:{kind:'FIXED',pricePence:12000}}}],destinationCoverage:null,coverageRequiresAddress:false}
]
const html='<!doctype html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body class="bg-[var(--bg-body)] text-[var(--text-primary)]"><main class="mx-auto max-w-7xl p-4 sm:p-8"><p class="text-sm font-bold text-[var(--text-secondary)]">OFFLINE UI TEST · SYNTHETIC PROVIDERS</p><h1 class="mt-2 mb-6 text-3xl font-bold">Find your service provider</h1><div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">'+examples.map(x=>render(x,{saved,journey:'collectionPostcode=B19'})).join('')+'</div></main></body></html>'
const server=http.createServer((request,response)=>{const url=request.url;if(url==='/style.css'){response.setHeader('Content-Type','text/css');return response.end(css.css+'\nbody{font-family:Arial,sans-serif}')}if(url==='/logo.svg'){response.setHeader('Content-Type','image/svg+xml');return response.end('<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160"><rect width="160" height="160" fill="#fff"/><path d="M20 120 L80 32 L140 120 Z" fill="#172033"/><path d="M65 120 L95 120 L80 76 Z" fill="#c91620"/></svg>')}response.setHeader('Content-Type','text/html;charset=UTF-8');response.end(html)})
const profile=mkdtempSync(path.join(tmpdir(),'tx-ui-only-chrome-'))
let browser,ws
const result={mode:'Offline rendered React provider cards with actual CSS and synthetic data; no live or native acceptance',checks:[]}
try{
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)})
 browser=spawn(chrome,['--headless=new','--disable-gpu','--no-first-run','--disable-background-networking','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:'ignore'})
 let port
 for(let i=0;i<100;i++){try{port=Number(readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split('\n')[0]);if(port)break}catch{};await new Promise(r=>setTimeout(r,100))}
 if(!port)throw Error('Owned Chrome CDP port unavailable')
 const target=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json()
 ws=new WebSocket(target.find(t=>t.type==='page').webSocketDebuggerUrl)
 await new Promise((r,j)=>{ws.addEventListener('open',r,{once:true});ws.addEventListener('error',j,{once:true})})
 let seq=0;const pending=new Map()
 ws.addEventListener('message',e=>{const m=JSON.parse(String(e.data));const p=pending.get(m.id);if(!p)return;pending.delete(m.id);clearTimeout(p.timer);m.error?p.reject(Error(m.error.message)):p.resolve(m.result)})
 const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq,timer=setTimeout(()=>{pending.delete(id);reject(Error('CDP timeout '+method))},12000);pending.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params}))})
 const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value}
 await send('Page.enable');await send('Page.navigate',{url:'http://127.0.0.1:'+server.address().port})
 for(let i=0;i<60;i++){if(await evaluate('document.readyState==="complete"&&document.querySelectorAll("article").length===4'))break;await new Promise(r=>setTimeout(r,100))}
 for(const [width,dark,scale] of [[1440,false,1],[390,false,1],[390,true,1],[320,true,1.3]]){
   await send('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:false})
   await evaluate('document.documentElement.classList.toggle("dark",'+dark+');document.documentElement.style.fontSize="'+(16*scale)+'px";window.scrollTo(0,0);')
   await evaluate('Promise.all([...document.images].map(x=>x.decode().catch(()=>{})))')
   await new Promise(r=>setTimeout(r,200))
   const checks=await evaluate('(()=>{const r=e=>e.getBoundingClientRect();const elements=[...document.querySelectorAll("article,h3,p,dd,a,button")];return {width:innerWidth,scrollWidth:document.documentElement.scrollWidth,overflow:elements.filter(x=>r(x).width>0&&(r(x).right>innerWidth+1||r(x).left< -1)).map(x=>x.textContent.slice(0,60)),cards:document.querySelectorAll("article").length,nestedActions:document.querySelectorAll("a button,a a").length,ctaHeights:[...document.querySelectorAll("article a > div:last-child > span:last-child")].map(x=>r(x).height),images:[...document.images].every(x=>x.complete&&x.naturalWidth>0)}})()')
   const name='provider-'+width+(dark?'-dark':'-light')+'-'+Math.round(scale*100)
   const shot=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false})
   writeFileSync(path.join(out,name+'.png'),Buffer.from(shot.data,'base64'))
   result.checks.push({name,...checks});console.log(JSON.stringify({name,...checks}))
 }
 result.passed=result.checks.every(x=>x.scrollWidth<=x.width+1&&x.overflow.length===0&&x.cards===4&&x.nestedActions===0&&x.ctaHeights.length===4&&x.ctaHeights.every(h=>h>=47)&&x.images)
 writeFileSync(path.join(out,'report.json'),JSON.stringify(result,null,2))
 assert.equal(result.passed,true)
}finally{ws?.close();browser?.kill();server.closeAllConnections();await new Promise(r=>server.close(r))}
