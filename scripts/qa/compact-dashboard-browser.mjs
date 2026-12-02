
import {writeFileSync,mkdirSync} from 'node:fs';
const t=await(await fetch('http://127.0.0.1:9223/json/new?'+encodeURIComponent('http://127.0.0.1:4300/trade-exchange-qa-local'),{method:'PUT'})).json();writeFileSync(process.env.TEMP+'/compact-dashboard-target.json',JSON.stringify(t));
const w=new WebSocket(t.webSocketDebuggerUrl);await new Promise((r,j)=>{w.onopen=r;w.onerror=j});let seq=0;const pending=new Map();w.onmessage=e=>{const m=JSON.parse(e.data);if(pending.has(m.id)){const p=pending.get(m.id);pending.delete(m.id);m.error?p.reject(Error(m.error.message)):p.resolve(m.result)}};
const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq;pending.set(id,{resolve,reject});w.send(JSON.stringify({id,method,params}));setTimeout(()=>{if(pending.has(id)){pending.delete(id);reject(Error('Timeout '+method))}},55000).unref()});
const evalJS=async expression=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value};
const wait=async ex=>{for(let i=0;i<200;i++){try{if(await evalJS(ex))return}catch{}await new Promise(r=>setTimeout(r,200))}throw Error('Timeout '+ex+' '+JSON.stringify(await evalJS('({url:location.href,text:document.body.innerText.slice(0,2500)})')))};
await send('Page.enable');await send('Page.bringToFront');await send('Network.enable');await send('Network.setBlockedURLs',{urls:['*google-analytics.com*','*googletagmanager.com*','*facebook.net*','*doubleclick.net*','*fonts.googleapis.com*','*fonts.gstatic.com*']});
const dir=process.cwd()+'/docs/trade-exchange-v2/evidence';mkdirSync(dir,{recursive:true});
const button=label=>"[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==="+JSON.stringify(label)+")";
await send('Page.navigate',{url:'http://127.0.0.1:4300/trade-exchange-qa-local'});await wait(button('dashboard'));await new Promise(r=>setTimeout(r,2500));await evalJS(button('dashboard')+'.click()');await wait("!!document.querySelector('[data-card-id]')");
await evalJS(button('Reject All')+'?.click()');
await evalJS(button('Customise dashboard')+'.click()');await evalJS(button('Reset to default')+'.click()');await evalJS(button('Save layout')+'.click()');await wait("!document.querySelector('[aria-label=\"Dashboard editor\"]')");
const results=[];
for(const width of [320,360,390,430,768,1024,1440]){
 await send('Emulation.setDeviceMetricsOverride',{width,height:width<768?900:1100,deviceScaleFactor:1,mobile:width<768});await new Promise(r=>setTimeout(r,200));
 const r=await evalJS("(()=>{const cards=[...document.querySelectorAll('[data-card-id]')];const rects=cards.map(c=>c.getBoundingClientRect());const top=rects[0].top;return {width:innerWidth,columns:rects.filter(r=>Math.abs(r.top-top)<2).length,overflow:document.documentElement.scrollWidth>innerWidth,maxCardHeight:Math.max(...rects.map(r=>r.height)),minCardWidth:Math.min(...rects.map(r=>r.width)),assistantDocked:!!document.querySelector('[data-dashboard-assistant-slot] button'),alerts:!!document.querySelector('[aria-label=\"Important business alerts\"]')}})()");
 if(r.overflow||!r.assistantDocked||!r.alerts||r.columns!==(width>=1440?5:width>=1024?4:width>=768?3:2))throw Error(JSON.stringify(r));results.push(r);
 if([320,360,390,430,768,1024,1440].includes(width)){
  const clip=await evalJS("(()=>{window.scrollTo(0,0);const r=document.querySelector('[data-business-dashboard]').getBoundingClientRect();return {x:r.x+scrollX,y:r.y+scrollY,width:r.width,height:r.height,scale:1}})()");
  const photo=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip});writeFileSync(dir+'/compact-dashboard-'+width+'.png',Buffer.from(photo.data,'base64'));
 }
}
await send('Emulation.setDeviceMetricsOverride',{width:320,height:900,deviceScaleFactor:1,mobile:true});
await evalJS(button('Customise dashboard')+'.click()');await wait("!!document.querySelector('[aria-label=\"Dashboard editor\"]')");
await evalJS("[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Save layout').scrollIntoView({block:'center',behavior:'instant'})");await new Promise(r=>setTimeout(r,350));
const editor=await evalJS("(()=>{const save=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Save layout');const r=save.getBoundingClientRect();return {overflow:document.documentElement.scrollWidth>innerWidth,saveVisible:r.top>=80&&r.bottom<=innerHeight,focused:document.activeElement===save,assistantDocked:!!document.querySelector('[data-dashboard-assistant-slot] button')}})()");
if(editor.overflow||!editor.saveVisible||!editor.assistantDocked)throw Error(JSON.stringify(editor));
await evalJS("document.querySelector('[aria-label=\"Move My vehicles later\"]').click()");
await evalJS("(()=>{const card=document.querySelector('[data-card-id=\"dealer-stock\"]');const s=card.querySelectorAll('select');s[0].value='rose';s[0].dispatchEvent(new Event('change',{bubbles:true}));s[1].value='wide';s[1].dispatchEvent(new Event('change',{bubbles:true}))})()");
await evalJS(button('Save layout')+'.click()');await wait("!document.querySelector('[aria-label=\"Dashboard editor\"]')");
await evalJS(button('Refresh')+'.click()');await new Promise(r=>setTimeout(r,500));
const saved=await evalJS("({moved:document.querySelector('[data-card-id]').dataset.cardId==='dealer-auctions',rose:document.querySelector('[data-card-id=\"dealer-stock\"] a').className.includes('from-rose'),overflow:document.documentElement.scrollWidth>innerWidth,alerts:!!document.querySelector('[aria-label=\"Important business alerts\"]')})");
if(!saved.moved||!saved.rose||saved.overflow||!saved.alerts)throw Error(JSON.stringify(saved));
await evalJS(button('Customise dashboard')+'.click()');await evalJS(button('Reset to default')+'.click()');await evalJS(button('Save layout')+'.click()');await wait("!document.querySelector('[aria-label=\"Dashboard editor\"]')");
await evalJS(button('Customise dashboard')+'.click()');
await evalJS(button('Remove card')+'.click()');
await wait("!![...document.querySelectorAll('[aria-label=\"Card library\"] button')].find(b=>b.textContent.includes('My vehicles'))");
await evalJS("[...document.querySelectorAll('[aria-label=\"Card library\"] button')].find(b=>b.textContent.includes('My vehicles')).click()");
await wait("!!document.querySelector('[data-card-id=\"dealer-stock\"]')");
while(await evalJS("!![...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Hide card')")){
 await evalJS(button('Hide card')+'.click()');await new Promise(r=>setTimeout(r,50));
}
await evalJS(button('Save layout')+'.click()');await wait("!document.querySelector('[aria-label=\"Dashboard editor\"]')");
const hiddenAlerts=await evalJS("({noCards:document.querySelectorAll('[data-card-id]').length===0,alerts:!!document.querySelector('[aria-label=\"Important business alerts\"]')})");
if(!hiddenAlerts.noCards||!hiddenAlerts.alerts)throw Error(JSON.stringify(hiddenAlerts));
await evalJS(button('Customise dashboard')+'.click()');await evalJS(button('Reset to default')+'.click()');await evalJS(button('Save layout')+'.click()');await wait("!document.querySelector('[aria-label=\"Dashboard editor\"]')");
await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1100,deviceScaleFactor:1,mobile:false});await evalJS("document.querySelector('[data-business-dashboard]').scrollIntoView({block:'start'})");
writeFileSync(dir+'/compact-dashboard-checks.json',JSON.stringify({viewports:results,editor,saved,hiddenAlerts,scope:'Actual reusable components with isolated synthetic API; not authenticated production or native-device verification'},null,2));console.log(JSON.stringify({results,editor,saved}));w.close();
