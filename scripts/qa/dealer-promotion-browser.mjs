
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
for(const width of [320,360,390,430,768,1024,1440]){
 await send('Emulation.setDeviceMetricsOverride',{width,height:width<768?844:1100,deviceScaleFactor:1,mobile:width<768});
 await send('Page.navigate',{url:'http://127.0.0.1:4320/pricing/traders'});
 await wait("!!document.getElementById('dealer-current-fee')");
 await new Promise(r=>setTimeout(r,1600));
 await evaluate("[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Reject All')?.click();localStorage.setItem('mazium_greeting_dismissed','true')");
 await send('Page.reload');await new Promise(r=>setTimeout(r,1500));await wait("!!document.getElementById('dealer-current-fee')");await new Promise(r=>setTimeout(r,1000));
 await wait("!!document.querySelector('h1') && !!document.getElementById('dealer-current-fee') && [...document.querySelectorAll('a')].some(a=>a.textContent.includes('Join as a Dealer'))");
 const data=await evaluate("({title:document.querySelector('h1')?.textContent,overflow:document.documentElement.scrollWidth>innerWidth,cta:[...document.querySelectorAll('a')].filter(a=>a.textContent.includes('Join as a Dealer')).map(a=>a.getAttribute('href')),auction:[...document.querySelectorAll('a')].some(a=>a.getAttribute('href')==='/auctions/browse')})");
 if(data.overflow||!data.title?.includes('125')||!data.auction||!data.cta.includes('/auth/signup?role=dealer'))throw Error(JSON.stringify(data));

 await evaluate('window.scrollTo(0,0)');await new Promise(r=>setTimeout(r,300));
 const hero=await send('Page.captureScreenshot',{format:'png'});writeFileSync(dir+'/pricing-'+width+'.png',Buffer.from(hero.data,'base64'));
 const setInputs=async(fee,count)=>{await evaluate(`(()=>{const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;for(const [id,value] of [['dealer-current-fee',${JSON.stringify(fee)}],['dealer-purchase-count',${JSON.stringify(count)}]]){const e=document.getElementById(id);set.call(e,value);e.dispatchEvent(new Event('input',{bubbles:true}))}})()`);await new Promise(r=>setTimeout(r,150))};
 if(!await evaluate("document.getElementById('compare-fees').innerText.includes('Illustrative example:')"))throw Error('Missing illustrative label');
 const expected=await evaluate("document.querySelector('#compare-fees [role=status]').innerText");
 if(!expected.includes('£6,500')||!expected.includes('£78,000'))throw Error('Example failed '+expected);
 await evaluate("document.getElementById('compare-fees').scrollIntoView({block:'start'})");
 const rect=await evaluate("(()=>{const r=document.getElementById('compare-fees').getBoundingClientRect();return{x:r.x+scrollX,y:r.y+scrollY,width:r.width,height:r.height,scale:1}})()");
 const calc=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:rect});writeFileSync(dir+'/calculator-'+width+'.png',Buffer.from(calc.data,'base64'));
 await setInputs('100','20');const lower=await evaluate("document.querySelector('#compare-fees [role=status]').innerText");if(!lower.includes('additional cost')||!lower.includes('£500')||!lower.includes('£6,000'))throw Error('Negative failed');
 await setInputs('125','20');if(!await evaluate("document.querySelector('#compare-fees [role=status]').innerText.includes('No fee difference')"))throw Error('Equal failed');
 await setInputs('1.001','20');if(!await evaluate("document.getElementById('dealer-current-fee').getAttribute('aria-invalid')==='true' && !document.querySelector('#compare-fees [role=status]').innerText.includes('Annual')"))throw Error('Invalid failed');
 await setInputs('0','0');if(!await evaluate("document.querySelector('#compare-fees [role=status]').innerText.includes('No fee difference')"))throw Error('Zero failed');
 await setInputs('100000','10000');if(await evaluate('document.documentElement.scrollWidth>innerWidth'))throw Error('Max overflows');
 await setInputs('450','20');
 if(!await evaluate("document.getElementById('compare-fees').innerText.includes('Your fee-only estimate.')"))throw Error('Edited label missing');
 results.push({width,...data,positive:true,negative:true,equal:true,invalid:true,zero:true,maximumNoOverflow:true,illustrativeLabel:true,editableImmediately:true});
}
await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1100,deviceScaleFactor:1,mobile:false});
await send('Page.navigate',{url:'http://127.0.0.1:4320/become-a-partner'});
await wait("!!document.querySelector('section[aria-label=\"Flat auction buyer fee\"]')");
results.push(await evaluate("({partnerPromotion:document.body.innerText.includes('£125. Flat.'),partnerCompare:[...document.querySelectorAll('a')].some(a=>a.getAttribute('href')==='/pricing/traders#compare-fees'),overflow:document.documentElement.scrollWidth>innerWidth})"));
writeFileSync(dir+'/browser-checks.json',JSON.stringify(results,null,2));console.log(JSON.stringify(results));
await send('Page.navigate',{url:'http://127.0.0.1:4320/pricing/traders'});
ws.close();
