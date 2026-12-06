// Offline real-component browser verification. Run from an installed repository:
// node scripts/qa/verify-pricing-legs-browser.cjs
// Requires an existing local Chrome CDP endpoint on9223; never launches or closes the browser.
// Uses only its own new tab, localhost8139 server, temporary bundle and synthetic state.
// Captures four screenshots and a JSON report. No auth, publication, booking or payment.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict'),{createRequire}=require('node:module');
const root=path.resolve(__dirname,'../..'),dir=path.join(require('node:os').tmpdir(),'tx-pricing-legs-browser-'+process.pid+'-'+Date.now()),port=8139;
const entry="import React, { useState } from 'react';\nimport { createRoot } from 'react-dom/client';\nimport { PriceRuleEditor } from '@/components/tradexchange/marketplace/PriceRuleEditor';\nconst initial = {version:'synthetic',model:{kind:'MILEAGE',pencePerMile:125},billableLegs:['DESTINATION_TO_BASE','BASE_TO_COLLECTION'],minimumPence:5000,basePence:500,discountTiming:'BEFORE_MINIMUM',tax:{mode:'INCLUSIVE',basisPoints:2000},charges:[],discounts:[]};\nfunction Host(){\n const [value,setValue]=useState(initial),[saves,setSaves]=useState(0);\n window.__fixture={value,saves,reset:setValue};\n return <form id=\"fixture\" onSubmit={event=>{event.preventDefault();setSaves(n=>n+1)}}>\n <h1 className=\"mb-4 text-2xl font-bold\">Service prices</h1><p className=\"mb-5 text-sm\">Offline test fixture. No account, publication, booking or payment.</p>\n <PriceRuleEditor value={value as any} onChange={setValue as any}/>\n <button className=\"mt-5 min-h-12 rounded-xl border px-4 py-3 font-semibold\" type=\"submit\">Save fixture only</button>\n <p id=\"saved\" role=\"status\">Fixture saves: {saves}</p></form>;\n}\ncreateRoot(document.getElementById('root')!).render(<Host/>);";
const req=createRequire(path.join(root,'package.json')),tsPath=req.resolve('typescript');
const evidence=path.join(root,'docs/trade-exchange-v2/evidence'),result={capturedAt:new Date().toISOString(),runner:'node scripts/qa/verify-pricing-legs-browser.cjs',mode:'offline synthetic real Chrome component fixture',checks:[],screens:[],noApplicationOrProviderCalls:true};
let server,connection,target,created=false;
function connect(url){return new Promise((resolve,reject)=>{const ws=new WebSocket(url),pending=new Map();let id=0;
 ws.addEventListener('open',()=>resolve({ws,send(method,params={}){return new Promise((yes,no)=>{const key=++id;const timer=setTimeout(()=>{pending.delete(key);no(Error('CDP timeout '+method));},15000);pending.set(key,{yes,no,timer});ws.send(JSON.stringify({id:key,method,params}));});}}));
 ws.addEventListener('error',reject);ws.addEventListener('message',event=>{const value=JSON.parse(String(event.data));if(value.id){const p=pending.get(value.id);if(p){clearTimeout(p.timer);pending.delete(value.id);value.error?p.no(Error(value.error.message)):p.yes(value.result);}}});});}
async function evaluate(expression){const response=await connection.send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(response.exceptionDetails)throw Error(response.exceptionDetails.text+': '+(response.exceptionDetails.exception?.description||''));return response.result.value;}
async function settle(){await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');}
async function click(text){await evaluate('(()=>{const element=[...document.querySelectorAll("button")].find(item=>item.textContent.trim()==='+JSON.stringify(text)+');if(!element||element.matches(":disabled"))throw Error("Missing or disabled button");element.focus();element.click();})()');await settle();}
async function input(label,value){await evaluate('(()=>{const element=[...document.querySelectorAll("input,select")].find(item=>item.getAttribute("aria-label")==='+JSON.stringify(label)+');if(!element)throw Error("Missing field");element.focus();const proto=element instanceof HTMLSelectElement?HTMLSelectElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,"value").set.call(element,'+JSON.stringify(value)+');element.dispatchEvent(new Event(element instanceof HTMLSelectElement?"change":"input",{bubbles:true}));})()');await settle();}
async function check(label,checked){await evaluate('(()=>{const element=document.querySelector("input[aria-label="+CSS.escape('+JSON.stringify(label)+')+"]");if(!element||element.matches(":disabled"))throw Error("Missing or disabled checkbox");element.focus();if(element.checked!=='+checked+')element.click();})()');await settle();}
async function fixture(){return evaluate('JSON.parse(JSON.stringify({value:window.__fixture.value,saves:window.__fixture.saves}))');}
async function screenshot(name,width,dark,scale){await connection.send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});await evaluate('document.documentElement.classList.toggle("dark",'+dark+');document.documentElement.style.fontSize='+JSON.stringify(scale===1?'16px':'20.8px')+';document.querySelector("input[aria-label=\\"Operating base to collection\\"]")?.closest("fieldset").scrollIntoView({block:"start"});');await settle();await new Promise(resolve=>setTimeout(resolve,350));
 const measurements=await evaluate('(()=>{const rect=element=>element.getBoundingClientRect(), controls=[...document.querySelectorAll("input:not([type=checkbox]),select,button")].filter(element=>!element.classList.contains("sr-only")&&rect(element).width>0).map(element=>({label:element.getAttribute("aria-label")||element.textContent.trim(),height:rect(element).height}));return {width:innerWidth,scrollWidth:document.documentElement.scrollWidth,controls,overflow:[...document.querySelectorAll("input:not(.sr-only),select,button,label,fieldset")].filter(element=>rect(element).width>0&&(rect(element).right>innerWidth+1||rect(element).left< -1)).map(element=>element.getAttribute("aria-label")||element.tagName)};})()');
 assert.ok(measurements.scrollWidth<=width+1,JSON.stringify(measurements));assert.equal(measurements.overflow.length,0,JSON.stringify(measurements.overflow));assert.ok(measurements.controls.every(control=>control.height>=43),'Control below44px');
 const image=await connection.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});fs.writeFileSync(path.join(evidence,name+'.png'),Buffer.from(image.data,'base64'));result.screens.push({name,dark,scale,...measurements});}
