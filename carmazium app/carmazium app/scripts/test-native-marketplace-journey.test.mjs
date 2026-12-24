import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import React from 'react';
import {act,create} from 'react-test-renderer';
import ts from 'typescript';
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const src=resolve(dirname(fileURLToPath(import.meta.url)),'../src');
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}};
const plain=x=>JSON.parse(JSON.stringify(x));
const price=(gross=6250)=>({currency:'GBP',pricingVersion:'v1',servicePence:gross,basePence:0,minimumAdjustmentPence:0,subtotalPence:gross,tax:{mode:'NONE'},taxPence:0,grossPence:gross,platformFeePence:Math.round(gross*.09),contractorPence:gross-Math.round(gross*.09),billableMillimetres:80467200});
const rule={model:{kind:'MILEAGE',pencePerMile:125},minimumPence:5000,basePence:0,tax:{mode:'NONE'}};
const provider=category=>({id:'revision-'+category,businessUserId:'business-owner',businessId:'business-1',businessName:'Existing business',logo:null,operatingArea:'B19',category,title:category,description:'Published service',vehicleTypes:['CAR'],collectionCoverage:{kind:'UK_NATIONWIDE'},destinationCoverage:{kind:'UK_NATIONWIDE'},pricing:category==='inspection'?null:rule,inspectionPackages:category==='inspection'?[{id:'package-full',name:'Full inspection',description:'Mechanical checks',includedChecks:['Brakes','Engine'],durationMinutes:90,vehicleTypes:['CAR'],pricing:{...rule,model:{kind:'FIXED',pricePence:20000}}}]:[],rating:{average:4.7,count:3},verified:true});
const categories=['delivery','collection','recovery','inspection'];
async function harness(t,{category='delivery',signedIn=true,override,component='NativeMarketplace',props={},entry={},geography=false}={}){
 let clock=Date.now(),renderer,owner='customer',q,held;const calls=[],bookings=[],signins=[],shares=[],timers=[],cache=new Map();
 class Clock extends Date{static now(){return clock;}}
 const api=async(path,options={})=>{
  const body=options.body?JSON.parse(options.body):undefined;calls.push({path,method:options.method||'GET',body});
  if(override){const value=override(path,body,calls);if(value!==undefined)return await value;}
  const url=new URL(path,'http://fixture');
  if(url.pathname==='/services/marketplace/providers'){const cat=url.searchParams.get('category');const items=cat?[provider(cat)]:categories.map(provider);return {data:{items,total:items.length,page:1,pageSize:20}};}
  if(path==='/services/marketplace/comparison'){
   const p=provider(body.category);return {data:{items:[{provider:p,package:p.inspectionPackages[0]||null,price:price(body.category==='inspection'?20000:6250)}],total:1,page:Number(body.page),pageSize:20,expiresAt:new Date(clock+600000).toISOString(),routeMiles:body.category==='inspection'?null:50,attribution:'Synthetic route',message:'Comparison totals',details:body}};
  }
  if(path==='/profiles/business-owner')return {data:{id:'business-owner',displayName:'Existing business',accountLabel:'Partner Account',business:{id:'business-1',companyName:'Existing business'},rating:{average:4.7,count:3},badges:[{key:'business',label:'Verified business',verified:true}]}};
  if(path.endsWith('/quotations')){q={id:'quote-'+category,precision:body.collectionAddress?'ADDRESS_ESTIMATE':'POSTCODE_ESTIMATE',reservationAvailable:!!body.collectionAddress,expiresAt:new Date(clock+600000).toISOString(),routeMiles:category==='inspection'?null:50,attribution:'Synthetic route',message:'Stored quote',price:price(category==='inspection'?20000:6250)};return {data:q};}
  if(path.includes('/availability?'))return {data:{date:url.searchParams.get('date'),timeZone:'Europe/London',windows:[{startMinute:540,endMinute:1020,remaining:1}]}};
  if(path.endsWith('/holds')){held={id:'hold-'+category,quotationId:q.id,status:'HELD',...body,expiresAt:q.expiresAt,message:'Temporary capacity only',bookingAvailable:true};return {data:held};}
  if(path.endsWith('/booking'))return {data:{jobId:'job-'+category,href:'/services/jobs/job-'+category,viewer:'customer',grossPence:q.price.grossPence}};
  if(path.endsWith('/cancel'))return {data:{id:held.id,status:'CANCELLED'}};
  throw Error('Unexpected fixture request: '+path);
 };
 const natives=Object.fromEntries(['View','Text','TextInput','ScrollView'].map(n=>[n,n]));
 function load(file){
  file=resolve(src,file);if(cache.has(file))return cache.get(file);
  const exports={};cache.set(file,exports);
  const modules={react:React,'react-native':{...natives,StyleSheet:{create:x=>x},useWindowDimensions:()=>({width:390,fontScale:1}),Share:{share:async x=>shares.push(x)}}};
  const code=ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.React,esModuleInterop:true,target:ts.ScriptTarget.ES2022}}).outputText;
  runInNewContext(code,{exports,React,Error,Date:Clock,URL,URLSearchParams,process:{env:{EXPO_PUBLIC_TRADEXCHANGE_DISCOVERY_GEOGRAPHY_ENABLED:geography?'true':'false'}},setInterval:fn=>(timers.push(fn),timers.length),clearInterval(){},setTimeout:fn=>(timers.push(fn),timers.length),clearTimeout(){},require:name=>{
   if(name in modules)return modules[name];
   if(name==='expo-location')return {requestForegroundPermissionsAsync:async()=>({status:'denied'})};
   if(name.endsWith('/context/LocationContext'))return {useLocation:()=>({postcode:'B19 1ES'})};
   if(name.endsWith('/useSavedProviders'))return {useSavedProviders:()=>({actorId:null,authLoading:true,ready:false,loading:false,ids:new Set(),pending:new Set(),uncertain:new Set(),version:0,generation:0,error:'',refresh:async()=>{},setSaved:async()=>{},isCurrent:()=>false})};
   if(name.endsWith('/apiClient'))return {apiClient:api};
   if(name.endsWith('/colors'))return {Colors:{}};
   if(name.endsWith('/Button'))return {Button:p=>React.createElement('Button',p)};
   if(name.endsWith('/ListPickerSheet'))return {ListPickerSheet:p=>React.createElement('Picker',p)};
   if(name.endsWith('/ProfileImagePresentation'))return {PresentedProfileImage:p=>React.createElement('Logo',p)};
   if(name.endsWith('/ProfileReviewForm'))return {ProfileReviewForm:p=>React.createElement('Review',p)};
   if(name.startsWith('.'))return load(resolve(dirname(file),name+'.tsx').replace(/tradeMarketplace.tsx$/,'tradeMarketplace.ts'));
   throw Error('Unexpected import '+name);
  }});
  return exports;
 }
 const exports=load('components/marketplace/'+(component==='NativeCapacity'?'NativeQuotation':component)+'.tsx'),Component=exports[component];
 const baseProps={initial:{category,collectionPostcode:'B19 1ES',destinationPostcode:'B1 1AA',vehicleType:'CAR',vehicleCondition:'RUNNING',...entry},signedIn,allowedCategories:categories,onSignIn:x=>signins.push(x),onClose(){},onBooked:id=>bookings.push(id),...props};
 const render=()=>React.createElement(Component,{...baseProps,key:owner});
 await act(async()=>{renderer=create(render())});t.after(async()=>act(async()=>renderer.unmount()));
 const button=label=>renderer.root.findAllByType('Button').find(n=>n.props.label===label);
 const press=async label=>{const b=button(label);assert.ok(b,'Missing '+label);assert.ok(!b.props.disabled,'Disabled '+label);await act(async()=>{b.props.onPress();});};
 const field=label=>renderer.root.findAllByType('TextInput').find(n=>n.props.accessibilityLabel===label);
 const set=async(label,value)=>{const f=field(label);assert.ok(f,'Missing field '+label);await act(async()=>f.props.onChangeText(value));};
 const choose=async(label,value)=>{const p=renderer.root.findAllByType('Picker').find(n=>n.props.title===label);assert.ok(p,'Missing picker '+label);const selected=p.props.options.find(x=>x.includes(value));assert.ok(selected,'Option '+value);await act(async()=>p.props.onChange([selected]));};
 return {renderer,calls,bookings,signins,shares,api,button,press,field,set,choose,text:()=>JSON.stringify(renderer.toJSON()),
  advance:async ms=>{clock+=ms;await act(async()=>timers.forEach(fn=>fn()));},
  update:async values=>{Object.assign(baseProps,values);await act(async()=>renderer.update(render()));},
  account:async id=>{owner=id;await act(async()=>renderer.update(render()));},
  unmount:async()=>act(async()=>renderer.unmount())};
}
async function openQuote(h){await h.press('Compare journey prices');await h.press('View provider and get quote');await h.press('Calculate price');await h.set(h.field('Full vehicle location address')?'Full vehicle location address':'Full collection address','10 Example Road');if(h.field('Full destination address'))await h.set('Full destination address','20 Example Road');await h.press('Recalculate for these addresses');}
async function hold(h){await h.set('Service date (YYYY-MM-DD)','2026-12-10');await h.press('Check availability');await h.choose('Service window (UK time)','09:00');await h.press('Accept quoted price');await h.press('Hold capacity temporarily');}
for(const category of categories)test(category+' uses native comparison → shared profile → address quote → hold → direct job',async t=>{
 const h=await harness(t,{category});await openQuote(h);await hold(h);await h.set('Vehicle registration','TEST123');await h.press('Create direct booking');
 assert.deepEqual(h.bookings,['job-'+category]);assert.equal(h.calls.filter(c=>c.path.endsWith('/booking')).length,1);
 const quoteCalls=h.calls.filter(c=>c.path.endsWith('/quotations'));assert.equal(quoteCalls.length,2);
 assert.equal(quoteCalls[0].body.collectionAddress,undefined);assert.equal(quoteCalls[1].body.collectionAddress,'10 Example Road, B19 1ES');
 assert.equal('grossPence' in quoteCalls[0].body,false);assert.equal('routeMiles' in quoteCalls[0].body,false);
 assert.equal(h.calls.some(c=>c.path==='/services/jobs'&&c.method==='POST'),false);
 assert.equal(h.calls.find(c=>c.path.endsWith('/booking')).body.acceptedGrossPence,category==='inspection'?20000:6250);
 if(category==='inspection'){assert.equal(quoteCalls[1].body.packageId,'package-full');assert.equal(quoteCalls[1].body.destinationAddress,undefined);assert.match(h.text(),/Brakes/);}
});
test('guest can browse and see shared profile but cannot quote, compare or book',async t=>{
 const h=await harness(t,{signedIn:false});assert.ok(h.button('Sign in to compare prices'));assert.equal(h.button('Compare journey prices'),undefined);
 await h.press('View provider and get quote');assert.ok(h.button('Sign in to calculate and book'));assert.equal(h.button('Calculate price'),undefined);assert.equal(h.calls.some(c=>c.method==='POST'),false);
});
test('profile uses the existing account rating and sharing omits private addresses',async t=>{
 const h=await harness(t);await h.press('View provider and get quote');assert.ok(h.text().includes('Overall account rating 4.7/5'));
 await h.press('Share business profile');assert.equal(h.shares[0].message,'https://www.carmazium.com/profile/business-owner#service-delivery');assert.equal(h.renderer.root.findByType('Review').props.profileUserId,'business-owner');
});
test('comparison package and journey handoff do not carry a price into the quote request',async t=>{
 const h=await harness(t,{category:'inspection'});await openQuote(h);
 const b=h.calls.find(c=>c.path.endsWith('/quotations')).body;assert.equal(b.packageId,'package-full');assert.equal(b.vehicleType,'CAR');assert.equal(Object.keys(b).some(k=>/price|gross|miles|reservation/i.test(k)),false);
});
test('failed comparison removes previous selectable prices',async t=>{
 let count=0;const h=await harness(t,{override:path=>path==='/services/marketplace/comparison'&&++count>1?Promise.reject(Error('Route unavailable')):undefined});
 await h.press('Compare journey prices');await h.press('Compare journey prices');assert.match(h.text(),/Route unavailable/);assert.equal(h.button('View provider and get quote'),undefined);
});
test('editing journey invalidates late comparison success and errors',async t=>{
 for(const fail of [false,true]){const p=deferred(),h=await harness(t,{override:path=>path==='/services/marketplace/comparison'?p.promise:undefined});
 await h.press('Compare journey prices');await h.set('Collection postcode','B2 2AA');await act(async()=>fail?p.reject(Error('Old failure')):p.resolve({data:{items:[],message:'Old result',expiresAt:new Date(Date.now()+600000).toISOString()}}));
 assert.doesNotMatch(h.text(),/Old result|Old failure/);}
});
test('duplicate comparison and booking taps issue one request each',async t=>{
 const p=deferred();let stage='compare';const h=await harness(t,{override:path=>path==='/services/marketplace/comparison'&&stage==='compare'?p.promise:undefined});
 const press=h.button('Compare journey prices').props.onPress;await act(async()=>{press();press();});assert.equal(h.calls.filter(c=>c.path==='/services/marketplace/comparison').length,1);
 stage='normal';await act(async()=>p.reject(Error('Retry')));await openQuote(h);await hold(h);await h.set('Vehicle registration','TEST123');
 const book=h.button('Create direct booking').props.onPress;await act(async()=>{book();book();});assert.equal(h.calls.filter(c=>c.path.endsWith('/booking')).length,1);
});
test('expired comparison hides provider-price actions',async t=>{
 const h=await harness(t);await h.press('Compare journey prices');assert.match(h.text(),/Comparison valid until/);assert.match(h.text(),/Availability is provisional; this is not a booking/);assert.match(h.text(),/Estimated total/);await h.advance(700000);assert.match(h.text(),/Comparison expired/);assert.doesNotMatch(h.text(),/Comparison valid until|Estimated total/);assert.equal(h.button('View provider and get quote'),undefined);
});
test('back from shared profile retains journey inputs',async t=>{
 const h=await harness(t);await h.set('Collection postcode','B2 2AA');await h.press('Compare journey prices');await h.press('View provider and get quote');await h.press('Back to providers');assert.equal(h.field('Collection postcode').props.value,'B2 2AA');
});
test('unpublished service cannot use a stale comparison revision',async t=>{
 const h=await harness(t,{override:path=>path.includes('businessUserId=')?{data:{items:[],total:0,page:1,pageSize:20}}:undefined});
 await h.press('View provider and get quote');assert.match(h.text(),/not currently published or eligible/);assert.equal(h.button('Calculate price'),undefined);
});
test('account change invalidates a pending booking response',async t=>{
 const p=deferred(),h=await harness(t,{override:path=>path.endsWith('/booking')?p.promise:undefined});
 await openQuote(h);await hold(h);await h.set('Vehicle registration','TEST123');await h.press('Create direct booking');await h.account('other');
 await act(async()=>p.resolve({data:{jobId:'job-delivery',href:'/services/jobs/job-delivery',viewer:'customer',grossPence:6250}}));assert.equal(h.bookings.length,0);
});
test('mismatched booking target never opens another job or external URL',async t=>{
 for(const href of ['https://example.com','/services/jobs/../admin','/services/jobs/other']){
 const h=await harness(t,{override:path=>path.endsWith('/booking')?{data:{jobId:'job-delivery',href,viewer:'customer',grossPence:6250}}:undefined});
 await openQuote(h);await hold(h);await h.set('Vehicle registration','TEST123');await h.press('Create direct booking');assert.equal(h.bookings.length,0);assert.match(h.text(),/could not be verified/);}
});
test('interrupted booking recovers same vehicle inputs even after quote expiry',async t=>{
 let attempts=0;const h=await harness(t,{override:path=>path.endsWith('/booking')&&++attempts===1?Promise.reject(Error('Response lost')):undefined});
 await openQuote(h);await hold(h);await h.set('Vehicle registration','TEST123');await h.press('Create direct booking');await h.advance(700000);await h.press('Recover direct booking');
 assert.deepEqual(h.bookings,['job-delivery']);const calls=h.calls.filter(c=>c.path.endsWith('/booking'));assert.deepEqual(calls[0].body,calls[1].body);
});
test('invalid registration leaves fields editable and creates no booking',async t=>{
 const h=await harness(t);await openQuote(h);await hold(h);await h.set('Vehicle registration','!');await h.press('Create direct booking');
 assert.equal(h.calls.filter(c=>c.path.endsWith('/booking')).length,0);assert.equal(h.field('Vehicle registration').props.editable,true);assert.match(h.text(),/valid registration/);
});
test('editing an address removes previous capacity controls and discards late repricing',async t=>{
 const h=await harness(t);await openQuote(h);assert.ok(h.button('Check availability'));await h.set('Full collection address','Changed street');assert.equal(h.button('Check availability'),undefined);
});
test('failed hold release retains the hold for retry',async t=>{
 const h=await harness(t,{override:path=>path.endsWith('/cancel')?Promise.reject(Error('Release unavailable')):undefined});
 await openQuote(h);await hold(h);await h.press('Release hold');assert.match(h.text(),/Release unavailable/);assert.ok(h.button('Release hold'));assert.doesNotMatch(h.text(),/Your hold has been released/);
});

