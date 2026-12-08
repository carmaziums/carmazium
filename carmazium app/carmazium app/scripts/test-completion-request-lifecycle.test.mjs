import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const deferred = () => { let resolve, reject; const promise = new Promise((yes,no) => {resolve=yes;reject=no;}); return {promise,resolve,reject}; };
const evidence = label => ({data:{entries:[{id:label,kind:'PHOTO',label,url:null}],proof:null}});
function compile(native, apiClient, picker) {
  const file = native ? '../src/components/CompletionEvidencePanel.tsx' : '../../../src/components/tradexchange/marketplace/CompletionEvidencePanel.tsx';
  const source = readFileSync(new URL(file,import.meta.url),'utf8');
  const code = ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.React,esModuleInterop:true,target:ts.ScriptTarget.ES2022}}).outputText;
  const modules = {
    react:React, '../lib/apiClient':{apiClient}, '@/lib/apiClient':{apiClient},
    '@/components/ui/Button':{Button:props=>React.createElement('button',props)},
    '@/lib/tradeMarketplace':{quotationErrorMessage:e=>e.message},
    '../constants/colors':{Colors:{}},
    'react-native':{StyleSheet:{create:v=>v},Linking:{openURL:async()=>{}},...Object.fromEntries(['View','Text','TextInput','TouchableOpacity'].map(v=>[v,v]))},
    'expo-document-picker':{getDocumentAsync:picker},
  };
  const exports={};
  class TestFormData { append() {} }
  runInNewContext(code,{exports,React,setTimeout,clearTimeout,FormData:TestFormData,require:name=>{assert.ok(Object.hasOwn(modules,name),'Unexpected dependency '+name);return modules[name];}});
  return exports.CompletionEvidencePanel;
}
async function harness(t,native,api,picker=async()=>({canceled:true}),props={}) {
  const Component=compile(native,api,picker);
  let current={jobId:'first',status:'IN_PROGRESS',role:'customer',...props},renderer;
  await act(async()=>{renderer=create(React.createElement(Component,current));});
  t.after(async()=>act(async()=>renderer.unmount()));
  const findButton=label=>renderer.root.findAll(n=>n.type===(native?'TouchableOpacity':'button')).find(n=>JSON.stringify(n.children.map(c=>typeof c==='string'?c:c.props?.children)).includes(label));
  return {renderer,button:findButton,text:()=>JSON.stringify(renderer.toJSON()),
    press:label=>{const n=findButton(label);assert.ok(n,label);assert.equal(n.props.disabled,false);return native?n.props.onPress():n.props.onClick();},
    update:async p=>{current={...current,...p};await act(async()=>renderer.update(React.createElement(Component,current)));},
    upload:async()=>{if(native)return void await act(async()=>{findButton('Upload completion').props.onPress();});const input=renderer.root.findByProps({type:'file'});await act(async()=>input.props.onChange({target:{files:[{name:'synthetic.png',size:12}],value:'selected'}}));},
  };
}
for(const native of [false,true]) {
 const platform=native?'native':'web';
 test(platform+': completion codes have role-specific instructions without a payment deadline',async t=>{
  const h=await harness(t,native,async()=>evidence('Current evidence'));
  assert.match(h.text(),/Share the code with your provider only after checking/);
  assert.match(h.text(),/code does not release payment/);
  assert.doesNotMatch(h.text(),/48-hour|asking the customer/);
  await h.update({role:'provider'});
  assert.match(h.text(),/upload the evidence before asking the customer/);
  assert.match(h.text(),/It does not release payment/);
  assert.doesNotMatch(h.text(),/48-hour|Share the code with your provider/);
 });
 test(platform+': repeated code taps send one request before React rerenders',async t=>{
  const pending=deferred();let requests=0;
  const h=await harness(t,native,async(path)=>path.endsWith('/completion-code')?(requests++,pending.promise):evidence('Current evidence'));
  await act(async()=>{h.press('Generate completion code');h.press('Generate completion code');});
  assert.equal(requests,1);
  await act(async()=>pending.resolve({data:{code:'12345678',expiresAt:new Date(Date.now()+60000).toISOString()}}));
  assert.match(h.text(),/12345678/);
 });
 test(platform+': a late code response cannot reappear after job state changes',async t=>{
  const pending=deferred();const h=await harness(t,native,async path=>path.endsWith('/completion-code')?pending.promise:evidence('Current evidence'));
  await act(async()=>{h.press('Generate completion code');});
  await h.update({status:'COMPLETED'});
  await act(async()=>pending.resolve({data:{code:'12345678',expiresAt:new Date(Date.now()+60000).toISOString()}}));
  await h.update({status:'IN_PROGRESS'});
  assert.doesNotMatch(h.text(),/12345678/);
 });
 test(platform+': newer evidence refresh wins over a delayed initial response',async t=>{
  const first=deferred();let reads=0;
  const h=await harness(t,native,async()=>++reads===1?first.promise:evidence('Latest evidence'));
  await act(async()=>{h.press('Refresh evidence');});
  assert.match(h.text(),/Latest evidence/);
  await act(async()=>first.resolve(evidence('Obsolete evidence')));
  assert.match(h.text(),/Latest evidence/);assert.doesNotMatch(h.text(),/Obsolete evidence/);
 });
 test(platform+': a late upload does not select files or refresh the previous job',async t=>{
  const pending=deferred(),calls=[],inputs=[];
  const h=await harness(t,native,async(path,options)=>{calls.push({path,method:options?.method||'GET'});return options?.method==='POST'?pending.promise:evidence(path.includes('/first/')?'Old evidence':'New evidence');},async()=>({canceled:false,assets:[{name:'synthetic.png',uri:'file:///synthetic.png',size:12,mimeType:'image/png'}]}),{role:'provider',onInput:v=>inputs.push(v)});
  await h.upload();assert.equal(calls.filter(c=>c.method==='POST').length,1);
  await h.update({jobId:'second'});const readCount=calls.length;
  await act(async()=>pending.resolve({data:{id:'old-upload'}}));
  assert.equal(calls.length,readCount,'No old-job refresh after navigation');
  assert.doesNotMatch(h.text(),/Old evidence/);
  assert.equal(inputs.at(-1).completionEvidenceIds.length,0);
 });
 test(platform+': changing job clears provider summary and customer code',async t=>{
  const inputs=[];const h=await harness(t,native,async()=>evidence('Evidence'),undefined,{role:'provider',onInput:v=>inputs.push(v)});
  await act(async()=>{
   if(native){h.renderer.root.findByProps({accessibilityLabel:'Completion summary'}).props.onChangeText('Old private summary');h.renderer.root.findByProps({accessibilityLabel:'Eight-digit customer completion code'}).props.onChangeText('12345678');}
   else {h.renderer.root.findByType('textarea').props.onChange({target:{value:'Old private summary'}});h.renderer.root.findByProps({inputMode:'numeric'}).props.onChange({target:{value:'12345678'}});}
  });
  await h.update({jobId:'second'});
  assert.equal(inputs.at(-1).completionCode,'');assert.equal(inputs.at(-1).completionSummary,'');
  assert.doesNotMatch(h.text(),/Old private summary|12345678/);
 });
}
for(const transition of ['job','status','role','unmount']) test('native: file picker returning after '+transition+' cannot upload',async t=>{
 const picked=deferred();let uploads=0;
 const h=await harness(t,true,async(path,options)=>{if(options?.method==='POST')uploads++;return evidence('Current evidence');},()=>picked.promise,{role:'provider'});
 await h.upload();
 if(transition==='unmount')await act(async()=>h.renderer.unmount());
 else await h.update(transition==='job'?{jobId:'second'}:transition==='status'?{status:'DISPUTED'}:{role:'customer'});
 await act(async()=>picked.resolve({canceled:false,assets:[{name:'synthetic.png',uri:'file:///synthetic.png',size:12,mimeType:'image/png'}]}));
 assert.equal(uploads,0);
});

