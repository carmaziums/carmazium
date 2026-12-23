import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync,existsSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {runInNewContext} from 'node:vm';
import React from 'react';
import {act,create} from 'react-test-renderer';
import ts from 'typescript';
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const src=resolve(dirname(fileURLToPath(import.meta.url)),'../../../src');
const event={preventDefault(){}};
const selected={sourceAuctionId:'33333333-3333-4333-8333-333333333333',listingId:'11111111-1111-4111-8111-111111111111',vehicleRegistration:'AB12CDE',vehicleDetails:'Example selected car'};
const categories=['delivery','collection','recovery','inspection'];
const price={currency:'GBP',pricingVersion:'v1',servicePence:1250,basePence:5000,minimumAdjustmentPence:0,subtotalPence:6250,tax:{mode:'NONE'},taxPence:0,grossPence:6250,platformFeePence:563,contractorPence:5687};
const rule={model:{kind:'MILEAGE',pencePerMile:125},minimumPence:5000,basePence:5000,tax:{mode:'NONE'}};
const provider=category=>({id:'revision-'+category,businessUserId:'business-owner',businessName:'Example provider',logo:null,operatingArea:'B19',category,title:category,description:'Published service',vehicleTypes:['CAR'],collectionCoverage:{kind:'UK_NATIONWIDE'},destinationCoverage:{kind:'UK_NATIONWIDE'},pricing:category==='inspection'?null:rule,inspectionPackages:category==='inspection'?[{id:'full',name:'Full inspection',description:'Checks',includedChecks:['Brakes'],durationMinutes:90,vehicleTypes:['CAR'],pricing:{...rule,model:{kind:'FIXED',pricePence:6250}}}]:[],rating:{average:4.5,count:2},verified:true});
function text(node){return typeof node==='string'?node:node?.children?.map(text).join('')||'';}
function providerLink(scope){const links=scope.findAllByType('a').filter(n=>typeof n.props.href==='string'&&n.props.href.startsWith('/profile/business-owner')&&n.props.href.includes('#service-'));assert.equal(links.length,1,'Exactly one provider quotation link');return links[0];}
async function harness(t,{category='delivery',query,override,guest=false}={}){
 let location=new URL('https://www.carmazium.com/services/'+(category==='inspection'?'inspection':'delivery')+'/new?'+(query??new URLSearchParams({kind:category,sourceAuctionId:selected.sourceAuctionId,listingId:selected.listingId,registration:'ab12 cde',vehicleTitle:selected.vehicleDetails}).toString()));
 let tree,user=guest?null:{id:'customer'},q,held;
 const calls=[],routes=[],stored=[],cache=new Map();
 const api=async(path,options={})=>{
  const body=options.body?JSON.parse(options.body):undefined;calls.push({path,body});
  if(override){const value=override(path,body);if(value!==undefined)return value;}
  if(path.startsWith('/services/marketplace/providers?'))return {data:{items:[provider(category)],total:1,page:1,pageSize:20}};
  if(path==='/services/marketplace/comparison')return {data:{items:[{provider:provider(category),package:provider(category).inspectionPackages[0]||null,price}],details:body,total:1,page:1,pageSize:20,expiresAt:new Date(Date.now()+600000).toISOString(),routeMiles:10,attribution:'Synthetic route',message:'Comparison'}};
  if(path.endsWith('/quotations')){q={id:'quote-'+calls.length,precision:body.collectionAddress?'ADDRESS_ESTIMATE':'POSTCODE_ESTIMATE',reservationAvailable:!!body.collectionAddress,expiresAt:new Date(Date.now()+600000).toISOString(),routeMiles:10,attribution:'Synthetic',message:'Stored quotation',price};return {data:q};}
  if(path.includes('/availability?'))return {data:{date:new URL(path,location).searchParams.get('date'),timeZone:'Europe/London',windows:[{startMinute:540,endMinute:1020,remaining:1}]}};
  if(path.endsWith('/holds')){held={id:'held',quotationId:q.id,...body,status:'HELD',bookingAvailable:true,expiresAt:q.expiresAt,message:'Temporary'};return {data:held};}
  if(path.endsWith('/booking'))return {data:{jobId:'job-1',href:'/services/jobs/job-1',viewer:'customer',grossPence:6250}};
  throw Error('Unexpected API '+path);
 };
 const modules={react:React,
  '@/lib/featureFlags':{deliveryServiceEnabled:true,inspectionServiceEnabled:true},
  '@/lib/serviceJobFormValidation':{},'@/lib/ukServiceDateTime':{},'@/components/ui/buttonVariants':{buttonVariants:()=>''},
  '@/lib/servicesApi':{createJob:()=>{throw Error('Legacy job creation must not mount')}},
  '@/hooks/useSessionDraft':{useSessionDraft:()=>{throw Error('Legacy draft must not mount')}},
  '@/components/auth/RequireAuth':{RequireAuth:()=>{throw Error('Legacy request gate must not mount')}},
  '@/components/services/ServiceTemporarilyUnavailable':{ServiceTemporarilyUnavailable:()=>null},
  '@/components/tradexchange/TradeXchangeAccountActions':{TradeXchangePartnerAction:()=>null},'next/navigation':{useSearchParams:()=>new URLSearchParams(location.search),useRouter:()=>({push:p=>routes.push(p)})},
  'next/link':{__esModule:true,default:p=>React.createElement('a',p)},
  'lucide-react':new Proxy({},{get:()=>()=>null}),
  '@/context/AuthContext':{useAuth:()=>({user})},
  '@/components/ui/Button':{Button:p=>React.createElement('button',p)},
  '@/components/ui/ResponsiveFilterPanel':{ResponsiveFilterPanel:p=>React.createElement('filters',null,p.children)},
  './ProviderLocationFilters':{ProviderLocationFilters:()=>null},
  '@/lib/apiClient':{apiClient:api},'./apiClient':{apiClient:api}};
 function load(file){
  file=resolve(src,file);if(cache.has(file))return cache.get(file);
  const exports={};cache.set(file,exports);
  const code=ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.React,esModuleInterop:true,target:ts.ScriptTarget.ES2022}}).outputText;
  const window={get location(){return location;},scrollY:0,addEventListener(){},removeEventListener(){},scrollTo(){}};
  runInNewContext(code,{exports,React,URL,URLSearchParams,Error,Date,process:{env:{NEXT_PUBLIC_TRADEXCHANGE_MARKETPLACE_ENABLED:'true'}},window,sessionStorage:{getItem:()=>null,setItem:(k,v)=>stored.push({k,v})},document:{addEventListener(){},removeEventListener(){},getElementById:()=>null},requestAnimationFrame:fn=>(fn(),1),cancelAnimationFrame(){},setInterval:()=>1,clearInterval(){},setTimeout:()=>1,clearTimeout(){},require:name=>{
   if(name in modules)return modules[name];
   let p=name.startsWith('@/')?resolve(src,name.slice(2)):name.startsWith('.')?resolve(dirname(file),name):null;
   if(!p)throw Error('Unexpected import '+name);
   for(const ext of ['.tsx','.ts'])if(existsSync(p+ext))return load(p+ext);
   throw Error('Missing '+name);
  }});
  return exports;
 }
 const {MarketplaceEntry}=load('components/tradexchange/marketplace/MarketplaceEntry.tsx');
 const {QuotationCalculator}=load('components/tradexchange/marketplace/BusinessServices.tsx');
 await act(async()=>{tree=create(React.createElement(MarketplaceEntry,{service:category==='inspection'?'inspection':'delivery'}));});
 t.after(async()=>act(async()=>tree.unmount()));
 const field=(scope,label)=>{const node=scope.findAllByType('label').find(n=>text(n).startsWith(label));assert.ok(node,'Label '+label);return node.findAll(n=>['input','select','textarea'].includes(n.type))[0];};
 const set=async(scope,label,value)=>act(async()=>field(scope,label).props.onChange({target:{value}}));
 const button=(scope,label)=>scope.findAllByType('button').find(b=>text(b)===label);
 const click=async(scope,label)=>{const b=button(scope,label);assert.ok(b,'Button '+label);assert.ok(!b.props.disabled,'Enabled '+label);await act(async()=>b.props.onClick?.());};
 const submit=async scope=>act(async()=>scope.findByType('form').props.onSubmit(event));
 return {get root(){return tree.root},calls,routes,stored,load,field,set,button,click,submit,
  page:async file=>{const Component=load(file).default;await act(async()=>tree.update(React.createElement(Component)));},
  open:async href=>{location=new URL(href,location);await act(async()=>tree.update(React.createElement(QuotationCalculator,{provider:provider(category)})));},
  changeLink:async href=>{location=new URL(href,location);await act(async()=>tree.update(React.createElement(MarketplaceEntry,{service:category==='inspection'?'inspection':'delivery'})));},
  account:async id=>{user=id?{id}:null;await act(async()=>tree.update(React.createElement(QuotationCalculator,{provider:provider(category)})));}};
}
for(const category of categories)test(category+' website retains the selected vehicle from comparison through direct booking',async t=>{
 const h=await harness(t,{category});
 const comparison=h.root.findByProps({'aria-labelledby':'compare-service-prices'});
 await h.set(comparison,category==='inspection'?'Vehicle location postcode':'Collection postcode','B19 1ES');
 if(category!=='inspection')await h.set(comparison,'Destination postcode','B1 1AA');
 await h.set(comparison,'Vehicle type','CAR');await h.submit(comparison);
 const href=comparison.findByType('a').props.href;
 assert.equal(new URL(href,'https://www.carmazium.com').searchParams.get('listingId'),selected.listingId);
 await h.open(href);await h.submit(h.root);
 const addresses=h.root.findByProps({'aria-label':'Confirm service addresses'});
 await h.set(addresses,category==='inspection'?'Vehicle location address':'Full collection address','10 Example Road');
 if(category!=='inspection')await h.set(addresses,'Full destination address','20 Example Road');
 await h.submit(addresses);
 const availability=h.root.findByProps({'aria-label':'Check service availability'});
 await h.set(availability,'Preferred service date',new Date(Date.now()+10*86400000).toISOString().slice(0,10));await h.submit(availability);
 await h.set(availability,'Available service window','540');
 await act(async()=>availability.findAllByType('input').find(n=>n.props.type==='checkbox').props.onChange({target:{checked:true}}));
 await h.click(availability,'Hold capacity temporarily');
 assert.equal(h.field(availability,'Vehicle registration').props.value,selected.vehicleRegistration);
 assert.equal(h.field(availability,'Vehicle details').props.value,selected.vehicleDetails);
 await h.submit(availability);assert.deepEqual(h.routes,['/services/jobs/job-1']);
 assert.deepEqual(h.calls.find(c=>c.path.endsWith('/booking')).body,{...selected,acceptedGrossPence:6250});
 for(const c of h.calls.filter(c=>!c.path.endsWith('/booking'))){
  const raw=JSON.stringify(c);assert.doesNotMatch(raw,/11111111|AB12CDE|Example selected car/);
 }
 assert.equal(h.calls.some(c=>c.path==='/services/jobs'),false);
});
test('browse provider links retain bounded vehicle context and ignore private addresses, prices and foreign routing hints',async t=>{
 const h=await harness(t,{query:'listingId='+selected.listingId+'&registration=ab12+cde&vehicleTitle=Example+car&grossPence=1&collectionAddress=Private&redirect=https://evil.invalid'});
 const link=providerLink(h.root).props.href,p=new URL(link,'https://www.carmazium.com');
 assert.equal(p.searchParams.get('registration'),'AB12CDE');assert.equal(p.searchParams.get('listingId'),selected.listingId);
 assert.equal(p.searchParams.has('grossPence'),false);assert.equal(p.searchParams.has('collectionAddress'),false);assert.equal(p.searchParams.has('redirect'),false);
});
test('self collection does not create or mutate any booking and keeps return to providers',async t=>{
 const h=await harness(t);const before=h.calls.length;
 await h.click(h.root,'I’m collecting this car myself');assert.match(text(h.root),/does not mark the vehicle collected/);
 assert.equal(h.calls.length,before);await h.click(h.root,'Find a transport provider');
 assert.ok(h.root.findByProps({'aria-labelledby':'compare-service-prices'}));
});
test('a same-route vehicle change remounts its context rather than retaining the previous listing',async t=>{
 const h=await harness(t);
 await h.changeLink('?listingId=22222222-2222-4222-8222-222222222222&registration=XY99ZZZ&vehicleTitle=Second+car');
 const href=providerLink(h.root).props.href;assert.match(href,/XY99ZZZ/);assert.doesNotMatch(href,/AB12CDE|11111111/);
});
test('vehicle hints are bounded and absent without a selected listing',async t=>{
 const h=await harness(t),{marketplaceVehicle,marketplaceVehicleJourney}=h.load('lib/marketplaceVehicle.ts');
 assert.deepEqual(JSON.parse(JSON.stringify(marketplaceVehicle(new URLSearchParams('registration=AB12CDE')))),{});
 const v=marketplaceVehicle(new URLSearchParams({listingId:'x'.repeat(100),registration:'ab12 cde',vehicleTitle:'x'.repeat(600),year:'3000'}));
 assert.equal(v.listingId.length,36);assert.equal(v.vehicleDetails.length,120);assert.equal(v.vehicleRegistration,'AB12CDE');
 const p=new URLSearchParams(marketplaceVehicleJourney('collectionPostcode=B19+1ES&grossPence=1&collectionAddress=secret&holdId=bad',v));
 assert.equal(p.get('collectionPostcode'),'B19 1ES');assert.equal(p.has('grossPence'),false);assert.equal(p.has('holdId'),false);assert.equal(p.has('collectionAddress'),false);
});