test('guest sign-in keeps the edited journey without retaining private addresses',async t=>{
 const h=await harness(t,{signedIn:false});await h.set('Collection postcode','B20 1AA');await h.choose('Service','recovery');await h.press('Sign in to compare prices');
 assert.equal(h.signins[0].category,'recovery');assert.equal(h.signins[0].collectionPostcode,'B20 1AA');assert.equal(h.signins[0].collectionAddress,undefined);
});

for (const completedJobs of [0, 1, 12, undefined, -1]) test('native provider summary shows only valid shared-account job count '+completedJobs, async t=>{
 const h=await harness(t,{override:path=>path.startsWith('/services/marketplace/providers')?{data:{items:[{...provider('delivery'),completedJobs}],total:1,page:1,pageSize:20}}:undefined});
 assert.ok(h.text().includes(completedJobs===undefined||completedJobs<0?'Completed service count unavailable':completedJobs+' completed paid service '+(completedJobs===1?'job':'jobs')));
 assert.ok(h.text().includes('Overall account rating 4.7/5'));
 assert.ok(h.text().includes('Across all services.'));
});

test('native discovery reuses saved postcode and carries radius/region into comparison but never into quotation',async t=>{
 const h=await harness(t,{geography:true});
 await h.press('Use saved retail postcode');await h.choose('Provider radius','25 miles');await h.choose('Provider region','West Midlands');
 await h.set('County or council area (full name, optional)','Birmingham');await h.choose('Provider order','Nearest first');
 await h.press('Find providers');let path=h.calls.at(-1).path;assert.match(path,/nearPostcode=B19\+1ES/);assert.match(path,/radiusMiles=25/);
 await h.press('Compare journey prices');const comparison=h.calls.find(c=>c.path.endsWith('/comparison')).body;
 assert.equal(comparison.region,'West Midlands');assert.equal(comparison.county,'Birmingham');assert.equal(comparison.sort,'nearest');
 await h.press('View provider and get quote');await h.press('Calculate price');
 const quote=h.calls.find(c=>c.path.endsWith('/quotations')).body;
 for(const key of ['nearPostcode','radiusMiles','region','county','sort','latitude','longitude'])assert.equal(quote[key],undefined);
 await h.press('Back to providers');assert.equal(h.field('Search near postcode').props.value,'B19 1ES');await h.press('Find providers');assert.match(h.calls.at(-1).path,/radiusMiles=25/);
});
test('clearing native location filters removes restrictions from the next search',async t=>{
 const h=await harness(t,{geography:true});await h.press('Use saved retail postcode');await h.choose('Provider radius','10 miles');
 await h.press('Clear location filters');await h.press('Find providers');
 assert.doesNotMatch(h.calls.at(-1).path,/nearPostcode|radiusMiles|latitude|longitude/);
});

