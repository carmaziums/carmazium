// Isolated headless Chrome paint/visibility probe, not a marketplace benchmark.
// Uses a fresh private profile and ephemeral loopback ports; no shared Chrome or credentials.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const chrome = path.join(process.env.ProgramFiles || 'C:/Program Files', 'Google/Chrome/Application/chrome.exe');
async function connect(url) {
  const ws = new WebSocket(url), pending = new Map();
  let seq = 0;
  await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, {once:true}); ws.addEventListener('error', reject, {once:true}); });
  ws.addEventListener('message', event => { const msg=JSON.parse(String(event.data)); const p=pending.get(msg.id); if(p){pending.delete(msg.id); clearTimeout(p.timer); msg.error ? p.reject(Error(msg.error.message)) : p.resolve(msg.result);} });
  return {ws, send(method,params={},sessionId){return new Promise((resolve,reject)=>{const id=++seq,timer=setTimeout(()=>{pending.delete(id);reject(Error('CDP timeout: '+method));},10000);pending.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params,...(sessionId?{sessionId}:{})}));});}};
}
(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(),'cm-ui-paint-probe-'));
  const server = http.createServer((req,res)=>{res.writeHead(200,{'content-type':'text/html','cache-control':'no-store'});res.end('<!doctype html><title>Paint probe</title><h1 style="font: bold 48px Arial">TradeXchange measurement probe</h1>');});
  let child, cdp, target, context, closed=false;
  const result={samples:[],profileRemoved:false,chromeExited:false,serverStopped:false};
  try {
    await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
    const origin='http://127.0.0.1:'+server.address().port;
    child=spawn(chrome,['--headless=new','--remote-debugging-address=127.0.0.1','--remote-debugging-port=0','--user-data-dir='+profile,'--no-first-run','--no-default-browser-check','--disable-background-networking','--disable-sync','--no-proxy-server','about:blank'],{stdio:'ignore',windowsHide:true});
    child.on('error', e=>console.error(e.message));
    const portFile=path.join(profile,'DevToolsActivePort');
    for(let i=0;i<100&&!fs.existsSync(portFile);i++){assert.equal(child.exitCode,null,'Chrome exited before ready');await delay(100);}
    const [port,endpoint]=fs.readFileSync(portFile,'utf8').trim().split(/\r?\n/);
    assert.match(port,/^\d+$/); assert.match(endpoint,/^\/devtools\/browser\//);
    cdp=await connect('ws://127.0.0.1:'+port+endpoint);
    result.browser=await cdp.send('Browser.getVersion');
    context=(await cdp.send('Target.createBrowserContext')).browserContextId;
    target=(await cdp.send('Target.createTarget',{url:'about:blank',browserContextId:context})).targetId;
    const session=(await cdp.send('Target.attachToTarget',{targetId:target,flatten:true})).sessionId;
    const send=(m,p)=>cdp.send(m,p,session);
    await send('Page.enable');await send('Runtime.enable');
    await send('Page.addScriptToEvaluateOnNewDocument',{source:"window.probe={initial:document.visibilityState,changes:[],lcp:null};document.addEventListener('visibilitychange',()=>probe.changes.push(document.visibilityState));new PerformanceObserver(l=>{for(const e of l.getEntries())probe.lcp=e.startTime;}).observe({type:'largest-contentful-paint',buffered:true});"});
    for(const width of [390,1440]){
      await send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:width===390?3:1,mobile:width===390});
      await send('Page.bringToFront');
      await send('Page.navigate',{url:origin+'/?width='+width});
      await delay(1700);
      const {result:r}=await send('Runtime.evaluate',{expression:"({initial:probe.initial,changes:probe.changes,visibility:document.visibilityState,fcp:performance.getEntriesByName('first-contentful-paint')[0]?.startTime??null,lcp:probe.lcp,heading:document.querySelector('h1')?.textContent})",returnByValue:true});
      const row={width,...r.value}; result.samples.push(row);
      assert.equal(row.initial,'visible');assert.equal(row.visibility,'visible');assert.ok(row.changes.every(x=>x==='visible'));assert.ok(Number.isFinite(row.fcp)&&row.fcp>0);assert.ok(Number.isFinite(row.lcp)&&row.lcp>0);assert.equal(row.heading,'TradeXchange measurement probe');
    }
    await cdp.send('Target.disposeBrowserContext',{browserContextId:context}); context=null;
    if (process.argv.length > 2) {
      const [sha, mode, label] = process.argv.slice(2);
      assert.match(sha || '', /^[0-9a-f]{40}$/);
      assert.ok(['on','off','both'].includes(mode));
      assert.match(label || '', /^[a-z0-9][a-z0-9-]{0,31}$/);
      assert.equal(process.argv.length, 5);
      // Child runner keeps its existing read-only adapter, visibility checks and cleanup.
      const runner = spawn(process.execPath,[path.join(__dirname,'verify-tradexchange-release-web.cjs'),sha,mode,label],{stdio:'inherit',env:{...process.env,TRADEXCHANGE_QA_CDP_PORT:port},windowsHide:true});
      const exitCode = await new Promise((resolve,reject)=>{runner.once('error',reject);runner.once('exit',resolve);});
      result.releaseRunnerExitCode=exitCode;
      if(exitCode!==0)process.exitCode=1;
    }
    await cdp.send('Browser.close').catch(()=>{});closed=true;
  } finally {
    cdp?.ws.close();
    if(child){if(!closed)child.kill();for(let i=0;i<100&&child.exitCode===null&&child.signalCode===null;i++)await delay(100);result.chromeExited=child.exitCode!==null||child.signalCode!==null;}
    await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});result.serverStopped=!server.listening;
    if(!child||result.chromeExited){for(let i=0;i<10;i++){try{fs.rmSync(profile,{recursive:true,force:true});break;}catch{await delay(200);}}}result.profileRemoved=!fs.existsSync(profile);
    console.log(JSON.stringify(result,null,2));
    assert.ok(result.chromeExited&&result.serverStopped&&result.profileRemoved,'Probe cleanup not confirmed');
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