(async()=>{try{
 if(fs.existsSync(dir))throw Error('Owned fixture directory already exists; inspect before rerun.');
 fs.mkdirSync(dir);created=true;fs.mkdirSync(evidence,{recursive:true});fs.mkdirSync(path.join(dir,'out'));fs.writeFileSync(path.join(dir,'entry.tsx'),entry);
 fs.writeFileSync(path.join(dir,'api-stub.js'),'exports.apiClient=()=>{throw Error("No application calls allowed in this fixture")};');
 fs.writeFileSync(path.join(dir,'ts-loader.cjs'),'const ts=require('+JSON.stringify(tsPath)+');module.exports=source=>ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText;');
 const webpack=req('next/dist/compiled/webpack/webpack').webpack;
 await new Promise((resolve,reject)=>webpack({mode:'development',devtool:false,target:'web',context:root,entry:path.join(dir,'entry.tsx'),output:{path:path.join(dir,'out'),filename:'bundle.js'},resolve:{extensions:['.tsx','.ts','.js','.json'],modules:[path.join(root,'node_modules')],alias:{'@':path.join(root,'src')}},module:{rules:[{test:/\.tsx?$/,use:path.join(dir,'ts-loader.cjs')}]},plugins:[new webpack.DefinePlugin({'process.env':JSON.stringify({NODE_ENV:'development'})}),new webpack.NormalModuleReplacementPlugin(/(?:^|\/)apiClient$/,resource=>{resource.request=path.join(dir,'api-stub.js');})]},(error,stats)=>error?reject(error):stats.hasErrors()?reject(Error(stats.toString({all:false,errors:true}))):resolve()));
 console.log('Offline real component bundle built.');
 const css=await req('postcss')([req('@tailwindcss/postcss')({base:root})]).process(fs.readFileSync(path.join(root,'src/app/globals.css'),'utf8'),{from:path.join(root,'src/app/globals.css')});
 fs.writeFileSync(path.join(dir,'out/style.css'),css.css+'\nbody{padding:12px;background:var(--bg-body);color:var(--text-primary);font-family:Arial,sans-serif}form{max-width:960px;margin:auto;padding:16px;background:var(--bg-card);border:1px solid var(--border-default);border-radius:16px}h1,p,legend,label{overflow-wrap:anywhere}');
 const html='<!doctype html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>';
 server=http.createServer((request,response)=>{const resource=request.url==='/bundle.js'?'bundle.js':request.url==='/style.css'?'style.css':null;response.writeHead(200,{'content-type':resource==='bundle.js'?'application/javascript':resource==='style.css'?'text/css':'text/html'});response.end(resource?fs.readFileSync(path.join(dir,'out',resource)):html);});
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});
 target=await (await fetch('http://127.0.0.1:9223/json/new?about:blank',{method:'PUT'})).json();connection=await connect(target.webSocketDebuggerUrl);
 result.browserErrors=[];connection.ws.addEventListener('message',event=>{const message=JSON.parse(String(event.data));if(message.method==='Runtime.exceptionThrown')result.browserErrors.push(message.params.exceptionDetails.exception?.description||message.params.exceptionDetails.text);});
 await connection.send('Page.enable');await connection.send('Runtime.enable');await connection.send('Page.navigate',{url:'http://127.0.0.1:'+port});
 for(let i=0;i<60;i++){if(await evaluate('!!window.__fixture'))break;await new Promise(resolve=>setTimeout(resolve,100));}
 assert.equal(await evaluate('!!window.__fixture'),true,JSON.stringify(result.browserErrors));const original=await fixture();

 await click('Change mileage journey parts');
 assert.equal(await evaluate('document.activeElement.getAttribute("aria-label")'),'Operating base to collection');
 await check('Operating base to collection',false);await check('Destination to operating base',false);
 assert.equal(await evaluate('[...document.querySelectorAll("button")].find(element=>element.textContent.trim()==="Apply journey parts").disabled'),true);
 assert.equal(await evaluate('document.querySelector("#fixture").checkValidity()'),false);
 assert.equal(await evaluate('[...document.querySelectorAll("button")].find(element=>element.textContent.trim()==="Add charge").matches(":disabled")'),true);
 assert.deepEqual((await fixture()).value,original.value);result.checks.push({emptyDraftBlocksApplyAndSave:true,noChangeBeforeApply:true,competingAdjustmentDisabled:true});
 await check('Operating base to collection',true);await check('Destination to operating base',true);await check('Collection to destination',true);
 await input('Additional base / call-out (£)','12.34');await input('Minimum booking charge (£)','50.001');
 await screenshot('base-leg-editor-390-light',390,false,1);await screenshot('base-leg-editor-320-dark-130',320,true,1.3);await screenshot('base-leg-editor-1440-light',1440,false,1);
 await click('Apply journey parts');
 assert.deepEqual((await fixture()).value.billableLegs,['BASE_TO_COLLECTION','DESTINATION_TO_BASE','COLLECTION_TO_DESTINATION']);
 assert.equal((await fixture()).value.basePence,1234);assert.equal((await fixture()).value.minimumPence,5000);
 assert.equal(await evaluate('document.querySelector("input[aria-label=\\"Minimum booking charge (£)\\"]").value'),'50.001');
 assert.equal(await evaluate('document.activeElement.textContent.trim()'),'Change mileage journey parts');
 result.checks.push({latestUnrelatedAmountPreserved:true,rawInvalidMoneyPreserved:true,focusReturned:true});await input('Minimum booking charge (£)','50.00');
 const configured=(await fixture()).value;
 await click('Change mileage journey parts');await check('Destination to operating base',false);await click('Cancel journey changes');assert.deepEqual((await fixture()).value,configured);
 await click('Change pricing method or rates');await input('Pricing method','TIERED_MILEAGE');await input('Price per mile for rate 1 (£)','1.75');
 await input('Pricing method','FIXED');await input('Your fixed price (£)','75');await input('Pricing method','TIERED_MILEAGE');
 assert.equal(await evaluate('document.querySelector("input[aria-label=\\"Destination to operating base\\"]").checked'),true);
 await click('Apply replacement');assert.deepEqual((await fixture()).value.billableLegs,configured.billableLegs);assert.equal((await fixture()).value.basePence,1234);
 result.checks.push({cancelPreservesLegs:true,mileageReplacementPreservesLegs:true,switchingThroughFixedRetainsDraft:true});
 await click('Change pricing method or rates');await input('Pricing method','FIXED');await input('Your fixed price (£)','50');await click('Apply replacement');assert.deepEqual((await fixture()).value.billableLegs,[]);
 await click('Change pricing method or rates');await input('Pricing method','MILEAGE');await input('Your rate per mile (£)','1.25');
 assert.equal(await evaluate('[...document.querySelectorAll("button")].find(element=>element.textContent.trim()==="Apply replacement").disabled'),true);
 assert.equal(await evaluate('document.querySelector("input[aria-label=\\"Collection to destination\\"]").checked'),false);
 await check('Destination to operating base',true);await click('Apply replacement');assert.deepEqual((await fixture()).value.billableLegs,['DESTINATION_TO_BASE']);
 result.checks.push({fixedClearsOnlyOnApply:true,fixedToMileageRequiresExplicitLeg:true,providerOnlySelectionAccepted:true});
 await evaluate('window.__fixture.reset(null)');await settle();await input('Your rate per mile (£)','1.25');await input('Provider VAT treatment','NONE');
 assert.equal(await evaluate('[...document.querySelectorAll("button")].find(element=>element.textContent.trim()==="Set price").disabled'),true);
 assert.equal(await evaluate('document.querySelector("input[aria-label=\\"Collection to destination\\"]").checked'),false);
 await screenshot('base-leg-new-choice-390-light',390,false,1);
 await check('Operating base to collection',true);await click('Set price');assert.deepEqual((await fixture()).value.billableLegs,['BASE_TO_COLLECTION']);
 assert.equal(await evaluate('document.querySelector("#fixture").checkValidity()'),true);result.checks.push({newMileageHasNoHiddenCustomerLeg:true,newMileageRequiresExplicitChoice:true});
 result.status='passed';fs.writeFileSync(path.join(evidence,'base-leg-editor-browser.json'),JSON.stringify(result,null,2));console.log(JSON.stringify({status:result.status,checks:result.checks,screens:result.screens.map(screen=>({name:screen.name,width:screen.width,overflow:screen.overflow.length}))}));
 }catch(error){result.status='failed';result.error=String(error.message);fs.writeFileSync(path.join(evidence,'base-leg-editor-browser.json'),JSON.stringify(result,null,2));console.error(error);process.exitCode=1;}
 finally{if(target){try{await fetch('http://127.0.0.1:9223/json/close/'+target.id,{signal:AbortSignal.timeout(5000)});}catch{}}connection?.ws.close();if(server)await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});if(created)fs.rmSync(dir,{recursive:true,force:true});console.log('Owned browser tab, loopback fixture and build files cleaned.');}
})().catch(error=>{console.error(error);process.exitCode=1;});