const selectedVehicle={sourceAuctionId:'33333333-3333-4333-8333-333333333333',listingId:'11111111-1111-4111-8111-111111111111',vehicleRegistration:'AB12CDE',vehicleDetails:'Example selected car'};
for(const category of categories)test(category+' retains selected listing across comparison, addresses and booking',async t=>{
 const h=await harness(t,{category,entry:selectedVehicle});await openQuote(h);await hold(h);
 assert.equal(h.field('Vehicle registration').props.value,'AB12CDE');
 assert.equal(h.field('Vehicle details (required without registration)').props.value,'Example selected car');
 await h.press('Create direct booking');
 assert.deepEqual(h.calls.find(c=>c.path.endsWith('/booking')).body,{...selectedVehicle,acceptedGrossPence:category==='inspection'?20000:6250});
 for(const c of h.calls.filter(c=>c.path.endsWith('/quotations')||c.path.endsWith('/comparison')||c.path.endsWith('/holds'))){
  for(const key of Object.keys(selectedVehicle))assert.equal(key in c.body,false,'Private vehicle data excluded from '+c.path);
 }
});
test('selected vehicle survives guest sign-in from directory and provider without entering shared profile URL',async t=>{
 const h=await harness(t,{signedIn:false,entry:selectedVehicle});
 await h.press('Sign in to compare prices');assert.equal(h.signins[0].listingId,selectedVehicle.listingId);
 await h.press('View provider and get quote');await h.press('Share business profile');
 assert.equal(h.shares[0].message,'https://www.carmazium.com/profile/business-owner#service-delivery');
 await h.press('Sign in to calculate and book');
 assert.equal(h.signins[1].vehicleRegistration,'AB12CDE');assert.equal(h.signins[1].listingId,selectedVehicle.listingId);
});

