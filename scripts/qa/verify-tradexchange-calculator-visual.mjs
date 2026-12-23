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
const keyboard=process.argv.includes('--keyboard'), priceAccessibility=process.argv.includes('--price-accessibility')
if(keyboard&&priceAccessibility)throw Error('Select one evidence mode')
const out=path.join(root,keyboard?'docs/trade-exchange-v2/evidence/ui-keyboard-20261223':priceAccessibility?'docs/trade-exchange-v2/evidence/ui-price-accessibility-20261223':'docs/trade-exchange-v2/evidence/ui-calculator-20261223')
if(existsSync(out))throw Error('Evidence directory exists; preserve previous result.')
const load=(file,mocks)=>{const exports={};const code=ts.transpileModule(readFileSync(path.join(root,file),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.React,esModuleInterop:true,target:ts.ScriptTarget.ES2022}}).outputText;new Function('exports','require','React',code)(exports,name=>{if(Object.hasOwn(mocks,name))return mocks[name];throw Error('Unexpected dependency '+name)},React);return exports}
const {buttonVariants}=load('src/components/ui/buttonVariants.ts',{'class-variance-authority':req('class-variance-authority')})
const Button=({variant,size,shape,className,children,...props})=>React.createElement('button',{...props,className:buttonVariants({variant,size,shape,className})},children)
const money=p=>new Intl.NumberFormat('en-GB',{style:'currency',currency:'GBP'}).format(p/100)
const date='2099-01-02', deadline='2099-01-01T12:00:00Z'
const price={grossPence:10300,servicePence:10000,basePence:0,minimumAdjustmentPence:0,discountPence:0,subtotalPence:10000,taxPence:0,tax:{mode:'NONE'},customerChargePolicy:'CUSTOMER_SERVICE_3_V1',supplierPricePence:10000,customerServiceChargePence:300}
const calls=[]
const transport=async(url,options)=>{
 calls.push({url,method:options?.method||'GET'})
 if(url.endsWith('/availability?date='+date)&&!options?.method)return {data:{date,timeZone:'Europe/London',windows:[{startMinute:540,endMinute:720,remaining:1}]}}
 if(url.endsWith('/holds')&&options?.method==='POST'){
  const body=JSON.parse(options.body);assert.equal(body.date,date);assert.equal(body.acceptedGrossPence,price.grossPence)
  return {data:{id:'synthetic-hold',quotationId:'synthetic-quote',...body,expiresAt:deadline,status:'HELD',bookingAvailable:true,message:'Synthetic temporary hold only.'}}
 }
 throw Error('Unexpected offline fixture request '+url)
}
const shared={money,quotationErrorMessage:e=>e.message,discoveryKeys:[],serviceCategories:['delivery','collection','recovery','inspection'],serviceLabels:{delivery:'Delivery',collection:'Collection',recovery:'Recovery',inspection:'Inspection'},vehicleTypes:['CAR','VAN'],vehicleConditions:['RUNNING','NON_RUNNING','DAMAGED'],comparisonJourney:()=>'',compareProviders:async()=>({items:[{provider:{id:'synthetic-provider'},package:null,price}],total:1,page:1,pageSize:20,expiresAt:deadline,details:{category:'delivery',collectionPostcode:'B19 1ES',destinationPostcode:'SW1A 1AA',vehicleType:'CAR'},message:'Synthetic price fixture only.',routeMiles:50,attribution:'Synthetic routing fixture'})}
const modules={react:React,'@/components/ui/Button':{Button},'@/lib/tradeMarketplace':shared,'@/lib/apiClient':{apiClient:transport},'next/navigation':{useRouter:()=>({push(){throw Error('No navigation in fixture')}})},'@/context/AuthContext':{useAuth:()=>({user:{id:'synthetic-customer'}})},'@/lib/marketplaceVehicle':{marketplaceVehicleJourney:()=>''},'./ProviderCard':{ProviderCard:()=>React.createElement('p',null,'Synthetic provider placeholder - card verified separately')}}
modules['./QuotationPriceBreakdown']=load('src/components/tradexchange/marketplace/QuotationPriceBreakdown.tsx',modules)
modules['./RoutingAttribution']=load('src/components/tradexchange/marketplace/RoutingAttribution.tsx',modules)
const {MarketplaceComparison}=load('src/components/tradexchange/marketplace/MarketplaceComparison.tsx',modules)
const {QuotationAvailability}=load('src/components/tradexchange/marketplace/QuotationAvailability.tsx',modules)
const toDOM=(node,i=0)=>{
 if(node==null||typeof node==='string')return node
 if(Array.isArray(node))return node.map(toDOM)
 const props=Object.fromEntries(Object.entries(node.props||{}).filter(([k,v])=>typeof v!=='function'&&k!=='ref'))
 if(['input','select','textarea'].includes(node.type)){if('value'in props){props.defaultValue=props.value;delete props.value}if('checked'in props){props.defaultChecked=props.checked;delete props.checked}}
 return domReact.createElement(node.type,{...props,key:i},...(node.children||[]).map(toDOM))
}
const markup=tree=>renderToStaticMarkup(toDOM(tree.toJSON()))
const cards=[]
let tree
await act(async()=>{tree=create(React.createElement(MarketplaceComparison,{query:new URLSearchParams({category:'delivery',collectionPostcode:'B19 1ES',destinationPostcode:'SW1A 1AA',vehicleType:'CAR'}),geographyEnabled:true,saved:{actorId:'synthetic-customer'}}))})
await act(async()=>tree.root.findByType('form').props.onSubmit({preventDefault(){}}))
const comparison=markup(tree);assert.match(comparison,/Estimated total/);assert.match(comparison,/Availability is provisional/);assert.match(comparison,/Customer service charge \(3%\)/);assert.match(comparison,/3\.00/);cards.push(comparison);await act(async()=>tree.unmount())
await act(async()=>{tree=create(React.createElement(QuotationAvailability,{quote:{id:'synthetic-quote',expiresAt:deadline,precision:'ADDRESS_ESTIMATE',reservationAvailable:true,price},initialDate:date,selectedVehicle:{vehicleRegistration:'TEST123'}}))})
await act(async()=>tree.root.findByType('form').props.onSubmit({preventDefault(){}}))
await act(async()=>tree.root.findByType('select').props.onChange({target:{value:'540'}}))
await act(async()=>tree.root.findAllByType('input').find(n=>n.props.type==='checkbox').props.onChange({target:{checked:true}}))
const selection=markup(tree);assert.match(selection,/Hold capacity temporarily/);cards.push(selection)
await act(async()=>tree.root.findAllByType('button').find(n=>n.props.children==='Hold capacity temporarily').props.onClick())
const held=markup(tree);assert.match(held,/Held service window/);assert.match(held,/Create direct booking/);cards.push(held)
await act(async()=>tree.unmount());assert.equal(calls.length,2)
mkdirSync(out,{recursive:true})
const css=await req('postcss')([req('@tailwindcss/postcss')({base:root})]).process(readFileSync(path.join(root,'src/app/globals.css'),'utf8'),{from:path.join(root,'src/app/globals.css')})
const html='<!doctype html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body class="bg-[var(--bg-body)] text-[var(--text-primary)]"><main class="mx-auto max-w-7xl p-4 sm:p-8"><p class="text-sm font-bold text-[var(--text-secondary)]">OFFLINE UI TEST - SYNTHETIC PRICES AND CAPACITY</p><h1 class="mt-2 mb-6 text-3xl font-bold">Journey calculator and service scheduling</h1><div class="grid gap-6 lg:grid-cols-2">'+'<div class="lg:col-span-2">'+cards[0]+'</div>'+cards.slice(1).join('')+'</div></main></body></html>'
const server=http.createServer((request,response)=>{if(request.url==='/style.css'){response.setHeader('Content-Type','text/css');return response.end(css.css+'\nbody{font-family:Arial,sans-serif}')}response.setHeader('Content-Type','text/html;charset=UTF-8');response.end(html)})
const profile=mkdtempSync(path.join(tmpdir(),'tx-ui-calc-chrome-'))
let browser,ws
const result={mode:'Offline actual React comparison and capacity components, actual site CSS/button variants, synthetic local fixture and provider placeholder; static markup in browser, no real session, API or native acceptance',checks:[]}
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
   const checks=await evaluate('(()=>{const r=e=>e.getBoundingClientRect();const elements=[...document.querySelectorAll("section,h2,h3,h4,p,span,strong,button,input,select,textarea,label,article")];return {width:innerWidth,scrollWidth:document.documentElement.scrollWidth,overflow:elements.filter(x=>r(x).width>0&&(r(x).right>innerWidth+1||r(x).left< -1)).map(x=>x.textContent.slice(0,60)),cards:document.querySelectorAll("section").length,buttons:[...document.querySelectorAll("button")].map(x=>({text:x.textContent,height:r(x).height})),estimate:document.body.textContent.includes("Estimated total"),held:document.body.textContent.includes("Held service window"),disclosure:document.body.textContent.includes("Holding capacity does not take payment"),charge:document.body.textContent.includes("Customer service charge (3%)"),controls:[...document.querySelectorAll("input:not([type=checkbox]),select,textarea")].map(x=>({height:r(x).height,width:r(x).width}))}})()')

   if(keyboard){
     const expected=await evaluate('(()=>[...document.querySelectorAll("input,select,textarea,button,a[href]")].filter(e=>!e.disabled&&e.tabIndex>=0&&e.getClientRects().length).map((e,i)=>{e.dataset.keyboardIndex=String(i);return {i,tag:e.tagName,type:e.type||"",label:e.labels?.[0]?.textContent.trim().slice(0,120)||e.textContent.trim().slice(0,120)}}))()')
     const reached=[]
     await evaluate('document.activeElement.blur();window.scrollTo(0,0)')
     for(let step=0;step<expected.length+16;step++){
       await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9})
       await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9})
       const focus=await evaluate('(()=>{const e=document.activeElement,s=getComputedStyle(e),r=e.getBoundingClientRect();return {i:e.dataset.keyboardIndex===undefined?null:Number(e.dataset.keyboardIndex),tag:e.tagName,visible:e.matches(":focus-visible"),indicator:(s.outlineStyle!=="none"&&parseFloat(s.outlineWidth)>0)||s.boxShadow!=="none",inViewport:r.bottom>0&&r.top<innerHeight&&r.right>0&&r.left<innerWidth}})()')
       if(focus.i===null){if(reached.length)break;continue}
       if(reached.at(-1)?.i!==focus.i)reached.push(focus)
       if(reached.length===expected.length)break
     }
     await send('Accessibility.enable')
     const ax=await send('Accessibility.getFullAXTree')
     const status=ax.nodes.filter(n=>!n.ignored&&n.role?.value==='status')
     const namedControls=ax.nodes.filter(n=>!n.ignored&&['button','checkbox','combobox','textbox'].includes(n.role?.value)&&!n.properties?.some(p=>p.name==='disabled'&&p.value?.value===true)).map(n=>({role:n.role.value,name:n.name?.value||''}))
     checks.keyboard={expected,reached,statusCount:status.length,namedControls,passed:expected.length>0&&reached.length===expected.length&&reached.every((f,i)=>f.i===i&&f.visible&&f.indicator&&f.inViewport)&&status.length>=2&&namedControls.length>0&&namedControls.every(n=>n.name.trim().length>0)}
   }

   if(priceAccessibility){
     const lists=await evaluate("(()=>{\nconst canvas=document.createElement('canvas');canvas.width=canvas.height=1;const ctx=canvas.getContext('2d',{willReadFrequently:true});\nconst rgba=c=>{ctx.clearRect(0,0,1,1);ctx.fillStyle=c;ctx.fillRect(0,0,1,1);return [...ctx.getImageData(0,0,1,1).data].map(v=>v/255)};\nconst blend=(a,b)=>a.slice(0,3).map((v,i)=>v*a[3]+b[i]*(1-a[3])).concat(1);\nconst luminance=c=>c.slice(0,3).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4).reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);\nconst contrast=e=>{const chain=[];for(let n=e;n;n=n.parentElement)chain.unshift(n);let bg=[1,1,1,1];const unsupported=[];for(const n of chain){const st=getComputedStyle(n);if(st.backgroundImage!=='none'||Number(st.opacity)!==1)unsupported.push(n.tagName);bg=blend(rgba(st.backgroundColor),bg)}const fg=blend(rgba(getComputedStyle(e).color),bg),a=luminance(fg),b=luminance(bg);return {text:e.textContent.trim(),ratio:(Math.max(a,b)+.05)/(Math.min(a,b)+.05),unsupported}};\nconst lists=[...document.querySelectorAll('dl')].filter(dl=>dl.textContent.includes('Customer service charge (3%)'));\nreturn lists.map(dl=>{const rows=[...dl.querySelectorAll('dt')].map(dt=>({label:dt.textContent.trim(),amount:dt.nextElementSibling?.textContent.trim(),paired:dt.nextElementSibling?.tagName==='DD'}));const disclosure=[...dl.parentElement.querySelectorAll('p')].find(p=>p.textContent.includes('A full refund includes the whole charge.'));return {rows,disclosure:disclosure?.textContent.trim(),contrast:[...dl.querySelectorAll('dt,dd'),...(disclosure?[disclosure]:[])].map(contrast)}})\n})()");
     await send('Accessibility.enable');const ax=await send('Accessibility.getFullAXTree');const names=ax.nodes.filter(n=>!n.ignored&&n.role?.value==='StaticText').map(n=>n.name?.value||'');
     const visibleInAX=names.some(n=>n.includes('Customer service charge (3%)'))&&names.some(n=>n.includes('A full refund includes the whole charge.'))&&names.some(n=>n.includes('3.00'));
     const passed=lists.length>0&&visibleInAX&&lists.every(l=>l.disclosure&&l.rows.every(r=>r.paired&&r.label&&r.amount)&&l.rows.some(r=>r.label==='Customer service charge (3%)'&&r.amount.includes('3.00'))&&l.rows.some(r=>r.label==='Service price including any VAT'&&r.amount.includes('100.00'))&&l.contrast.every(c=>c.unsupported.length===0&&c.ratio>=4.5));
     checks.priceAccessibility={lists,visibleInAX,passed};
   }
   const name='calculator-'+width+(dark?'-dark':'-light')+'-'+Math.round(scale*100)
   if(!keyboard&&!priceAccessibility){
   const layout=await send('Page.getLayoutMetrics')
   const shot=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:{x:0,y:0,width:width,height:Math.ceil(layout.cssContentSize.height),scale:1}})
   writeFileSync(path.join(out,name+'.png'),Buffer.from(shot.data,'base64'))
   }
   result.checks.push({name,...checks});console.log(JSON.stringify(keyboard?{name,keyboard:checks.keyboard}: {name,...checks}))
 }
 result.passed=result.checks.every(x=>x.scrollWidth<=x.width+1&&x.overflow.length===0&&x.cards===3&&x.buttons.length===5&&x.buttons.every(b=>b.height>=47)&&x.estimate&&x.held&&x.disclosure&&x.charge&&x.controls.every(c=>c.height>=47&&c.width>0)&&(!keyboard||x.keyboard?.passed)&&(!priceAccessibility||x.priceAccessibility?.passed))
 writeFileSync(path.join(out,'report.json'),JSON.stringify(result,null,2))
 assert.equal(result.passed,true)
}finally{ws?.close();browser?.kill();server.closeAllConnections();await new Promise(r=>server.close(r))}
