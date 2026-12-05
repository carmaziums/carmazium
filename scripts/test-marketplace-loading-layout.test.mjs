import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import React from 'react';
import {renderToString} from 'react-dom/server';
import ts from 'typescript';
const source=readFileSync(new URL('../src/components/tradexchange/marketplace/MarketplaceEntry.tsx',import.meta.url),'utf8');
const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.React,target:ts.ScriptTarget.ES2022}}).outputText;
for(const service of ['delivery','inspection'])test(service+' unresolved URL state reserves a page and exposes loading status in server HTML',()=>{
 const exports={},modules={react:React,'next/navigation':{useSearchParams(){throw new Promise(()=>{})}},'@/lib/marketplaceVehicle':{marketplaceVehicle:()=>({})},'./ServiceMarketplace':{ServiceMarketplace:()=>React.createElement('p',null,'Loaded')}};
 runInNewContext(code,{exports,React,require:name=>modules[name]});
 const html=renderToString(React.createElement(exports.MarketplaceEntry,{service}));
 assert.match(html,/<p role="status" class="min-h-screen p-8">Loading service providers…<\/p>/);
 assert.doesNotMatch(html,/>Loaded</);
});
