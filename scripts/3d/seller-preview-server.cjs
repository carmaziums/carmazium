// Loopback-only static QA server. No application, account, database or mutation route exists.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const root = path.resolve(process.env.CARMAZIUM_QA_REPO_ROOT || path.join(__dirname, '../..'));
const build = path.resolve(process.env.CARMAZIUM_QA_SELLER_BUILD || path.join(os.tmpdir(), 'carmazium-seller-preview'));
const modelDir = path.resolve(process.env.CARMAZIUM_QA_V2_DIR || path.join(root, 'public/assets/3D/v2'));
const legacyDir = path.resolve(process.env.CARMAZIUM_QA_LEGACY_DIR || path.join(root, 'public/assets/3D'));
const legacyFiles = ['2020_volkswagen_polo__jetta_va3.glb', '2023_volkswagen_polo_gti.glb', 'bmw_x7_m60i.glb'];
const port = Number(process.env.CARMAZIUM_QA_SELLER_PORT || 8766);
if (!Number.isInteger(port) || port < 0 || port > 65535) throw Error('Invalid local QA port.');
if (!fs.existsSync(path.join(build, 'index.html'))) throw Error('Build the isolated seller preview before starting this server.');

// Tiny original RGBE lighting fixture. This substitutes only the legacy remote city HDR asset.
const neutralHdr = Buffer.concat([
  Buffer.from('#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 2 +X 4\n'),
  Buffer.from([190, 210, 230, 128, 190, 210, 230, 128, 190, 210, 230, 128, 190, 210, 230, 128,
    90, 90, 95, 128, 90, 90, 95, 128, 90, 90, 95, 128, 90, 90, 95, 128]),
]);
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.map': 'application/json',
  '.glb': 'model/gltf-binary', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.hdr': 'application/octet-stream' };

const server = http.createServer((request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('Content-Security-Policy', [
    "default-src 'self'", "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:", "connect-src 'self' data: blob:", "worker-src 'self' blob:",
    "font-src 'self' data:", "object-src 'none'", "base-uri 'none'", "form-action 'none'",
  ].join('; '));
  if (!['GET', 'HEAD'].includes(request.method)) {
    response.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain' });
    response.end('The local QA server accepts no mutations.'); return;
  }
  let pathname;
  try { pathname = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname); }
  catch { response.writeHead(400); response.end('Invalid local resource path.'); return; }
  if (pathname === '/__qa/status') {
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify({
      liveServices: false, readOnlyServer: true, fixturePhoto: true, legacyLighting: 'Local neutral fixture',
      v2ModelCount: fs.existsSync(modelDir) ? fs.readdirSync(modelDir).filter(file => /^[a-z0-9-]+\.glb$/.test(file)).length : 0,
      legacyAssets: Object.fromEntries(legacyFiles.map(file => [file, fs.existsSync(path.join(legacyDir, file))])),
    }, null, 2)); return;
  }
  if (pathname === '/__fixture/neutral-environment.hdr') {
    response.setHeader('Content-Type', 'application/octet-stream');
    response.setHeader('Content-Length', neutralHdr.length);
    response.end(request.method === 'HEAD' ? undefined : neutralHdr); return;
  }
  let file;
  if (pathname === '/' || pathname === '/seller-preview.html') file = path.join(build, 'index.html');
  else if (pathname === '/__fixture/photo.svg') file = path.join(build, 'photo.svg');
  else if (pathname === '/__qa/build-info') file = path.join(build, 'build-info.json');
  else if (pathname.startsWith('/bundle/')) {
    const candidate = path.resolve(build, pathname.slice('/bundle/'.length));
    if (candidate.startsWith(build + path.sep) && ['.js', '.css', '.map', '.json'].includes(path.extname(candidate))) file = candidate;
  } else if (/^\/assets\/3D\/v2\/[a-z0-9-]+\.glb$/.test(pathname)) {
    file = path.join(modelDir, path.basename(pathname));
  } else if (pathname.startsWith('/assets/3D/') && legacyFiles.includes(path.basename(pathname))) {
    file = path.join(legacyDir, path.basename(pathname));
  } else if (/^\/__fixture\/draco\/(draco_decoder\.js|draco_wasm_wrapper\.js|draco_decoder\.wasm)$/.test(pathname)) {
    file = path.join(build, 'fixtures/draco', path.basename(pathname));
  }
  if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    response.writeHead(404, { 'Content-Type': 'text/plain' });
    response.end('Local QA resource is unavailable. No external fallback was requested.'); return;
  }
  response.setHeader('Content-Type', mime[path.extname(file)] || 'application/octet-stream');
  response.setHeader('Content-Length', fs.statSync(file).size);
  if (request.method === 'HEAD') { response.end(); return; }
  fs.createReadStream(file).pipe(response);
});
server.listen(port, '127.0.0.1', () => console.log('Local seller review: http://127.0.0.1:' + server.address().port));
