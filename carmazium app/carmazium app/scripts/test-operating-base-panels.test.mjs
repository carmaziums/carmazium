import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const deferred = () => { let resolve, reject; const promise = new Promise((yes,no)=>{resolve=yes;reject=no;}); return {promise,resolve,reject}; };
const text = node => typeof node === 'string' || typeof node === 'number' ? String(node) : node?.children?.map(text).join('') || '';
const plain = value => JSON.parse(JSON.stringify(value));
const base = (extra={}) => ({ businessId:'business',currentRevision:0,radiusCoverageEnabled:false,addresses:{BUSINESS_ADDRESS:'10 Business Road, Birmingham, B1 1AA',KYC_TRADING_ADDRESS:'20 Trading Road, Birmingham, B2 2AA'},privateProofAvailable:true,submissions:[],...extra });
const submission = (extra={}) => ({id:'submission',revision:1,addressSource:'BUSINESS_ADDRESS',status:'UNVERIFIED',
 point:{latitude:52.48,longitude:-1.9,accuracyMetres:10,capturedAt:new Date().toISOString(),source:'FIRST_PARTY_DEVICE'},
 submittedAt:new Date().toISOString(),submittedById:'owner',reviewVersion:'a'.repeat(64),review:null,...extra});
async function harness(t,{admin=false,record=base(),override,selection,role}={}) {
 let user={id:admin?'admin':'owner'},profile={id:user.id,role:role||(admin?'ADMIN':'DEALER'),dealerProfile:{id:'business'}};
 let workspace=selection===undefined?{userId:'owner',id:'dealer:business'}:selection,server=plain(record),clock=Date.now(),renderer,capabilityId='capability';
 const calls=[],positions=[],choices=[],intervals=new Map(),timeouts=new Map();let timerId=0;
 class Clock extends Date { static now(){return clock;} }
 const api=async(path,options={})=>{
  const method=options.method||'GET',body=options.body?JSON.parse(options.body):undefined;calls.push({path,method,body});
  const ctx={body,record:server,setRecord:value=>{server=plain(value);},calls};
  if(override){const value=override(path,options,ctx);if(value!==undefined)return await value;}
  if(method==='GET'&&path.endsWith('/proof'))return {data:{url:'https://storage.example.invalid/private-proof?temporary=1'}};
  if(method==='GET')return {data:plain(server)};
  if(path.endsWith('/withdraw')){
   const current=server.submissions[0];
   if(current.status!=='APPROVED'||current.withdrawal||body.expectedRevision!==server.currentRevision||body.expectedReviewVersion!==current.reviewVersion)throw Error('Approval changed. Reload.');
   server.currentRevision++;current.status='WITHDRAWN';current.withdrawal={withdrawnById:'admin',withdrawnAt:new Date(clock).toISOString(),reason:body.reason,revokedRevision:server.currentRevision};
   return {data:{businessId:server.businessId,currentRevision:server.currentRevision,submission:plain(current)}};
  }
  if(path.endsWith('/review')){
   const current=server.submissions[0];
   if(body.expectedRevision!==server.currentRevision||body.expectedReviewVersion!==current.reviewVersion)throw Error('Review changed. Reload.');
   current.status=body.decision;current.review={decision:body.decision,note:body.reviewNote,reviewedById:'admin',reviewedAt:new Date(clock).toISOString()};
   return {data:plain(current)};
  }
  if(body.expectedRevision!==server.currentRevision)throw Error('Source changed. Reload.');
  const next=submission({revision:server.currentRevision+1,addressSource:body.addressSource,point:{latitude:body.latitude,longitude:body.longitude,accuracyMetres:body.accuracyMetres,capturedAt:body.capturedAt,source:'FIRST_PARTY_DEVICE'}});
  server={...server,currentRevision:next.revision,submissions:[next,...server.submissions]};return {data:plain(next)};
 };
 const common={React,Date:Clock,URL,Error,console,setInterval:fn=>(intervals.set(++timerId,fn),timerId),clearInterval:id=>intervals.delete(id),setTimeout:fn=>(timeouts.set(++timerId,fn),timerId),clearTimeout:id=>timeouts.delete(id)};
 const compile=path=>ts.transpileModule(readFileSync(new URL(path,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.React,esModuleInterop:true,target:ts.ScriptTarget.ES2022}}).outputText;
 const apiExports={};runInNewContext(compile('../../../src/lib/serviceOperationsApi.ts'),{...common,exports:apiExports,require:name=>{assert.equal(name,'./apiClient');return {apiClient:api};}});
 const modules={react:React,'@/context/AuthContext':{useAuth:()=>({user,profile})},'@/components/ui/Button':{Button:p=>React.createElement('button',p)},
  '@/lib/dashboardWorkspace':{readWorkspaceSelection:()=>workspace,chooseWorkspace:(p,id)=>choices.push({userId:p.id,id})},'@/lib/serviceOperationsApi':apiExports};
 const exports={};runInNewContext(compile('../../../src/components/tradexchange/'+(admin?'Admin':'Provider')+'OperatingBasePanel.tsx'),{...common,exports,navigator:{geolocation:{getCurrentPosition:(success,failure,options)=>positions.push({success,failure,options})}},require:name=>{assert.ok(name in modules,name);return modules[name];}});
 const Component=exports[(admin?'Admin':'Provider')+'OperatingBasePanel'];const render=()=>React.createElement(Component,{capabilityId});
 await act(async()=>{renderer=create(render());});t.after(async()=>act(async()=>renderer.unmount()));
 const button=label=>renderer.root.findAllByType('button').find(n=>text(n)===label);
 const input=label=>renderer.root.findAll(n=>n.props['aria-label']===label)[0];
 const click=async label=>{const n=button(label);assert.ok(n,'button '+label);assert.equal(n.props.disabled===true,false,'enabled '+label);await act(async()=>n.props.onClick());};
 const check=async(label,value=true)=>act(async()=>input(label).props.onChange({target:{checked:value}}));
 const write=async(label,value)=>act(async()=>input(label).props.onChange({target:{value}}));
 const position=async(extra={})=>{const item=positions.at(-1);assert.ok(item);await act(async()=>item.success({timestamp:clock,coords:{latitude:52.48,longitude:-1.9,accuracy:10},...extra}));};
 return {renderer,calls,positions,choices,button,input,click,check,write,position,text:()=>text(renderer.toJSON()),api:apiExports,
  capture:async()=>{await check('I am at the selected premises');await click('Capture device location');await position();await check('Use existing private address proof');},
  reviewReady:async()=>{await click('Get current private address proof');await act(async()=>renderer.root.findByType('a').props.onClick());await check('I reviewed the current private address proof');await check('I independently corroborated the device point');await write('Operating-base review note','Checked the private address proof and independently corroborated premises.');},
  change:async({id=user.id,newRole=profile.role,businessId='business',workspace:nextWorkspace=workspace,cap=capabilityId}={})=>{user={id};profile={id,role:newRole,dealerProfile:{id:businessId}};workspace=nextWorkspace;capabilityId=cap;await act(async()=>renderer.update(render()));},
  advance:async ms=>{clock+=ms;await act(async()=>intervals.forEach(fn=>fn()));},
  expireProof:async()=>act(async()=>timeouts.forEach(fn=>fn())),
  server:()=>plain(server),setServer:value=>{server=plain(value);}
 };
}