test('self-collection keeps the purchase action separate and creates no service booking',async t=>{
 const h=await harness(t,{entry:selectedVehicle});
 const before=h.calls.length;
 await h.press("I'm collecting this car myself");
 assert.match(h.text(),/does not mark the car collected/);
 assert.equal(h.calls.length,before);assert.equal(h.bookings.length,0);
 await h.press('Find a transport provider');
 assert.ok(h.button('Compare journey prices'));
});

test('native comparison discloses omitted prices and displays automatic adjustments',async t=>{
 const adjusted={...price(6300),servicePence:6250,charges:[{id:'size',label:'Large vehicle',amountPence:300,minimumIncludes:true}],discounts:[{id:'offer',label:'Provider discount',amountPence:250}],discountTiming:'AFTER_MINIMUM',discountPence:250};
 const h=await harness(t,{override:(path,body)=>path==='/services/marketplace/comparison'?{data:{items:[{provider:provider('delivery'),package:null,price:adjusted}],total:1,page:1,pageSize:20,unavailablePriceCount:2,expiresAt:new Date(Date.now()+600000).toISOString(),routeMiles:50,attribution:'Synthetic',message:'Comparison',details:body}}:undefined});
 await h.press('Compare journey prices');
 const text=h.renderer.root.findAllByType('Text').map(n=>n.children.join('')).join('\n');
 assert.match(text,/2 matching options could not be priced and are not included in these results/);
 assert.match(text,/Large vehicle \(counts towards minimum\): £3.00/);
 assert.match(text,/Discount: Provider discount: −£2.50/);
});
test('native complete comparison does not imply omitted prices',async t=>{
 const h=await harness(t);await h.press('Compare journey prices');
 assert.doesNotMatch(h.text(),/matching options could not be priced/);
});


