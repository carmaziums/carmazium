import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
const root = resolve(import.meta.dirname, '../../..');
const require = createRequire(import.meta.url);
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
function evaluate(source) {
  const exports = {};
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  runInNewContext(code, { exports, require: name => {
    if (name === 'react/jsx-runtime') return require(name);
    if (name === 'next/link') return { default: ({ children, ...props }) => React.createElement('a', props, children), __esModule: true };
    if (name === 'lucide-react') return new Proxy({}, { get: () => () => null });
    throw Error('Unreviewed content dependency: ' + name);
  } });
  return exports;
}
const pages = { privacy: 'privacy-policy', partner: 'become-a-partner', warrantyTerms: 'services/warranty/terms' };
const output = resolve(import.meta.dirname, '../src/data/nativeDocuments.ts');
const manifestPath = resolve(import.meta.dirname, '../src/data/nativePrivacyManifest.json');
const checkPrivacy = process.argv.includes('--check-privacy');
const privacyOnly = checkPrivacy || process.argv.includes('--privacy-only');
const previous = privacyOnly ? evaluate(readFileSync(output, 'utf8')) : null;
const documents = { ...(previous?.nativeDocuments ?? {}), ...Object.fromEntries(Object.entries(pages).filter(([key]) => !privacyOnly || key === 'privacy').map(([key, page]) => {
  const source = readFileSync(resolve(root, 'src/app', page, 'page.tsx'), 'utf8');
  return [key, renderToStaticMarkup(React.createElement(evaluate(source).default))];
})) };
const sha256 = text => createHash('sha256').update(text).digest('hex');
const privacyManifest = {
  schemaVersion: 1,
  sourcePath: 'src/app/privacy-policy/page.tsx',
  sourceSha256: sha256(readFileSync(resolve(root, 'src/app/privacy-policy/page.tsx'), 'utf8')),
  bundledHtmlSha256: sha256(documents.privacy),
};
if (checkPrivacy) {
  const recorded = JSON.parse(readFileSync(manifestPath, 'utf8'));
  if (previous.nativeDocuments.privacy !== documents.privacy || JSON.stringify(recorded) !== JSON.stringify(privacyManifest)) {
    throw Error('Bundled native privacy content or its fingerprint is stale. Review the web disclosure, then run scripts/sync-native-documents.mjs --privacy-only.');
  }
} else {
  const partners = previous?.nativePartners ?? evaluate(readFileSync(resolve(root, 'src/lib/businessSpotlights.ts'), 'utf8')).businessSpotlights;
  let bodyTypes = previous?.nativeBodyTypes;
  if (!privacyOnly) {
    const bodySource = readFileSync(resolve(root, 'src/app/used-car-types/page.tsx'), 'utf8');
    const bodyStart = bodySource.indexOf('const BODY_TYPES =');
    const bodyEnd = bodySource.indexOf('\n]', bodyStart) + 2;
    bodyTypes = evaluate(bodySource.slice(bodyStart, bodyEnd) + '; export { BODY_TYPES };').BODY_TYPES;
  }
  writeFileSync(output, '// Generated from the website by scripts/sync-native-documents.mjs. Do not edit by hand.\nexport const nativeDocuments = ' + JSON.stringify(documents) + ';\nexport const nativePartners = ' + JSON.stringify(partners) + ';\nexport const nativeBodyTypes = ' + JSON.stringify(bodyTypes) + ';\n');
  writeFileSync(manifestPath, JSON.stringify(privacyManifest, null, 2) + '\n');
}
