// Local-only review of actual assets; no application/database routes are served.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const modelDir = path.join(root, 'public/assets/3D/v2');
const threeDir = process.env.CARMAZIUM_QA_THREE_DIR || path.join(root, 'node_modules/three');
const port = Number(process.env.CARMAZIUM_QA_3D_PORT || 8765);
http.createServer((request, response) => {
  const pathname = new URL(request.url, 'http://127.0.0.1').pathname;
  response.setHeader('Cache-Control', 'no-store');
  if (pathname === '/models') {
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify(fs.readdirSync(modelDir).filter(file => /^[a-z0-9-]+\.glb$/.test(file)).map(file => file.slice(0, -4))));
    return;
  }
  let file;
  if (pathname === '/' || pathname === '/preview.html') file = path.join(__dirname, 'preview.html');
  else if (pathname === '/preview-entry.js') file = path.join(__dirname, 'preview-entry.js');
  else if (/^\/models\/[a-z0-9-]+\.glb$/.test(pathname)) file = path.join(modelDir, path.basename(pathname));
  else if (pathname.startsWith('/three/') && pathname.endsWith('.js')) {
    const candidate = path.resolve(threeDir, pathname.slice(7));
    if (candidate.startsWith(path.resolve(threeDir) + path.sep)) file = candidate;
  }
  if (!file || !fs.existsSync(file)) { response.writeHead(404); response.end('Not found'); return; }
  response.setHeader('Content-Type', file.endsWith('.html') ? 'text/html' : file.endsWith('.glb') ? 'model/gltf-binary' : 'text/javascript');
  fs.createReadStream(file).pipe(response);
}).listen(port, '127.0.0.1', () => console.log(`Original model review: http://127.0.0.1:${port}`));
