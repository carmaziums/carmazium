import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

// Root-only SSR dependencies: this suite also runs when the native package is not installed.
const root = path.resolve(import.meta.dirname, '..'), require = createRequire(path.join(root, 'package.json'))
const ts = require('typescript'), React = require('react'), { renderToStaticMarkup } = require('react-dom/server')
const site = 'https://www.carmazium.com'
function app(marketplaceEnabled) {
    const cache = new Map()
    function load(file) {
        if (cache.has(file)) return cache.get(file)
        const exports = {}; cache.set(file, exports)
        const code = ts.transpileModule(readFileSync(path.join(root, file), 'utf8'), {
            compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
        }).outputText
        const dependencies = name => {
            if (name === '@/lib/tradeMarketplace') return { marketplaceExperienceEnabled: marketplaceEnabled }
            if (name === '@/lib/featureFlags') return { deliveryServiceEnabled: true, inspectionServiceEnabled: true, financeServiceEnabled: true, warrantyServiceEnabled: true }
            if (name === '@/context/AuthContext') return { useAuth: () => ({ user: null, profile: null, loading: false }) }
            if (name === 'next/link') return ({ children, ...props }) => React.createElement('a', props, children)
            if (name === 'next/image') return ({ fill, priority, style, ...props }) => React.createElement('img', {...props,style:fill?{position:'absolute',inset:0,width:'100%',height:'100%',...style}:style})
            if (name.startsWith('@/') || name.startsWith('.')) {
                const base = name.startsWith('@/') ? 'src/' + name.slice(2) : path.posix.join(path.posix.dirname(file), name)
                return load(base + (existsSync(path.join(root, base + '.ts')) ? '.ts' : '.tsx'))
            }
            return require(name)
        }
        new Function('exports', 'require', 'process', code)(exports, dependencies, { env: {} })
        return exports
    }
    return { load, render: Component => renderToStaticMarkup(React.createElement(Component)) }
}

