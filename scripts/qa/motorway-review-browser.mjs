
import {writeFileSync,mkdirSync} from 'node:fs';
const target=await(await fetch('http://127.0.0.1:9223/json/new?'+encodeURIComponent('http://127.0.0.1:4320/pricing/traders'),{method:'PUT'})).json();
const ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise((ok,no)=>{ws.onopen=ok;ws.onerror=no});
let seq=0;const pending=new Map();ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id&&pending.has(m.id)){const p=pending.get(m.id);pending.delete(m.id);m.error?p.reject(Error(m.error.message)):p.resolve(m.result)}};
const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}));setTimeout(()=>{if(pending.has(id)){pending.delete(id);reject(Error('Timeout '+method))}},55000).unref()});
const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value};
const wait=async expression=>{for(let i=0;i<150;i++){try{if(await evaluate(expression))return}catch{}await new Promise(r=>setTimeout(r,300))}throw Error('Page not ready')};
await send('Page.enable');await send('Page.bringToFront');await send('Network.enable');await send('Network.setBlockedURLs',{urls:['*google-analytics.com*','*googletagmanager.com*','*facebook.net*','*doubleclick.net*','*fonts.googleapis.com*','*fonts.gstatic.com*','*tiktok.com*']});
await send('Emulation.setFocusEmulationEnabled',{enabled:true});
const dir=process.cwd()+'/docs/dealer-recruitment/evidence';mkdirSync(dir,{recursive:true});

const results=[];
for(const width of [390,1440]){
await send('Emulation.setDeviceMetricsOverride',{width,height:1100,deviceScaleFactor:1,mobile:width<768});
await send('Page.navigate',{url:'http://127.0.0.1:4320/pricing/traders'});
await wait("!!document.getElementById('motorway-comparison-title')");
await new Promise(r=>setTimeout(r,500));
const r=await evaluate("(()=>{const e=document.getElementById('motorway-comparison-title').closest('section');const r=e.getBoundingClientRect();return {overflow:document.documentElement.scrollWidth>innerWidth,text:e.innerText,clip:{x:r.x+scrollX,y:r.y+scrollY,width:r.width,height:r.height,scale:1}}})()");
if(r.overflow||!r.text.includes('Internal comparison review')||!r.text.includes('£334.80')||!r.text.includes('£814.80'))throw Error(JSON.stringify(r));
const photo=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:r.clip});writeFileSync(dir+'/motorway-review-'+width+'.png',Buffer.from(photo.data,'base64'));
results.push({width,overflow:r.overflow,internalReview:true,firstAndLastFeeChecked:true});
}
writeFileSync(dir+'/motorway-review-checks.json',JSON.stringify(results,null,2));console.log(JSON.stringify(results));ws.close();
