#!/usr/bin/env node
// Package exact native assets/runtime for loopback review; no live APIs or credentials.
import { readFileSync, existsSync } from 'node:fs';
import { mkdir, writeFile, copyFile } from 'node:fs/promises';
import { dirname, resolve, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import ts from 'typescript';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const native = join(root, 'carmazium app/carmazium app/src');
const outArg = process.argv.indexOf('--out');
const out = resolve(outArg < 0 ? '/tmp/carmazium-native-viewer-preview' : process.argv[outArg + 1]);
if (out === root || out.startsWith(root + sep)) throw Error('Write the local QA bundle outside the source checkout.');
const modules = new Map();
function compile(file) {
  file = resolve(file);
  const id = relative(native, file).split(sep).join('/');
  if (modules.has(id)) return id;
  const code = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020,
  } }).outputText;
  const imports = {};
  modules.set(id, { code, imports });
  for (const match of code.matchAll(/require\("([^"]+)"\)/g)) {
    if (!match[1].startsWith('.')) throw Error('A live/native dependency entered the preview: ' + match[1]);
    const dependency = resolve(dirname(file), match[1] + '.ts');
    if (!dependency.startsWith(native + sep) || !existsSync(dependency)) throw Error('Unsupported preview import: ' + dependency);
    imports[match[1]] = compile(dependency);
  }
  return id;
}
const entry = compile(join(native, 'lib/nativeDamageViewerBridge.ts'));
const registryEntry = compile(join(native, 'lib/damageModelRegistry.generated.ts'));
const factories = [...modules.entries()].map(([id, item]) => `${JSON.stringify(id)}:[function(require,module,exports){\n${item.code}\n},${JSON.stringify(item.imports)}]`).join(',\n');
const bundled = `(function(){'use strict';const modules={${factories}},cache={};function load(id){if(cache[id])return cache[id].exports;const item=modules[id];if(!item)throw Error('Missing QA module');const module={exports:{}};cache[id]=module;item[0](name=>load(item[1][name]),module,module.exports);return module.exports;}window.CMNativeBridge=load(${JSON.stringify(entry)});window.CMNativeModels=load(${JSON.stringify(registryEntry)}).DAMAGE_MODEL_DEFINITIONS;})();\n`;
const evaluated = { window: {} };
new Function('window', bundled)(evaluated.window);
const definitions = evaluated.window.CMNativeModels;
await mkdir(join(out, 'models'), { recursive: true });
const hashes = {};
for (const [id, model] of Object.entries(definitions)) {
  const file = join(native, 'assets/3d/v2', id + '.glb');
  const bytes = readFileSync(file);
  const hash = createHash('sha256').update(bytes).digest('hex');
  if (hash !== model.sha256 || bytes.length !== model.byteSize) throw Error('Native asset differs from frozen catalogue: ' + id);
  await copyFile(file, join(out, 'models', id + '.glb'));
  hashes[id] = hash;
}
const sourceFiles = ['assets/3d/viewer-v2.html', 'assets/3d/three-bundle.txt', 'lib/nativeDamageViewerBridge.ts', 'lib/damageMarkers.ts'];
const sourceHashes = Object.fromEntries(sourceFiles.map(file => [file, createHash('sha256').update(readFileSync(join(native, file))).digest('hex')]));
await Promise.all([
  writeFile(join(out, 'bridge.js'), bundled),
  copyFile(join(native, 'assets/3d/viewer-v2.html'), join(out, 'viewer-template.html')),
  copyFile(join(native, 'assets/3d/three-bundle.txt'), join(out, 'three-bundle.txt')),
  copyFile(join(here, 'native-viewer-preview.html'), join(out, 'index.html')),
  copyFile(join(here, 'native-viewer-preview.js'), join(out, 'preview.js')),
  copyFile(join(here, 'native-viewer-preview-server.cjs'), join(out, 'server.cjs')),
  writeFile(join(out, 'build-info.json'), JSON.stringify({ sourceHashes, modelHashes: hashes, models: Object.keys(hashes).length, threeRevision: '169', localOnly: true }, null, 2) + '\n'),
]);
console.log(JSON.stringify({ out, models: Object.keys(hashes).length, bytes: Object.values(definitions).reduce((sum, model) => sum + model.byteSize, 0), start: `node ${join(out, 'server.cjs')}` }));