const {mkdirSync,writeFileSync}=require('node:fs');
const http=require('node:http');
const css=await require('postcss')([require('@tailwindcss/postcss')({base:root})]).process(readFileSync(path.join(root,'src/app/globals.css'),'utf8'),{from:path.join(root,'src/app/globals.css')});
const pages=Object.fromEntries([false,true].map(enabled=>{const {load,render}=app(enabled);return [enabled?'marketplace':'legacy',render(load('src/app/auctions/page.tsx').default)]}));
const evidence=path.join(root,'docs/trade-exchange-v2/evidence/ui-landing-a11y-final-20261224');
if(existsSync(evidence))throw Error('Evidence directory already exists');
mkdirSync(evidence,{recursive:true});
const result={mode:'offline static rendering of actual React components with synthetic feature flags and framework mocks; no real accounts or API calls',checks:[]};
const server=http.createServer((req,res)=>{
 const pathname=new URL(req.url,'http://127.0.0.1').pathname;
 if(pathname==='/style.css'){res.setHeader('Content-Type','text/css');return res.end(css.css+'\nbody{background:var(--bg-body);color:var(--text-primary);font-family:Arial,sans-serif}');}
 if(pathname.startsWith('/assets/images/') && pathname.endsWith('.webp') && !pathname.includes('..')){
 const f=path.join(root,'public',pathname.slice(1));if(existsSync(f)){res.setHeader('Content-Type','image/webp');return res.end(readFileSync(f));}
 }
 const page=pages[pathname.slice(1)];
 if(!page){res.writeHead(404);return res.end();}
 res.setHeader('Content-Type','text/html;charset=UTF-8');
 res.end('<!doctype html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body>'+page+'</body></html>');
});
let target,ws;
try{
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});
 const port=server.address().port;
 target=await (await fetch('http://127.0.0.1:19315/json/new?about:blank',{method:'PUT'})).json();
 ws=new WebSocket(target.webSocketDebuggerUrl);
 const pending=new Map();let id=0;
 await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true})});
 ws.addEventListener('message',event=>{const m=JSON.parse(String(event.data));if(!m.id)return;const p=pending.get(m.id);if(!p)return;pending.delete(m.id);clearTimeout(p.timer);m.error?p.reject(Error(m.error.message)):p.resolve(m.result)});
 const send=(method,params={})=>new Promise((resolve,reject)=>{const key=++id;const timer=setTimeout(()=>{pending.delete(key);reject(Error('CDP timeout '+method))},12000);pending.set(key,{resolve,reject,timer});ws.send(JSON.stringify({id:key,method,params}))});
 const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value};
 await send('Page.enable');await send('Runtime.enable');await send('Network.enable');await send('Network.setBlockedURLs',{urls:['https://*','http://localhost/*']});
 for(const mode of ['legacy','marketplace']){
  await send('Page.navigate',{url:'http://127.0.0.1:'+port+'/'+mode});
  for(let i=0;i<50;i++){if(await evaluate('document.readyState==="complete" && !!document.querySelector("h1")'))break;await new Promise(r=>setTimeout(r,100));}
  for(const [width,dark,scale] of [[1440,false,1],[1440,true,1],[390,false,1],[390,true,1],[320,false,1.3],[320,true,1.3]]){
   await send('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:false});   await send('Page.navigate',{url:'http://127.0.0.1:'+port+'/'+mode});
   for(let i=0;i<50;i++){if(await evaluate('document.readyState==="complete" && !!document.querySelector("h1")'))break;await new Promise(r=>setTimeout(r,100));}
   await evaluate('document.documentElement.classList.toggle("dark",'+dark+');document.documentElement.style.fontSize='+JSON.stringify(scale===1?'16px':'20.8px')+';window.scrollTo(0,0);');
   await evaluate('Promise.all([...document.images].map(x=>x.decode().catch(()=>{})))');
   await new Promise(r=>setTimeout(r,200));
   const m=await evaluate('(()=>{const r=e=>e.getBoundingClientRect();const h=document.querySelector("h1");return {width:innerWidth,scrollWidth:document.documentElement.scrollWidth,heading:h.textContent,headingWidth:r(h).width,images:[...document.images].map(x=>({src:x.getAttribute("src"),loaded:x.complete&&x.naturalWidth>0})),overflow:[...document.querySelectorAll("h1,h2,h3,p,a")].filter(x=>r(x).width>0&&(r(x).right>innerWidth+1||r(x).left< -1)).map(x=>({text:x.textContent.slice(0,80),right:r(x).right}))}})()');
   const name=mode+'-'+width+'-'+(dark?'dark':'light')+'-'+scale;
   const shot=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
   writeFileSync(path.join(evidence,name+'.png'),Buffer.from(shot.data,'base64'));
      const audit=await evaluate(`(()=>{const els=[...document.querySelectorAll('a[href],button:not([disabled])')].filter(e=>e.getBoundingClientRect().width>0);return {headings:[...document.querySelectorAll('h1,h2,h3')].map(e=>[e.tagName,e.textContent.trim()]),targets:els.map(e=>{const r=e.getBoundingClientRect();return {name:e.getAttribute('aria-label')||e.textContent.trim(),href:e.getAttribute('href'),width:r.width,height:r.height}}),missingAlt:[...document.images].filter(e=>!e.hasAttribute('alt')).length,imageTransferBytes:performance.getEntriesByType('resource').filter(e=>e.initiatorType==='img').reduce((a,b)=>a+b.encodedBodySize,0)}})()`);
   const focus=[];
   for(let i=0;i<audit.targets.length;i++){
     await send('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
     await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
     focus.push(await evaluate(`(()=>{const e=document.activeElement,c=getComputedStyle(e),r=e.getBoundingClientRect();return {name:e.getAttribute('aria-label')||e.textContent.trim().slice(0,120),href:e.getAttribute('href'),focusVisible:e.matches(':focus-visible'),outline:c.outlineStyle,outlineWidth:c.outlineWidth,shadow:c.boxShadow,inViewport:r.bottom>0&&r.top<innerHeight&&r.right>0&&r.left<innerWidth}})()`));
   }
   result.checks.push({name,...m,audit,focus});
   await evaluate('document.activeElement.blur();window.scrollTo(0,0)');
   console.log(JSON.stringify({name,width:m.width,scrollWidth:m.scrollWidth,overflow:m.overflow,images:m.images.every(x=>x.loaded)}));
  }
 }
 result.passed=result.checks.every(c=>c.scrollWidth<=c.width+1&&c.overflow.length===0&&c.images.every(x=>x.loaded)&&c.audit.missingAlt===0&&c.audit.targets.every(t=>t.name&&t.width>=24&&t.height>=24)&&c.focus.every(f=>f.focusVisible&&f.inViewport&&(f.outline!=="none"||f.shadow!=="none")));
 writeFileSync(path.join(evidence,'report.json'),JSON.stringify(result,null,2));
 if(!result.passed)process.exitCode=1;
}finally{
 if(target)await fetch('http://127.0.0.1:19315/json/close/'+target.id).catch(()=>{});
 ws?.close();server.closeAllConnections();await new Promise(r=>server.close(r));
}
