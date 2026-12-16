/** Offline Chrome verification of the real first-address quotation components.
 * Requires repository dependencies and a local Chrome CDP endpoint (default9223).
 * No account, provider, routing, booking, or payment service is contacted.
 */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const root = path.resolve(__dirname, '..');
const req = createRequire(path.join(root, 'package.json'));
const port = Number(process.env.QUOTATION_FIXTURE_PORT || 8140);
const cdpPort = Number(process.env.QUOTATION_FIXTURE_CDP_PORT || 9223);
if (![port, cdpPort].every(value => Number.isInteger(value) && value >= 1024 && value <= 65535)) throw Error('Invalid loopback port.');
if ([3110, 8096].includes(port)) throw Error('Application ports cannot host this fixture.');
const cdp = 'http://127.0.0.1:' + cdpPort;
const origin = 'http://127.0.0.1:' + port;
const evidence = path.join(root, 'docs/trade-exchange-v2/evidence');
const result = { mode: 'offline synthetic actual Chrome component fixture', status: 'running', checks: [], screens: [], browserErrors: [], blockedRequests: [] };
let dir, server, connection, target;
function connect(url) {
    return new Promise((resolve, reject) => {
        const ws = new WebSocket(url), pending = new Map(); let id = 0;
        ws.addEventListener('open', () => resolve({ ws, send(method, params = {}) {
            return new Promise((yes, no) => {
                const key = ++id, timer = setTimeout(() => { pending.delete(key); no(Error('CDP timeout ' + method)); }, 15000);
                pending.set(key, { yes, no, timer }); ws.send(JSON.stringify({ id: key, method, params }));
            });
        }}));
        ws.addEventListener('error', reject);
        ws.addEventListener('message', event => {
            const value = JSON.parse(String(event.data));
            if (!value.id) return;
            const p = pending.get(value.id); if (!p) return;
            clearTimeout(p.timer); pending.delete(value.id);
            value.error ? p.no(Error(value.error.message)) : p.yes(value.result);
        });
    });
}
async function evaluate(expression) {
    const response = await connection.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (response.exceptionDetails) throw Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
    return response.result.value;
}
async function settle() { await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))'); }
async function input(label, value) {
    await evaluate('(()=>{const label=[...document.querySelectorAll("label")].find(item=>item.textContent.trim().startsWith(' + JSON.stringify(label) + '));const element=label?.querySelector("input,select");if(!element)throw Error("Missing field");element.focus();const proto=element instanceof HTMLSelectElement?HTMLSelectElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,"value").set.call(element,' + JSON.stringify(value) + ');element.dispatchEvent(new Event(element instanceof HTMLSelectElement?"change":"input",{bubbles:true}));})()');
    await settle();
}
async function click(label) {
    await evaluate('(()=>{const element=[...document.querySelectorAll("button")].find(item=>item.textContent.trim()===' + JSON.stringify(label) + ');if(!element||element.disabled)throw Error("Missing or disabled button");element.focus();element.click();})()');
    await settle();
}
async function snapshot() { return evaluate('JSON.parse(JSON.stringify(window.__fixture.snapshot()))'); }
async function mode(value) { await evaluate('window.__fixture.mode(' + JSON.stringify(value) + ')'); await settle(); }
async function screenshot(name, width, dark, scale, section) {
    await connection.send('Emulation.setDeviceMetricsOverride', { width, height: 1000, deviceScaleFactor: 1, mobile: false });
    await evaluate('document.documentElement.classList.toggle("dark",' + dark + ');document.documentElement.style.fontSize=' + JSON.stringify(scale === 1 ? '16px' : '20.8px') + ';' + (section === 'quote' ? 'document.querySelector("aside").scrollIntoView({block:"start"});' : section === 'capacity' ? 'document.querySelector("[aria-label=\\"Check service availability\\"]").scrollIntoView({block:"start"});' : 'window.scrollTo(0,0);'));
    await settle();
    await new Promise(resolve => setTimeout(resolve, 350)); // Let the project theme transition finish before capturing.
    const metrics = await evaluate('(()=>{const rect=element=>element.getBoundingClientRect();const visible=element=>rect(element).width>0&&rect(element).height>0;const controls=[...document.querySelectorAll("input:not([type=checkbox]),select,button")].filter(visible).map(element=>({label:element.closest("label")?.childNodes[0]?.textContent.trim()||element.textContent.trim(),width:rect(element).width,height:rect(element).height,fontSize:getComputedStyle(element).fontSize,...(element.type==="date"?{minimumDateWidth:Math.min(12*parseFloat(getComputedStyle(document.documentElement).fontSize),rect(element.closest("form")).width)}:{})}));return {width:innerWidth,scrollWidth:document.documentElement.scrollWidth,controls,overflow:[...document.querySelectorAll("input,select,button,label,aside,form")].filter(element=>visible(element)&&(rect(element).right>innerWidth+1||rect(element).left< -1)).map(element=>element.closest("label")?.childNodes[0]?.textContent.trim()||element.tagName)};})()');
    assert.ok(metrics.scrollWidth <= width + 1, 'Horizontal page overflow: ' + JSON.stringify(metrics));
    assert.deepEqual(metrics.overflow, [], 'Element overflow');
    assert.ok(metrics.controls.every(control => control.height >= 44), 'Control below44px: ' + JSON.stringify(metrics.controls));
    assert.ok(metrics.controls.every(control => parseFloat(control.fontSize) >= 14), 'Unreadable control text');
    assert.ok(metrics.controls.every(control => control.minimumDateWidth === undefined || control.width + 1 >= control.minimumDateWidth), 'Clipped native date control: ' + JSON.stringify(metrics.controls));
    const capture = await connection.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    fs.writeFileSync(path.join(evidence, name + '.png'), Buffer.from(capture.data, 'base64'));
    result.screens.push({ name, dark, scale, section, ...metrics });
}
async function build() {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tx-first-address-browser-'));
    fs.mkdirSync(path.join(dir, 'out'));
    const component = path.join(root, 'src/components/tradexchange/marketplace/BusinessServices').replaceAll('\\', '/');
    const entry = [
        "import React,{useState} from 'react';",
        "import {createRoot} from 'react-dom/client';",
        'import {QuotationCalculator} from ' + JSON.stringify(component) + ';',
        "const search='collectionPostcode=B19+1ES&destinationPostcode=B1+1AA&vehicleType=CAR&vehicleCondition=RUNNING';",
        "const calls=[],navigation=[];",
        "const price={currency:'GBP',pricingVersion:'synthetic',servicePence:6250,basePence:0,minimumAdjustmentPence:0,discountPence:0,subtotalPence:6250,tax:{mode:'NONE'},taxPence:0,grossPence:6250,platformFeePence:0,contractorPence:6250,billableMillimetres:16093440,charges:[],discounts:[]};",
        "window.__synthetic={search,user:{id:'synthetic-customer'},navigation,api:async(path,options)=>{",
        " const body=options?.body?JSON.parse(options.body):undefined;calls.push({path,method:options?.method||'GET',body});",
        " if(!path.startsWith('/services/marketplace/revisions/synthetic-')||!path.endsWith('/quotations')||options?.method!=='POST')throw Error('Unexpected synthetic fixture API call');",
        " return {data:{id:'synthetic-quote-'+calls.length,expiresAt:new Date(Date.now()+600000).toISOString(),precision:body.collectionAddress?'ADDRESS_ESTIMATE':'POSTCODE_ESTIMATE',reservationAvailable:!!body.collectionAddress,bookingAvailable:false,routeMiles:10,attribution:null,message:'Synthetic fixture quotation. No account, route, hold, booking or payment has been used.',price}};",
        "}};",
        "window.fetch=()=>Promise.reject(Error('Network is disabled in the synthetic fixture'));",
        "const pricing={version:'synthetic',model:{kind:'MILEAGE',pencePerMile:125},billableLegs:['COLLECTION_TO_DESTINATION'],minimumPence:0,basePence:0,discountTiming:'BEFORE_MINIMUM',tax:{mode:'NONE'},charges:[],discounts:[]};",
        "const common={category:'delivery',businessUserId:'synthetic-owner',businessId:'synthetic-business',businessName:'Synthetic provider',logo:null,operatingArea:'Synthetic',profileHref:'#synthetic',title:'Synthetic service',description:'Offline synthetic provider',vehicleTypes:['CAR'],collectionCoverage:{kind:'UK_NATIONWIDE'},destinationCoverage:{kind:'UK_NATIONWIDE'},pricing,inspectionPackages:[],workingHours:[],timeZone:'Europe/London',verified:true,instantBookingAvailable:false};",
        "function Host(){const [mode,setMode]=useState('radius');const provider={...common,id:'synthetic-'+mode,...(mode==='radius'?{coverageRequiresAddress:true,collectionCoverage:{kind:'BASE_RADIUS',miles:25}}:mode==='base-legs'?{pricing:{...pricing,billableLegs:['COLLECTION_TO_DESTINATION','BASE_TO_COLLECTION','DESTINATION_TO_BASE']}}:{})};",
        " window.__fixture={mode:setMode,snapshot:()=>({mode,calls,navigation,search:location.search,storedKeys:[...Object.keys(localStorage),...Object.keys(sessionStorage)]})};",
        ' return <main><header className="mb-5 rounded-xl border border-[var(--border-default)] p-4"><h1 className="text-xl font-bold">Synthetic quotation verification</h1><p>Offline component fixture. No account, provider, routing, booking or payment service is connected.</p></header><QuotationCalculator key={mode} provider={provider as any}/></main>;',
        '}',
        "createRoot(document.getElementById('root')).render(<Host/>);"
    ].join('\n');
    fs.writeFileSync(path.join(dir, 'entry.tsx'), entry);
    fs.writeFileSync(path.join(dir, 'api-stub.js'), 'exports.apiClient=(...args)=>window.__synthetic.api(...args);');
    fs.writeFileSync(path.join(dir, 'auth-stub.js'), 'exports.useAuth=()=>({user:window.__synthetic.user});');
    fs.writeFileSync(path.join(dir, 'navigation-stub.js'), 'exports.useSearchParams=()=>new URLSearchParams(window.__synthetic.search);exports.useRouter=()=>({push:path=>window.__synthetic.navigation.push(path)});');
    fs.writeFileSync(path.join(dir, 'link-stub.js'), "const React=require('react');module.exports=({children,...props})=>React.createElement('a',props,children);");
    fs.writeFileSync(path.join(dir, 'ts-loader.cjs'), 'const ts=require(' + JSON.stringify(req.resolve('typescript')) + ');module.exports=source=>ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText;');
    const webpack = req('next/dist/compiled/webpack/webpack').webpack;
    await new Promise((resolve, reject) => webpack({
        mode: 'development', devtool: false, target: 'web', context: root, entry: path.join(dir, 'entry.tsx'),
        output: { path: path.join(dir, 'out'), filename: 'bundle.js' },
        resolve: { extensions: ['.tsx', '.ts', '.js', '.json'], modules: [path.join(root, 'node_modules')], alias: { '@': path.join(root, 'src'), 'next/navigation$': path.join(dir, 'navigation-stub.js'), 'next/link$': path.join(dir, 'link-stub.js') } },
        module: { rules: [{ test: /\.tsx?$/, use: path.join(dir, 'ts-loader.cjs') }] },
        plugins: [
            new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'development' }) }),
            new webpack.NormalModuleReplacementPlugin(/(?:^|\/)apiClient$/, resource => { resource.request = path.join(dir, 'api-stub.js'); }),
            new webpack.NormalModuleReplacementPlugin(/(?:^|\/)AuthContext$/, resource => { resource.request = path.join(dir, 'auth-stub.js'); }),
        ],
    }, (error, stats) => error ? reject(error) : stats.hasErrors() ? reject(Error(stats.toString({ all: false, errors: true }))) : resolve()));
    const css = await req('postcss')([req('@tailwindcss/postcss')({ base: root })]).process(fs.readFileSync(path.join(root, 'src/app/globals.css'), 'utf8'), { from: path.join(root, 'src/app/globals.css') });
    fs.writeFileSync(path.join(dir, 'out/style.css'), css.css + '\nbody{margin:0;padding:12px;background:var(--bg-body);color:var(--text-primary);font-family:Arial,sans-serif}main{max-width:1200px;margin:auto}');
}
(async () => {
    try {
        fs.mkdirSync(evidence, { recursive: true }); await build(); console.log('Synthetic quotation bundle built from actual project components and globals.css.');
        const html = '<!doctype html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Synthetic quotation verification</title><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>';
        server = http.createServer((request, response) => {
            const resource = request.url === '/bundle.js' ? 'bundle.js' : request.url === '/style.css' ? 'style.css' : null;
            if (!resource && request.url !== '/' && !request.url.startsWith('/?') && request.url !== '/favicon.ico') { response.writeHead(404); response.end(); return; }
            response.writeHead(200, { 'content-type': resource === 'bundle.js' ? 'application/javascript' : resource === 'style.css' ? 'text/css' : 'text/html' });
            response.end(resource ? fs.readFileSync(path.join(dir, 'out', resource)) : html);
        });
        await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
        target = await (await fetch(cdp + '/json/new?about:blank', { method: 'PUT' })).json(); connection = await connect(target.webSocketDebuggerUrl);
        connection.ws.addEventListener('message', event => {
            const message = JSON.parse(String(event.data));
            if (message.method === 'Runtime.exceptionThrown') result.browserErrors.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
            if (message.method === 'Fetch.requestPaused') {
                const { requestId, request } = message.params;
                const local = request.url.startsWith(origin + '/');
                if (!local) result.blockedRequests.push(request.url);
                void connection.send(local ? 'Fetch.continueRequest' : 'Fetch.failRequest', local ? { requestId } : { requestId, errorReason: 'BlockedByClient' }).catch(error => result.browserErrors.push(error.message));
            }
        });
        await connection.send('Page.enable'); await connection.send('Runtime.enable'); await connection.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
        await connection.send('Page.navigate', { url: origin + '/?collectionPostcode=B19+1ES&destinationPostcode=B1+1AA&vehicleType=CAR&vehicleCondition=RUNNING' });
        for (let i = 0; i < 100; i++) { if (await evaluate('!!window.__fixture')) break; await new Promise(resolve => setTimeout(resolve, 100)); }
        assert.equal(await evaluate('!!window.__fixture'), true, JSON.stringify(result.browserErrors)); await settle();
        assert.equal((await snapshot()).calls.length, 0);
        assert.equal(await evaluate('document.querySelectorAll("input[maxlength=\\"300\\"]").length'), 2);
        result.checks.push({ requiredAddressesVisibleBeforeAnyRequest: true });
        await input('Full collection address', '10 Synthetic Road');
        await click('Calculate price');
        assert.equal((await snapshot()).calls.length, 0); assert.equal(await evaluate('document.querySelector("form").checkValidity()'), false);
        result.checks.push({ partialSubmissionBlockedByActualBrowserForm: true });
        await input('Full destination address', '20 Synthetic Road');
        await screenshot('first-address-390-light', 390, false, 1, 'form');
        await screenshot('first-address-320-dark-130', 320, true, 1.3, 'form');
        await screenshot('first-address-1440-light', 1440, false, 1, 'form');
        await click('Calculate price');
        let state = await snapshot(); assert.equal(state.calls.length, 1);
        assert.equal(state.calls[0].method, 'POST');
        assert.match(state.calls[0].body.collectionAddress, /10 Synthetic Road.*B19 1ES/);
        assert.match(state.calls[0].body.destinationAddress, /20 Synthetic Road.*B1 1AA/);
        assert.doesNotMatch(state.calls[0].path, /Synthetic Road|B19|B1 1AA/);
        assert.doesNotMatch(state.search, /Synthetic|Address/);
        assert.deepEqual(state.storedKeys, []);
        assert.equal(await evaluate('document.querySelectorAll("[aria-label=\\"Check service availability\\"]").length'), 1);
        assert.equal(await evaluate('document.querySelectorAll("[aria-label=\\"Confirm service addresses\\"]").length'), 0);
        assert.match(await evaluate('document.body.textContent'), /Address-specific total/);
        result.checks.push({ firstFullAddressPostOnly: true, fullPrecisionAndAvailability: true, noDuplicateAddressForm: true, noPrivateStorageOrUrl: true });
        await screenshot('first-address-result-390-light', 390, false, 1, 'quote');
        await screenshot('first-address-result-320-dark-130', 320, true, 1.3, 'quote');
        await screenshot('first-address-result-1440-light', 1440, false, 1, 'quote');
        await screenshot('first-address-capacity-390-light', 390, false, 1, 'capacity');
        await screenshot('first-address-capacity-320-dark-130', 320, true, 1.3, 'capacity');
        await input('Full collection address', '30 Synthetic Road');
        assert.equal(await evaluate('document.querySelectorAll("[aria-label=\\"Check service availability\\"]").length'), 0);
        result.checks.push({ addressEditRemovesAvailability: true });
        await mode('ordinary');
        assert.equal(await evaluate('document.querySelectorAll("input[maxlength=\\"300\\"]").length'), 0);
        await click('Calculate price'); state = await snapshot();
        assert.equal(state.calls.length, 2); assert.equal('collectionAddress' in state.calls[1].body, false);
        assert.equal(await evaluate('document.querySelectorAll("[aria-label=\\"Confirm service addresses\\"]").length'), 1);
        assert.equal(await evaluate('document.querySelectorAll("[aria-label=\\"Check service availability\\"]").length'), 0);
        await input('Full collection address', '40 Synthetic Road'); await input('Full destination address', '50 Synthetic Road');
        await click('Recalculate for these addresses'); state = await snapshot();
        assert.equal(state.calls.length, 3); assert.match(state.calls[2].body.collectionAddress, /40 Synthetic Road/);
        assert.equal(await evaluate('document.querySelectorAll("[aria-label=\\"Check service availability\\"]").length'), 1);
        result.checks.push({ ordinaryPostcodeThenAddressFlow: true });
        await mode('base-legs');
        assert.equal(await evaluate('document.querySelectorAll("input[maxlength=\\"300\\"]").length'), 2);
        await input('Full collection address', '60 Synthetic Road'); await input('Full destination address', '70 Synthetic Road'); await click('Calculate price');
        assert.equal((await snapshot()).calls.length, 4);
        assert.equal(await evaluate('document.querySelectorAll("[aria-label=\\"Check service availability\\"]").length'), 1);
        result.checks.push({ nationwideProviderLegsFirstFullAddress: true });
        assert.deepEqual(result.blockedRequests, []); assert.deepEqual(result.browserErrors, []);
        result.status = 'passed';
    } catch (error) { result.status = 'failed'; result.error = error.stack || String(error); console.error(error); process.exitCode = 1; }
    finally {
        if (target) { try { await fetch(cdp + '/json/close/' + target.id); } catch {} }
        connection?.ws.close();
        if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
        if (dir) fs.rmSync(dir, { recursive: true, force: true });
        result.cleanup = { ownedTabClosed: !!target, ownedServerClosed: !!server, temporaryBuildRemoved: !!dir };
        fs.writeFileSync(path.join(evidence, 'first-address-browser.json'), JSON.stringify(result, null, 2));
        console.log(JSON.stringify({ status: result.status, checks: result.checks, screens: result.screens.map(({ name, width, overflow }) => ({ name, width, overflow })), cleanup: result.cleanup }));
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
