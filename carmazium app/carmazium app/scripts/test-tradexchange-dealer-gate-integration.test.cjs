const assert=require('node:assert/strict');
const {test}=require('node:test');
const {readFileSync}=require('node:fs');
const {runInNewContext}=require('node:vm');
const path=require('node:path');
const ts=require('typescript');
const React=require('react');
const {act,create}=require('react-test-renderer');
const {create:createStore}=require('zustand');
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const dealer={id:'dealer:fixture',kind:'dealer',dealerProfileId:'fixture',isOwner:true};
const code=ts.transpileModule(readFileSync(path.join(__dirname,'../src/components/DealerGate.tsx'),'utf8'),{
 compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.React,esModuleInterop:true},reportDiagnostics:true});
assert.equal(code.diagnostics.length,0);
async function render({scope={},access={},permission='VIEW_INVENTORY',allowUnverifiedOwner=false}={}){
 const store=createStore(()=>({selected:dealer,profileVerified:true,...scope}));
 const enabled=[];const exports={};
 const modules={
  react:React,'react-native':{ScrollView:'ScrollView',StatusBar:'StatusBar',StyleSheet:{create:x=>x},Text:'Text',TouchableOpacity:'Press',View:'View'},
  'react-native-safe-area-context':{useSafeAreaInsets:()=>({top:0})},'@react-navigation/native':{useNavigation:()=>({navigate(){}})},
  '@/components/BrandIcon':{Ionicons:'Icon'},'../store/workspaceStore':{useWorkspaceStore:store},'./WorkspaceBoundary':{WorkspaceRequirement:'WorkspaceRequirement'},
  '../constants/colors':{Colors:{},themeStatusBarStyle:'default'},'../constants/spacing':{Radius:{}},'../constants/typography':{FontFamily:{},FontSize:{}},
  '../hooks/useDealerAccess':{useDealerAccess:check=>{enabled.push(check);return {access:{isOwner:true,isVerified:true,permissions:['VIEW_INVENTORY'],...access.data},loading:false,error:null,hasPermission:p=>(access.data?.permissions??['VIEW_INVENTORY']).includes(p),refresh(){},...access};}}
 };
 runInNewContext(code.outputText,{exports,require:name=>{assert.ok(name in modules,name);return modules[name];}});
 let tree;await act(async()=>{tree=create(React.createElement(exports.DealerGate,{requiredPermission:permission,allowUnverifiedOwner},React.createElement('PrivateDealerScreen')));});
 return {tree,store,enabled,private:()=>tree.root.findAllByType('PrivateDealerScreen').length>0,close:()=>act(async()=>tree.unmount())};
}
test('dealer gate hides private screen and disables permission lookup during recovery',async()=>{
 const h=await render({scope:{profileVerified:false}});try{assert.equal(h.private(),false);assert.equal(h.enabled.at(-1),false);}finally{await h.close();}
});
test('dealer gate unmounts verified content when recovery starts',async()=>{
 const h=await render();try{assert.ok(h.private());await act(async()=>h.store.setState({profileVerified:false}));assert.equal(h.private(),false);assert.equal(h.enabled.at(-1),false);}finally{await h.close();}
});
test('Personal mode cannot inherit an approved workplace permission',async()=>{
 const h=await render({scope:{selected:{id:'personal',kind:'personal'}}});try{assert.equal(h.private(),false);assert.equal(h.enabled.at(-1),false);assert.equal(h.tree.root.findAllByType('WorkspaceRequirement').length,1);}finally{await h.close();}
});
test('legacy owner without business ID can access KYC only, not inventory',async()=>{
 for(const permission of ['MANAGE_KYC','VIEW_INVENTORY']){
  const h=await render({scope:{selected:{kind:'dealer',id:'dealer',isOwner:true}},permission,allowUnverifiedOwner:true});
  try{assert.equal(h.private(),permission==='MANAGE_KYC');assert.equal(h.enabled.at(-1),false);}finally{await h.close();}
 }
});
test('unverified or unpermitted staff cannot access private dealership screens',async()=>{
 for(const data of [{isOwner:false,isVerified:false,permissions:['VIEW_INVENTORY']},{isOwner:false,isVerified:true,permissions:[]}]){
  const h=await render({scope:{selected:{...dealer,isOwner:false}},access:{data}});try{assert.equal(h.private(),false);assert.equal(h.enabled.at(-1),true);}finally{await h.close();}
 }
});