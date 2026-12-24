import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import React from 'react';
import {act,create} from 'react-test-renderer';
import ts from 'typescript';
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
function compile(path,modules={}){const exports={};const code=ts.transpileModule(readFileSync(new URL('../src/'+path,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.React,esModuleInterop:true,target:ts.ScriptTarget.ES2022}}).outputText;runInNewContext(code,{exports,React,require:name=>{assert.ok(Object.hasOwn(modules,name),name);return modules[name];}});return exports;}
const prefs=compile('lib/dashboardPreferences.ts');
const flatten=s=>Object.assign({},...[s].flat(Infinity).filter(Boolean));
const rgb=hex=>hex.slice(1).match(/../g).map(x=>parseInt(x,16));
const luminance=hex=>rgb(hex).map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4).reduce((a,v,i)=>a+v*[.2126,.7152,.0722][i],0);
const contrast=(a,b)=>(Math.max(luminance(a),luminance(b))+.05)/(Math.min(luminance(a),luminance(b))+.05);
function background(node){for(let n=node;n;n=n.parent){const s=flatten(n.props.style);assert.ok(s.opacity===undefined||s.opacity===1,'Do not fade required labels');if(s.backgroundColor)return s.backgroundColor;}throw Error('Text needs a surface');}
for(const mode of ['light','dark'])for(const editing of [false,true])for(const busy of [false,true])test(`native dashboard contrast: ${mode}, editing=${editing}, busy=${busy}`,async t=>{
 const colors=compile('constants/colors.ts');colors.applyThemePalette(mode);
 const cards=prefs.dashboardThemes.map(theme=>({id:theme,label:theme+' card',theme,icon:'car-outline',metrics:['open'],value:'Open',detail:'Financial or service detail',stackScreen:'Test'}));
 const preferences={...prefs.defaultPreferences(),hidden:editing?['ocean']:[],appearance:{rose:{theme:'teal'}}};
 const d={editing,busy,draft:preferences,data:{businessName:'Synthetic business',revision:1,preferences,cards,alerts:[{id:'alert',label:'Required verification',stackScreen:'Test'}]},load:()=>{},begin:()=>{},cancel:()=>{},setDraft:()=>{},save:async()=>{}};
 const navigation={addListener:()=>()=>{},navigate(){},dispatch(){}};
 const native={StyleSheet:{create:v=>v},AppState:{addEventListener:()=>({remove(){}})},Alert:{alert(){}},useWindowDimensions:()=>({width:390,fontScale:1}),View:'View',Text:'Text',TouchableOpacity:'Press'};
 const {BusinessDashboardCards}=compile('components/BusinessDashboardCards.tsx',{react:React,'react-native':native,'@react-navigation/native':{useNavigation:()=>navigation,useFocusEffect:cb=>React.useEffect(cb,[cb])},'@react-native-async-storage/async-storage':{},'./BrandIcon':{Ionicons:'Icon'},'../lib/useBusinessDashboard':{useBusinessDashboard:()=>d},'../lib/dashboardPreferences':prefs,'../constants/colors':colors});
 let tree;await act(async()=>{tree=create(React.createElement('View',{style:{backgroundColor:colors.Colors.bgPrimary}},React.createElement(BusinessDashboardCards,{userId:'fixture'})));});t.after(async()=>act(async()=>tree.unmount()));
 for(const text of tree.root.findAllByType('Text')){const style=flatten(text.props.style),bg=background(text);assert.match(style.color,/^#[0-9a-f]{6}$/i);assert.match(bg,/^#[0-9a-f]{6}$/i);assert.ok(contrast(style.color,bg)>=4.5,JSON.stringify(text.children)+' has contrast '+contrast(style.color,bg));}
 for(const theme of prefs.dashboardThemes){const card=tree.root.findAllByType('Press').find(n=>n.props.accessibilityLabel?.startsWith('Open '+theme+' card'));assert.ok(card);assert.equal(background(card),prefs.dashboardThemeColors[theme==='rose'?'teal':theme]);}
});
test('solid defaults match the approved category palette and keep readable alternative choices',()=>{
 assert.equal(prefs.dashboardThemeColors.rose,'#9d174d');assert.equal(prefs.dashboardThemeColors.ocean,'#1e40af');assert.equal(prefs.dashboardThemeColors.violet,'#6b21a8');assert.equal(prefs.dashboardThemeColors.teal,'#0f766e');
 for(const fill of Object.values(prefs.dashboardThemeColors))assert.ok(contrast('#ffffff',fill)>=4.5);
 const web=readFileSync(new URL('../../../src/lib/dashboardPreferences.ts',import.meta.url),'utf8');assert.equal(web,readFileSync(new URL('../src/lib/dashboardPreferences.ts',import.meta.url),'utf8'));
});