test('owner loads only in the explicit own business workspace and never captures location on mount',async t=>{
 for(const selection of [null,{userId:'owner',id:'personal'},{userId:'owner',id:'dealer:employer'},{userId:'another',id:'dealer:business'}]){
  const h=await harness(t,{selection});assert.equal(h.calls.length,0);assert.equal(h.positions.length,0);assert.match(h.text(),/Select your own Work account/);
 }
 const h=await harness(t);assert.equal(h.calls.length,1);assert.equal(h.positions.length,0);assert.equal(h.button('Capture device location').props.disabled,true);
});
test('staff or non-dealer profile cannot render owner evidence controls',async t=>{
 const h=await harness(t,{role:'BUYER'});assert.equal(h.calls.length,0);assert.equal(h.renderer.toJSON(),null);
});
test('owner submits only device values and current revision after both confirmations',async t=>{
 const h=await harness(t);await h.capture();
 assert.deepEqual(plain(h.positions[0].options),{enableHighAccuracy:true,maximumAge:0,timeout:15000});
 await h.click('Submit operating base for review');
 const writes=h.calls.filter(c=>c.method==='POST');assert.equal(writes.length,1);
 assert.deepEqual(Object.keys(writes[0].body).sort(),['addressSource','accuracyMetres','capturedAt','expectedRevision','firstPartyAtPremises','latitude','longitude','useExistingPrivateAddressProof'].sort());
 assert.equal(writes[0].body.expectedRevision,0);assert.equal(writes[0].body.latitude,52.48);assert.equal(writes[0].body.firstPartyAtPremises,true);assert.equal(writes[0].body.useExistingPrivateAddressProof,true);
 assert.match(h.text(),/Awaiting review/);assert.match(h.text(),/An approved operating base is required for radius coverage\. Service publication and other eligibility checks still apply\./);assert.equal(h.button('Submit operating base for review').props.disabled,true);
});
test('missing private proof blocks capture and submission and reuses existing verification',async t=>{
 const h=await harness(t,{record:base({privateProofAvailable:false})});await h.check('I am at the selected premises');
 assert.equal(h.button('Capture device location').props.disabled,true);assert.equal(h.button('Submit operating base for review').props.disabled,true);
 assert.equal(h.renderer.root.findByType('a').props.href,'/profile?section=verification');
});
test('permission denial, inaccurate, stale and non-UK readings cannot be submitted',async t=>{
 for(const position of [{coords:{latitude:52,longitude:-1,accuracy:101}},{coords:{latitude:20,longitude:-1,accuracy:10}},{timestamp:Date.now()-16*60000},{timestamp:9e18}]){
  const h=await harness(t);await h.check('I am at the selected premises');await h.click('Capture device location');await h.position(position);await h.check('Use existing private address proof');
  assert.equal(h.button('Submit operating base for review').props.disabled,true);assert.match(h.text(),/fresh UK device reading/);
 }
 const h=await harness(t);await h.check('I am at the selected premises');await h.click('Capture device location');await act(async()=>h.positions[0].failure({code:1}));
 assert.match(h.text(),/location access was denied/);assert.equal(h.calls.filter(c=>c.method==='POST').length,0);
});
test('changing address invalidates late device callbacks and requires a new confirmation',async t=>{
 const h=await harness(t);await h.check('I am at the selected premises');await h.click('Capture device location');
 await h.write('Existing operating-base address','KYC_TRADING_ADDRESS');await h.position();
 assert.equal(h.input('I am at the selected premises').props.checked,false);assert.doesNotMatch(h.text(),/Device reading captured at/);assert.equal(h.button('Submit operating base for review').props.disabled,true);
});
test('capture expiry prevents use even when a previously enabled submit handler is retained',async t=>{
 const h=await harness(t);await h.capture();const old=h.button('Submit operating base for review').props.onClick;await h.advance(16*60000);
 await act(async()=>old());assert.equal(h.calls.filter(c=>c.method==='POST').length,0);assert.match(h.text(),/reading expired/);
});
test('duplicate submit events create one request and ambiguous writes reload without replay',async t=>{
 const pending=deferred();const h=await harness(t,{override:(path,options)=>options.method==='POST'?pending.promise:undefined});await h.capture();
 const submit=h.button('Submit operating base for review').props.onClick;await act(async()=>{submit();submit();});assert.equal(h.calls.filter(c=>c.method==='POST').length,1);
 h.setServer(base({currentRevision:1,submissions:[submission()]}));await act(async()=>pending.reject(Error('Response interrupted')));
 assert.equal(h.calls.filter(c=>c.method==='POST').length,1);assert.equal(h.calls.filter(c=>c.method==='GET').length,2);assert.match(h.text(),/Awaiting review/);assert.match(h.text(),/could not be confirmed/);
});
test('a source revision conflict reloads the current address and discards the device capture',async t=>{
 const h=await harness(t,{override:(path,options,ctx)=>{if(options.method==='POST'){ctx.setRecord(base({currentRevision:4,addresses:{BUSINESS_ADDRESS:'Changed business address, B1 1AA',KYC_TRADING_ADDRESS:null}}));throw Error('Source changed. Reload.');}}});await h.capture();await h.click('Submit operating base for review');
 assert.match(h.text(),/Changed business address/);assert.doesNotMatch(h.text(),/Device reading captured at/);assert.equal(h.button('Submit operating base for review').props.disabled,true);
});
test('a retained owner submit handler cannot write after account or role changes',async t=>{
 for(const change of [{newRole:'BUYER'},{id:'other',workspace:{userId:'other',id:'dealer:business'}}]){
  const h=await harness(t);await h.capture();const old=h.button('Submit operating base for review').props.onClick;await h.change(change);await act(async()=>old());assert.equal(h.calls.filter(c=>c.method==='POST').length,0);
 }
});
test('late owner record replies cannot display evidence from a previous account',async t=>{
 const pending=deferred();let reads=0;const h=await harness(t,{override:()=>++reads===1?pending.promise:undefined});
 await h.change({id:'other',businessId:'other-business',workspace:{userId:'other',id:'dealer:other-business'}});
 await act(async()=>pending.resolve({data:base({addresses:{BUSINESS_ADDRESS:'Private old address',KYC_TRADING_ADDRESS:null}})}));
 assert.doesNotMatch(h.text(),/Private old address/);
});
test('non-admin identities cannot load or act on an admin panel',async t=>{
 const h=await harness(t,{admin:true,role:'DEALER'});assert.equal(h.calls.length,0);assert.equal(h.renderer.toJSON(),null);
});
test('admin opens current proof and explicitly corroborates point before version-bound approval',async t=>{
 const h=await harness(t,{admin:true,record:base({currentRevision:1,submissions:[submission()]})});
 assert.equal(h.button('Approve operating-base evidence').props.disabled,true);await h.reviewReady();await h.click('Approve operating-base evidence');
 const writes=h.calls.filter(c=>c.method==='POST');assert.equal(writes.length,1);assert.equal(writes[0].body.expectedRevision,1);assert.equal(writes[0].body.expectedReviewVersion,'a'.repeat(64));
 assert.equal(writes[0].body.evidenceReviewed,true);assert.equal(writes[0].body.pointCorroborated,true);assert.equal(writes[0].body.decision,'APPROVED');
 assert.match(h.text(),/Status: approved/);assert.equal(h.button('Approve operating-base evidence'),undefined);
});
test('admin rejection requires proof review and a note but not approval corroboration',async t=>{
 const h=await harness(t,{admin:true,record:base({currentRevision:1,submissions:[submission()]})});await h.reviewReady();await h.check('I independently corroborated the device point',false);
 assert.equal(h.button('Approve operating-base evidence').props.disabled,true);assert.equal(h.button('Reject operating-base evidence').props.disabled,false);await h.click('Reject operating-base evidence');
 assert.equal(h.calls.find(c=>c.method==='POST').body.pointCorroborated,false);assert.match(h.text(),/Status: rejected/);
});
test('stale evidence has no review or proof action',async t=>{
 const h=await harness(t,{admin:true,record:base({currentRevision:2,submissions:[submission({status:'STALE'})]})});
 assert.equal(h.button('Approve operating-base evidence'),undefined);assert.equal(h.button('Get current private address proof'),undefined);assert.match(h.text(),/must submit a fresh reading/);
});
test('proof errors and unsafe links never unlock administrator review',async t=>{
 for(const response of [Promise.reject(Error('Proof changed')),Promise.resolve({data:{url:'javascript:alert(1)'}})]){
  // Install a handler immediately so the intentionally rejected fixture stays handled.
  response.catch(()=>{});
  const h=await harness(t,{admin:true,record:base({currentRevision:1,submissions:[submission()]}),override:path=>path.endsWith('/proof')?response:undefined});
  await h.click('Get current private address proof');assert.equal(h.renderer.root.findAllByType('a').length,0);assert.equal(h.input('I reviewed the current private address proof').props.disabled,true);
 }
});
test('proof URLs clear on expiry and provider changes; late URLs stay hidden',async t=>{
 const pending=deferred();const h=await harness(t,{admin:true,record:base({currentRevision:1,submissions:[submission()]}),override:path=>path.endsWith('/proof')?pending.promise:undefined});
 await act(async()=>h.button('Get current private address proof').props.onClick());await h.change({cap:'another-capability'});await act(async()=>pending.resolve({data:{url:'https://storage.example.invalid/old-proof'}}));
 assert.equal(h.renderer.root.findAllByType('a').length,0);
 const current=await harness(t,{admin:true,record:base({currentRevision:1,submissions:[submission()]})});await current.click('Get current private address proof');assert.equal(current.renderer.root.findAllByType('a').length,1);await current.expireProof();assert.equal(current.renderer.root.findAllByType('a').length,0);
});
test('admin role loss invalidates retained review handlers before any write',async t=>{
 const h=await harness(t,{admin:true,record:base({currentRevision:1,submissions:[submission()]})});await h.reviewReady();const old=h.button('Approve operating-base evidence').props.onClick;
 await h.change({newRole:'BUYER'});await act(async()=>old());assert.equal(h.calls.filter(c=>c.method==='POST').length,0);
});
test('admin ambiguous review writes reload once and do not replay the decision',async t=>{
 const pending=deferred();const h=await harness(t,{admin:true,record:base({currentRevision:1,submissions:[submission()]}),override:(path,options)=>options.method==='POST'?pending.promise:undefined});
 await h.reviewReady();const approve=h.button('Approve operating-base evidence').props.onClick;await act(async()=>{approve();approve();});assert.equal(h.calls.filter(c=>c.method==='POST').length,1);
 h.setServer(base({currentRevision:1,submissions:[submission({status:'APPROVED',review:{decision:'APPROVED',reviewedById:'admin',reviewedAt:new Date().toISOString(),note:'Previously saved review.'}})]}));
 await act(async()=>pending.reject(Error('Response interrupted')));assert.equal(h.calls.filter(c=>c.method==='POST').length,1);assert.match(h.text(),/Status: approved/);assert.match(h.text(),/could not be confirmed/);
});

