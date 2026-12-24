import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
function compile(path, modules = {}, globals = {}) {
  const exports = {};
  const source = readFileSync(new URL('../src/' + path, import.meta.url), 'utf8');
  const code = ts.transpileModule(source, {compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.React,esModuleInterop:true,target:ts.ScriptTarget.ES2022}}).outputText;
  runInNewContext(code,{exports,URL,Error,...globals,require:name=>{
    assert.ok(Object.hasOwn(modules,name),'Unexpected dependency '+name);return modules[name];
  }});
  return exports;
}
const deferred=()=>{let resolve,reject;const promise=new Promise((y,n)=>{resolve=y;reject=n;});return {promise,resolve,reject};};
const record=(extra={})=>({jobId:'first',status:'AWAITING_PAYMENT',viewer:'customer',grossPence:10000,providerPence:9100,platformFeePence:900,canConfirm:false,canCancel:true,paymentAvailable:true,testMode:true,message:'Synthetic booking; no real service.',deadline:'2099-01-01T12:00:00Z',...extra});
const reply=extra=>({data:record(extra)});
const flatten=s=>Object.assign({},...[s].flat(Infinity).filter(Boolean));
const text=n=>n==null?'':typeof n==='string'||typeof n==='number'?String(n):Array.isArray(n)?n.map(text).join(' '):text(n.children??n.props?.children);
async function harness(t,transport=async()=>reply(),{theme='light',canOpen=async()=>true}={}){
  const calls=[],alerts=[],opened=[],listeners=new Set();let changed=0,clock=Date.now(),tick;
  class Clock extends Date {static now(){return clock;}}
  const native={...Object.fromEntries(['Text','View','TouchableOpacity','ActivityIndicator'].map(n=>[n,n])),
    StyleSheet:{create:s=>s},Alert:{alert:(...args)=>alerts.push(args)},
    AppState:{addEventListener:(_,fn)=>{listeners.add(fn);return {remove:()=>listeners.delete(fn)};}},
    Linking:{canOpenURL:canOpen,openURL:async url=>opened.push(url)}};
  const colors=compile('constants/colors.ts');colors.applyThemePalette(theme);
  const apiClient=async(path,options={})=>{const call={path,options};calls.push(call);return transport(call);};
  const services=compile('lib/servicesApi.ts',{'./apiClient':{apiClient}});
  const {Button}=compile('components/Button.tsx',{react:React,'react-native':native,'../constants/colors':colors,'../constants/typography':{FontFamily:{}}});
  const {DirectBookingPanel}=compile('components/DirectBookingPanel.tsx',{react:React,'react-native':native,'./Button':{Button},'../constants/colors':colors,'../lib/apiClient':{apiClient},'../lib/servicesApi':services},
    {Date:Clock,setInterval:fn=>{tick=fn;return 1;},clearInterval:()=>{}});
  let props={jobId:'first',onChange:()=>{changed++;}},tree;
  await act(async()=>{tree=create(React.createElement(DirectBookingPanel,props));});
  t.after(async()=>act(async()=>tree.unmount()));
  const button=label=>tree.root.findAllByType('TouchableOpacity').find(n=>n.props.accessibilityLabel===label);
  return {tree,calls,alerts,opened,button,get changed(){return changed;},text:()=>text(tree.toJSON()),
    press:label=>{const b=button(label);assert.ok(b,label);assert.equal(b.props.disabled,false,label);return b.props.onPress();},
    update:async p=>{props={...props,...p};await act(async()=>tree.update(React.createElement(DirectBookingPanel,props)));},
    active:()=>{for(const fn of listeners)fn('active');},
    clock:async value=>act(async()=>{clock=value;tick();}),
  };
}
test('customer checkout sends one POST and opening Stripe is never payment evidence',async t=>{
 const pending=deferred();const h=await harness(t,async c=>c.options.method==='POST'?pending.promise:reply());
 const tap=h.button('Continue to sandbox checkout').props.onPress;
 await act(async()=>{tap();tap();});assert.equal(h.calls.filter(c=>c.options.method==='POST').length,1);
 await act(async()=>pending.resolve({data:{checkoutUrl:'https://checkout.stripe.com/c/pay/cs_test_synthetic',testMode:true}}));
 assert.equal(h.opened.length,1);assert.equal(h.changed,0);assert.match(h.text(),/Payment is confirmed only when the server updates/);
 assert.match(h.text(),/awaiting payment/);
});
test('only provider can confirm and duplicate dialog/accept taps send one mutation',async t=>{
 const pending=deferred();const h=await harness(t,async c=>c.options.method==='POST'?pending.promise:reply({viewer:'provider',status:'AWAITING_PROVIDER',canConfirm:true}));
 assert.equal(h.button('Continue to sandbox checkout'),undefined);
 await act(async()=>{h.press('Confirm booking');h.press('Confirm booking');});assert.equal(h.alerts.length,1);
 const accept=h.alerts[0][2][1].onPress;
 await act(async()=>{accept();accept();});
 assert.equal(h.calls.filter(c=>c.options.method==='POST').length,1);
 assert.equal(JSON.parse(h.calls.at(-1).options.body).action,'CONFIRM');
 await act(async()=>pending.resolve(reply({viewer:'provider',status:'AWAITING_PAYMENT',canConfirm:false})));
 assert.equal(h.changed,1);assert.equal(h.button('Confirm booking'),undefined);
});
for(const extra of [{testMode:false},{paymentAvailable:false},{viewer:'provider'},{status:'PAID'},{paymentAvailable:'true'}]){
 test('checkout fails closed for server state '+JSON.stringify(extra),async t=>{
  const h=await harness(t,async()=>reply(extra));assert.equal(h.button('Continue to sandbox checkout'),undefined);
  assert.equal(h.calls.filter(c=>c.options.method==='POST').length,0);
 });
}
for(const extra of [{jobId:'another'},{providerPence:9000},{grossPence:-1},{grossPence:1.5},{deadline:'not-a-date'}]){
 test('invalid booking details remove actionable controls '+JSON.stringify(extra),async t=>{
  const h=await harness(t,async()=>reply(extra));assert.equal(h.button('Continue to sandbox checkout'),undefined);assert.match(h.text(),/could not be verified/);
 });
}
for(const data of [
 {checkoutUrl:'https://evil.invalid/pay',testMode:true},
 {checkoutUrl:'https://checkout.stripe.com.evil.invalid/pay',testMode:true},
 {checkoutUrl:'https://user@checkout.stripe.com/pay',testMode:true},
 {checkoutUrl:'https://www.carmazium.com/services/jobs/other?paid=1',testMode:true},
 {checkoutUrl:'https://checkout.stripe.com/pay',testMode:false},
]){
 test('untrusted checkout response rejected and error survives refresh '+JSON.stringify(data),async t=>{
  const h=await harness(t,async c=>c.options.method==='POST'?{data}:reply());
  await act(async()=>h.press('Continue to sandbox checkout'));
  assert.equal(h.opened.length,0);assert.equal(h.changed,0);assert.match(h.text(),/unexpected destination|could not be verified/);
  assert.equal(h.calls.filter(c=>!c.options.method).length,2);
 });
}
test('already-paid job return reloads authoritative job without opening a browser',async t=>{
 const h=await harness(t,async c=>c.options.method==='POST'?{data:{checkoutUrl:'https://www.carmazium.com/services/jobs/first?paid=1',testMode:true}}:reply());
 await act(async()=>h.press('Continue to sandbox checkout'));
 assert.equal(h.opened.length,0);assert.equal(h.changed,1);assert.match(h.text(),/Refreshing the server-confirmed/);
});
test('background refresh failure removes stale actions until a successful retry',async t=>{
 let fail=false;const h=await harness(t,async()=>{if(fail)throw Error('Synthetic offline');return reply();});
 fail=true;await act(async()=>h.active());
 assert.equal(h.button('Continue to sandbox checkout'),undefined);assert.match(h.text(),/Synthetic offline/);
 fail=false;await act(async()=>h.press('Refresh booking status'));assert.ok(h.button('Continue to sandbox checkout'));assert.doesNotMatch(h.text(),/Synthetic offline/);
});
for(const phase of ['response','canOpen'])test('old-job checkout cannot open browser after '+phase,async t=>{
 const waiting=deferred();const h=await harness(t,async c=>c.options.method==='POST'?(phase==='response'?waiting.promise:{data:{checkoutUrl:'https://checkout.stripe.com/pay',testMode:true}}):reply({jobId:c.path.endsWith('/second')?'second':'first'}),{canOpen:phase==='canOpen'?()=>waiting.promise:async()=>true});
 await act(async()=>{h.press('Continue to sandbox checkout');});
 await h.update({jobId:'second'});
 await act(async()=>waiting.resolve(phase==='canOpen'?true:{data:{checkoutUrl:'https://checkout.stripe.com/pay',testMode:true}}));
 assert.equal(h.opened.length,0);assert.equal(h.changed,0);
});
for(const transition of ['job','refresh','unmount'])test('confirmation dialog cannot mutate after '+transition,async t=>{
 const h=await harness(t,async c=>reply({jobId:c.path.endsWith('/second')?'second':'first',status:'AWAITING_PROVIDER',viewer:'provider',canConfirm:true}));
 await act(async()=>h.press('Confirm booking'));const accept=h.alerts[0][2][1].onPress;
 if(transition==='job')await h.update({jobId:'second'});
 else if(transition==='refresh')await act(async()=>h.active());
 else await act(async()=>h.tree.unmount());
 await act(async()=>accept());assert.equal(h.calls.filter(c=>c.options.method==='POST').length,0);
});
test('deadline disables payment and rechecks a provider dialog at acceptance time',async t=>{
 const h=await harness(t,async()=>reply({status:'AWAITING_PROVIDER',viewer:'provider',canConfirm:true}));
 await act(async()=>h.press('Confirm booking'));const accept=h.alerts[0][2][1].onPress;
 await h.clock(Date.parse('2099-01-01T12:00:01Z'));
 assert.equal(h.button('Confirm booking').props.disabled,true);assert.match(h.text(),/deadline has passed/);
 await act(async()=>accept());assert.equal(h.calls.filter(c=>c.options.method==='POST').length,0);
});
test('failed cancellation drops stale controls and does not claim success',async t=>{
 const h=await harness(t,async c=>{if(c.options.method==='POST')throw Error('Payment changed; refresh');return reply();});
 await act(async()=>h.press('Cancel booking'));
 await act(async()=>h.alerts[0][2][1].onPress());
 assert.equal(h.button('Cancel booking'),undefined);assert.equal(h.changed,0);assert.match(h.text(),/Payment changed; refresh/);
});
function luminance(hex){assert.match(hex,/^#[0-9a-f]{6}$/i);const c=hex.slice(1).match(/../g).map(x=>parseInt(x,16)/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);return c[0]*.2126+c[1]*.7152+c[2]*.0722;}
function background(node){for(let n=node;n;n=n.parent){const s=flatten(n.props.style);assert.ok(s.opacity===undefined||s.opacity===1);if(s.backgroundColor&&s.backgroundColor!=='transparent')return s.backgroundColor;}throw Error('No surface');}
for(const theme of ['light','dark'])for(const role of ['customer','provider'])test('actual button/text contrast and touch targets '+theme+'/'+role,async t=>{
 const h=await harness(t,async()=>reply(role==='provider'?{viewer:'provider',status:'AWAITING_PROVIDER',canConfirm:true}:{}),{theme});
 for(const node of h.tree.root.findAllByType('Text')){
  const s=flatten(node.props.style), a=luminance(s.color),b=luminance(background(node));assert.ok((Math.max(a,b)+.05)/(Math.min(a,b)+.05)>=4.5,'4.5:1 contrast');assert.ok(s.fontSize>=16,'16sp minimum');
 }
 for(const n of h.tree.root.findAllByType('TouchableOpacity'))assert.ok(flatten(n.props.style).minHeight>=48);
});

async function mountJobScreen(t, role, extra={}, transport=null) {
 const listeners=new Set();
 const job={id:'first',viewerRole:role==='provider'?'contractor':'customer',serviceType:'DELIVERY',status:'ACCEPTED',title:'Synthetic direct booking',directBooking:true,requiresCompletionProof:false,
  isRecovery:false,quotes:[],vehicles:[],agreedAmountPence:10000,payment:null,description:'Synthetic scope',createdAt:'2026-12-01T12:00:00Z',expiresAt:'2099-01-01T12:00:00Z',...extra};
 const native={...Object.fromEntries(['ActivityIndicator','ScrollView','StatusBar','Text','TextInput','TouchableOpacity','View'].map(n=>[n,n])),
  StyleSheet:{create:s=>s},Alert:{alert(){}},AppState:{addEventListener:(_,fn)=>{listeners.add(fn);return {remove:()=>listeners.delete(fn)};}},Linking:{openURL:async()=>{}}};
 const apiClient=async path=>transport?transport(path,job):({data:path.includes('/jobs/')?job:{}});
 const services=compile('lib/servicesApi.ts',{'./apiClient':{apiClient}});
 const modules={react:React,'react-native':native,'@react-navigation/native':{useFocusEffect:cb=>React.useEffect(cb,[cb])},
  'react-native-safe-area-context':{useSafeAreaInsets:()=>({top:0,bottom:0})},'@/components/BrandIcon':{Ionicons:'Icon'},
  '../../components/IconButton':{IconButton:'IconButton'},'../../components/DirectBookingPanel':{DirectBookingPanel:'DirectBookingPanel'},
  '../../components/CompletionEvidencePanel':{CompletionEvidencePanel:'CompletionEvidencePanel'},'../../components/ServiceJobChanges':{ServiceJobChanges:'ServiceJobChanges'},
  '../../constants/colors':{Colors:{},themeStatusBarStyle:'dark-content'},'../../constants/typography':{FontFamily:{},FontSize:{}},'../../constants/spacing':{Elevation:{},Radius:{}},
  '../../lib/servicesApi':services,'../../lib/serviceJobJourney':compile('lib/serviceJobJourney.ts'),'../../lib/ukServiceDateTime':compile('lib/ukServiceDateTime.ts'),
  '../../lib/auctionApi':{},'../../lib/chatApi':{},'../../store/authStore':{useAuthStore:selector=>selector({user:{id:role}})}};
 const name=role==='provider'?'ProviderJobDetailScreen':'CustomerServiceJobDetailScreen';
 const Component=compile('screens/main/'+name+'.tsx',modules)[name];let tree;
 await act(async()=>{tree=create(React.createElement(Component,{navigation:{replace(){},navigate(){},goBack(){}},route:{params:{jobId:'first'}}}));});
 t.after(async()=>act(async()=>tree.unmount()));tree.fireActive=()=>{for(const fn of listeners)fn('active');};return tree;
}
for(const role of ['customer','provider']) {
 test(role+' existing job page uses direct controls and hides legacy quote/change instructions',async t=>{
  const tree=await mountJobScreen(t,role);
  assert.equal(tree.root.findAllByType('DirectBookingPanel').length,1);
  assert.equal(tree.root.findAllByType('ServiceJobChanges').length,0);
  assert.doesNotMatch(text(tree.toJSON()),/Your quote was accepted|PROVIDER QUOTES|reopens the job|Choose a provider|PAYMENT REQUIRED/);
 });
 test(role+' historical quote job keeps its original support flow',async t=>{
  const tree=await mountJobScreen(t,role,{directBooking:false});
  assert.equal(tree.root.findAllByType('DirectBookingPanel').length,0);
  assert.equal(tree.root.findAllByType('ServiceJobChanges').length,1);
 });
 test(role+' paid policy-one direct booking retains private completion controls',async t=>{
  const tree=await mountJobScreen(t,role,{status:'IN_PROGRESS',requiresCompletionProof:true});
  assert.equal(tree.root.findAllByType('DirectBookingPanel').length,1);
  assert.equal(tree.root.findAllByType('CompletionEvidencePanel').length,1);
  assert.equal(tree.root.findAllByType('CompletionEvidencePanel')[0].props.role,role);
 });
}

test('provider foreground refresh rejects an older same-job response',async t=>{
 const pending=deferred();let reads=0,firstJob;
 const tree=await mountJobScreen(t,'provider',{},async(path,job)=>{
  if(!path.includes('/jobs/'))return {data:{}};
  firstJob=job;reads++;
  return reads===2?pending.promise:{data:{...job,title:reads===1?'Initial booking':'Latest booking',status:reads===1?'ACCEPTED':'CANCELLED'}};
 });
 await act(async()=>tree.fireActive());
 await act(async()=>tree.fireActive());assert.match(text(tree.toJSON()),/Latest booking/);
 await act(async()=>pending.resolve({data:{...firstJob,title:'Obsolete booking'}}));
 assert.match(text(tree.toJSON()),/Latest booking/);assert.doesNotMatch(text(tree.toJSON()),/Obsolete booking/);
});
test('provider failed foreground refresh clears stale job and retry restores it',async t=>{
 let fail=false;
 const tree=await mountJobScreen(t,'provider',{},async(path,job)=>{
  if(!path.includes('/jobs/'))return {data:{}};
  if(fail)throw Error('Synthetic job unavailable');return {data:job};
 });
 fail=true;await act(async()=>tree.fireActive());
 assert.equal(tree.root.findAllByType('DirectBookingPanel').length,0);assert.match(text(tree.toJSON()),/Synthetic job unavailable/);
 fail=false;const retry=tree.root.findAllByType('TouchableOpacity').find(n=>text(n)==='TRY AGAIN');
 assert.ok(retry);await act(async()=>retry.props.onPress());
 assert.equal(tree.root.findAllByType('DirectBookingPanel').length,1);
});

test('provider returning from Android evidence picker preserves in-progress completion panel',async t=>{
 let jobReads=0;
 const tree=await mountJobScreen(t,'provider',{status:'IN_PROGRESS',requiresCompletionProof:true},async(path,job)=>{
  if(path.includes('/jobs/'))jobReads++;
  return {data:path.includes('/jobs/')?job:{}};
 });
 const panel=tree.root.findByType('CompletionEvidencePanel');
 await act(async()=>tree.fireActive());
 assert.equal(jobReads,1,'Foreground picker return must not reload/unmount the whole job');
 assert.equal(tree.root.findByType('CompletionEvidencePanel'),panel,'Keep active evidence inputs and picker lifetime');
});

test('customer charge booking itemises the total and refuses an inconsistent split or premature checkout',async t=>{
  const split={grossPence:10300,supplierPricePence:10000,customerServiceChargePence:300,paymentAvailable:false};
  const valid=await harness(t,async()=>reply(split));
  assert.match(valid.text(),/£103\.00/);
  assert.match(valid.text(),/3% customer service charge/);
  assert.match(valid.text(),/same proportion/);
  for(const change of [{customerServiceChargePence:301},{providerPence:8800},{paymentAvailable:true}]){
    const invalid=await harness(t,async()=>reply({...split,...change}));
    assert.doesNotMatch(invalid.text(),/3% customer service charge/);
    assert.equal(invalid.opened.length,0);
  }
});

for(const status of ['CANCELLED','EXPIRED'])test('closed '+status+' booking shows historical amounts and refreshes its parent',async t=>{
 const h=await harness(t,async()=>reply({status,viewer:'provider',canConfirm:false,canCancel:false,paymentAvailable:false}));
 assert.match(h.text(),/Original price/);
 assert.match(h.text(),/Original allocation/);
 assert.equal(h.button('Decline booking'),undefined);
 await act(async()=>h.press('Refresh booking status'));
 assert.equal(h.changed,1);
});

async function webBooking(t,apiClient){
  const opened=[];
  const services=compile('../../../src/lib/servicesApi.ts',{'./apiClient':{apiClient}});
  const {DirectBookingPanel}=compile('../../../src/components/tradexchange/marketplace/DirectBookingPanel.tsx',{
    react:React,'@/components/ui/Button':{Button:'button'},'@/lib/apiClient':{apiClient},
    '@/lib/tradeMarketplace':{money:String},'@/lib/servicesApi':services,
  },{React,window:{location:{assign:url=>opened.push(url)}}});
  const view=jobId=>React.createElement(DirectBookingPanel,{jobId,onChange:()=>{}});
  let tree;
  await act(async()=>{tree=create(view('first'));});
  t.after(async()=>{await act(async()=>tree.unmount());});
  const button=label=>tree.root.findAllByType('button').find(n=>text(n)===label);
  return {opened,button,content:()=>text(tree.toJSON()),change:id=>tree.update(view(id)),
    pay:()=>button('Continue to sandbox checkout')?.props.onClick()};
}

test('web checkout loses a response and refresh access, clears actions and permits a fresh status read',async t=>{
  let calls=0;
  const h=await webBooking(t,async()=>{
    calls++;
    if(calls===1)return reply();
    if(calls===4)return reply({status:'PAID',paymentAvailable:false,canCancel:false,message:'Payment confirmed'});
    throw new Error('unavailable');
  });
  await act(async()=>{h.pay();h.pay();});
  assert.equal(calls,3);
  assert.match(h.content(),/Check payment status/);
  assert.equal(h.button('Cancel booking'),undefined);
  assert.equal(h.button('Continue to sandbox checkout'),undefined);
  await act(async()=>h.button('Refresh status').props.onClick());
  assert.match(h.content(),/Payment confirmed/);
  assert.doesNotMatch(h.content(),/Check payment status/);
});

test('web ignores an old checkout after switching jobs and rejects mismatched booking details',async t=>{
  const wait=deferred();
  const h=await webBooking(t,async(path,options)=>options?.method==='POST'?wait.promise:reply());
  await act(async()=>h.pay());
  await act(async()=>h.change('second'));
  await act(async()=>wait.resolve({data:{testMode:true,checkoutUrl:'https://checkout.stripe.com/test'}}));
  assert.deepEqual(h.opened,[]);
  assert.equal(h.button('Continue to sandbox checkout'),undefined);
  assert.match(h.content(),/Booking status is unavailable/);
});

for(const theme of ['light','dark'])test('premium booking shows itemised agreed total without enabling payment '+theme,async t=>{
 const h=await harness(t,async()=>reply({grossPence:10300,supplierPricePence:10000,customerServiceChargePence:300,paymentAvailable:false}),{theme});
 assert.match(h.text(),/Agreed booking total/);assert.match(h.text(),/Price breakdown/);assert.match(h.text(),/3% customer service charge/);assert.equal(h.button('Continue to sandbox checkout'),undefined);
 for(const node of h.tree.root.findAllByType('Text')){const a=luminance(flatten(node.props.style).color),b=luminance(background(node));assert.ok((Math.max(a,b)+.05)/(Math.min(a,b)+.05)>=4.5);}
});
test('web booking shows historical total and separately itemised service charge',async t=>{
 const h=await webBooking(t,async()=>reply({grossPence:10300,supplierPricePence:10000,customerServiceChargePence:300,paymentAvailable:false,status:'EXPIRED',canCancel:false}));
 assert.match(h.content(),/Historical booking total/);assert.match(h.content(),/Original price/);assert.match(h.content(),/Price breakdown/);assert.match(h.content(),/3% customer service charge/);assert.equal(h.button('Continue to sandbox checkout'),undefined);
});
