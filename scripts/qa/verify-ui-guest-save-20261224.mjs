
import {render} from '../test-tradexchange-provider-card-visual.test.mjs'
import {readFileSync,writeFileSync,mkdirSync,mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {createRequire} from 'node:module'
import {spawn} from 'node:child_process'
import http from 'node:http'
const root=process.cwd(),req=createRequire(path.join(root,'package.json'))
const out=process.env.UI_GUEST_EVIDENCE
if(!out)throw Error('Explicit unique output directory required')
mkdirSync(out,{recursive:false})
const css=await req('postcss')([req('@tailwindcss/postcss')({base:root})]).process(readFileSync(path.join(root,'src/app/globals.css'),'utf8'),{from:path.join(root,'src/app/globals.css')})
const html='<!doctype html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body class="bg-[var(--bg-body)] text-[var(--text-primary)]"><main class="mx-auto max-w-md p-4"><p>SYNTHETIC PROVIDER — OFFLINE QA</p>'+render({category:'delivery',businessName:'Synthetic Transport'},{journey:'collectionPostcode=B19',saved:{actorId:null,authLoading:false}})+'</main></body></html>'
const server=http.createServer((q,r)=>{r.setHeader('Content-Security-Policy',"default-src 'none';style-src 'self' 'unsafe-inline';img-src 'self' data:;connect-src 'none'");if(q.url==='/style.css'){r.setHeader('Content-Type','text/css');return r.end(css.css+'\nbody{font-family:Arial,sans-serif}')}r.setHeader('Content-Type','text/html;charset=UTF-8');r.end(html)})
let browser,ws
const result={mode:'Offline real ProviderCard and guest ProviderSaveButton; synthetic provider, static markup, actual CSS; no authentication or live requests',checks:[]}
try{
 await new Promise((r,j)=>{server.once('error',j);server.listen(0,'127.0.0.1',r)})
 const profile=mkdtempSync(path.join(tmpdir(),'cm-ui-guest-'))
 browser=spawn(process.env.TRADEXCHANGE_UI_CHROME,['--headless=new','--disable-gpu','--no-first-run','--disable-background-networking','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:'ignore'})
 let port
 for(let i=0;i<100;i++){try{port=Number(readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split('\n')[0]);if(port)break}catch{};await new Promise(r=>setTimeout(r,100))}
 if(!port)throw Error('Owned Chrome CDP not ready')
 console.log('CDP_PORT='+port+' SERVER_PORT='+server.address().port)
 const target=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json()
 ws=new WebSocket(target.find(t=>t.type==='page').webSocketDebuggerUrl)
 await new Promise((r,j)=>{ws.addEventListener('open',r,{once:true});ws.addEventListener('error',j,{once:true})})
 let seq=0;const pending=new Map()
 ws.addEventListener('message',e=>{const m=JSON.parse(String(e.data));const p=pending.get(m.id);if(!p)return;pending.delete(m.id);clearTimeout(p.timer);m.error?p.reject(Error(m.error.message)):p.resolve(m.result)})
 const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq,timer=setTimeout(()=>{pending.delete(id);reject(Error('CDP timeout '+method))},12000);pending.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params}))})
 const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value}
 await send('Page.enable')
 for(const [width,dark,scale] of [[1440,false,1],[1440,true,1],[390,false,1],[390,true,1],[320,false,1.3],[320,true,1.3]]){
  await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false})
  await send('Page.navigate',{url:'http://127.0.0.1:'+server.address().port+'/?'+width+dark+scale})
  for(let i=0;i<100;i++){if(await evaluate('document.readyState==="complete"&&!!document.querySelector("a[href*=login]")'))break;await new Promise(r=>setTimeout(r,50))}
  await evaluate('document.documentElement.classList.toggle("dark",'+dark+');document.documentElement.style.fontSize="'+(16*scale)+'px";')
  await new Promise(r=>setTimeout(r,150))
  for(let i=0;i<2;i++){await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9})}
  const check=await evaluate(`(()=>{const e=document.querySelector('a[href*=login]'),s=getComputedStyle(e),r=e.getBoundingClientRect();const rgba=x=>{const c=document.createElement('canvas');c.width=c.height=1;const ctx=c.getContext('2d');ctx.fillStyle=x;ctx.fillRect(0,0,1,1);const a=Array.from(ctx.getImageData(0,0,1,1).data);a[3]/=255;return a};let bg=[255,255,255,1];const ancestors=[];for(let n=e;n;n=n.parentElement)ancestors.unshift(n);for(const n of ancestors){const a=rgba(getComputedStyle(n).backgroundColor);bg=bg.map((v,i)=>i===3?1:a[i]*a[3]+v*(1-a[3]))}const lum=a=>a.slice(0,3).map(x=>x/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4).reduce((sum,x,i)=>sum+x*[.2126,.7152,.0722][i],0);const l=lum(rgba(s.color)),b=lum(bg);return {text:e.textContent,href:e.getAttribute('href'),fg:s.color,bg,contrast:(Math.max(l,b)+.05)/(Math.min(l,b)+.05),width:r.width,height:r.height,focus:document.activeElement===e,outline:s.outlineStyle,outlineWidth:s.outlineWidth,outlineColor:s.outlineColor,focusContrast:(Math.max(lum(rgba(s.outlineColor)),b)+.05)/(Math.min(lum(rgba(s.outlineColor)),b)+.05),scrollWidth:document.documentElement.scrollWidth,viewport:innerWidth}})()`)
  const name='guest-'+width+(dark?'-dark':'-light')+'-'+scale
  const shot=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false})
  writeFileSync(path.join(out,name+'.png'),Buffer.from(shot.data,'base64'))
  result.checks.push({name,...check});console.log(JSON.stringify({name,...check}))
 }
 result.passed=result.checks.every(c=>c.contrast>=4.5&&c.focusContrast>=3&&c.height>=48&&c.width>=48&&c.focus&&c.outline!=='none'&&parseFloat(c.outlineWidth)>=2&&c.scrollWidth<=c.viewport&&c.href.includes('%23service-delivery'))
 writeFileSync(path.join(out,'report.json'),JSON.stringify(result,null,2))
 if(!result.passed)process.exitCode=1
}finally{ws?.close();browser?.kill();server.closeAllConnections();await new Promise(r=>server.close(r))}
