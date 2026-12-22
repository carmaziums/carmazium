import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import React from 'react';
import {act,create} from 'react-test-renderer';
import ts from 'typescript';
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const compile=source=>ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.React,esModuleInterop:true,target:ts.ScriptTarget.ES2022}}).outputText;
const contract={};runInNewContext(compile(readFileSync(new URL('../../../src/lib/tradeMarketplace.ts',import.meta.url),'utf8')),{exports:contract,process:{env:{}},require:name=>{assert.equal(name,'./apiClient');return {apiClient(){throw Error('No network in rendering test')}};}});
for(const completedJobs of [0,1,12,null,undefined,-1,1.5])test('web card displays recorded count without inventing unknown values: '+completedJobs,async t=>{
 const exports={};const modules={'./ProviderSaveButton':{ProviderSaveButton:()=>assert.fail('No saved controller in completed-count fixture')},react:React,'react/jsx-runtime':{jsx:React.createElement,jsxs:React.createElement},'next/link':{__esModule:true,default:p=>React.createElement('a',p)},'lucide-react':{Building2:'Building',ShieldCheck:'Shield',ArrowRight:'Icon',MapPin:'Icon',Star:'Icon',Truck:'Icon',ClipboardCheck:'Icon',Clock3:'Icon'},'@/lib/profileImagePresentation':{profileImageStyle(){throw Error('Unexpected image')}},'@/lib/tradeMarketplace':contract};
 runInNewContext(compile(readFileSync(new URL('../../../src/components/tradexchange/marketplace/ProviderCard.tsx',import.meta.url),'utf8')),{exports,React,require:name=>{assert.ok(name in modules,name);return modules[name];}});
 const provider={id:'revision',businessUserId:'owner',businessName:'Existing business',category:'delivery',operatingArea:'B19',description:'Published service',inspectionPackages:[],collectionCoverage:{kind:'UK_NATIONWIDE'},destinationCoverage:{kind:'UK_NATIONWIDE'},rating:{average:4.5,count:2},completedJobs,verified:true};
 let renderer;await act(async()=>{renderer=create(React.createElement(exports.ProviderCard,{provider}))});t.after(async()=>act(async()=>renderer.unmount()));
 const output=JSON.stringify(renderer.toJSON());
 assert.ok(output.includes(Number.isSafeInteger(completedJobs)&&completedJobs>=0?completedJobs+' completed paid service '+(completedJobs===1?'job':'jobs'):'Completed service count unavailable'));
 assert.ok(output.includes('Overall account rating 4.5/5 (2 reviews)'));
 assert.ok(output.includes('Across all services.'));
 assert.equal(renderer.root.findByType('a').props.href,'/profile/owner#service-delivery');
});