for(const service of ['delivery','inspection'])for(const suffix of ['','/new'])test(service+suffix+' uses the enabled marketplace without mounting legacy request drafts',async t=>{
 const h=await harness(t,{category:service,guest:true});await h.page('app/services/'+service+suffix+'/page.tsx');
 assert.ok(h.root.findByProps({'aria-labelledby':'compare-service-prices'}));
 assert.equal(h.calls.some(c=>c.path==='/services/jobs'),false);
 assert.match(providerLink(h.root).props.href,/11111111/);
});

test('sign-in preserves the selected vehicle and resets prior quotation state',async t=>{
 const h=await harness(t,{guest:true});
 const href=new URL(providerLink(h.root).props.href,'https://www.carmazium.com');
 for(const [key,value] of Object.entries({collectionPostcode:'B19 1ES',destinationPostcode:'B1 1AA',vehicleType:'CAR',vehicleCondition:'RUNNING'}))href.searchParams.set(key,value);
 await h.open(href);await h.account('signed-in-customer');await h.submit(h.root);
 const addresses=h.root.findByProps({'aria-label':'Confirm service addresses'});
 await h.set(addresses,'Full collection address','10 Example Road');await h.set(addresses,'Full destination address','20 Example Road');await h.submit(addresses);
 await h.account('another-customer');
 assert.equal(h.root.findAllByProps({'aria-label':'Confirm service addresses'}).length,0);
 await h.submit(h.root);
 const component=h.root.findAll(n=>n.props.selectedVehicle?.listingId===selected.listingId);
 assert.ok(component.length>0);assert.equal(component[0].props.selectedVehicle.vehicleRegistration,'AB12CDE');
});


