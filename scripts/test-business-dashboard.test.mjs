import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const code=ts.transpileModule(read('src/lib/dashboardPreferences.ts'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const lib={};runInNewContext(code,{exports:lib});
const plain=v=>JSON.parse(JSON.stringify(v));
test('legacy layouts survive the extended preference parser',()=>{assert.deepEqual(plain(lib.parseDashboardPreferences('{"order":["dealer-stock"],"hidden":["dealer-auctions"]}')),{order:['dealer-stock'],hidden:['dealer-auctions']})});
test('colour size metric and removal choices survive a round trip',()=>{const p={order:['dealer-stock'],hidden:[],removed:['dealer-auctions'],appearance:{'dealer-stock':{theme:'rose',size:'wide',metric:'allListings'}}};assert.deepEqual(plain(lib.parseDashboardPreferences(JSON.stringify(p))),p)});
test('keyboard and touch moves preserve hidden, removed and appearance preferences',()=>{const p={order:['a','b'],hidden:['b'],removed:['c'],appearance:{a:{theme:'teal'}}};assert.deepEqual(plain(lib.moveDashboardItem(p,['a','b'],'b',-1)),{...p,order:['b','a']});assert.deepEqual(plain(lib.moveDashboardItem(p,['a','b'],'a',-1)),p)});
test('saved order cannot introduce unauthorised cards',()=>{assert.deepEqual(plain(lib.orderDashboardItems([{id:'allowed'}],{order:['admin','allowed'],hidden:[]})),[{id:'allowed'}])});
test('all business cards reuse existing native destinations and web routes',()=>{const cards=JSON.parse(read('src/data/businessDashboardCards.json'));const native=read('carmazium app/carmazium app/src/navigation/MainStackNavigator.tsx');for(const c of cards){assert.match(c.href,/^\/(dashboard|profile)/);if(c.stackScreen)assert.ok(native.includes(`name="${c.stackScreen}"`),c.stackScreen);assert.ok(!/post-job|find-jobs|job-feed/.test(c.href));assert.ok(c.metrics.includes('open'))}});
test('shared client hook and parser stay identical across native and web',()=>{for(const name of ['dashboardPreferences','useBusinessDashboard'])assert.equal(read(`src/lib/${name}.ts`),read(`carmazium app/carmazium app/src/lib/${name}.ts`))});
test('compact grid fits all requested widths and keeps large-text editing usable',()=>{
 for(const [viewport,columns] of [[320,2],[360,2],[390,2],[430,2],[768,3],[1024,4],[1440,5]]){
  const available=Math.min(viewport,1152)-40;
  assert.equal(lib.dashboardColumnCount(available),columns,String(viewport));
  const tile=Math.floor((available-10*(columns-1))/columns);
  assert.ok(tile*columns+10*(columns-1)<=available);
 }
 assert.equal(lib.dashboardColumnCount(280,2),1);
 assert.equal(lib.dashboardColumnCount(280,1,true),1);
 assert.equal(lib.dashboardColumnCount(1100,1,true),3);
});
