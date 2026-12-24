// Exact-source isolated Next production HTTP/frontend lab. No deployment.
// Requires installed dependencies, git/tar and existing Chrome CDP9223.
// Owns8139(web)/8141(read-only synthetic API); never normal .next/API/Metro.
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), crypto = require('node:crypto'), { spawn, execFileSync } = require('node:child_process'), assert = require('node:assert/strict'), { createRequire } = require('node:module');
const root = path.resolve(__dirname, '../..'), sha = process.argv[2], requestedMode = process.argv[3] || 'both', runLabel = process.argv[4] || '';
if (!['both', 'off', 'on'].includes(requestedMode) || process.argv.length > 5)
    throw Error('Mode must be both, off or on');
if (runLabel && !/^[a-z0-9][a-z0-9-]{0,31}$/.test(runLabel))
    throw Error('Run label must contain lowercase letters, digits or hyphens, at most32characters');
const modes = requestedMode === 'both' ? ['off', 'on'] : [requestedMode];
if (!/^[0-9a-f]{40}$/.test(sha || ''))
    throw Error('Pass a full reviewed source SHA');
assert.equal(execFileSync('git', ['rev-parse', sha + '^{commit}'], { cwd: root, encoding: 'utf8' }).trim(), sha);
const dir = path.join(require('node:os').tmpdir(), 'tx-release-web-' + process.pid + '-' + sha.slice(0, 12)), snapshot = path.join(dir, 'source'), evidence = path.join(root, 'docs/trade-exchange-v2/evidence', 'release-web-' + sha.slice(0, 7) + (runLabel ? '-' + runLabel : ''));
if (fs.existsSync(evidence))
    throw Error('Evidence already exists for this commit; preserve it and choose a unique run label or new reviewed source checkpoint');
const web = 'http://127.0.0.1:8139', api = 'http://127.0.0.1:8141', hash = data => crypto.createHash('sha256').update(data).digest('hex');
const report = { sourceCommit: sha, runLabel, requestedModes: modes, startedAt: new Date().toISOString(), runner: 'scripts/qa/verify-tradexchange-release-web.cjs', runnerSha256: hash(fs.readFileSync(__filename)), mode: 'isolated production frontend lab with read-only synthetic inventory', thresholds: null, measurementNotes: { cls: 'Sum of layout-shift entries without recent input during the observation; not a session-window Web Vitals implementation', cache: 'warm means cache enabled; first sample may populate cache' }, limitations: ['No repository TradeXchange numeric performance threshold exists', 'No Lighthouse score, field INP or real-user speed claimed', 'Local unthrottled CPU/network; synthetic inventory and API latency', 'External fonts/analytics/maps blocked; fallback fonts affect timing', 'No authentication, booking, payment, production API or candidate deployment'], builds: [], adapterRequests: [], blockedRequests: [] };
let adapter, serverProcess, browser, context, target, session, created = false;
const ownedContextIds = [];
function save() { fs.writeFileSync(path.join(evidence, 'release-web-lab.json'), JSON.stringify(report, null, 2)); }
function run(executable, args, options = {}, logName) { return new Promise((resolve, reject) => { const child = spawn(executable, args, { windowsHide: true, ...options }), chunks = [], log = logName ? fs.createWriteStream(path.join(evidence, logName)) : null; child.stdout.on('data', data => { chunks.push(data); log?.write(data); }); child.stderr.on('data', data => { chunks.push(data); log?.write(data); }); child.on('error', reject); child.on('exit', code => { log?.end(); code === 0 ? resolve(Buffer.concat(chunks).toString()) : reject(Error(executable + ' exited ' + code + '\n' + Buffer.concat(chunks).toString().slice(-3500))); }); }); }
function connect(url) { return new Promise((resolve, reject) => { const ws = new WebSocket(url), pending = new Map(); let id = 0; ws.addEventListener('open', () => resolve({ ws, send(method, params = {}, sessionId) { return new Promise((yes, no) => { const key = ++id, timer = setTimeout(() => { pending.delete(key); no(Error('CDP timeout ' + method)); }, 20000); pending.set(key, { yes, no, timer }); ws.send(JSON.stringify({ id: key, method, params, ...(sessionId ? { sessionId } : {}) })); }); } })); ws.addEventListener('error', reject); ws.addEventListener('message', event => { const value = JSON.parse(String(event.data)); if (value.id) {
    const p = pending.get(value.id);
    if (p) {
        clearTimeout(p.timer);
        pending.delete(value.id);
        value.error ? p.no(Error(value.error.message)) : p.yes(value.result);
    }
} }); }); }
const cdp = (method, params = {}) => browser.send(method, params, session);
async function evaluate(expression) { const r = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails)
    throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; }