test('verified native booking success replaces recovery and release with View booking',async t=>{
 const h=await harness(t);await openQuote(h);await hold(h);await h.set('Vehicle registration','TEST123');await h.press('Create direct booking');
 assert.deepEqual(h.bookings,['job-delivery']);assert.equal(!!h.button('Recover direct booking'),false,'Successful booking must remove recovery controls');assert.equal(!!h.button('Release hold'),false);
 assert.ok(h.button('View booking'));assert.match(h.text(),/Your direct booking has been created/);
});

test('verified native booking View action survives quotation expiry without another HTTP request',async t=>{
 const h=await harness(t);await openQuote(h);await hold(h);await h.set('Vehicle registration','TEST123');await h.press('Create direct booking');
 const requests=h.calls.length;await h.advance(700000);assert.ok(h.button('View booking'));assert.equal(!!h.button('Recover direct booking'),false);assert.equal(!!h.button('Release hold'),false);
 await h.press('View booking');assert.deepEqual(h.bookings,['job-delivery','job-delivery']);assert.equal(h.calls.length,requests);
});
test('retained native book and release callbacks are inert after verified success',async t=>{
 const h=await harness(t);await openQuote(h);await hold(h);await h.set('Vehicle registration','TEST123');
 const book=h.button('Create direct booking').props.onPress,release=h.button('Release hold').props.onPress;
 await h.press('Create direct booking');const requests=h.calls.length;
 await act(async()=>{book();release();book()});assert.equal(h.calls.length,requests);assert.deepEqual(h.bookings,['job-delivery']);assert.ok(h.button('View booking'));
});
test('retained native View booking callbacks cannot navigate after account change or job-screen unmount',async t=>{
 for(const change of ['account','unmount','quote']){
  const h=await harness(t);await openQuote(h);await hold(h);await h.set('Vehicle registration','TEST123');await h.press('Create direct booking');
  const view=h.button('View booking').props.onPress,requests=h.calls.length;
  if(change==='account')await h.account('different-customer');else if(change==='quote')await h.set('Full collection address','Changed address');else await h.unmount();
  await act(async()=>view());assert.deepEqual(h.bookings,['job-delivery'],change);
  assert.equal(h.calls.filter(call=>call.path.endsWith('/booking')).length,1);assert.equal(h.calls.filter(call=>call.path.endsWith('/cancel')).length,0);
  if(change!=='account')assert.equal(h.calls.length,requests);
 }
});
test('unverified native booking responses retain recovery until a verified success',async t=>{
 for(const patch of [{href:'https://example.com'},{href:'/services/jobs/other'},{jobId:'../other'},{viewer:'provider'},{grossPence:1}]){
  let attempts=0;const h=await harness(t,{override:path=>path.endsWith('/booking')&&++attempts===1?{data:{jobId:'job-delivery',href:'/services/jobs/job-delivery',viewer:'customer',grossPence:6250,...patch}}:undefined});
  await openQuote(h);await hold(h);await h.set('Vehicle registration','TEST123');await h.press('Create direct booking');
  assert.equal(h.bookings.length,0);assert.equal(!!h.button('View booking'),false);assert.ok(h.button('Recover direct booking'));assert.ok(h.button('Release hold'));
  await h.press('Recover direct booking');assert.deepEqual(h.bookings,['job-delivery']);assert.ok(h.button('View booking'));assert.equal(!!h.button('Recover direct booking'),false);
  const calls=h.calls.filter(call=>call.path.endsWith('/booking'));assert.equal(calls.length,2);assert.deepEqual(calls[0].body,calls[1].body);assert.equal(h.calls.filter(call=>call.path.endsWith('/cancel')).length,0);
 }
});
test('lost native booking response keeps recovery and switches to navigation only after success',async t=>{
 let attempts=0;const h=await harness(t,{override:path=>path.endsWith('/booking')&&++attempts===1?Promise.reject(Error('Response lost')):undefined});
 await openQuote(h);await hold(h);await h.set('Vehicle registration','TEST123');await h.press('Create direct booking');assert.equal(!!h.button('View booking'),false);assert.ok(h.button('Recover direct booking'));
 await h.advance(700000);await h.press('Recover direct booking');assert.ok(h.button('View booking'));assert.equal(!!h.button('Release hold'),false);
 const requests=h.calls.length;await h.press('View booking');assert.equal(h.calls.length,requests);assert.deepEqual(h.bookings,['job-delivery','job-delivery']);
});