test('accepted retail purchase preserves offer identity through full-address delivery booking',async t=>{
 const offer='44444444-4444-4444-8444-444444444444';
 const query=new URLSearchParams({kind:'delivery',sourceOfferId:offer,listingId:selected.listingId,registration:'ab12 cde',vehicleTitle:selected.vehicleDetails}).toString();
 const h=await harness(t,{query});
 const comparison=h.root.findByProps({'aria-labelledby':'compare-service-prices'});
 await h.set(comparison,'Collection postcode','B19 1ES');
 await h.set(comparison,'Destination postcode','B1 1AA');
 await h.set(comparison,'Vehicle type','CAR');await h.submit(comparison);
 const href=comparison.findByType('a').props.href;
 const link=new URL(href,'https://www.carmazium.com');
 assert.equal(link.searchParams.get('sourceOfferId'),offer);
 assert.equal(link.searchParams.has('sourceAuctionId'),false);
 await h.open(href);await h.submit(h.root);
 const addresses=h.root.findByProps({'aria-label':'Confirm service addresses'});
 await h.set(addresses,'Full collection address','10 Example Road');
 await h.set(addresses,'Full destination address','20 Example Road');await h.submit(addresses);
 const availability=h.root.findByProps({'aria-label':'Check service availability'});
 await h.set(availability,'Preferred service date',new Date(Date.now()+10*86400000).toISOString().slice(0,10));await h.submit(availability);
 await h.set(availability,'Available service window','540');
 await act(async()=>availability.findAllByType('input').find(n=>n.props.type==='checkbox').props.onChange({target:{checked:true}}));
 await h.click(availability,'Hold capacity temporarily');
 await h.submit(availability);
 assert.deepEqual(h.routes,['/services/jobs/job-1']);
 assert.deepEqual(h.calls.find(c=>c.path.endsWith('/booking')).body,{sourceOfferId:offer,listingId:selected.listingId,vehicleRegistration:'AB12CDE',vehicleDetails:selected.vehicleDetails,acceptedGrossPence:6250});
 for(const c of h.calls.filter(c=>!c.path.endsWith('/booking'))) assert.doesNotMatch(JSON.stringify(c),/44444444|11111111|AB12CDE|Example selected car/);
});
test('standalone service link drops previous purchase context on the same route',async t=>{
 const h=await harness(t);
 await h.changeLink('?kind=delivery');
 const url=new URL(providerLink(h.root).props.href,'https://www.carmazium.com');
 for(const key of ['listingId','sourceAuctionId','sourceOfferId','registration','vehicleTitle']) assert.equal(url.searchParams.has(key),false,key);
 assert.equal(h.root.findAllByProps({'aria-label':'Selected vehicle'}).length,0);
});
