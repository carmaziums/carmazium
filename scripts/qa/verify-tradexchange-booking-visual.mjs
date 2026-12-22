import {readFileSync,writeFileSync,mkdirSync,existsSync,mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {createRequire} from 'node:module'
import {spawn} from 'node:child_process'
import http from 'node:http'
import assert from 'node:assert/strict'
const root=process.cwd(),req=createRequire(path.join(root,'package.json'))
const nativeReq=createRequire(path.join(root,'carmazium app/carmazium app/package.json'))
const React=nativeReq('react'),{act,create}=nativeReq('react-test-renderer')
const domReact=req('react'),{renderToStaticMarkup}=req('react-dom/server'),ts=req('typescript')
globalThis.IS_REACT_ACT_ENVIRONMENT=true
const chrome=process.env.TRADEXCHANGE_UI_CHROME
if(!chrome||!existsSync(chrome))throw Error('Set TRADEXCHANGE_UI_CHROME')
const out=path.join(root,'docs/trade-exchange-v2/evidence/ui-booking-20261222')
if(existsSync(out))throw Error('Evidence directory exists; preserve previous result.')
const load=(file,mocks)=>{const exports={};const code=ts.transpileModule(readFileSync(path.join(root,file),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.React,esModuleInterop:true,target:ts.ScriptTarget.ES2022}}).outputText;new Function('exports','require','React',code)(exports,name=>{if(Object.hasOwn(mocks,name))return mocks[name];throw Error('Unexpected dependency '+name)},React);return exports}
const {buttonVariants}=load('src/components/ui/buttonVariants.ts',{'class-variance-authority':req('class-variance-authority')})
const Button=({variant,size,shape,className,children,...props})=>React.createElement('button',{...props,className:buttonVariants({variant,size,shape,className})},children)
const money=p=>new Intl.NumberFormat('en-GB',{style:'currency',currency:'GBP'}).format(p/100)
let booking
const {DirectBookingPanel}=load('src/components/tradexchange/marketplace/DirectBookingPanel.tsx',{react:React,'@/components/ui/Button':{Button},'@/lib/apiClient':{apiClient:async(url,options)=>{assert.ok(!options?.method,'Visual fixtures must not mutate');return {data:booking}}},'@/lib/tradeMarketplace':{money},'@/lib/servicesApi':{classifyServiceCheckoutTarget:()=>{throw Error('No checkout in visual fixture')}}})
const base={jobId:'synthetic',status:'AWAITING_PROVIDER',viewer:'customer',grossPence:10300,supplierPricePence:10000,customerServiceChargePence:300,providerPence:9100,platformFeePence:900,canConfirm:false,canCancel:true,paymentAvailable:false,testMode:true,message:'Synthetic booking fixture only.',deadline:'2099-01-01T12:00:00Z'}
const fixtures=[base,{...base,status:'AWAITING_PROVIDER',viewer:'provider',canConfirm:true},{...base,status:'EXPIRED',canCancel:false}]
const toDOM=(node,i=0)=>node==null?null:typeof node==='string'?node:Array.isArray(node)?node.map(toDOM):domReact.createElement(node.type,{...Object.fromEntries(Object.entries(node.props||{}).filter(([k,v])=>typeof v!=='function')),key:i},...(node.children||[]).map(toDOM))
const cards=[]
for(const record of fixtures){booking=record;let tree;await act(async()=>{tree=create(React.createElement(DirectBookingPanel,{jobId:'synthetic',onChange(){}}))});const markup=renderToStaticMarkup(toDOM(tree.toJSON()));assert.match(markup,/103\.00/);cards.push(markup);await act(async()=>tree.unmount())}
mkdirSync(out,{recursive:true})
const css=await req('postcss')([req('@tailwindcss/postcss')({base:root})]).process(readFileSync(path.join(root,'src/app/globals.css'),'utf8'),{from:path.join(root,'src/app/globals.css')})
const html='<!doctype html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body class="bg-[var(--bg-body)] text-[var(--text-primary)]"><main class="mx-auto max-w-7xl p-4 sm:p-8"><p class="text-sm font-bold text-[var(--text-secondary)]">OFFLINE UI TEST - SYNTHETIC BOOKINGS</p><h1 class="mt-2 mb-6 text-3xl font-bold">Direct booking status</h1><div class="grid gap-4 lg:grid-cols-3">'+cards.join('')+'</div></main></body></html>'
const server=http.createServer((request,response)=>{if(request.url==='/style.css'){response.setHeader('Content-Type','text/css');return response.end(css.css+'\nbody{font-family:Arial,sans-serif}')}response.setHeader('Content-Type','text/html;charset=UTF-8');response.end(html)})
const profile=mkdtempSync(path.join(tmpdir(),'tx-ui-only-chrome-'))
let browser,ws
const result={mode:'Offline React direct booking component, actual site CSS/button variants and synthetic GET fixture; static markup in browser, no real session or native acceptance',checks:[]}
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
 for(let i=0;i<60;i++){if(await evaluate('document.readyState==="complete"&&document.querySelectorAll("section").length===3'))break;await new Promise(r=>setTimeout(r,100))}
 for(const [width,dark,scale] of [[1440,false,1],[1440,true,1],[390,false,1],[390,true,1],[320,false,1.3],[320,true,1.3]]){
   await send('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:false})
   await evaluate('document.documentElement.classList.toggle("dark",'+dark+');document.documentElement.style.fontSize="'+(16*scale)+'px";window.scrollTo(0,0);')
   await evaluate('Promise.all([...document.images].map(x=>x.decode().catch(()=>{})))')
   await new Promise(r=>setTimeout(r,200))
   const checks=await evaluate('(()=>{const r=e=>e.getBoundingClientRect();const elements=[...document.querySelectorAll("section,h2,p,span,strong,button")];return {width:innerWidth,scrollWidth:document.documentElement.scrollWidth,overflow:elements.filter(x=>r(x).width>0&&(r(x).right>innerWidth+1||r(x).left< -1)).map(x=>x.textContent.slice(0,60)),cards:document.querySelectorAll("section").length,buttons:[...document.querySelectorAll("button")].map(x=>({text:x.textContent,height:r(x).height})),historical:document.body.textContent.includes("Historical booking total"),charge:document.body.textContent.includes("3% customer service charge")}})()')
   const name='booking-'+width+(dark?'-dark':'-light')+'-'+Math.round(scale*100)
   const layout=await send('Page.getLayoutMetrics')
   const shot=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:{x:0,y:0,width:width,height:Math.ceil(layout.cssContentSize.height),scale:1}})
   writeFileSync(path.join(out,name+'.png'),Buffer.from(shot.data,'base64'))
   result.checks.push({name,...checks});console.log(JSON.stringify({name,...checks}))
 }
 result.passed=result.checks.every(x=>x.scrollWidth<=x.width+1&&x.overflow.length===0&&x.cards===3&&x.buttons.length===6&&x.buttons.every(b=>b.height>=47)&&x.historical&&x.charge)
 writeFileSync(path.join(out,'report.json'),JSON.stringify(result,null,2))
 assert.equal(result.passed,true)
}finally{ws?.close();browser?.kill();server.closeAllConnections();await new Promise(r=>server.close(r))}
