import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import path from 'node:path'
const root=path.resolve(import.meta.dirname,'../..')
const web=requireFrom('package.json'), native=requireFrom('carmazium app/carmazium app/package.json')
function requireFrom(file){return createRequire(path.join(root,file))}
const ts=web('typescript'),React=native('react'),{act,create}=native('react-test-renderer')
globalThis.IS_REACT_ACT_ENVIRONMENT=true
const input=readFileSync(path.join(root,'carmazium app/carmazium app/src/screens/main/ServicesScreen.tsx'),'utf8')

const code=ts.transpileModule(input,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.React,esModuleInterop:true,target:ts.ScriptTarget.ES2022}}).outputText
const nav={navigate(){},setParams(){},goBack(){}}
async function mount(delivery,inspection,entry,control={}){
 const auth=control.auth||{user:{id:'synthetic-ui'},accountRole:'retail',isAuthenticated:true}
 const workspace={selected:{kind:'personal'},choices:[]}
 const ReactNative={ScrollView:'ScrollView',StatusBar:'StatusBar',Text:'Text',TouchableOpacity:'TouchableOpacity',View:'View',StyleSheet:{create:x=>x,absoluteFillObject:{}},useWindowDimensions:()=>({width:390,fontScale:1.3})}
 const mods={'react':React,'react-native':ReactNative,'react-native-safe-area-context':{useSafeAreaInsets:()=>({top:0,bottom:0})},'expo-image':{Image:'Image'},'@/components/BrandIcon':{Ionicons:'Icon'},'@react-navigation/native':{useNavigation:()=>control.nav||nav,useFocusEffect:fn=>React.useEffect(fn,[fn])},'../../constants/colors':{Colors:{},themeStatusBarStyle:'dark-content'},'../../constants/typography':{FontFamily:{}},'../../components/IconButton':{IconButton:'IconButton'},'../../components/HamburgerButton':{HamburgerButton:'HamburgerButton'},'../../components/Button':{Button:'Button'},'../../lib/servicesApi':{getServiceSettings:control.getSettings|| (async()=>({availability:{DELIVERY:delivery,INSPECTION:inspection,FINANCE:false,WARRANTY:false}}))},'../../components/marketplace/NativeMarketplace':{NativeMarketplace:'NativeMarketplace'},'../../lib/tradeMarketplace':{marketplaceExperienceEnabled:true},'../../components/SignInRequired':{openSignIn(){}},'../../store/authStore':{useAuthStore:fn=>fn(auth)},'../../store/workspaceStore':{useWorkspaceStore:fn=>fn(workspace)},'../../components/WorkspaceSelector':{WorkspaceSelector:'WorkspaceSelector'}}
 const exports={}
 new Function('exports','require',code)(exports,name=>{if(name.endsWith('.webp'))return 1;if(Object.hasOwn(mods,name))return mods[name];throw Error('Unexpected import '+name)})
 let tree
 await act(async()=>{tree=create(React.createElement(exports.ServicesScreen,{route:{params:{marketplace:entry}}}))})
 control.rerender=async()=>act(async()=>tree.update(React.createElement(exports.ServicesScreen,{route:{params:{marketplace:entry}}})));
 return tree
}
for(const delivery of [true,false])for(const inspection of [true,false]){
 test('native signed-in fixture respects independent availability '+delivery+'/'+inspection,async()=>{
  const tree=await mount(delivery,inspection)
  try{
   const cards=tree.root.findAllByType('TouchableOpacity')
   const transport=cards.find(x=>x.props.accessibilityLabel==='Get transport quotes')
   const inspect=cards.find(x=>x.props.accessibilityLabel==='Request an inspection')
   assert.ok(transport&&inspect)
   assert.deepEqual([transport.props.disabled,inspect.props.disabled],[!delivery,!inspection])
   assert.deepEqual([transport.props.accessibilityState.disabled,inspect.props.accessibilityState.disabled],[!delivery,!inspection])
  }finally{await act(async()=>tree.unmount())}
 })
}
for(const category of ['delivery','collection','recovery','inspection'])test('native disabled route entry '+category,async()=>{
 const tree=await mount(false,false,{category})
 try{assert.equal(tree.root.findAllByType('NativeMarketplace').length,0,'disabled category still opens marketplace presentation')}finally{await act(async()=>tree.unmount())}
})


for(const category of ['delivery','collection','recovery','inspection'])test('native enabled route entry '+category,async()=>{const tree=await mount(true,true,{category});try{const views=tree.root.findAllByType('NativeMarketplace');assert.equal(views.length,1);assert.equal(views[0].props.initial.category,category)}finally{await act(async()=>tree.unmount())}})

for(const [category,delivery,inspection,expected] of [
 ['delivery',true,false,['delivery','collection','recovery']],
 ['inspection',false,true,['inspection']],
 ['collection',true,undefined,['delivery','collection','recovery']],
])test('actor settings are passed as explicit allowed categories '+category,async()=>{
 const tree=await mount(delivery,inspection,{category});
 try{assert.deepEqual(tree.root.findByType('NativeMarketplace').props.allowedCategories,expected)}
 finally{await act(async()=>tree.unmount())}
});
test('late previous actor settings and retained landing actions are ignored',async()=>{
 let resolveOld;const old=new Promise(resolve=>resolveOld=resolve);
 const auth={user:{id:'actor-a'},accountRole:'retail',isAuthenticated:true};
 const control={auth,getSettings:()=>auth.user.id==='actor-a'?old:Promise.resolve({availability:{DELIVERY:false,INSPECTION:true}})};
 const tree=await mount(false,false,undefined,control);
 try{
  const stale=tree.root.findAllByType('TouchableOpacity').find(n=>n.props.accessibilityLabel==='Get transport quotes').props.onPress;
  auth.user={id:'actor-b'};await control.rerender();
  await act(async()=>resolveOld({availability:{DELIVERY:true,INSPECTION:false}}));
  const cards=tree.root.findAllByType('TouchableOpacity');
  assert.equal(cards.find(n=>n.props.accessibilityLabel==='Get transport quotes').props.disabled,true);
  assert.equal(cards.find(n=>n.props.accessibilityLabel==='Request an inspection').props.disabled,false);
  await act(async()=>stale());
  assert.equal(tree.root.findAllByType('NativeMarketplace').length,0);
  await act(async()=>cards.find(n=>n.props.accessibilityLabel==='Request an inspection').props.onPress());
  assert.deepEqual(tree.root.findByType('NativeMarketplace').props.allowedCategories,['inspection']);
 }finally{await act(async()=>tree.unmount())}
});
test('unavailable route keeps historical service requests accessible',async()=>{
 const tree=await mount(false,false,{category:'delivery'});
 try{
  assert.equal(tree.root.findAllByType('NativeMarketplace').length,0);
  assert.ok(tree.root.findAllByType('Button').some(n=>n.props.label==='My service requests'));
 }finally{await act(async()=>tree.unmount())}
});