for(const native of [false,true]) test((native?'native':'web')+': provider account switch drops the previous job and its pending response',async t=>{
 const auth={user:{id:'provider-a',email:'a@example.invalid'},profile:null};
 const old=deferred(),fresh=deferred();let reads=0;
 const api={getProviderJob:()=>++reads===1?old.promise:fresh.promise,getJob:()=>++reads===1?old.promise:fresh.promise,getServiceSettings:async()=>null,parseServiceQuotePence:()=>null,servicePaymentEvidence:()=>({}),servicePaymentStatusText:()=>'',formatPence:()=>'',formatServiceAddress:()=>'',SERVICE_LABELS:{DELIVERY:'Delivery'}};
 const host=props=>React.createElement('host',props,props.children);
 const router={push(){},replace(){}};
 const modules={react:React,
  'react-native':{AppState:{addEventListener:()=>({remove(){}})},StyleSheet:{create:v=>v},Alert:{alert(){}},Linking:{openURL:async()=>{}},...Object.fromEntries(['ActivityIndicator','ScrollView','StatusBar','Text','TextInput','TouchableOpacity','View'].map(v=>[v,v]))},
  '@react-navigation/native':{useFocusEffect:cb=>React.useEffect(cb,[cb])},'react-native-safe-area-context':{useSafeAreaInsets:()=>({top:0,bottom:0})},
  'next/navigation':{useParams:()=>({id:'job'}),useRouter:()=>router},'next/link':{__esModule:true,default:host},
  'lucide-react':new Proxy({},{get:()=>host}),'@/components/BrandIcon':{Ionicons:host},
  '../../constants/colors':{Colors:{},themeStatusBarStyle:()=>''},'../../constants/typography':{FontFamily:{},FontSize:{}},'../../constants/spacing':{Elevation:{},Radius:{}},
  '../../store/authStore':{useAuthStore:selector=>selector(auth)},'@/context/AuthContext':{useAuth:()=>auth},
  '../../lib/servicesApi':api,'@/lib/servicesApi':api,
  '../../lib/chatApi':{},'@/lib/chatApi':{},'@/lib/tradeMarketplace':{addressWithPostcode:()=>''},
  '../../components/IconButton':{IconButton:host},'@/components/ui/Button':{Button:host},
  '../../components/DirectBookingPanel':{DirectBookingPanel:host},
  '../../components/ServiceJobChanges':{ServiceJobChanges:host},'@/components/services/ServiceJobChanges':{ServiceJobChanges:host},
  '../../components/CompletionEvidencePanel':{CompletionEvidencePanel:host},'@/components/tradexchange/marketplace/CompletionEvidencePanel':{CompletionEvidencePanel:host},
  '@/components/tradexchange/marketplace/DirectBookingPanel':{DirectBookingPanel:host},
  '@/components/dashboard/DashboardSidebar':{DashboardSidebar:host},
  '@/components/services/JobBits':{JobStatusBadge:host,RecoveryBadge:host,JobRoute:host,JobTiming:host,JobVehicles:host},
 };
 const source=readFileSync(new URL(native?'../src/screens/main/ProviderJobDetailScreen.tsx':'../../../src/app/dashboard/service/jobs/[id]/page.tsx',import.meta.url),'utf8');
 const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.React,esModuleInterop:true,target:ts.ScriptTarget.ES2022}}).outputText;
 const exports={};runInNewContext(code,{exports,React,setTimeout,clearTimeout,require:name=>{assert.ok(Object.hasOwn(modules,name),'Unexpected provider dependency '+name);return modules[name];}});
 const Component=native?exports.ProviderJobDetailScreen:exports.default,props={navigation:router,route:{params:{jobId:'job'}}};let renderer;
 await act(async()=>{renderer=create(React.createElement(Component,props));});
 t.after(async()=>act(async()=>renderer.unmount()));
 assert.equal(reads,1);
 auth.user={id:'provider-b',email:'b@example.invalid'};
 await act(async()=>renderer.update(React.createElement(Component,props)));
 assert.equal(reads,2,'New account must refetch rather than retain the old job');
 await act(async()=>old.resolve({id:'job',title:'PREVIOUS PRIVATE JOB',status:'IN_PROGRESS',serviceType:'DELIVERY',viewerRole:'contractor',quotes:[],vehicles:[],payment:null}));
 assert.doesNotMatch(JSON.stringify(renderer.toJSON()),/PREVIOUS PRIVATE JOB/);
 auth.user=null;await act(async()=>renderer.update(React.createElement(Component,props)));
 assert.equal(renderer.toJSON(),null);
 await act(async()=>fresh.resolve({id:'job',title:'SIGNED OUT PRIVATE JOB',status:'IN_PROGRESS',serviceType:'DELIVERY',viewerRole:'contractor',quotes:[],vehicles:[],payment:null}));
 assert.equal(renderer.toJSON(),null);
});
