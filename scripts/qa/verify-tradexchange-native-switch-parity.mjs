import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createRequire} from 'node:module'
import path from 'node:path'
const root=path.resolve(import.meta.dirname,'../..')
const web=requireFrom('package.json'), native=requireFrom('carmazium app/carmazium app/package.json')
function requireFrom(file){return createRequire(path.join(root,file))}
const ts=web('typescript'),React=native('react'),{act,create}=native('react-test-renderer')
globalThis.IS_REACT_ACT_ENVIRONMENT=true
const ref=process.env.TRADEXCHANGE_UI_SOURCE||'7921f541dc8560c5ac2305c4c94e740d98bac7f4'
const source=execFileSync('git',['show',ref+':carmazium app/carmazium app/src/screens/main/ServicesScreen.tsx'],{cwd:root,encoding:'utf8'})
const original=source
function proposeSignedInGate(source){
 const before="marketplaceExperienceEnabled && (flag === 'DELIVERY' || flag === 'INSPECTION') || !flag || !current || (availability !== null && availability[flag] !== false)"
 const after="!flag || !current || (marketplaceExperienceEnabled && (flag === 'DELIVERY' || flag === 'INSPECTION') ? availability?.[flag] === true : availability !== null && availability[flag] !== false)"
 const oldEntry="if (marketplaceExperienceEnabled && marketplace) return"
 const newEntry="if (marketplaceExperienceEnabled && marketplace && enabled(marketplace.category === 'inspection' ? 'INSPECTION' : 'DELIVERY')) return"
 for(const [a,b] of [[before,after],[oldEntry,newEntry]]){assert.equal(source.split(a).length,2);source=source.replace(a,b)}
 return source
}
const input=process.env.TRADEXCHANGE_UI_PROPOSED==='1'?proposeSignedInGate(original):original

const code=ts.transpileModule(input,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.React,esModuleInterop:true,target:ts.ScriptTarget.ES2022}}).outputText
const nav={navigate(){},setParams(){},goBack(){}}
async function mount(delivery,inspection,entry){
 const auth={user:{id:'synthetic-ui'},accountRole:'retail',isAuthenticated:true}
 const workspace={selected:{kind:'personal'},choices:[]}
 const ReactNative={ScrollView:'ScrollView',StatusBar:'StatusBar',Text:'Text',TouchableOpacity:'TouchableOpacity',View:'View',StyleSheet:{create:x=>x,absoluteFillObject:{}},useWindowDimensions:()=>({width:390,fontScale:1.3})}
 const mods={'react':React,'react-native':ReactNative,'react-native-safe-area-context':{useSafeAreaInsets:()=>({top:0,bottom:0})},'expo-image':{Image:'Image'},'@/components/BrandIcon':{Ionicons:'Icon'},'@react-navigation/native':{useNavigation:()=>nav,useFocusEffect:fn=>React.useEffect(fn,[fn])},'../../constants/colors':{Colors:{},themeStatusBarStyle:'dark-content'},'../../constants/typography':{FontFamily:{}},'../../components/IconButton':{IconButton:'IconButton'},'../../components/HamburgerButton':{HamburgerButton:'HamburgerButton'},'../../components/Button':{Button:'Button'},'../../lib/servicesApi':{getServiceSettings:async()=>({availability:{DELIVERY:delivery,INSPECTION:inspection,FINANCE:false,WARRANTY:false}})},'../../components/marketplace/NativeMarketplace':{NativeMarketplace:'NativeMarketplace'},'../../lib/tradeMarketplace':{marketplaceExperienceEnabled:true},'../../components/SignInRequired':{openSignIn(){}},'../../store/authStore':{useAuthStore:fn=>fn(auth)},'../../store/workspaceStore':{useWorkspaceStore:fn=>fn(workspace)},'../../components/WorkspaceSelector':{WorkspaceSelector:'WorkspaceSelector'}}
 const exports={}
 new Function('exports','require',code)(exports,name=>{if(name.endsWith('.webp'))return 1;if(Object.hasOwn(mods,name))return mods[name];throw Error('Unexpected import '+name)})
 let tree
 await act(async()=>{tree=create(React.createElement(exports.ServicesScreen,{route:{params:{marketplace:entry}}}))})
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
for(const category of ['delivery','inspection'])test('native disabled route entry '+category,async()=>{
 const tree=await mount(false,false,{category})
 try{assert.equal(tree.root.findAllByType('NativeMarketplace').length,0,'disabled category still opens marketplace presentation')}finally{await act(async()=>tree.unmount())}
})


for(const category of ['delivery','collection','recovery','inspection'])test('native enabled route entry '+category,async()=>{const tree=await mount(true,true,{category});try{const views=tree.root.findAllByType('NativeMarketplace');assert.equal(views.length,1);assert.equal(views[0].props.initial.category,category)}finally{await act(async()=>tree.unmount())}})