async function until(expression) { for (let i = 0; i < 100; i++) {
    if (await evaluate(expression))
        return;
    await new Promise(resolve => setTimeout(resolve, 100));
} throw Error('Page did not reach ' + expression); }
function provider(category, index) { const rule = { version: 'synthetic', model: { kind: 'MILEAGE', pencePerMile: 125 + index }, billableLegs: ['COLLECTION_TO_DESTINATION'], minimumPence: 5000, basePence: 0, tax: { mode: 'NONE' }, charges: [], discounts: [], discountTiming: 'BEFORE_MINIMUM' }; return { id: 'synthetic-revision-' + index, businessUserId: 'synthetic-provider-' + index, businessId: 'synthetic-business-' + index, businessName: 'Example ' + category + ' Provider ' + String(index + 1).padStart(2, '0'), category, title: 'Published service', description: 'Synthetic service inventory for the isolated frontend lab. Collection and destination coverage are checked separately.', logo: null, operatingArea: 'B19', vehicleTypes: ['CAR', 'VAN'], collectionCoverage: { kind: 'UK_NATIONWIDE' }, destinationCoverage: category === 'inspection' ? null : { kind: 'UK_NATIONWIDE' }, pricing: category === 'inspection' ? null : rule, inspectionPackages: category === 'inspection' ? [{ id: 'package-' + index, name: 'Mechanical inspection', description: 'Synthetic package scope', includedChecks: ['Engine', 'Brakes', 'Body condition'], durationMinutes: 90, vehicleTypes: ['CAR'], pricing: { ...rule, model: { kind: 'FIXED', pricePence: 20000 }, billableLegs: [] } }] : [], rating: { average: 4.5, count: 12 }, verified: true, completedJobs: 25 }; }
function startAdapter() {
    return new Promise((resolve, reject) => {
        adapter = http.createServer((request, response) => {
            const url = new URL(request.url, api), method = request.method;
            report.adapterRequests.push({ phase: report.phase, method, path: url.pathname, query: url.search });
            const headers = { 'content-type': 'application/json', 'access-control-allow-origin': web, 'access-control-allow-credentials': 'true', 'access-control-allow-headers': request.headers['access-control-request-headers'] || 'authorization,content-type,apikey,x-client-info,x-workspace-id', 'access-control-allow-methods': 'GET,HEAD,OPTIONS', 'timing-allow-origin': web };
            if (method === 'OPTIONS') {
                response.writeHead(204, headers);
                response.end();
                return;
            }
            if (!['GET', 'HEAD'].includes(method)) {
                response.writeHead(405, headers);
                response.end(JSON.stringify({ message: 'Read-only lab: mutations rejected' }));
                return;
            }
            let value, status = 200;
            if (url.pathname === '/services/marketplace/providers') {
                const category = url.searchParams.get('category') || 'delivery', page = Number(url.searchParams.get('page') || 1);
                value = { data: { items: Array.from({ length: 20 }, (_, i) => provider(category, (page - 1) * 20 + i)), total: 40, page, pageSize: 20 } };
            }
            else if (url.pathname === '/retail-catalogue/collections')
                value = { data: { makes: [], locations: [] } };
            else if (url.pathname === '/listings' || url.pathname === '/blog')
                value = { data: [], pagination: { totalPages: 1, total: 0, page: 1, limit: 80 } };
            else if (url.pathname === '/auth/v1/user') {
                status = 401;
                value = { message: 'Synthetic signed-out session' };
            }
            else {
                status = 404;
                value = { message: 'No synthetic response for this read' };
            }
            response.writeHead(status, headers);
            response.end(method === 'HEAD' ? '' : JSON.stringify(value));
        });
        adapter.once('error', reject);
        adapter.listen(8141, '127.0.0.1', resolve);
    });
}
async function stopServer() { if (!serverProcess)
    return; const child = serverProcess; if (child.exitCode === null && child.signalCode === null)
    await new Promise((resolve, reject) => { let finished = false; const finish = error => { if (finished)
        return; finished = true; clearTimeout(timer); child.removeListener('exit', onExit); error ? reject(error) : resolve(); }, onExit = () => finish(), timer = setTimeout(() => finish(Error('Owned preview process exit was not confirmed: ' + child.pid)), 5000); child.once('exit', onExit); try {
        execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    }
    catch {
        if (child.exitCode !== null || child.signalCode !== null)
            finish();
    } }); serverProcess = null; }
