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
const comparisonSource=readFileSync(new URL('../src/components/tradexchange/marketplace/MarketplaceComparison.tsx',import.meta.url),'utf8');
const comparisonCode=ts.transpileModule(comparisonSource,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.React,target:ts.ScriptTarget.ES2022}}).outputText;
for(const category of ['inspection','delivery','collection','recovery','UNKNOWN',null])test('comparison first server render uses '+(category||'missing category')+' without waiting for effects',()=>{
 const exports={},categories=['delivery','collection','recovery','inspection'],modules={react:React,'@/lib/marketplaceVehicle':{},'@/components/ui/Button':{Button:p=>React.createElement('button',p)},'./ProviderCard':{},'./QuotationPriceBreakdown':{},'./RoutingAttribution':{},'@/lib/tradeMarketplace':{discoveryKeys:[],serviceCategories:categories,serviceLabels:Object.fromEntries(categories.map(c=>[c,c])),vehicleTypes:['CAR'],vehicleConditions:['RUNNING','NON_RUNNING','DAMAGED']}};
 runInNewContext(comparisonCode,{exports,React,Date,URLSearchParams,require:name=>{if(!(name in modules))throw Error('Unexpected import '+name);return modules[name]}});
 const query=new URLSearchParams(category?{category}:{}),html=renderToString(React.createElement(exports.MarketplaceComparison,{query}));
 const expected=categories.includes(category)?category:'delivery';assert.ok(html.includes('value="'+expected+'" selected=""'));
 if(category==='inspection'){assert.match(html,/Vehicle location postcode/);assert.doesNotMatch(html,/Destination postcode|Vehicle condition|Collection postcode/)}
 else{assert.match(html,/Destination postcode/);assert.match(html,/Vehicle condition/);assert.match(html,/Collection postcode/)}
});

const directorySource=readFileSync(new URL('../src/components/tradexchange/marketplace/ServiceMarketplace.tsx',import.meta.url),'utf8');
const directoryCode=ts.transpileModule(directorySource,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.React,target:ts.ScriptTarget.ES2022}}).outputText;
for(const category of ['delivery','inspection'])test(category+' pending directory reserves page height and desktop filter width before panel hydration',()=>{
 const exports={},noop=()=>null,Button=({variant,children,...props})=>React.createElement('button',props,children),saved={actorId:null,authLoading:true,ready:false,loading:false,ids:new Set(),pending:new Set(),uncertain:new Set(),generation:0,version:0,error:''};
 const modules={react:React,'next/link':noop,'lucide-react':{Grid2X2:noop,List:noop,SlidersHorizontal:noop},'@/lib/useSavedProviders':{useSavedProviders:()=>saved},'@/lib/marketplaceVehicle':{marketplaceVehicleJourney:q=>q},'@/components/ui/Button':{Button},'./ProviderCard':{ProviderCard:noop},'./SavedProvidersManager':{SavedProvidersManager:noop},'./ProviderLocationFilters':{ProviderLocationFilters:noop},'./MarketplaceComparison':{MarketplaceComparison:noop},'@/components/ui/ResponsiveFilterPanel':{ResponsiveFilterPanel:noop},'@/lib/tradeMarketplace':{serviceCategories:['delivery','inspection'],serviceLabels:{delivery:'Vehicle transport',inspection:'Vehicle inspection'},vehicleTypes:[],vehicleConditions:[],discoveryKeys:[]}};
 runInNewContext(directoryCode,{exports,React,URLSearchParams,process:{env:{}},require:name=>{if(!(name in modules))throw Error('Unexpected import '+name);return modules[name]}});
 const html=renderToString(React.createElement(exports.ServiceMarketplace,{initialCategory:category}));
 assert.match(html,/class="min-h-screen mx-auto max-w-7xl/);
 assert.match(html,/<div class="flex gap-6 items-start"><div class="contents lg:block lg:w-72 lg:shrink-0"><\/div><div class="min-w-0 flex-1 space-y-5" aria-busy="true">/);
 assert.match(html,/Finding eligible providers/);
});
