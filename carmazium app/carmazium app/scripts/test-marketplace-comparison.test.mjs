import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
const result=(label='Result',extra={})=>({items:[{provider:{id:label},package:null,price:{grossPence:6250,servicePence:6250,basePence:0,minimumAdjustmentPence:0,subtotalPence:6250,taxPence:0,tax:{mode:'NONE'}}}],total:1,page:1,pageSize:20,expiresAt:new Date(Date.now()+60000).toISOString(),details:{category:'delivery',collectionPostcode:'B19 1ES',destinationPostcode:'SW1A 1AA',vehicleType:'CAR'},message:label,routeMiles:50,attribution:'Synthetic',...extra});
async function harness(t,api) {
    const source=readFileSync(new URL('../../../src/components/tradexchange/marketplace/MarketplaceComparison.tsx',import.meta.url),'utf8');
    const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.React,esModuleInterop:true,target:ts.ScriptTarget.ES2022}}).outputText;
    const vehicleModule={};runInNewContext(ts.transpileModule(readFileSync(new URL('../../../src/lib/marketplaceVehicle.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:vehicleModule,URLSearchParams});
    let tick;
    const modules={'@/lib/marketplaceVehicle':vehicleModule,react:React,'@/components/ui/Button':{Button:props=>React.createElement('button',props)},
        './ProviderCard':{ProviderCard:props=>React.createElement('a',{'data-provider':props.provider.id},props.provider.id)},
        '@/lib/tradeMarketplace':{discoveryKeys:['nearPostcode','latitude','longitude','radiusMiles','region','county','sort'],compareProviders:api,comparisonJourney:()=>'',money:p=>'£'+(p/100).toFixed(2),quotationErrorMessage:e=>e.message,serviceCategories:['delivery','collection','recovery','inspection'],serviceLabels:{delivery:'Delivery',collection:'Collection',recovery:'Recovery',inspection:'Inspection'},vehicleTypes:['CAR','VAN'],vehicleConditions:['RUNNING','NON_RUNNING','DAMAGED']}};
    const breakdown={};runInNewContext(ts.transpileModule(readFileSync(new URL('../../../src/components/tradexchange/marketplace/QuotationPriceBreakdown.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.React,target:ts.ScriptTarget.ES2022}}).outputText,{exports:breakdown,React,require:name=>modules[name]});
    modules['./QuotationPriceBreakdown']=breakdown;
    const attribution={};runInNewContext(ts.transpileModule(readFileSync(new URL('../../../src/components/tradexchange/marketplace/RoutingAttribution.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.React,esModuleInterop:true,target:ts.ScriptTarget.ES2022}}).outputText,{exports:attribution,React,require:name=>modules[name]});
    modules['./RoutingAttribution']=attribution;
    const exports={};runInNewContext(code,{exports,React,URLSearchParams,Date,setTimeout:fn=>(tick=fn,1),clearTimeout:()=>{},require:name=>{assert.ok(Object.hasOwn(modules,name),name);return modules[name];}});
    let query=new URLSearchParams({category:'delivery',collectionPostcode:'B19 1ES',destinationPostcode:'SW1A 1AA',vehicleType:'CAR'}),renderer;
    await act(async()=>{renderer=create(React.createElement(exports.MarketplaceComparison,{query}));});
    t.after(async()=>act(async()=>renderer.unmount()));
    return {renderer,text:()=>JSON.stringify(renderer.toJSON()),
        submit:()=>renderer.root.findByType('form').props.onSubmit({preventDefault(){}}),
        invalidate:()=>renderer.root.findByType('form').props.onChange(),
        button:label=>renderer.root.findAllByType('button').find(button=>button.props.children===label),
        update:async fields=>{query=new URLSearchParams(fields);await act(async()=>renderer.update(React.createElement(exports.MarketplaceComparison,{query})));},
        unmount:async()=>act(async()=>renderer.unmount()),tick:()=>tick?.()};
}
test('comparison duplicate submits issue one request before React rerenders',async t=>{
    const pending=deferred();let calls=0;const h=await harness(t,()=>{calls++;return pending.promise;});
    await act(async()=>{h.submit();h.submit();});assert.equal(calls,1);
    await act(async()=>pending.resolve(result()));assert.match(h.text(),/Estimated total/);
});
test('editing service inputs invalidates pending and displayed prices',async t=>{
    const pending=deferred();const h=await harness(t,()=>pending.promise);
    await act(async()=>{h.submit();h.invalidate();});
    await act(async()=>pending.resolve(result('Obsolete result')));assert.doesNotMatch(h.text(),/Obsolete result|Estimated total/);
});
test('changed provider filters invalidate old comparisons and carry new inputs',async t=>{
    const pending=deferred(),calls=[];const h=await harness(t,body=>(calls.push(body),calls.length===1?pending.promise:Promise.resolve(result('Current result'))));
    await act(async()=>h.submit());
    await h.update({category:'inspection',collectionPostcode:'B1 1AA',vehicleType:'VAN',name:'Selected business'});
    await act(async()=>h.submit());await act(async()=>pending.resolve(result('Obsolete result')));
    assert.match(h.text(),/Current result/);assert.doesNotMatch(h.text(),/Obsolete result/);
    assert.deepEqual(JSON.parse(JSON.stringify(calls[1])),{category:'inspection',collectionPostcode:'B1 1AA',vehicleType:'VAN',name:'Selected business',page:'1'});
});
test('failed comparison removes previous totals and explains the failure',async t=>{
    let calls=0;const h=await harness(t,async()=>{if(++calls===1)return result();throw Error('Routing is unavailable');});
    await act(async()=>h.submit());assert.match(h.text(),/Estimated total/);
    await act(async()=>h.submit());assert.doesNotMatch(h.text(),/Estimated total/);assert.match(h.text(),/Routing is unavailable/);
});
test('expired comparison hides selectable prices',async t=>{
    const h=await harness(t,async()=>result('Expired',{expiresAt:new Date(0).toISOString()}));
    await act(async()=>h.submit());assert.match(h.text(),/Comparison expired/);assert.equal(h.renderer.root.findAllByType('a').length,0);assert.doesNotMatch(h.text(),/Comparison valid until|Estimated total/);
});
test('comparison presents the server expiry and provisional availability alongside the estimated price',async t=>{
    const value=result();const h=await harness(t,async()=>value);
    await act(async()=>h.submit());assert.equal(h.renderer.root.findByType('time').props.dateTime,value.expiresAt);
    assert.match(h.text(),/Comparison valid until/);assert.match(h.text(),/Availability is provisional; this is not a booking/);assert.match(h.text(),/Estimated total/);
    assert.match(h.text(),/Confirm the full address and availability before booking/);
});
test('malformed comparison expiry cannot display selectable prices or format a date',async t=>{
    const h=await harness(t,async()=>result('Invalid expiry',{expiresAt:'not-a-date'}));
    await act(async()=>h.submit());assert.match(h.text(),/Comparison expired/);assert.doesNotMatch(h.text(),/Comparison valid until|Estimated total/);assert.equal(h.renderer.root.findAllByType('a').length,0);
});
test('pagination reuses the submitted journey and asks for global page two',async t=>{
    const calls=[];const h=await harness(t,async body=>(calls.push(body),result('Page',{total:21,page:Number(body.page)})));
    await act(async()=>h.submit());await act(async()=>h.button('Next').props.onClick());
    assert.equal(calls[1].page,'2');assert.equal(calls[1].collectionPostcode,'B19 1ES');assert.equal(calls[1].vehicleCondition,'RUNNING');
});
test('web carries the result version in both directions and drops it for a fresh search',async t=>{
    const calls=[],version='a'.repeat(64);
    const h=await harness(t,async body=>(calls.push(body),result('Page',{total:21,page:Number(body.page),comparisonVersion:version})));
    await act(async()=>h.submit());
    await act(async()=>h.button('Next').props.onClick());
    await act(async()=>h.button('Previous').props.onClick());
    await act(async()=>h.submit());
    assert.deepEqual(calls.map(c=>c.comparisonVersion),[undefined,version,version,undefined]);
});
test('inspection comparison displays package scope and duration',async t=>{
    const r=result();r.details.category='inspection';r.routeMiles=null;r.items[0].package={id:'full',name:'Full inspection',description:'Engine and brakes',includedChecks:['Engine','Brakes'],durationMinutes:90};
    const h=await harness(t,async()=>r);await act(async()=>h.submit());
    assert.match(h.text(),/Package scope varies/);assert.match(h.text(),/Full inspection/);assert.match(h.text(),/90/);assert.match(h.text(),/Engine/);
});
test('unmounted comparison ignores a delayed response',async t=>{
    const pending=deferred(),h=await harness(t,()=>pending.promise);
    await act(async()=>h.submit());await h.unmount();await act(async()=>pending.resolve(result()));
    assert.equal(h.renderer.toJSON(),null);
});

test('comparison preserves geographic restrictions through pagination and still displays price order',async t=>{
 const calls=[],h=await harness(t,async body=>(calls.push(body),result('Filtered',{total:21,page:Number(body.page)})));
 await h.update({category:'delivery',collectionPostcode:'B19 1ES',destinationPostcode:'SW1A 1AA',vehicleType:'CAR',nearPostcode:'B19 1ES',radiusMiles:'25',region:'West Midlands',county:'Birmingham',sort:'nearest'});
 await act(async()=>h.submit());await act(async()=>h.button('Next').props.onClick());
 for(const body of calls){assert.equal(body.nearPostcode,'B19 1ES');assert.equal(body.radiusMiles,'25');assert.equal(body.region,'West Midlands');assert.equal(body.county,'Birmingham');assert.equal(body.sort,'nearest');}
 assert.match(h.text(),/Lowest total first/);assert.equal(calls[1].page,'2');
});

test('comparison discloses omitted prices and renders the returned charge and discount lines',async t=>{
    const value=result('Partial comparison',{unavailablePriceCount:2});
    value.items[0].price={...value.items[0].price,charges:[{id:'size',label:'Large vehicle',amountPence:300,minimumIncludes:true}],discounts:[{id:'offer',label:'Provider discount',amountPence:250}],discountTiming:'AFTER_MINIMUM',discountPence:250,subtotalPence:6300,grossPence:6300};
    const h=await harness(t,async()=>value);await act(async()=>h.submit());
    const warning=h.renderer.root.findAllByType('p').map(p=>p.children.join('')).find(text=>text.includes('matching options could not be priced'));
    assert.equal(warning,'2 matching options could not be priced and are not included in these results.');
    const labels=h.renderer.root.findAllByType('dt').map(n=>n.children.join(''));
    assert.ok(labels.includes('Large vehicle (counts towards minimum)'));assert.ok(labels.includes('Discount: Provider discount'));
    const amounts=h.renderer.root.findAllByType('dd').map(n=>n.children.join(''));
    assert.ok(amounts.includes('£3.00'));assert.ok(amounts.includes('−£2.50'));
});
test('complete comparison does not show an omitted-price warning',async t=>{
    const h=await harness(t,async()=>result('Complete',{unavailablePriceCount:0}));await act(async()=>h.submit());
    assert.doesNotMatch(h.text(),/matching options could not be priced/);
});
