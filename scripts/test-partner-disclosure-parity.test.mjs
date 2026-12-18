import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const hash=s=>createHash('sha256').update(s).digest('hex');
const paths=['src/lib/partnerDisclosure.ts','backend/src/listings/partner-disclosure.ts','carmazium app/carmazium app/src/lib/partnerDisclosure.ts'];
test('web, native and backend bind the same immutable disclosure and linked notice sources',()=>{
 const source=read(paths[0]); for(const p of paths)assert.equal(read(p),source);
 const manifest=JSON.parse(source.match(/PARTNER_DISCLOSURE = (.+) as const;/)[1]);
 const sha=source.match(/PARTNER_DISCLOSURE_SHA256 = "([a-f0-9]{64})"/)[1];
 assert.equal(hash(JSON.stringify(manifest)),sha);
 assert.equal(manifest.webPrivacySourceSha256,hash(read('src/app/privacy-policy/page.tsx')));
 assert.equal(manifest.nativePrivacySourceSha256,hash(read('carmazium app/carmazium app/src/screens/main/PrivacyPolicyScreen.tsx')));
 assert.equal(manifest.termsVersion,'2026-11-29');
 for(const p of ['src/components/listing/ListingWizard.tsx','carmazium app/carmazium app/src/screens/sell/SellCarFlowScreen.tsx']){
  const s=read(p);assert.match(s,/PARTNER_DISCLOSURE.text/);assert.match(s,/partnerDisclosureVersion:/);assert.match(s,/partnerDisclosureSha256:/);assert.match(s,/partnerDisclosureChannel:/);
 }
});

test('source notice is included in the existing web and native declaration',()=>{
 const manifest=JSON.parse(read(paths[0]).match(/PARTNER_DISCLOSURE = (.+) as const;/)[1]);
 assert.equal(manifest.version,'2026-11-30.1');
 assert.equal(manifest.partnerPrivacyUrl,'https://www.simpledms.co.uk/privacy#carmazium-buysmart');
 for(const text of ['SimpleDMS BuySmart','protected matching','36 months from issue','Photographs are used only in the current-live display','including objection']) assert.ok(manifest.text.includes(text));
 for(const p of ['src/components/listing/ListingWizard.tsx','carmazium app/carmazium app/src/screens/sell/SellCarFlowScreen.tsx']) assert.match(read(p),/PARTNER_DISCLOSURE.partnerPrivacyUrl/);
});

test('the native privacy fingerprint covers the actual bundled disclosure content',()=>{
 // The existing receipt manifest is immutable and identifies its original
 // source wrapper. Also validate the current content the native screen renders.
 const source=read('carmazium app/carmazium app/src/data/nativeDocuments.ts');
 const privacy=JSON.parse(source.match(/export const nativeDocuments = (.+);/)[1]).privacy;
 const manifest=JSON.parse(read('carmazium app/carmazium app/src/data/nativePrivacyManifest.json'));
 assert.equal(manifest.schemaVersion,1);
 assert.equal(manifest.sourcePath,'src/app/privacy-policy/page.tsx');
 assert.equal(manifest.sourceSha256,hash(read(manifest.sourcePath)));
 assert.equal(manifest.bundledHtmlSha256,hash(privacy));
 execFileSync(process.execPath,[fileURLToPath(new URL('../carmazium app/carmazium app/scripts/sync-native-documents.mjs',import.meta.url)),'--check-privacy']);
});
