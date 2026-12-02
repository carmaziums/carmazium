import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
function sections(file){const s=fs.readFileSync(file,'utf8');const start=s.indexOf('const SECTIONS: LegalSection[] = [')+'const SECTIONS: LegalSection[] = '.length;const end=s.indexOf('\n]',start)+2;return JSON.parse(JSON.stringify(vm.runInNewContext('('+s.slice(start,end)+')',{p:text=>({type:'p',text}),ul:items=>({type:'ul',items}),callout:(tone,text)=>({type:'callout',tone,text})})));}
test('all 83 legal sections match on web, native and the immutable acceptance document',()=>{
 const web=sections('src/app/terms/page.tsx');const native=sections('carmazium app/carmazium app/src/data/termsSections.ts');assert.equal(web.length,83);assert.deepEqual(native,web);
 const text=web.map(s=>s.num+'. '+s.title+'\n'+s.blocks.map(b=>b.text||b.items?.map(i=>typeof i==='string'?i:i.term+': '+i.def).join('\n')||[b.title,...b.lines].join('\n')).join('\n\n')).join('\n\n');
 const literal=fs.readFileSync('backend/src/terms/terms-document.ts','utf8').split('export const TERMS_DOCUMENT = ')[1].trim().slice(0,-1);assert.equal(JSON.parse(literal),'CarMazium Terms and Conditions - 29 November 2026\n\n'+text);
});