async function startServer(env, mode) { const logs = fs.createWriteStream(path.join(evidence, 'release-web-' + mode + '-server.txt')); serverProcess = spawn(process.execPath, [path.join(snapshot, 'node_modules/next/dist/bin/next'), 'start', '--hostname', '127.0.0.1', '--port', '8139'], { cwd: snapshot, env, windowsHide: true }); serverProcess.stdout.pipe(logs); serverProcess.stderr.pipe(logs); serverProcess.once('exit', () => logs.end()); for (let i = 0; i < 200; i++) {
    if (serverProcess.exitCode !== null)
        throw Error('Preview server exited');
    try {
        const r = await fetch(web + '/robots.txt', { signal: AbortSignal.timeout(1000) });
        if (r.ok)
            return;
    }
    catch { }
    await new Promise(resolve => setTimeout(resolve, 100));
} throw Error('Preview startup timed out'); }
function attributes(tag) { const result = {}; for (const m of tag.matchAll(/([:\w-]+)\s*=\s*["']([^"']*)["']/g))
    result[m[1].toLowerCase()] = m[2].replaceAll('&amp;', '&').replaceAll('&quot;', '"'); return result; }
async function httpCheck(mode) {
    const rows = [], paths = ['/auctions', '/services/delivery', '/services/delivery?kind=collection', '/services/delivery?kind=recovery', '/services/inspection', '/services', '/services/jobs/new', '/services/jobs/synthetic-job', '/services/leads', '/services/delivery/new', '/services/inspection/new', '/auctions/browse', '/auctions/live/synthetic-auction', '/auctions/won/synthetic-auction', '/robots.txt', '/sitemap.xml'];
    for (const route of paths) {
        const start = performance.now(), response = await fetch(web + route, { redirect: 'manual', headers: { 'user-agent': 'Googlebot' }, signal: AbortSignal.timeout(30000) }), text = await response.text(), meta = [...text.matchAll(/<meta\b[^>]*>/gi)].map(m => attributes(m[0])), links = [...text.matchAll(/<link\b[^>]*>/gi)].map(m => attributes(m[0]));
        const row = { route, status: response.status, location: response.headers.get('location'), durationMs: performance.now() - start, bytes: Buffer.byteLength(text), canonical: links.find(l => l.rel === 'canonical')?.href || null, robots: meta.filter(m => ['robots', 'googlebot'].includes(m.name)).map(m => m.content), description: meta.find(m => m.name === 'description')?.content || null, checks: [] };
        function check(name, condition) { row.checks.push({ name, passed: !!condition }); }
        if (route === '/services' || route === '/services/jobs/new') {
            check('permanent exact redirect', response.status === 308);
            check('legacy destination', row.location === (route === '/services' ? '/auctions' : '/auctions#request-services') || row.location === web + (route === '/services' ? '/auctions' : '/auctions#request-services'));
        }
        else {
            check('HTTP200', response.status === 200);
            if (['/auctions', '/services/delivery', '/services/inspection'].some(p => route === p || route.startsWith(p + '?'))) {
                const canonical = route.split('?')[0];
                check('www canonical', row.canonical === 'https://www.carmazium.com' + canonical);
                check('public indexing metadata', !row.robots.some(v => v.includes('noindex')));
                if (route === '/auctions') {
                    check('legacy anchor rendered', /\bid="request-services"/.test(text));
                    const graph = [...text.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)].filter(m => attributes(m[1]).type === 'application/ld+json').map(m => JSON.parse(m[2]));
                    check('page structured data', graph.some(g => JSON.stringify(g).includes('CollectionPage')));
                }
                else
                    check('flag-specific description', mode === 'on' ? /published|price estimates/.test(row.description || '') : /fixed-price quotes/.test(row.description || ''));
            }
            else if (route === '/robots.txt') {
                check('canonical sitemap', text.includes('Sitemap: https://www.carmazium.com/sitemap.xml'));
                check('private disallows', text.includes('Disallow: /dashboard') && text.includes('Disallow: /profile'));
            }
            else if (route === '/sitemap.xml') {
                const urls = [...text.matchAll(/<loc>(.*?)<\/loc>/g)].map(m => m[1]);
                row.sitemapUrls = urls.length;
                fs.writeFileSync(path.join(evidence, 'release-web-' + mode + '-sitemap.xml'), text);
                row.sitemapBodySha256 = hash(text);
                check('www sitemap origin', urls.length > 0 && urls.every(u => new URL(u).origin === 'https://www.carmazium.com'));
                check('public service routes', urls.includes('https://www.carmazium.com/auctions') && urls.includes('https://www.carmazium.com/services/delivery') && urls.includes('https://www.carmazium.com/services/inspection'));
                check('private routes excluded', urls.every(u => !/(\/services\/(?:jobs|leads)|\/auctions\/(?:browse|live|won)|\/dashboard|\/auth|\/profile)/.test(u)));
            }
            else {
                check('private noindex', row.robots.some(v => v.split(/[ ,]+/).includes('noindex')));
                check('no conflicting explicit index', row.robots.every(v => !v.split(/[ ,]+/).includes('index')));
            }
        }
        rows.push(row);
    }
    return rows;
}
const observer = "window.__lab={lcp:null,cls:0,shifts:[],longTasks:[],errors:[],initialVisibility:document.visibilityState,visibilityChanges:[]};document.addEventListener('visibilitychange',()=>window.__lab.visibilityChanges.push({state:document.visibilityState,at:performance.now()}));for(const type of ['largest-contentful-paint','layout-shift','longtask']){try{new PerformanceObserver(list=>{for(const e of list.getEntries()){if(type==='largest-contentful-paint')window.__lab.lcp={startTime:e.startTime,size:e.size,tag:e.element?.tagName};if(type==='layout-shift'&&!e.hadRecentInput){window.__lab.cls+=e.value;window.__lab.shifts.push({value:e.value,start:e.startTime,sources:e.sources.map(s=>({tag:s.node?.tagName,className:s.node?.className,text:s.node?.textContent?.slice(0,80),previous:s.previousRect.toJSON(),current:s.currentRect.toJSON()}))});}if(type==='longtask')window.__lab.longTasks.push({start:e.startTime,duration:e.duration});}}).observe({type,buffered:true});}catch{}}window.addEventListener('error',event=>window.__lab.errors.push(event.message));";
function measurementComplete(metrics) { return metrics.visibility === 'visible' && metrics.initialVisibility === 'visible' && Array.isArray(metrics.visibilityChanges) && !metrics.visibilityChanges.some(entry => entry.state !== 'visible') && Number.isFinite(metrics.fcpMs) && metrics.fcpMs > 0 && Number.isFinite(metrics.lcp?.startTime) && metrics.lcp.startTime > 0; }
async function browserChecks(mode) {
    const data = { samples: [], screens: [] };
    context = (await browser.send('Target.createBrowserContext')).browserContextId;
    ownedContextIds.push(context);
    target = (await browser.send('Target.createTarget', { url: 'about:blank', browserContextId: context })).targetId;
    session = (await browser.send('Target.attachToTarget', { targetId: target, flatten: true })).sessionId;
    await cdp('Page.enable');
    await cdp('Runtime.enable');
    await cdp('Network.enable');
    await cdp('Page.addScriptToEvaluateOnNewDocument', { source: observer });
    await cdp('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
    await cdp('Emulation.setCPUThrottlingRate', { rate: 1 });
    await browser.send('Browser.setPermission', { permission: { name: 'geolocation' }, setting: 'denied', origin: web, browserContextId: context });
    const onMessage = event => { const m = JSON.parse(String(event.data)); if (m.sessionId === session && m.method === 'Fetch.requestPaused') {
        const request = m.params.request, u = new URL(request.url), allowed = [web, api].includes(u.origin) && ['GET', 'HEAD', 'OPTIONS'].includes(request.method);
        if (!allowed)
            report.blockedRequests.push({ mode, method: request.method, origin: u.origin, path: u.pathname });
        cdp(allowed ? 'Fetch.continueRequest' : 'Fetch.failRequest', allowed ? { requestId: m.params.requestId } : { requestId: m.params.requestId, errorReason: 'BlockedByClient' }).catch(() => { });
    } };
    browser.ws.addEventListener('message', onMessage);
    try {
        for (const width of [390, 1440]) {
            await cdp('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: width === 390 ? 3 : 1, mobile: width === 390 });
            for (const route of ['/auctions', '/services/delivery', '/services/inspection']) {
                for (const cache of ['cold', 'warm'])
                    for (let repeat = 0; repeat < (width === 390 ? 3 : 1); repeat++) {
                        await cdp('Network.setCacheDisabled', { cacheDisabled: cache === 'cold' });
                        await cdp('Page.bringToFront');
                        const previousOrigin = await evaluate('performance.timeOrigin');
                        await cdp('Page.navigate', { url: web + route });
                        await until('document.readyState==="complete"&&performance.timeOrigin!==' + previousOrigin);
                        if (mode === 'on' && route !== '/auctions')
                            await until('document.querySelectorAll("a[href*=\\"#service-\\"]").length===20');
                        await new Promise(resolve => setTimeout(resolve, 3000));
                        const metrics = await evaluate('(()=>{const n=performance.getEntriesByType("navigation")[0],r=performance.getEntriesByType("resource"),p=performance.getEntriesByType("paint"),s=window.__lab;return {visibility:document.visibilityState,initialVisibility:s.initialVisibility,visibilityChanges:s.visibilityChanges,navigation:{ttfbMs:n.responseStart,domContentLoadedMs:n.domContentLoadedEventEnd,loadMs:n.loadEventEnd,transferBytes:n.transferSize},fcpMs:p.find(e=>e.name==="first-contentful-paint")?.startTime??null,lcp:s.lcp,cls:s.cls,layoutShifts:s.shifts,longTaskCount:s.longTasks.length,observedBlockingMs:s.longTasks.reduce((a,e)=>a+Math.max(0,e.duration-50),0),resourceCount:r.length,resourceTransferBytes:r.reduce((a,e)=>a+e.transferSize,0),resourceDecodedBytes:r.reduce((a,e)=>a+e.decodedBodySize,0),headings:[...document.querySelectorAll("h1")].map(e=>e.textContent),providerCards:document.querySelectorAll("a[href*=\\\"#service-\\\"]").length,dialogs:document.querySelectorAll("dialog[open],[role=dialog]").length,errors:s.errors};})()');
                        assert.ok(metrics.headings.length, 'Rendered page heading missing');
                        if (mode === 'on' && route !== '/auctions')
                            assert.equal(metrics.providerCards, 20, 'Synthetic inventory did not render');
                        data.samples.push({ route, width, height: 844, cache, cacheMeaning: cache === 'cold' ? 'browser cache disabled' : 'cache enabled; first sample may populate cache', repeat: repeat + 1, validMeasurement: measurementComplete(metrics), ...metrics });
                        console.log('Sample', mode, route, width, cache, repeat + 1, JSON.stringify({ fcp: metrics.fcpMs, lcp: metrics.lcp?.startTime, cls: metrics.cls, cards: metrics.providerCards }));
                    }
                const name = 'release-web-' + mode + '-' + route.replaceAll('/', '-').slice(1) + '-' + width + '.png', image = await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
                fs.writeFileSync(path.join(evidence, name), Buffer.from(image.data, 'base64'));
                data.screens.push(name);
            }
        }
    }
    finally {
        browser.ws.removeEventListener('message', onMessage);
        await browser.send('Target.disposeBrowserContext', { browserContextId: context });
        context = null;
        target = null;
        session = null;
    }
    data.complete = data.samples.every(sample => sample.validMeasurement);
    return data;
}
(async () => {
    try {
        if (fs.existsSync(dir))
            throw Error('Owned snapshot path already exists');
        fs.mkdirSync(snapshot, { recursive: true });
        created = true;
        fs.mkdirSync(evidence, { recursive: true });
        fs.copyFileSync(__filename, path.join(evidence, 'executed-runner.cjs'));
        const archive = path.join(dir, 'source.tar'), paths = ['src', 'public', 'scripts', 'next.config.ts', 'postcss.config.mjs', 'tsconfig.json', 'package.json', 'package-lock.json', 'eslint.config.mjs'];
        await run('git', ['archive', '--format=tar', '--output=' + archive, sha, ...paths], { cwd: root });
        report.archiveSha256 = hash(fs.readFileSync(archive));
        await run('tar', ['-xf', archive, '-C', snapshot]);
        fs.unlinkSync(archive);
        fs.symlinkSync(fs.realpathSync(path.join(root, 'node_modules')), path.join(snapshot, 'node_modules'), 'junction');
        const req = createRequire(path.join(snapshot, 'package.json'));
        report.dependencies = { lockSha256: hash(fs.readFileSync(path.join(snapshot, 'package-lock.json'))), node: process.version, packages: Object.fromEntries(['next', 'react', 'react-dom', 'typescript'].map(name => { const file = req.resolve(name + '/package.json'), raw = fs.readFileSync(file); return [name, { version: JSON.parse(raw).version, packageSha256: hash(raw) }]; })) };
        fs.writeFileSync(path.join(dir, 'fetch-guard.cjs'), "const original=global.fetch;global.fetch=(input,options)=>{const u=new URL(typeof input==='string'||input instanceof URL?input:input.url);if(!['http://127.0.0.1:8139','http://127.0.0.1:8141'].includes(u.origin))throw Error('Offline lab blocked external fetch');return original(input,options)};");
        await startAdapter();
        report.phase = 'adapter-self-check';
        const preflight = await fetch(api + '/services/marketplace/providers', { method: 'OPTIONS', headers: { Origin: web, 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'content-type,x-client-info' } });
        assert.equal(preflight.headers.get('access-control-allow-origin'), web);
        assert.equal(preflight.headers.get('access-control-allow-credentials'), 'true');
        const synthetic = await (await fetch(api + '/services/marketplace/providers?category=delivery')).json();
        assert.equal(synthetic.data.items.length, 20);
        const rejected = await fetch(api + '/mutation-self-check', { method: 'POST' });
        assert.equal(rejected.status, 405);
        report.adapterSafety = { credentialedCors: true, renderableProviderCount: 20, mutationRejectedStatus: 405 };
        const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => ['PATH', 'PATHEXT', 'SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR', 'TEMP', 'TMP', 'COMSPEC', 'NUMBER_OF_PROCESSORS'].includes(key.toUpperCase())));
        const cdpPort = process.env.TRADEXCHANGE_QA_CDP_PORT || '9223';
        if (!/^\d{1,5}$/.test(cdpPort) || Number(cdpPort) < 1 || Number(cdpPort) > 65535) throw Error('Invalid loopback CDP port');
        const version = await (await fetch('http://127.0.0.1:' + cdpPort + '/json/version')).json();
        const debuggerUrl = new URL(version.webSocketDebuggerUrl);
        if (debuggerUrl.protocol !== 'ws:' || debuggerUrl.hostname !== '127.0.0.1' || debuggerUrl.port !== cdpPort) throw Error('CDP must remain on selected loopback port');
        report.browserEndpoint = { port: Number(cdpPort), ownedLauncher: process.env.TRADEXCHANGE_QA_CDP_PORT !== undefined };
        browser = await connect(version.webSocketDebuggerUrl);
        report.browser = await browser.send('Browser.getVersion');
        for (const mode of modes) {
            const flags = { NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1', NEXT_PUBLIC_API_URL: api, NEXT_PUBLIC_WS_URL: api, NEXT_PUBLIC_SUPABASE_URL: api, NEXT_PUBLIC_SUPABASE_ANON_KEY: 'offline-lab-not-a-real-key', NEXT_PUBLIC_TRADEXCHANGE_MARKETPLACE_ENABLED: String(mode === 'on'), NEXT_PUBLIC_TRADEXCHANGE_PROVIDER_DRAFTS_ENABLED: 'false', NEXT_PUBLIC_TRADEXCHANGE_DISCOVERY_GEOGRAPHY_ENABLED: 'false' };
            const env = { ...cleanEnv, ...flags, NODE_OPTIONS: '--max-old-space-size=4096 --require "' + path.join(dir, 'fetch-guard.cjs').replaceAll('\\', '/') + '"' }, record = { mode, flags, buildStartedAt: new Date().toISOString() };
            report.builds.push(record);
            report.phase = mode + '-build';
            save();
            console.log('Building exact candidate with marketplace', mode);
            const start = performance.now();
            await run(process.execPath, [path.join(snapshot, 'node_modules/next/dist/bin/next'), 'build', '--webpack'], { cwd: snapshot, env }, 'release-web-' + mode + '-build.txt');
            record.buildDurationMs = performance.now() - start;
            record.buildId = fs.readFileSync(path.join(snapshot, '.next/BUILD_ID'), 'utf8').trim();
            record.routesManifestSha256 = hash(fs.readFileSync(path.join(snapshot, '.next/routes-manifest.json')));
            report.phase = mode + '-http';
            await startServer(env, mode);
            record.http = await httpCheck(mode);
            save();
            report.phase = mode + '-browser';
            record.browser = await browserChecks(mode);
            await stopServer();
            save();
            fs.rmSync(path.join(snapshot, '.next'), { recursive: true, force: true });
        }
        report.status = !report.builds.every(b => b.http.every(row => row.checks.every(c => c.passed))) ? 'http-checks-failed' : report.builds.every(b => b.browser.complete) ? 'http-checks-passed' : 'measurement-incomplete';
        report.finishedAt = new Date().toISOString();
        save();
        console.log('Lab complete:', report.status);
        if (report.status !== 'http-checks-passed')
            process.exitCode = 1;
    }
    catch (error) {
        report.status = 'failed';
        report.error = String(error.stack || error);
        save();
        console.error(error);
        process.exitCode = 1;
    }
    finally {
        const cleanup = { ownedSnapshotRemoved: false, previewStopped: false, adapterStopped: false, browserContextDisposed: false, ownedContextIds: [...ownedContextIds], errors: [] };
        const attempt = async (name, action) => { try {
            await action();
            return true;
        }
        catch (error) {
            cleanup.errors.push(name + ': ' + String(error.message || error));
            return false;
        } };
        cleanup.previewStopped = await attempt('preview', () => stopServer());
        await attempt('browser contexts', async () => { if (context && browser) {
            await browser.send('Target.disposeBrowserContext', { browserContextId: context });
            context = null;
        } if (browser) {
            const current = await browser.send('Target.getBrowserContexts');
            cleanup.remainingOwnedContextIds = ownedContextIds.filter(id => current.browserContextIds.includes(id));
            assert.equal(cleanup.remainingOwnedContextIds.length, 0, 'Owned browser context still exists');
        } cleanup.browserContextDisposed = true; });
        browser?.ws.close();
        cleanup.adapterStopped = await attempt('adapter', async () => { if (adapter?.listening)
            await new Promise((resolve, reject) => { adapter.close(error => error ? reject(error) : resolve()); adapter.closeAllConnections(); }); assert.ok(!adapter?.listening, 'Owned adapter is still listening'); });
        if (cleanup.previewStopped)
            await attempt('snapshot', async () => { if (created)
                fs.rmSync(dir, { recursive: true, force: true }); cleanup.ownedSnapshotRemoved = !fs.existsSync(dir); assert.ok(cleanup.ownedSnapshotRemoved, 'Owned snapshot remains'); });
        report.cleanup = cleanup;
        if (!cleanup.previewStopped || !cleanup.adapterStopped || !cleanup.browserContextDisposed || !cleanup.ownedSnapshotRemoved || cleanup.errors.length) {
            report.status = 'cleanup-unconfirmed';
            process.exitCode = 1;
        }
        save();
        console.log('Owned cleanup:', JSON.stringify(cleanup));
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