const approved = () => submission({status:'APPROVED',review:{decision:'APPROVED',reviewedById:'admin',reviewedAt:new Date().toISOString(),note:'Proof and premises corroborated.'}});
const withdrawal = {withdrawnById:'admin',withdrawnAt:new Date().toISOString(),reason:'Premises no longer operate at this address.',revokedRevision:2};
test('withdrawal needs a separate confirmation and reason and sends the exact current approval version',async t=>{
 const h=await harness(t,{admin:true,record:base({currentRevision:1,submissions:[approved()]})});
 assert.equal(h.button('Withdraw base approval').props.disabled,true);
 assert.equal(h.input('Confirm withdrawal of this operating-base approval').props.checked,false);
 await h.write('Operating-base withdrawal reason','  Premises no longer operate at this address.  ');
 assert.equal(h.button('Withdraw base approval').props.disabled,true);await h.check('Confirm withdrawal of this operating-base approval');
 await h.click('Withdraw base approval');const writes=h.calls.filter(c=>c.method==='POST');
 assert.equal(writes.length,1);assert.equal(writes[0].path,'/admin/services/operations/capabilities/capability/operating-base/submissions/submission/withdraw');
 assert.deepEqual(writes[0].body,{expectedRevision:1,expectedReviewVersion:'a'.repeat(64),reason:'Premises no longer operate at this address.'});
 assert.equal(h.server().currentRevision,2);assert.equal(h.server().submissions[0].review.decision,'APPROVED');
 assert.match(h.text(),/Status: withdrawn/);assert.match(h.text(),/Existing jobs are unchanged/);
 assert.equal(h.button('Approve operating-base evidence'),undefined);assert.equal(h.button('Withdraw base approval'),undefined);
});
test('owner sees the private withdrawal reason without receiving administrator controls',async t=>{
 const h=await harness(t,{record:base({currentRevision:2,submissions:[submission({...approved(),status:'WITHDRAWN',withdrawal})]})});
 assert.match(h.text(),/Approval withdrawn: Premises no longer operate at this address/);
 assert.equal(h.button('Withdraw base approval'),undefined);assert.equal(h.button('Approve operating-base evidence'),undefined);
});
test('stale, withdrawn or inconsistent approvals cannot be withdrawn or reapproved',async t=>{
 for(const item of [submission({status:'STALE'}),submission({...approved(),status:'WITHDRAWN',withdrawal}),submission({...approved(),revision:0}),submission({...approved(),withdrawal})]){
  const h=await harness(t,{admin:true,record:base({currentRevision:1,submissions:[item]})});
  assert.equal(h.button('Withdraw base approval'),undefined);assert.equal(h.button('Approve operating-base evidence'),undefined);
 }
});
test('retained withdrawal handlers cannot act after role, identity or capability changes',async t=>{
 for(const change of [{newRole:'BUYER'},{id:'other-admin'},{cap:'other-capability'}]){
  const h=await harness(t,{admin:true,record:base({currentRevision:1,submissions:[approved()]})});
  await h.write('Operating-base withdrawal reason',withdrawal.reason);await h.check('Confirm withdrawal of this operating-base approval');
  const old=h.button('Withdraw base approval').props.onClick;await h.change(change);await act(async()=>old());
  assert.equal(h.calls.filter(c=>c.method==='POST').length,0);
 }
});
test('ambiguous withdrawal reloads its immutable history once without replaying duplicate clicks',async t=>{
 const pending=deferred();const h=await harness(t,{admin:true,record:base({currentRevision:1,submissions:[approved()]}),override:(path,options)=>options.method==='POST'?pending.promise:undefined});
 await h.write('Operating-base withdrawal reason',withdrawal.reason);await h.check('Confirm withdrawal of this operating-base approval');
 const remove=h.button('Withdraw base approval').props.onClick;await act(async()=>{remove();remove();});
 assert.equal(h.calls.filter(c=>c.method==='POST').length,1);
 h.setServer(base({currentRevision:2,submissions:[submission({...approved(),status:'WITHDRAWN',withdrawal})]}));
 await act(async()=>pending.reject(Error('Response interrupted')));
 assert.equal(h.calls.filter(c=>c.method==='POST').length,1);assert.equal(h.calls.filter(c=>c.method==='GET').length,2);
 assert.match(h.text(),/Status: withdrawn/);assert.match(h.text(),/could not be confirmed/);assert.equal(h.button('Withdraw base approval'),undefined);
});

test('a newer submission preserves private withdrawal history without exposing old actions',async t=>{
 const h=await harness(t,{record:base({currentRevision:3,submissions:[
  submission({id:'new-submission',revision:3}),
  submission({...approved(),status:'WITHDRAWN',withdrawal})
 ]})});
 assert.match(h.text(),/Previous operating-base submissions/);assert.match(h.text(),/Awaiting review/);
 assert.match(h.text(),/Approval withdrawn: Premises no longer operate at this address/);
 assert.equal(h.button('Withdraw base approval'),undefined);
 await h.change({newRole:'BUYER'});assert.equal(h.renderer.toJSON(),null);
});