function visualProviderFixture(category, mutate) {
 return (path)=>path.startsWith('/services/marketplace/providers?') ? {data:{items:[mutate(provider(category))],total:1,page:1,pageSize:20}} : undefined;
}
test('native catalogue shows published inspection package price without promising a calculated total',async t=>{
 const h=await harness(t,{category:'inspection'});
 assert.match(h.text(),/Published pricing/);
 assert.match(h.text(),/Packages from \u00a3200\.00/);
 assert.doesNotMatch(h.text(),/Destination coverage|Estimated total/);
 assert.ok(h.button('View provider and get quote'));
});
test('native mixed inspection packages ignore non-fixed and malformed prices',async t=>{
 const h=await harness(t,{category:'inspection',override:visualProviderFixture('inspection',p=>({...p,inspectionPackages:[p.inspectionPackages[0],{...p.inspectionPackages[0],id:'hourly',pricing:{...rule,model:{kind:'HOURLY',pencePerHour:7000}}},{...p.inspectionPackages[0],id:'invalid',pricing:{...rule,model:{kind:'FIXED',pricePence:-1}}}]}))});
 assert.match(h.text(),/Fixed-price packages from \u00a3200\.00/);
 assert.doesNotMatch(h.text(),/Infinity|NaN|\u00a3-0\.01/);
});
test('native non-fixed inspection packages request calculation rather than a fictional starting price',async t=>{
 const h=await harness(t,{category:'inspection',override:visualProviderFixture('inspection',p=>({...p,inspectionPackages:[{...p.inspectionPackages[0],pricing:{...rule,model:{kind:'HOURLY',pencePerHour:7000}}}]}))});
 assert.match(h.text(),/Calculate your price/);
 assert.doesNotMatch(h.text(),/Packages from|Infinity/);
});
test('native provider card preserves mandatory customer charge and does not invent verification or rating',async t=>{
 const h=await harness(t,{override:visualProviderFixture('delivery',p=>({...p,customerServiceChargePercent:3,verified:false,rating:{average:Infinity,count:3},coverageRequiresAddress:true}))});
 assert.match(h.text(),/Calculate total including the 3% customer service charge/);
 assert.match(h.text(),/Account rating unavailable/);
 assert.match(h.text(),/Radius coverage is provisional/);
 assert.doesNotMatch(h.text(),/per mile|Verified vehicle delivery provider|Infinity/);
 assert.ok(h.button('View provider and get quote'));
});
test('native estimate hierarchy preserves server amount and separates published rate from estimated total',async t=>{
 const h=await harness(t);
 await h.press('Compare journey prices');
 assert.match(h.text(),/Published pricing/);
 assert.match(h.text(),/\u00a31\.25 per mile/);
 assert.match(h.text(),/Estimated total/);
 assert.match(h.text(),/\u00a362\.50/);
 assert.match(h.text(),/Confirm the full address and availability before booking/);
 await h.press('View provider and get quote');
 assert.ok(h.button('Calculate price'));
});

