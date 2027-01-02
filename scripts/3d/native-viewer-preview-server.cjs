// Self-contained loopback server. No proxy, API calls, authentication or writes.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const root = __dirname;
const port = Number(process.env.CARMAZIUM_NATIVE_QA_PORT || 8768);
const files = new Set(['index.html', 'preview.js', 'bridge.js', 'viewer-template.html', 'three-bundle.txt', 'build-info.json']);
http.createServer((request, response) => {
  const pathname = new URL(request.url, 'http://127.0.0.1').pathname;
  const name = pathname === '/' ? 'index.html' : pathname.slice(1);
  if (!files.has(name) && !/^models\/[a-z0-9-]+-v1\.glb$/.test(name)) {
    response.writeHead(404); response.end('Not found'); return;
  }
  const file = path.join(root, name);
  if (!fs.existsSync(file)) { response.writeHead(404); response.end('Not found'); return; }
  const type = name.endsWith('.html') ? 'text/html' : name.endsWith('.js') ? 'text/javascript' : name.endsWith('.json') ? 'application/json' : name.endsWith('.glb') ? 'model/gltf-binary' : 'text/plain';
  response.setHeader('Content-Type', type + (type.startsWith('text/') ? '; charset=utf-8' : ''));
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  fs.createReadStream(file).pipe(response);
}).listen(port, '127.0.0.1', () => console.log(`Native Three169 viewer review: http://127.0.0.1:${port}`));
