const fs=require('fs'),path=require('path'),assert=require('assert/strict');
const purchaseMode=process.argv.includes('--purchase');
const root=path.resolve(__dirname,'..'),out=path.join(root,'docs/trade-exchange-v2/evidence/'+(purchaseMode?'purchase-service-handoff-20261204':'web-vehicle-handoff-20261204'));
fs.mkdirSync(out,{recursive:true});const wait=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const target=await fetch('http://127.0.0.1:9223/json/new?about:blank',{method:'PUT'}).then(r=>r.json());
 fs.writeFileSync(path.join(out,'owned-tab.json'),JSON.stringify({id:target.id}));
 const ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});
 let next=0;const pending=new Map(),errors=[],network=[],journeys=[],layouts=[];
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id){const p=pending.get(m.id);pending.delete(m.id);m.error?p.reject(Error(m.error.message)):p.resolve(m.result)}else if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.exception?.description||m.params.exceptionDetails.text);else if(m.method==='Network.requestWillBeSent')network.push(m.params.request.url)};
 const c=(method,params={})=>new Promise((resolve,reject)=>{const id=++next;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}))});
 const ev=async expression=>{const r=await c('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;};
 const until=async expression=>{for(let i=0;i<100;i++){if(await ev(expression))return;await wait(250)}throw Error('Timeout '+expression+' '+JSON.stringify(errors))};
 const fill=async(label,value,scope='body')=>{await ev('(()=>{const scope=document.querySelector('+JSON.stringify(scope)+');const l=[...scope.querySelectorAll("label")].find(n=>n.textContent.trim().startsWith('+JSON.stringify(label)+'));if(!l)throw Error("Missing label");const e=l.querySelector("input,select,textarea");Object.getOwnPropertyDescriptor(e.tagName==="SELECT"?HTMLSelectElement.prototype:e.tagName==="TEXTAREA"?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,"value").set.call(e,'+JSON.stringify(value)+');e.dispatchEvent(new Event("input",{bubbles:true}));e.dispatchEvent(new Event("change",{bubbles:true}));})()');await wait(80)};
 const click=async(label,scope='body')=>{await ev('(()=>{const e=[...document.querySelector('+JSON.stringify(scope)+').querySelectorAll("button")].find(n=>n.textContent.trim()==='+JSON.stringify(label)+');if(!e||e.disabled)throw Error("Missing enabled button: "+'+JSON.stringify(label)+');e.click()})()');await wait(80)};
 const shot=async name=>{const width=await ev('innerWidth'),height=await ev('document.documentElement.scrollHeight');const image=await c('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:{x:0,y:0,width,height,scale:1}});fs.writeFileSync(path.join(out,name),Buffer.from(image.data,'base64'))};
 try{
  await c('Page.enable');await c('Runtime.enable');await c('Network.enable');
  const cases=purchaseMode?[{category:'delivery',sourceAuctionId:'22222222-2222-4222-8222-222222222222'},{category:'delivery',sourceOfferId:'33333333-3333-4333-8333-333333333333'},{category:'inspection',sourceAuctionId:'22222222-2222-4222-8222-222222222222'}]:['delivery','collection','recovery','inspection'].map(category=>({category}));
  for(const {category,...source} of cases){
   await c('Emulation.setDeviceMetricsOverride',{width:390,height:900,deviceScaleFactor:1,mobile:false});
   const query=new URLSearchParams({...source,kind:category,listingId:'11111111-1111-4111-8111-111111111111',registration:'AB12 CDE',vehicleTitle:'Example selected car'});
   await c('Page.navigate',{url:'http://127.0.0.1:3115'+(purchaseMode?'/services/purchase-entry':'/services/'+(category==='inspection'?'inspection':'delivery')+'/new')+'?'+query});
   if(purchaseMode){await until('document.body.textContent.includes("Find '+(category==='inspection'?'inspection':'transport')+' providers")');await shot(category+'-'+Object.keys(source)[0]+'-entry.png');await click(category==='inspection'?'Find inspection providers':'Find transport providers');}
   await until('document.body.textContent.includes("Selected vehicle: Example selected car")');
   const compare='section[aria-labelledby="compare-service-prices"]';
   await fill(category==='inspection'?'Vehicle location postcode':'Collection postcode','B19 1ES',compare);
   if(category!=='inspection')await fill('Destination postcode','B1 1AA',compare);
   await fill('Vehicle type','CAR',compare);await click('Compare published prices',compare);
   await until('!!document.querySelector('+JSON.stringify(compare+' a')+')');
   const href=await ev('document.querySelector('+JSON.stringify(compare+' a')+').getAttribute("href")');
   assert.equal(new URL(href,'http://127.0.0.1:3115').searchParams.get('listingId'),'11111111-1111-4111-8111-111111111111');
   await ev('document.querySelector('+JSON.stringify(compare+' a')+').click()');
   await until('document.body.textContent.includes("Calculate your '+category+' price")');
   await click('Calculate price');
   const address='section[aria-label="Confirm service addresses"]';
   await until('!!document.querySelector('+JSON.stringify(address)+')');
   await fill(category==='inspection'?'Vehicle location address':'Full collection address','10 Example Road',address);
   if(category!=='inspection')await fill('Full destination address','20 Example Road',address);
   await click('Recalculate for these addresses',address);
   const availability='section[aria-label="Check service availability"]';
   await until('!!document.querySelector('+JSON.stringify(availability)+')');
   await fill('Preferred service date',new Date(Date.now()+10*86400000).toISOString().slice(0,10),availability);await click('Check availability',availability);
   await until('!!document.querySelector('+JSON.stringify(availability+' select')+')');
   await fill('Available service window','540',availability);
   await ev('document.querySelector('+JSON.stringify(availability+' input[type=checkbox]')+').click()');await wait(80);
   await click('Hold capacity temporarily',availability);
   await until('!!document.querySelector('+JSON.stringify(availability+' input[maxlength="15"]')+')');
   assert.equal(await ev('document.querySelector('+JSON.stringify(availability+' input[maxlength="15"]')+').value'),'AB12CDE');
   assert.equal(await ev('document.querySelector('+JSON.stringify(availability+' textarea')+').value'),'Example selected car');
   if(category==='delivery' && (!purchaseMode||source.sourceAuctionId)){
    for(const dark of [false,true])for(const width of [320,390,768,1440]){
     await c('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});await ev('document.documentElement.classList.toggle("dark",'+dark+')');await wait(100);
     const layout=await ev('({width:innerWidth,overflow:document.documentElement.scrollWidth>innerWidth,fieldFont:getComputedStyle(document.querySelector("input[maxlength=\\"15\\"]")).fontSize,fieldHeight:document.querySelector("input[maxlength=\\"15\\"]").getBoundingClientRect().height})');
     assert.equal(layout.overflow,false);assert.ok(layout.fieldHeight>=44);assert.ok(parseFloat(layout.fieldFont)>=16);layouts.push({dark,...layout});
     if(width===390)await shot('delivery-'+(dark?'dark':'light')+'-390.png');
    }
    await c('Emulation.setDeviceMetricsOverride',{width:390,height:900,deviceScaleFactor:1,mobile:false});await ev('document.documentElement.style.fontSize="130%"');await wait(100);
    const enlarged=await ev('({overflow:document.documentElement.scrollWidth>innerWidth,registration:document.querySelector("input[maxlength=\\"15\\"]").value})');assert.equal(enlarged.overflow,false);layouts.push({width:390,dark:true,fontScale:1.3,...enlarged});await shot('delivery-dark-enlarged.png');
    await ev('document.documentElement.style.fontSize=""');
   }
   if(category==='inspection')await shot('inspection-light-390.png');
   await click('Create direct booking',availability);await until('!!document.querySelector("#outcome")');
   const calls=await ev('window.qaCalls'),booking=calls.find(c=>c.path.endsWith('/booking'));
   assert.equal(booking.body.listingId,'11111111-1111-4111-8111-111111111111');assert.equal(booking.body.vehicleRegistration,'AB12CDE');
   if(purchaseMode){for(const [key,value] of Object.entries(source))assert.equal(booking.body[key],value);const checks=calls.filter(c=>c.path.startsWith('/services/marketplace/purchases/context?'));assert.equal(checks.length,1);assert.equal(checks[0].body,undefined);}
   for(const call of calls.filter(c=>!c.path.endsWith('/booking')&&!c.path.startsWith('/services/marketplace/purchases/context?')))assert.doesNotMatch(JSON.stringify(call),/11111111|AB12CDE|Example selected car/);
   journeys.push({category,...source,booking:booking.body,result:await ev('document.querySelector("#outcome").textContent'),requestCount:calls.length});console.log(category+' browser journey passed');
  }
  if(purchaseMode){await c('Page.navigate',{url:'http://127.0.0.1:3115/services/purchase-entry?kind=delivery&sourceAuctionId=22222222-2222-4222-8222-222222222222&qaExisting=1'});await until('document.body.textContent.includes("Find transport providers")');await click('Find transport providers');await until('!!document.querySelector("#outcome")');assert.equal(await ev('location.pathname'),'/services/jobs/44444444-4444-4444-8444-444444444444');assert.equal((await ev('window.qaCalls')).length,1);journeys.push({existingJobRecovery:true,readOnly:true});}
  assert.deepEqual(errors,[]);assert.ok(network.every(url=>(url.startsWith('http://127.0.0.1:3115/') || url.startsWith('data:image/'))),'Unexpected external request: '+JSON.stringify([...new Set(network.filter(url=>!(url.startsWith('http://127.0.0.1:3115/') || url.startsWith('data:image/'))))]));
  const manifest=await fetch('http://127.0.0.1:3115/manifest.json').then(r=>r.json());
  fs.writeFileSync(path.join(out,'verification.json'),JSON.stringify({date:'2026-12-04',baseCommit:purchaseMode?'92e387c8d1942081c84fc913498efe931ccc3474':'e5b4d8900468521a37c0e9102ac7483a3e81d49a',scope:manifest.scope,sourceHashes:manifest.hashes,journeys,layouts,browserErrors:errors,externalRequests:network.filter(u=>!u.startsWith('http://127.0.0.1:3115/') && !u.startsWith('data:image/'))},null,2)+'\n');
 }finally{ws.close();await fetch('http://127.0.0.1:9223/json/close/'+target.id);fs.rmSync(path.join(out,'owned-tab.json'),{force:true});}
 console.log(purchaseMode?'Three purchase journeys, existing-job recovery and nine layout cases passed; owned tab closed.':'All four browser journeys and nine layout cases passed; owned tab closed.');
})().catch(e=>{console.error(e);process.exitCode=1});
