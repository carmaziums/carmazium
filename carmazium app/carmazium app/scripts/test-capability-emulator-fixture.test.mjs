import assert from 'node:assert/strict';
import {test} from 'node:test';
import {spawnSync} from 'node:child_process';
import {readFileSync,rmSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import ts from 'typescript';
const script=fileURLToPath(new URL('./capability-documents-emulator-fixture.mjs',import.meta.url));
for(const theme of ['light','dark'])test('isolated native capability fixture generates parseable '+theme+' screen without starting Metro',()=>{
 let workspace;
 try{
  const run=spawnSync(process.execPath,[script,'--prepare-only',...(theme==='dark'?['--dark']:[])],{encoding:'utf8',timeout:30000});
  assert.equal(run.status,0,run.stderr);
  const info=JSON.parse(run.stdout.trim());workspace=info.workspace;assert.equal(info.theme,theme);
  const source=readFileSync(join(workspace,'index.tsx'),'utf8');
  const ast=ts.createSourceFile('index.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
  assert.equal(ast.parseDiagnostics.length,0);
  const manifest=JSON.parse(readFileSync(join(workspace,'fixture-manifest.json'),'utf8'));
  assert.ok(manifest.hashes['components/tradexchange/ProviderDocumentsSection.tsx']);
  assert.ok(manifest.hashes['lib/serviceOperationsApi.ts']);
  assert.match(source,new RegExp("applyThemePalette\\('"+theme+"'\\)"));
  assert.doesNotMatch(source,/SUPABASE_ANON_KEY|postgresql:\/\//);
 }finally{if(workspace){unlinkSync(join(workspace,'node_modules'));rmSync(workspace,{recursive:true,force:true});}}
});