test('capacity presentation separates a temporary hold from a confirmed booking',async t=>{
 const h=await harness(t);await openQuote(h);
 assert.match(h.text(),/Service scheduling/);
 assert.match(h.text(),/Holding capacity does not take payment/);
 await hold(h);
 assert.match(h.text(),/Held service window/);
 assert.match(h.text(),/2026-12-10/);
 assert.match(h.text(),/UK time/);
 assert.match(h.text(),/Changing the quotation will not extend this hold/);
 assert.equal(h.bookings.length,0);
});

test('accepted retail purchase retains only its offer identity through native delivery booking',async t=>{
 const retail={listingId:selectedVehicle.listingId,sourceOfferId:'44444444-4444-4444-8444-444444444444',vehicleRegistration:'AB12CDE',vehicleDetails:'Example selected car'};
 const h=await harness(t,{entry:retail});await openQuote(h);await hold(h);
 assert.equal(h.field('Vehicle registration').props.value,retail.vehicleRegistration);
 await h.press('Create direct booking');
 assert.deepEqual(h.bookings,['job-delivery']);
 assert.deepEqual(h.calls.find(c=>c.path.endsWith('/booking')).body,{...retail,acceptedGrossPence:6250});
 for(const c of h.calls.filter(c=>c.path.endsWith('/quotations')||c.path.endsWith('/comparison')||c.path.endsWith('/holds')))for(const key of Object.keys(retail))assert.equal(key in c.body,false,key);
});
test('standalone native delivery booking carries no purchase identifiers',async t=>{
 const h=await harness(t);await openQuote(h);await hold(h);await h.set('Vehicle registration','TEST123');await h.press('Create direct booking');
 assert.deepEqual(h.bookings,['job-delivery']);
 const body=h.calls.find(c=>c.path.endsWith('/booking')).body;
 for(const key of ['listingId','sourceAuctionId','sourceOfferId']) assert.equal(key in body,false,key);
 assert.equal(body.vehicleRegistration,'TEST123');
});


