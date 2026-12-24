import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const vehicleHelpers={};runInNewContext(ts.transpileModule(readFileSync(new URL('../../../src/lib/marketplaceVehicle.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:vehicleHelpers,URLSearchParams});
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
const quote=(extra={})=>({id:'quote-1',expiresAt:new Date(Date.now()+600000).toISOString(),precision:'ADDRESS_ESTIMATE',reservationAvailable:true,price:{servicePence:6250,basePence:0,minimumAdjustmentPence:0,discountPence:0,subtotalPence:6250,tax:{mode:'NONE'},taxPence:0,grossPence:6250},...extra});
const windows=(date='2026-12-10',extra={})=>({data:{date,timeZone:'Europe/London',windows:[{startMinute:540,endMinute:1020,remaining:1}],...extra}});
const held=(q,extra={})=>({data:{id:'hold-1',quotationId:q.id,date:'2026-12-10',startMinute:540,endMinute:1020,expiresAt:new Date(Date.parse(q.expiresAt)-1000).toISOString(),status:'HELD',message:'Temporary hold',bookingAvailable:true,...extra}});
const booked=(extra={})=>({data:{jobId:'job-1',href:'/services/jobs/job-1',viewer:'customer',grossPence:6250,...extra}});
const event={preventDefault(){}};
async function harness(t,api,{initial=quote(),userId='customer-1',file='QuotationAvailability',props={}}={}) {
    let user=userId?{id:userId}:null,now=Date.now(),tick,renderer,currentQuote=initial;
    class Clock extends Date {static now(){return now;}}
    const calls=[],routes=[],quotes=[];
    const modules={react:React,'@/components/ui/Button':{Button:p=>React.createElement('button',p)},
        '@/lib/marketplaceVehicle':vehicleHelpers,
        'next/navigation':{useSearchParams:()=>new URLSearchParams('collectionPostcode=B19+1ES&destinationPostcode=B1+1AA&vehicleType=CAR&vehicleCondition=RUNNING'),useRouter:()=>({push:path=>routes.push(path)})},'@/context/AuthContext':{useAuth:()=>({user})},
        './QuotationAvailability':{QuotationAvailability:p=>React.createElement('availability',p)},
        './AddressQuotationForm':{AddressQuotationForm:p=>React.createElement('addresses',p)},
        './ProviderCard':{priceLabel:()=> 'Published price'},
        '@/lib/apiClient':{apiClient:(path,options)=>{calls.push({path,body:options?.body?JSON.parse(options.body):undefined});return api(path,options);}},
        '@/lib/tradeMarketplace':{money:p=>'£'+(p/100).toFixed(2),quotationErrorMessage:e=>e.message,addressWithPostcode:(a,p)=>a+', '+p,serviceLabels:{delivery:'Delivery'},coverageLabel:()=>'',findProviders:()=>Promise.resolve({items:[]})}};
    const breakdown={};runInNewContext(ts.transpileModule(readFileSync(new URL('../../../src/components/tradexchange/marketplace/QuotationPriceBreakdown.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.React,target:ts.ScriptTarget.ES2022}}).outputText,{exports:breakdown,React,require:name=>modules[name]});
    modules['./QuotationPriceBreakdown']=breakdown;
    const attribution={};runInNewContext(ts.transpileModule(readFileSync(new URL('../../../src/components/tradexchange/marketplace/RoutingAttribution.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.React,target:ts.ScriptTarget.ES2022}}).outputText,{exports:attribution,React,require:name=>modules[name]});
    modules['./RoutingAttribution']=attribution;
    const source=readFileSync(new URL('../../../src/components/tradexchange/marketplace/'+file+'.tsx',import.meta.url),'utf8');
    const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.React,esModuleInterop:true,target:ts.ScriptTarget.ES2022}}).outputText;
    const exports={};
    runInNewContext(code,{exports,React,Date:Clock,URLSearchParams,window:{location:{search:'?collectionPostcode=B19+1ES&destinationPostcode=B1+1AA&vehicleType=CAR&vehicleCondition=RUNNING'}},setInterval:fn=>(tick=fn,1),clearInterval:()=>{},require:name=>{assert.ok(Object.hasOwn(modules,name),name);return modules[name];}});
    const Component=exports[file==='BusinessServices'?'QuotationCalculator':file];
    let stateSetter;
    function Host(){const [value,setValue]=React.useState(currentQuote);stateSetter=setValue;return React.createElement(Component,{...props,quote:value,onQuote:q=>{quotes.push(q);currentQuote=q;setValue(q);}});}
    await act(async()=>{renderer=create(React.createElement(Host));});
    t.after(async()=>act(async()=>renderer.unmount()));
    const text=()=>JSON.stringify(renderer.toJSON());
    const button=label=>renderer.root.findAllByType('button').find(b=>b.props.children===label);
    const input=type=>renderer.root.findAllByType('input').find(i=>i.props.type===type);
    const submit=()=>renderer.root.findByType('form').props.onSubmit(event);
    const changeDate=async value=>act(async()=>input('date').props.onChange({target:{value}}));
    return {renderer,calls,routes,quotes,text,button,input,submit,changeDate,
        fill:async()=>{await changeDate('2026-12-10');await act(async()=>submit());await act(async()=>renderer.root.findByType('select').props.onChange({target:{value:'540'}}));await act(async()=>input('checkbox').props.onChange({target:{checked:true}}));},
        reserve:()=>button('Hold capacity temporarily').props.onClick(),
        hold:async()=>{await changeDate('2026-12-10');await act(async()=>submit());await act(async()=>renderer.root.findByType('select').props.onChange({target:{value:'540'}}));await act(async()=>input('checkbox').props.onChange({target:{checked:true}}));await act(async()=>button('Hold capacity temporarily').props.onClick());},
        registration:async value=>act(async()=>renderer.root.findAllByType('input').find(i=>i.props.maxLength===15).props.onChange({target:{value}})),
        update:async next=>{currentQuote=next;await act(async()=>stateSetter(next));},
        context:async next=>{Object.assign(props,next);await act(async()=>renderer.update(React.createElement(Host)));},
        account:async id=>{user=id?{id}:null;await act(async()=>renderer.update(React.createElement(Host)));},
        advance:ms=>{now+=ms;},tick:()=>tick?.(),
        unmount:async()=>act(async()=>renderer.unmount())};
}
test('availability duplicate submits issue one request before rendering',async t=>{
    const p=deferred(),h=await harness(t,()=>p.promise);await h.changeDate('2026-12-10');
    await act(async()=>{h.submit();h.submit();});assert.equal(h.calls.length,1);
    await act(async()=>p.resolve(windows()));assert.match(h.text(),/Choose a window/);
});
test('changing date discards late availability and late failures',async t=>{
    for(const failure of [false,true]){
        const p=deferred(),h=await harness(t,()=>p.promise);await h.changeDate('2026-12-10');await act(async()=>{h.submit();});
        await h.changeDate('2026-12-11');await act(async()=>failure?p.reject(Error('Old date failure')):p.resolve(windows()));
        assert.doesNotMatch(h.text(),/Choose a window|Old date failure/);
    }
});
test('failed refresh removes previously selected capacity and acceptance',async t=>{
    let count=0;const h=await harness(t,async()=>{if(++count>1)throw Error('Availability unavailable');return windows();});
    await h.fill();await act(async()=>{h.submit();});assert.match(h.text(),/Availability unavailable/);
    assert.equal(h.renderer.root.findAllByType('select').length,0);assert.equal(h.input('checkbox'),undefined);
});
test('malformed or mismatched availability fails closed',async t=>{
    for(const value of [windows('2026-12-11'),windows('2026-12-10',{timeZone:'UTC'}),windows('2026-12-10',{windows:[{startMinute:540,endMinute:500,remaining:1}]}),windows('2026-12-10',{windows:[{startMinute:540,endMinute:600,remaining:-1}]})]){
        const h=await harness(t,async()=>value);await h.changeDate('2026-12-10');await act(async()=>{h.submit();});
        assert.match(h.text(),/Availability could not be verified/);assert.equal(h.renderer.root.findAllByType('select').length,0);
    }
});
test('hold duplicate taps and stale pre-refresh handlers cannot create multiple requests',async t=>{
    const q=quote(),p=deferred(),h=await harness(t,async path=>path.includes('/availability?')?windows():p.promise,{initial:q});
    await h.fill();const press=h.reserve;await act(async()=>{press();press();});assert.equal(h.calls.filter(c=>c.path.endsWith('/holds')).length,1);
    await act(async()=>p.resolve(held(q)));assert.match(h.text(),/Capacity held until/);
});
test('hold request keeps the chosen date fixed even before React rerenders',async t=>{
    const p=deferred(),h=await harness(t,async path=>path.includes('/availability?')?windows():p.promise);await h.fill();
    const date=h.input('date');await act(async()=>{h.reserve();date.props.onChange({target:{value:'2026-12-11'}});});
    assert.equal(h.input('date').props.value,'2026-12-10');await act(async()=>p.reject(Error('Network interrupted')));
    assert.equal(h.input('date').props.disabled,true);assert.match(h.text(),/Recover capacity hold/);
});
test('response loss retries exactly the same hold request',async t=>{
    const q=quote();let attempts=0;const h=await harness(t,async path=>{if(path.includes('/availability?'))return windows();if(++attempts===1)throw Error('Response lost');return held(q);},{initial:q});
    await h.fill();await act(async()=>h.reserve());await act(async()=>h.button('Recover capacity hold').props.onClick());
    assert.deepEqual(h.calls[1],h.calls[2]);assert.match(h.text(),/Capacity held until/);
});
test('mismatched hold identity, price scope or expiry is rejected',async t=>{
    for(const extra of [{quotationId:'other'},{date:'2026-12-11'},{endMinute:600},{status:'BOOKED'},{expiresAt:'invalid'},{expiresAt:new Date(Date.now()+3600000).toISOString()}]){
        const q=quote(),h=await harness(t,async path=>path.includes('/availability?')?windows():held(q,extra),{initial:q});
        await h.fill();await act(async()=>h.reserve());assert.match(h.text(),/hold could not be verified/);assert.doesNotMatch(h.text(),/Capacity held until/);
    }
});
test('only strict server flags and address estimates expose booking controls',async t=>{
    for(const extra of [{precision:'POSTCODE_ESTIMATE'},{reservationAvailable:'true'},{reservationAvailable:false},{expiresAt:'invalid'}]){
        const h=await harness(t,async()=>windows(),{initial:quote(extra)});assert.equal(h.renderer.root.findAllByType('form').length,0);assert.equal(h.calls.length,0);
    }
    const q=quote(),h=await harness(t,async path=>path.includes('/availability?')?windows():held(q,{bookingAvailable:'true'}),{initial:q});
    await h.hold();assert.equal(h.button('Create direct booking'),undefined);
});
test('expiry is checked at click time even if the timer has not fired',async t=>{
    const h=await harness(t,async()=>windows());await h.fill();const reserve=h.button('Hold capacity temporarily').props.onClick;
    h.advance(700000);await act(async()=>reserve());assert.equal(h.calls.length,1);
});
test('booking duplicate submits navigate once to the canonical customer job',async t=>{
    const q=quote(),p=deferred(),h=await harness(t,async path=>path.includes('/availability?')?windows():path.endsWith('/holds')?held(q):p.promise,{initial:q});
    await h.hold();await h.registration('TEST123');await act(async()=>{h.submit();h.submit();});
    assert.equal(h.calls.filter(c=>c.path.endsWith('/booking')).length,1);await act(async()=>p.resolve(booked()));
    assert.deepEqual(h.routes,['/services/jobs/job-1']);await act(async()=>{h.submit();});assert.equal(h.routes.length,1);
});
test('booking response loss recovers with the original vehicle details',async t=>{
    const q=quote();let attempts=0;const h=await harness(t,async path=>{if(path.includes('/availability?'))return windows();if(path.endsWith('/holds'))return held(q);if(++attempts===1)throw Error('Response lost');return booked();},{initial:q});
    await h.hold();await h.registration('TEST123');await act(async()=>{h.submit();});
    assert.match(h.text(),/Recover direct booking/);await h.registration('DIFFERENT');await act(async()=>{h.submit();});
    assert.deepEqual(h.calls[2].body,h.calls[3].body);assert.equal(h.calls[3].body.vehicleRegistration,'TEST123');assert.equal(h.routes.length,1);
});
test('booking rejects traversal, external URLs, wrong jobs, owners and amounts',async t=>{
    for(const extra of [{href:'https://example.com'},{href:'/services/jobs/../admin'},{href:'/services/jobs/job-2'},{jobId:'../admin',href:'/services/jobs/../admin'},{viewer:'provider'},{grossPence:1}]){
        const q=quote(),h=await harness(t,async path=>path.includes('/availability?')?windows():path.endsWith('/holds')?held(q):booked(extra),{initial:q});
        await h.hold();await h.registration('TEST123');await act(async()=>{h.submit();});assert.equal(h.routes.length,0);assert.match(h.text(),/destination could not be verified/);
    }
});
test('expiry prevents a new booking but still permits releasing the hold',async t=>{
    const q=quote(),h=await harness(t,async path=>path.includes('/availability?')?windows():path.endsWith('/holds')?held(q):{data:{id:'hold-1',status:'CANCELLED'}},{initial:q});
    await h.hold();await h.registration('TEST123');const book=h.submit;h.advance(700000);await act(async()=>book());assert.equal(h.calls.length,2);
    await act(async()=>h.tick());assert.equal(h.button('Create direct booking'),undefined);await act(async()=>h.button('Release hold').props.onClick());assert.match(h.text(),/Your hold has been released/);
});
test('failed or mismatched cancellation preserves the hold for recovery',async t=>{
    const q=quote(),h=await harness(t,async path=>path.includes('/availability?')?windows():path.endsWith('/holds')?held(q):{data:{id:'other',status:'CANCELLED'}},{initial:q});
    await h.hold();await act(async()=>h.button('Release hold').props.onClick());assert.match(h.text(),/release could not be verified/);assert.doesNotMatch(h.text(),/Your hold has been released/);
});
test('account, quotation and unmount changes prevent late booking navigation',async t=>{
    for(const change of ['account','quote','unmount']){
        const q=quote(),p=deferred(),h=await harness(t,async path=>path.includes('/availability?')?windows():path.endsWith('/holds')?held(q):p.promise,{initial:q});
        await h.hold();await h.registration('TEST123');await act(async()=>{h.submit();});
        if(change==='account')await h.account('other');else if(change==='quote')await h.update(quote({id:'quote-2'}));else await h.unmount();
        await act(async()=>p.resolve(booked()));assert.equal(h.routes.length,0);
    }
});
test('sign-out removes private availability without issuing a request',async t=>{
    const h=await harness(t,async()=>windows());await h.fill();await h.account(null);assert.match(h.text(),/Sign in/);assert.equal(h.renderer.root.findAllByType('select').length,0);
});
const addressProps={revisionId:'revision-1',inspection:false,details:{collectionPostcode:'B19 1ES',destinationPostcode:'B1 1AA',vehicleType:'CAR'}};
async function addresses(h){await act(async()=>{const inputs=h.renderer.root.findAllByType('input');inputs[0].props.onChange({target:{value:'10 Example Road'}});inputs[1]?.props.onChange({target:{value:'20 Example Road'}});h.renderer.root.findByType('form').props.onChange();});}
test('address duplicate submits issue one request and send addresses only in the body',async t=>{
    const p=deferred(),h=await harness(t,()=>p.promise,{file:'AddressQuotationForm',props:addressProps,initial:quote({precision:'POSTCODE_ESTIMATE',reservationAvailable:false})});await addresses(h);
    await act(async()=>{h.submit();h.submit();});assert.equal(h.calls.length,1);assert.equal(h.calls[0].body.collectionAddress,'10 Example Road, B19 1ES');assert.doesNotMatch(h.calls[0].path,/Example|B19/);
    await act(async()=>p.resolve({data:quote()}));assert.equal(h.renderer.root.findAllByType('availability').length,1);
});
test('a new address calculation hides the previous hold controls, including on failure',async t=>{
    let count=0;const h=await harness(t,async()=>{if(++count===1)return {data:quote()};throw Error('Route unavailable');},{file:'AddressQuotationForm',props:addressProps,initial:quote({precision:'POSTCODE_ESTIMATE',reservationAvailable:false})});
    await addresses(h);await act(async()=>{h.submit();});assert.equal(h.renderer.root.findAllByType('availability').length,1);
    await act(async()=>{h.submit();});assert.equal(h.renderer.root.findAllByType('availability').length,0);assert.match(h.text(),/Route unavailable/);
});
test('address edits and account switches discard late quotations',async t=>{
    for(const change of ['edit','account','unmount']){
        const p=deferred(),h=await harness(t,()=>p.promise,{file:'AddressQuotationForm',props:addressProps,initial:quote({precision:'POSTCODE_ESTIMATE',reservationAvailable:false})});
        await addresses(h);await act(async()=>{h.submit();});
        if(change==='edit')await addresses(h);else if(change==='account')await h.account('other');else await h.unmount();
        const count=h.quotes.length;await act(async()=>p.resolve({data:quote()}));assert.equal(h.quotes.length,count);
    }
});
test('malformed address quotations cannot unlock availability',async t=>{
    const h=await harness(t,async()=>({data:quote({price:{grossPence:NaN}})}),{file:'AddressQuotationForm',props:addressProps,initial:quote({precision:'POSTCODE_ESTIMATE',reservationAvailable:false})});
    await addresses(h);await act(async()=>{h.submit();});assert.match(h.text(),/quotation could not be verified/);assert.equal(h.renderer.root.findAllByType('availability').length,0);
});
const provider={id:'revision-1',category:'delivery',vehicleTypes:['CAR'],inspectionPackages:[],pricing:{minimumPence:5000},collectionCoverage:{},destinationCoverage:{}};
test('postcode calculation duplicate submits issue one request',async t=>{
    const p=deferred(),h=await harness(t,()=>p.promise,{file:'BusinessServices',props:{provider}});await act(async()=>{h.submit();h.submit();});assert.equal(h.calls.length,1);
    await act(async()=>p.reject(Error('Routing unavailable')));assert.match(h.text(),/Routing unavailable/);
});
test('account switch invalidates a pending postcode calculation',async t=>{
    const p=deferred(),h=await harness(t,()=>p.promise,{file:'BusinessServices',props:{provider}});await act(async()=>{h.submit();});await h.account('other');
    await act(async()=>p.reject(Error('Previous account failure')));assert.doesNotMatch(h.text(),/Previous account failure/);
});

test('invalid vehicle details stay editable and never reach the booking endpoint',async t=>{
    const q=quote(),h=await harness(t,async path=>path.includes('/availability?')?windows():held(q),{initial:q});
    await h.hold();await h.registration('!');await act(async()=>{h.submit();});
    assert.equal(h.calls.length,2);assert.match(h.text(),/valid vehicle registration/);
    assert.equal(h.renderer.root.findAllByType('input').find(i=>i.props.maxLength===15).props.disabled,false);
});
test('an interrupted booking can be recovered after the original hold expires',async t=>{
    const q=quote();let attempts=0;const h=await harness(t,async path=>{if(path.includes('/availability?'))return windows();if(path.endsWith('/holds'))return held(q);if(++attempts===1)throw Error('Response lost');return booked();},{initial:q});
    await h.hold();await h.registration('TEST123');await act(async()=>{h.submit();});h.advance(700000);await act(async()=>h.tick());
    assert.ok(h.button('Recover direct booking'));await act(async()=>{h.submit();});assert.deepEqual(h.routes,['/services/jobs/job-1']);assert.deepEqual(h.calls[2].body,h.calls[3].body);
});
test('an obsolete reserve handler cannot use a newly edited date',async t=>{
    const h=await harness(t,async()=>windows());await h.fill();const reserve=h.button('Hold capacity temporarily').props.onClick;
    await h.changeDate('2026-12-11');await act(async()=>reserve());assert.equal(h.calls.length,1);
});

const linkedVehicle={listingId:'11111111-1111-4111-8111-111111111111',vehicleRegistration:'AB12CDE',vehicleDetails:'Example selected car'};
test('linked vehicle booking retries retain the listing and original details',async t=>{
 const q=quote();let attempts=0;const h=await harness(t,async path=>{if(path.includes('/availability?'))return windows();if(path.endsWith('/holds'))return held(q);if(++attempts===1)throw Error('Response lost');return booked();},{initial:q,props:{selectedVehicle:linkedVehicle}});
 await h.hold();await act(async()=>h.submit());await act(async()=>h.submit());
 assert.deepEqual(h.calls[2].body,{...linkedVehicle,acceptedGrossPence:6250});
 assert.deepEqual(h.calls[2].body,h.calls[3].body);assert.deepEqual(h.routes,['/services/jobs/job-1']);
});
test('changing selected vehicle discards a late booking response and old hold controls',async t=>{
 const p=deferred(),q=quote();const h=await harness(t,async path=>path.includes('/availability?')?windows():path.endsWith('/holds')?held(q):p.promise,{initial:q,props:{selectedVehicle:linkedVehicle}});
 await h.hold();await act(async()=>{h.submit();});
 await h.context({selectedVehicle:{...linkedVehicle,listingId:'22222222-2222-4222-8222-222222222222',vehicleRegistration:'XY99ZZZ'}});
 await act(async()=>p.resolve(booked()));
 assert.deepEqual(h.routes,[]);assert.doesNotMatch(h.text(),/Capacity held until|AB12CDE/);
});
test('address quotes exclude vehicle hints while availability receives them separately',async t=>{
 const h=await harness(t,async()=>({data:quote()}),{file:'AddressQuotationForm',props:{...addressProps,selectedVehicle:linkedVehicle},initial:quote({precision:'POSTCODE_ESTIMATE',reservationAvailable:false})});
 await addresses(h);await act(async()=>h.submit());
 for(const key of Object.keys(linkedVehicle))assert.equal(key in h.calls[0].body,false);
 assert.deepEqual(h.renderer.root.findByType('availability').props.selectedVehicle,linkedVehicle);
});

const fullAddressProvider=(extra={})=>({...provider,collectionCoverage:{kind:'UK_NATIONWIDE'},destinationCoverage:{kind:'UK_NATIONWIDE'},...extra});
async function firstAddresses(h,values=['10 Synthetic Road','20 Synthetic Road']) {
 const inputs=h.renderer.root.findAllByType('input').filter(i=>i.props.maxLength===300);
 assert.equal(inputs.length,values.length);
 await act(async()=>inputs.forEach((input,index)=>input.props.onChange({target:{value:values[index]}})));
}
test('base-dependent transport can quote full addresses in its first request',async t=>{
 for(const change of [{coverageRequiresAddress:true},{collectionCoverage:{kind:'BASE_RADIUS'}},{destinationCoverage:{kind:'BASE_RADIUS'}},{pricing:{billableLegs:['COLLECTION_TO_DESTINATION','BASE_TO_COLLECTION']}},{pricing:{billableLegs:['DESTINATION_TO_BASE']}}]) {
  const h=await harness(t,async()=>({data:quote()}),{file:'BusinessServices',props:{provider:fullAddressProvider(change)}});
  assert.equal(h.calls.length,0);await firstAddresses(h);await act(async()=>h.submit());
  assert.equal(h.calls.length,1);assert.match(h.calls[0].body.collectionAddress,/10 Synthetic Road.*B19 1ES/);assert.match(h.calls[0].body.destinationAddress,/20 Synthetic Road.*B1 1AA/);
  assert.doesNotMatch(h.calls[0].path,/Synthetic|B19|B1/);assert.equal(h.renderer.root.findAllByType('addresses').length,0);
  assert.equal(h.renderer.root.findAllByType('availability').length,1);
 }
});
test('partial full addresses cannot request base-dependent transport',async t=>{
 const h=await harness(t,async()=>({data:quote()}),{file:'BusinessServices',props:{provider:fullAddressProvider({coverageRequiresAddress:true})}});
 await firstAddresses(h,['10 Synthetic Road','']);await act(async()=>h.submit());assert.equal(h.calls.length,0);assert.match(h.text(),/Enter both full addresses/);
});
test('base-dependent quotations reject a postcode estimate instead of exposing capacity',async t=>{
 const h=await harness(t,async()=>({data:quote({precision:'POSTCODE_ESTIMATE'})}),{file:'BusinessServices',props:{provider:fullAddressProvider({coverageRequiresAddress:true})}});
 await firstAddresses(h);await act(async()=>h.submit());assert.match(h.text(),/quotation could not be verified/);assert.equal(h.renderer.root.findAllByType('availability').length,0);
});
test('base-dependent inspection sends one full location before its first quote',async t=>{
 const inspection=fullAddressProvider({category:'inspection',coverageRequiresAddress:true,inspectionPackages:[{id:'package-1',name:'Inspection',vehicleTypes:['CAR'],includedChecks:[],pricing:{model:{kind:'FIXED',pricePence:10000}}}]});
 const h=await harness(t,async()=>({data:quote()}),{file:'BusinessServices',props:{provider:inspection}});
 await act(async()=>h.renderer.root.findAllByType('select')[1].props.onChange({target:{value:'package-1'}}));
 await firstAddresses(h,['10 Synthetic Road']);await act(async()=>h.submit());
 assert.equal(h.calls.length,1);assert.equal(h.calls[0].body.packageId,'package-1');assert.match(h.calls[0].body.collectionAddress,/10 Synthetic Road/);
 for(const key of ['destinationAddress','destinationPostcode','vehicleCondition'])assert.equal(key in h.calls[0].body,false);
});
test('editing a first full address removes capacity and rejects its late response',async t=>{
 const p=deferred();let attempt=0;const h=await harness(t,()=>++attempt===1?Promise.resolve({data:quote()}):p.promise,{file:'BusinessServices',props:{provider:fullAddressProvider({coverageRequiresAddress:true})}});
 await firstAddresses(h);await act(async()=>h.submit());assert.equal(h.renderer.root.findAllByType('availability').length,1);
 await act(async()=>{h.renderer.root.findByType('form').props.onChange();});assert.equal(h.renderer.root.findAllByType('availability').length,0);
 await act(async()=>{h.submit();});await act(async()=>h.renderer.root.findByType('form').props.onChange());
 await act(async()=>p.resolve({data:quote()}));assert.equal(h.renderer.root.findAllByType('availability').length,0);
});
test('account changes clear first-address inputs and ignore old quotation results',async t=>{
 const p=deferred(),h=await harness(t,()=>p.promise,{file:'BusinessServices',props:{provider:fullAddressProvider({coverageRequiresAddress:true})}});
 await firstAddresses(h);await act(async()=>{h.submit();});await h.account('other-customer');
 assert.ok(h.renderer.root.findAllByType('input').filter(i=>i.props.maxLength===300).every(i=>i.props.value===''));
 await act(async()=>p.resolve({data:quote()}));assert.equal(h.renderer.root.findAllByType('availability').length,0);
});
test('ordinary services retain postcode preview followed by address repricing',async t=>{
 const h=await harness(t,async()=>({data:quote({precision:'POSTCODE_ESTIMATE',reservationAvailable:false})}),{file:'BusinessServices',props:{provider:fullAddressProvider()}});
 assert.equal(h.renderer.root.findAllByType('input').filter(i=>i.props.maxLength===300).length,0);
 await act(async()=>h.submit());assert.equal(h.calls.length,1);assert.equal('collectionAddress' in h.calls[0].body,false);assert.equal(h.renderer.root.findAllByType('addresses').length,1);
});

test('retained first-address submit callbacks cannot dispatch after account/provider changes or unmount',async t=>{
 for(const change of ['account','provider','unmount']){
  const h=await harness(t,async()=>({data:quote()}),{file:'BusinessServices',props:{provider:fullAddressProvider({coverageRequiresAddress:true})}});
  await firstAddresses(h);const obsolete=h.renderer.root.findByType('form').props.onSubmit;
  if(change==='account')await h.account('new-customer');
  else if(change==='provider')await h.context({provider:fullAddressProvider({id:'revision-new',coverageRequiresAddress:true})});
  else await act(async()=>h.renderer.unmount());
  await act(async()=>obsolete(event));assert.equal(h.calls.length,0,change);
 }
});
test('an obsolete first-address handler cannot submit values from before an edit',async t=>{
 const h=await harness(t,async()=>({data:quote()}),{file:'BusinessServices',props:{provider:fullAddressProvider({coverageRequiresAddress:true})}});
 await firstAddresses(h);const form=h.renderer.root.findByType('form'),obsolete=form.props.onSubmit;
 await act(async()=>{h.renderer.root.findAllByType('input').find(i=>i.props.maxLength===300).props.onChange({target:{value:'30 Changed Road'}});form.props.onChange();});
 await act(async()=>obsolete(event));assert.equal(h.calls.length,0);
 await act(async()=>h.submit());assert.equal(h.calls.length,1);assert.match(h.calls[0].body.collectionAddress,/30 Changed Road/);
});
test('duplicate first-address submissions issue one request',async t=>{
 const p=deferred(),h=await harness(t,()=>p.promise,{file:'BusinessServices',props:{provider:fullAddressProvider({coverageRequiresAddress:true})}});
 await firstAddresses(h);await act(async()=>{h.submit();h.submit();});assert.equal(h.calls.length,1);
 await act(async()=>p.resolve({data:quote()}));assert.equal(h.renderer.root.findAllByType('availability').length,1);
});
test('first-address quotations retain disabled capacity and reject non-string identities',async t=>{
 for(const response of [quote({reservationAvailable:false}),quote({reservationAvailable:'true'}),quote({id:123})]){
  const h=await harness(t,async()=>({data:response}),{file:'BusinessServices',props:{provider:fullAddressProvider({coverageRequiresAddress:true})}});
  await firstAddresses(h);await act(async()=>h.submit());assert.equal(h.renderer.root.findAllByType('availability').length,0);
 }
});

test('capacity summary presents the verified window and historical expiry without implying payment',async t=>{
 const q=quote(),h=await harness(t,async path=>path.includes('/availability?')?windows():held(q),{initial:q});
 assert.match(h.text(),/Service scheduling/);assert.match(h.text(),/Holding capacity does not take payment/);
 await h.hold();assert.match(h.text(),/Held service window/);assert.match(h.text(),/2026-12-10/);assert.match(h.text(),/UK time/);assert.deepEqual(h.routes,[]);
 h.advance(700000);await act(async()=>h.tick());assert.match(h.text(),/Previous service window \(reference only\)/);assert.equal(h.button('Create direct booking'),undefined);
});

test('capacity announcements remain separate from interactive booking controls',async t=>{
 const q=quote(),h=await harness(t,async path=>path.includes('/availability?')?windows():held(q),{initial:q});
 await h.hold();
 const status=h.renderer.root.findAllByProps({role:'status'}).find(n=>n.children.join(' ').includes('Capacity held until'));
 assert.ok(status);
 assert.equal(status.findAllByType('form').length,0);
 assert.equal(status.findAllByType('button').length,0);
 assert.equal(status.findAllByType('input').length,0);
 assert.ok(h.button('Create direct booking'));
});
test('available windows and in-flight availability announce status without moving into the form',async t=>{
 const p=deferred(),h=await harness(t,()=>p.promise);
 await h.changeDate('2026-12-10');await act(async()=>{h.submit();});
 const status=()=>h.renderer.root.findAllByProps({role:'status'}).map(n=>n.children.join(' ')).join(' ');
 assert.match(status(),/Checking availability/);
 await act(async()=>p.resolve(windows()));
 assert.match(status(),/1 available service window/);
 assert.equal(h.renderer.root.findByType('select').props.disabled,false);
});

test('unavailable date and expired hold update the same atomic live region',async t=>{
 const q=quote(),h=await harness(t,async path=>path.includes('/availability?')?windows('2026-12-10',{windows:[]}):held(q),{initial:q});
 const region=()=>h.renderer.root.findByProps({role:'status','aria-atomic':'true'});
 const initial=region();await h.changeDate('2026-12-10');await act(async()=>h.submit());
 assert.equal(region(),initial);assert.match(region().children.join(' '),/No capacity is available/);
 assert.equal(h.button('Hold capacity temporarily'),undefined);
 const h2=await harness(t,async path=>path.includes('/availability?')?windows():held(q),{initial:q});
 await h2.hold();const status=h2.renderer.root.findByProps({role:'status','aria-atomic':'true'});
 h2.advance(700000);await act(async()=>h2.tick());
 assert.match(status.children.join(' '),/has expired/);
 assert.equal(h2.button('Create direct booking'),undefined);
});
