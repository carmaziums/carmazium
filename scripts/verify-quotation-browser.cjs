const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),out=path.join(root,'docs/trade-exchange-v2/evidence');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const version=await fetch('http://127.0.0.1:9223/json/version').then(r=>r.json());
 const ws=new WebSocket(version.webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});
 let next=0;const pending=new Map(),network=[],errors=[];
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id){const p=pending.get(m.id);pending.delete(m.id);m.error?p.reject(Error(m.error.message)):p.resolve(m.result);}
 else if(m.method==='Network.requestWillBeSent')network.push(m.params.request.url);
 else if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.exception?.description||m.params.exceptionDetails.text);};
 const call=(method,params={},sessionId)=>new Promise((resolve,reject)=>{const id=++next;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params,...(sessionId?{sessionId}:{})}));});
 const {targetId}=await call('Target.createTarget',{url:'about:blank'});const {sessionId}=await call('Target.attachToTarget',{targetId,flatten:true});const c=(m,p={})=>call(m,p,sessionId);
 const ev=async expression=>{const r=await c('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;};
 const until=async expression=>{for(let i=0;i<100;i++){if(await ev(expression))return;await wait(500);}throw Error('Browser condition timed out: '+expression+' '+JSON.stringify(errors));};
 await c('Page.enable');await c('Runtime.enable');await c('Network.enable');await c('Page.navigate',{url:'http://127.0.0.1:3114'});
 await until("!!document.querySelector('input[type=date]')");
 const set=async(selector,value)=>{await ev("(()=>{const e=document.querySelector("+JSON.stringify(selector)+");Object.getOwnPropertyDescriptor(e.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype,'value').set.call(e,"+JSON.stringify(value)+");e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));return e.value})()");await wait(500);};
 const click=async text=>{await ev("(()=>{const e=[...document.querySelectorAll('button')].find(e=>e.textContent==="+JSON.stringify(text)+");if(!e||e.disabled)throw Error('Missing/enabled button');e.click()})()");await wait(150);};
 await set('input[type=date]','2026-12-10');await click('Check availability');await until("!!document.querySelector('select')");
 await set('select','540');await ev("document.querySelector('input[type=checkbox]').click()");await wait(500);await click('Hold capacity temporarily');
 await until("document.body.textContent.includes('Capacity held until')");
 const measure=`(()=>{
 const ctx=document.createElement('canvas').getContext('2d'); const rgba=s=>{ctx.clearRect(0,0,1,1);ctx.fillStyle=s;ctx.fillRect(0,0,1,1);const d=ctx.getImageData(0,0,1,1).data;return [d[0],d[1],d[2],d[3]/255]};
 const mix=(top,base)=>[0,1,2].map(i=>top[i]*top[3]+base[i]*(1-top[3]));
 const luminance=c=>c.map(v=>{v/=255;return v<=.04045?v/12.92:Math.pow((v+.055)/1.055,2.4)}).reduce((s,v,i)=>s+v*[.2126,.7152,.0722][i],0);
 const results=[];
 for(const e of document.querySelectorAll('body *')){
  if(![...e.childNodes].some(n=>n.nodeType===3&&n.textContent.trim())||['SCRIPT','STYLE','OPTION'].includes(e.tagName))continue;
  const style=getComputedStyle(e),rect=e.getBoundingClientRect();if(!rect.width||!rect.height||style.visibility==='hidden')continue;
  let chain=[],node=e;while(node){chain.unshift(node);node=node.parentElement;}
  let background=[255,255,255];for(const n of chain)background=mix(rgba(getComputedStyle(n).backgroundColor),background);
  const text=mix(rgba(style.color),background),a=luminance(text),b=luminance(background),ratio=(Math.max(a,b)+.05)/(Math.min(a,b)+.05);
  results.push({text:e.textContent.trim().slice(0,90),contrast:Number(ratio.toFixed(2))});
 }
 const controls=[...document.querySelectorAll('button,input:not([type=checkbox]),textarea,select')].map(e=>({tag:e.tagName,height:e.getBoundingClientRect().height,disabled:e.disabled}));
 return {width:innerWidth,height:document.documentElement.scrollHeight,overflow:document.documentElement.scrollWidth>innerWidth,minContrast:Math.min(...results.map(r=>r.contrast)),lowContrast:results.filter(r=>r.contrast<4.5),minControlHeight:Math.min(...controls.map(r=>r.height)),controls};
})()`;
 const cases=[],screenshots=[];
 for(const dark of [false,true])for(const width of [320,390,768,1440]){
  await c('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});
  await ev("document.documentElement.classList.toggle('dark',"+dark+")");await wait(500);
  const result=await ev(measure);cases.push({mode:dark?'dark':'light',fontScale:1,...result});
  if(width===390||width===1440){const name='quotation-'+(dark?'dark':'light')+'-'+width+'.png';const shot=await c('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:{x:0,y:0,width,height:Math.min(result.height,4000),scale:1}});fs.writeFileSync(path.join(out,name),Buffer.from(shot.data,'base64'));screenshots.push(name);}
 }
 await c('Emulation.setDeviceMetricsOverride',{width:390,height:900,deviceScaleFactor:1,mobile:false});await ev("document.documentElement.style.fontSize='130%'");await wait(500);
 cases.push({mode:'dark',fontScale:1.3,...await ev(measure)});
 await ev("window.failFixture=true");await click('Release hold');await until("document.body.textContent.includes('Synthetic connection interrupted')");
 const failure=await ev("document.body.textContent.includes('Capacity held until') && !document.body.textContent.includes('Your hold has been released')");
 const failureContrast=await ev(measure);
 await ev("window.failFixture=false");await click('Release hold');await until("document.body.textContent.includes('Your hold has been released')");
 const sources={};for(const file of ['src/components/tradexchange/marketplace/QuotationAvailability.tsx','src/components/tradexchange/marketplace/AddressQuotationForm.tsx','src/components/tradexchange/marketplace/BusinessServices.tsx','scripts/quotation-browser-fixture.mjs','scripts/verify-quotation-browser.cjs','carmazium app/carmazium app/scripts/test-quotation-lifecycle.test.mjs'])sources[file]=crypto.createHash('sha256').update(fs.readFileSync(path.join(root,file),'utf8').replace(/\r\n/g,'\n')).digest('hex');
 const result={checkedAt:new Date().toISOString(),kind:'Actual Chrome rendering of real components with synthetic auth/API and network blocked by CSP',cases,failureContrast,failureRetainedHold:failure,releaseVerified:true,externalRequests:network.filter(u=>!u.startsWith('http://127.0.0.1:3114/')&&!u.startsWith('data:')),errors,screenshots:screenshots.map(name=>({name,sha256:crypto.createHash('sha256').update(fs.readFileSync(path.join(out,name))).digest('hex')})),sources};
 fs.writeFileSync(path.join(out,'quotation-browser.json'),JSON.stringify(result,null,2)+'\n');
 await call('Target.closeTarget',{targetId});ws.close();
 console.log(JSON.stringify({cases:cases.map(c=>({mode:c.mode,width:c.width,fontScale:c.fontScale,overflow:c.overflow,minContrast:c.minContrast,minControlHeight:c.minControlHeight})),failureRetainedHold:failure,externalRequests:result.externalRequests,errors}));
 if(cases.some(c=>c.overflow||c.minContrast<4.5||c.minControlHeight<48)||failureContrast.minContrast<4.5||!failure||result.externalRequests.length||errors.length)process.exitCode=1;
})().catch(e=>{console.error(e.message);process.exitCode=1;setTimeout(()=>process.exit(1),50);});
