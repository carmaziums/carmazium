#!/usr/bin/env node
// Build actual application components for isolated loopback QA. No environment files are loaded.
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve, dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const require = createRequire(join(root, 'package.json'));
const outFlag = process.argv.indexOf('--out');
const out = resolve(outFlag >= 0 ? process.argv[outFlag + 1] : join(tmpdir(), 'carmazium-seller-preview'));
if (out === root || out.startsWith(root + sep)) throw Error('Put the QA build outside the repository; no production debug route is created.');
let esbuild;
try { esbuild = require('esbuild'); } catch {
  if (!process.env.CARMAZIUM_QA_TOOLING_DIR) {
    throw Error('esbuild is unavailable. Install esbuild@0.25.12 in an isolated directory and set CARMAZIUM_QA_TOOLING_DIR to that directory.');
  }
  esbuild = createRequire(join(resolve(process.env.CARMAZIUM_QA_TOOLING_DIR), 'package.json'))('esbuild');
}
await mkdir(out, { recursive: true });
const built = await esbuild.build({
  absWorkingDir: root,
  entryPoints: { app: join(here, 'seller-preview-entry.tsx') },
  outdir: out,
  bundle: true,
  splitting: true,
  format: 'esm',
  platform: 'browser',
  target: ['chrome115'],
  jsx: 'automatic',
  sourcemap: !process.argv.includes('--no-sourcemap'),
  minify: process.argv.includes('--minify'),
  metafile: true,
  chunkNames: 'chunks/[name]-[hash]',
  define: { 'process.env.NODE_ENV': '"development"' },
  alias: {
    '@/lib/supabase': join(here, 'seller-preview-supabase.ts'),
    'next/dynamic': join(here, 'seller-preview-dynamic.tsx'),
    'next/image': join(here, 'seller-preview-image.tsx'),
    '@': join(root, 'src'),
  },
  logLevel: 'warning',
});
const inputs = Object.keys(built.metafile.inputs);
const forbidden = inputs.filter(file => /src\/(?:lib\/(?:supabase|apiClient|damageApi|listingApi)|contexts\/AuthContext)\.[jt]sx?$/.test(file)
  || /node_modules\/(?:@supabase|@stripe|socket\.io-client)\//.test(file));
if (forbidden.length) throw Error('Live service modules entered the QA bundle: ' + forbidden.join(', '));
const expected = [
  'src/components/listing/VehicleDamageMapper.tsx',
  'src/components/listing/ThreeDVehicleViewer.tsx',
  'src/components/listing/ReferenceVehicleViewer.tsx',
  'src/lib/sellerDamageEvidence.ts',
];
for (const file of expected) if (!inputs.includes(file)) throw Error('Actual component is missing from the QA bundle: ' + file);

const postcss = require('postcss');
const tailwind = require('@tailwindcss/postcss');
const globalCssPath = join(root, 'src/app/globals.css');
const globalCss = await readFile(globalCssPath, 'utf8');
const styles = await postcss([tailwind({ base: root, optimize: false })]).process(
  globalCss + '\n@source "' + here.replaceAll('\\', '/') + '";\n', { from: globalCssPath },
);
await writeFile(join(out, 'preview.css'), styles.css + '\n' + await readFile(join(here, 'seller-preview.css'), 'utf8'));
await copyFile(join(here, 'seller-preview.html'), join(out, 'index.html'));
await copyFile(join(here, 'seller-preview-photo.svg'), join(out, 'photo.svg'));
await mkdir(join(out, 'fixtures/draco'), { recursive: true });
for (const name of ['draco_decoder.js', 'draco_wasm_wrapper.js', 'draco_decoder.wasm']) {
  const file = join(root, 'node_modules/three/examples/jsm/libs/draco/gltf', name);
  if (existsSync(file)) await copyFile(file, join(out, 'fixtures/draco', name));
}
const sourceHashes = Object.fromEntries(await Promise.all(expected.map(async file => [file,
  createHash('sha256').update(await readFile(join(root, file))).digest('hex')])));
await writeFile(join(out, 'build-info.json'), JSON.stringify({
  builtAt: new Date().toISOString(), esbuildVersion: esbuild.version,
  actualComponentInputs: expected, sourceHashes,
  adapters: ['next/dynamic', 'next/image', 'Supabase uploadImage fixture'],
  network: 'Loopback assets only; no live API, authentication or payment modules.',
  outputFiles: Object.keys(built.metafile.outputs).map(file => relative(out, resolve(root, file))),
}, null, 2) + '\n');
console.log('Seller preview built at ' + out);
console.log('Run: CARMAZIUM_QA_SELLER_BUILD=' + out + ' node scripts/3d/seller-preview-server.cjs');
