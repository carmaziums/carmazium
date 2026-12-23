import {execFileSync,spawnSync} from 'node:child_process';
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {resolve,relative,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
const here=dirname(fileURLToPath(import.meta.url));
const root=resolve(here,'../../..');
const ref=process.env.TRADEXCHANGE_UI_SOURCE||'46cc6561fe952c633247c5f484f166e00bb43ace';
function show(file){return execFileSync('git',['show',ref+':'+file],{cwd:root,encoding:'utf8'});}
const base='carmazium app/carmazium app/';
const fixture=show(base+'scripts/test-native-marketplace-journey.test.mjs');
const boundary=fixture.indexOf('async function openQuote(h)');
if(boundary<0)throw Error('Fixture boundary changed');
let prefix=fixture.slice(0,boundary);
const anchor="readFileSync(file,'utf8')";
if(prefix.split(anchor).length!==2)throw Error('Fixture loader changed');
prefix=prefix.replace(anchor,'readExactSource(file)');
const injected=
"import {execFileSync} from 'node:child_process';\n"+
"import {relative} from 'node:path';\n"+
"const exactRef="+JSON.stringify(ref)+";\n"+
"const exactRoot=resolve(dirname(fileURLToPath(import.meta.url)),'../../..');\n"+
"function readExactSource(file){return execFileSync('git',['show',exactRef+':'+relative(exactRoot,file).replaceAll('\\\\','/')],{cwd:exactRoot,encoding:'utf8'});}\n";
const tests=String.raw`
const picker=(h,title)=>h.renderer.root.findAllByType('Picker').find(n=>n.props.title===title);
const contains=(p,category)=>p?.props.options.some(x=>x.includes(category));
for(const [category,blocked,allowed] of [
 ['delivery','inspection',['delivery','collection','recovery']],
 ['inspection','delivery',['inspection']],
 ['inspection','collection',['inspection']],
 ['inspection','recovery',['inspection']],
]){
 test('signed-in directory must omit disabled '+blocked+' from '+category,async t=>{
  const h=await harness(t,{category,props:{allowedCategories:allowed}});
  const p=picker(h,'Service');assert.ok(p);
  assert.equal(contains(p,blocked),false,'Disabled category remains selectable');
 });
}
test('signed-in profile must omit disabled inspection from transport context',async t=>{
 const h=await harness(t,{category:'delivery',props:{allowedCategories:['delivery','collection','recovery']}});
 await h.press('View provider and get quote');
 const p=picker(h,'Business service');assert.ok(p);
 assert.equal(contains(p,'inspection'),false,'Disabled category remains selectable on profile');
});
test('guest public browsing still has sign-in gate',async t=>{
 const h=await harness(t,{signedIn:false});
 assert.ok(h.button('Sign in to compare prices'));
 assert.equal(h.button('Compare journey prices'),undefined);
 await h.press('View provider and get quote');
 assert.ok(h.button('Sign in to calculate and book'));
 assert.equal(h.calls.some(c=>c.method==='POST'),false);
});
`;
const file=resolve(here,'.ui-switch-diagnostic-'+randomUUID()+'.mjs');
try{
 writeFileSync(file,injected+prefix+tests,{flag:'wx'});
 const result=spawnSync(process.execPath,['--test',file],{cwd:resolve(here,'..'),stdio:'inherit'});
 if(result.error)throw result.error;
 process.exitCode=result.status??1;
}finally{unlinkSync(file);}