for (const [category,allowed,blocked] of [
 ['delivery',['delivery','collection','recovery'],['inspection']],
 ['inspection',['inspection'],['delivery','collection','recovery']],
]) test('emergency switch filters directory and business profile for '+category,async t=>{
 const h=await harness(t,{category,props:{allowedCategories:allowed}});
 const options=title=>h.renderer.root.findAllByType('Picker').find(p=>p.props.title===title).props.options;
 for(const cat of blocked)assert.equal(options('Service').some(x=>x.includes(cat)),false);
 await h.press('View provider and get quote');
 for(const cat of blocked)assert.equal(options('Business service').some(x=>x.includes(cat)),false);
 assert.ok(h.button('Calculate price'));
});
test('unknown authenticated settings do not start discovery or comparison',async t=>{
 const h=await harness(t,{props:{allowedCategories:undefined}});
 assert.match(h.text(),/availability has not been confirmed/);
 assert.equal(h.calls.length,0);
 assert.equal(h.button('Compare journey prices'),undefined);
});
test('revoking a category clears the quote and blocks retained callbacks even after re-enable',async t=>{
 const h=await harness(t,{props:{allowedCategories:categories}});
 await h.press('View provider and get quote');
 const old=h.button('Calculate price').props.onPress;
 await h.update({allowedCategories:['inspection']});
 assert.match(h.text(),/temporarily unavailable/);
 assert.equal(h.button('Calculate price'),undefined);
 const n=h.calls.length;
 await act(async()=>old());
 assert.equal(h.calls.length,n);
 await h.update({allowedCategories:categories});
 assert.ok(h.button('Compare journey prices'));
 await act(async()=>old());
 assert.equal(h.calls.filter(c=>c.path.endsWith('/quotations')).length,0);
});
test('stale directory callback cannot select disabled category after settings change',async t=>{
 const h=await harness(t);
 const stale=h.button('View provider and get quote').props.onPress;
 const compare=h.button('Compare journey prices').props.onPress;
 await h.update({allowedCategories:['inspection']});
 const n=h.calls.length;
 await act(async()=>{stale();compare();});
 assert.equal(h.calls.length,n);
 assert.equal(h.button('Calculate price'),undefined);
});
test('late catalogue response from revoked scope cannot restore cards',async t=>{
 const pending=deferred();
 const h=await harness(t,{override:path=>path.includes('/services/marketplace/providers')?pending.promise:undefined});
 await h.update({allowedCategories:[]});
 await act(async()=>pending.resolve({data:{items:[provider('delivery')],total:1,page:1,pageSize:20}}));
 assert.equal(h.button('View provider and get quote'),undefined);
 assert.match(h.text(),/temporarily unavailable/);
});
test('guest preview survives unavailable settings but sign-in fails closed',async t=>{
 const h=await harness(t,{signedIn:false,props:{allowedCategories:[]}});
 assert.ok(h.button('Sign in to compare prices'));
 assert.equal(h.button('Compare journey prices'),undefined);
 await h.update({signedIn:true});
 assert.match(h.text(),/temporarily unavailable/);
 assert.equal(h.calls.some(c=>c.method==='POST'),false);
});
test('paused transport preserves self-collection without a service request',async t=>{
 const h=await harness(t,{entry:{listingId:'listing-test'},props:{allowedCategories:[]}});
 await h.press("I'm collecting this car myself");
 assert.match(h.text(),/No TradeXchange booking or transport payment/);
 assert.equal(h.calls.length,0);
});
test('unexpected disabled category in directory response cannot be selected',async t=>{
 const h=await harness(t,{props:{allowedCategories:['delivery']},override:path=>path.includes('/services/marketplace/providers')?{data:{items:[provider('inspection')],total:1,page:1,pageSize:20}}:undefined});
 assert.equal(h.button('View provider and get quote'),undefined);
});
