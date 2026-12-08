// Offline visual fixture: actual native panel and controls; synthetic owner, location and records.
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, copyFileSync, symlinkSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
const app=resolve(dirname(fileURLToPath(import.meta.url)),'..'), theme=process.argv.includes('--dark')?'dark':'light';
const port=Number(process.argv.find(a=>a.startsWith('--port='))?.slice(7)??8097);
const columnWidth=Number(process.argv.find(a=>a.startsWith('--width='))?.slice(8)??400);
if(!Number.isInteger(port)||port<8097||port>8099||![320,400].includes(columnWidth))throw Error('Use --port=8097..8099 and --width=320 or --width=400');
const target=mkdtempSync(join(tmpdir(),'carmazium-native-operating-base-')), hashes={};
const workspace="const value={userId:'qa-owner',selected:'dealer:qa-business',version:1};";
const stubs={
 'store/authStore.ts':"const state={isAuthenticated:true,user:{id:'qa-owner'}};export const useAuthStore=Object.assign((select:any)=>select(state),{getState:()=>state});",
 'lib/useNativeWorkspace.ts':workspace+"export const useNativeWorkspace=()=>value;",
 'lib/nativeWorkspace.ts':workspace+"export const getWorkspaceSnapshot=()=>value;",
 'lib/servicesApi.ts':"export async function getPartnerProfile(){return{id:'qa-owner',role:'DEALER',dealerProfile:{id:'qa-business',userId:'qa-owner'}};}",
 'lib/serviceOperationsApi.ts':"export type OperatingBaseAddressSource='BUSINESS_ADDRESS'|'KYC_TRADING_ADDRESS';export type OperatingBaseRecord=any;let record=require('../../fixture-data.json');const copy=(v:any)=>JSON.parse(JSON.stringify(v));export async function getOperatingBase(){return copy(record)};export async function submitOperatingBase(_id:string,input:any){if(input.expectedRevision!==record.currentRevision)throw Error('Synthetic stale revision');record={...record,currentRevision:record.currentRevision+1,submissions:[{id:'synthetic-'+(record.currentRevision+1),revision:record.currentRevision+1,addressSource:input.addressSource,status:'UNVERIFIED',submittedAt:new Date().toISOString(),submittedById:'qa-owner',reviewVersion:'synthetic-new',point:{...input,source:'FIRST_PARTY_DEVICE'},review:null},...record.submissions]};return copy(record.submissions[0]);}"
};
function copy(name){
 if(hashes[name]||stubs[name])return;
 const source=readFileSync(join(app,'src',name),'utf8');mkdirSync(dirname(join(target,'src',name)),{recursive:true});copyFileSync(join(app,'src',name),join(target,'src',name));
 hashes[name]=createHash('sha256').update(source.replace(/\r\n/g,'\n')).digest('hex');
 for(const m of source.matchAll(/(?:from\s*|require\(\s*)['"]([^'"]+)['"]/g)){
  const spec=m[1];if(!spec.startsWith('.')&&!spec.startsWith('@/'))continue;
  const absolute=spec.startsWith('@/')?join(app,'src',spec.slice(2)):resolve(dirname(join(app,'src',name)),spec);
  const found=['','.ts','.tsx','.json','/index.ts','/index.tsx'].map(e=>absolute+e).find(f=>existsSync(f)&&extname(f));if(!found)throw Error('Missing dependency '+spec);
  copy(found.slice(join(app,'src').length+1).replaceAll('\\','/'));
 }
}
copy('components/tradexchange/NativeOperatingBasePanel.tsx');
for(const [name,source]of Object.entries(stubs)){mkdirSync(dirname(join(target,'src',name)),{recursive:true});writeFileSync(join(target,'src',name),source)}
const old={id:'synthetic-old',revision:1,addressSource:'BUSINESS_ADDRESS',status:'WITHDRAWN',submittedAt:'2026-12-04T12:00:00.000Z',submittedById:'qa-owner',reviewVersion:'synthetic-old',point:{latitude:52.49,longitude:-1.91,accuracyMetres:8,capturedAt:'2026-12-04T12:00:00.000Z',source:'FIRST_PARTY_DEVICE'},review:{decision:'APPROVED',reviewedById:'qa-admin',reviewedAt:'2026-12-04T12:05:00.000Z',note:'Synthetic existing shared business proof reviewed.'},withdrawal:{withdrawnById:'qa-admin',withdrawnAt:'2026-12-04T13:00:00.000Z',revokedRevision:2,reason:'This earlier approval was withdrawn because the trading premises changed.'}};
writeFileSync(join(target,'fixture-data.json'),JSON.stringify({businessId:'qa-business',currentRevision:3,radiusCoverageEnabled:false,privateProofAvailable:true,addresses:{BUSINESS_ADDRESS:'10 Synthetic Example Road, Birmingham B19 1ES',KYC_TRADING_ADDRESS:'20 Synthetic Example Road, Birmingham B20 3AA'},submissions:[{...old,id:'synthetic-current',revision:3,status:'STALE',reviewVersion:'synthetic-current',withdrawal:null},old]}));
writeFileSync(join(target,'offline-location.ts'),"export const Accuracy={Highest:6};export async function requestForegroundPermissionsAsync(){return{status:'granted'}};export async function getCurrentPositionAsync(){return{timestamp:Date.now(),coords:{latitude:52.495,longitude:-1.9,accuracy:8},mocked:false}};");
symlinkSync(join(app,'node_modules'),join(target,'node_modules'),process.platform==='win32'?'junction':'dir');
writeFileSync(join(target,'package.json'),JSON.stringify({name:'carmazium-native-operating-base-qa',version:'1.0.0',private:true,main:'index.tsx',dependencies:JSON.parse(readFileSync(join(app,'package.json'))).dependencies}));
writeFileSync(join(target,'tsconfig.json'),JSON.stringify({extends:'expo/tsconfig.base',compilerOptions:{baseUrl:'.',paths:{'@/*':['src/*']}}}));
writeFileSync(join(target,'app.json'),JSON.stringify({expo:{name:'Offline operating-base QA',slug:'carmazium-native-operating-base-qa-'+theme+'-'+port,version:'1.0.0',orientation:'portrait',newArchEnabled:true}}));
writeFileSync(join(target,'metro.config.js'),'const {getDefaultConfig}=require("expo/metro-config");const c=getDefaultConfig(__dirname);c.watchFolders=['+JSON.stringify(app)+'];c.resolver.nodeModulesPaths=['+JSON.stringify(join(app,'node_modules'))+'];c.resolver.resolveRequest=(context,name,platform)=>name==="expo-location"?{type:"sourceFile",filePath:'+JSON.stringify(join(target,'offline-location.ts'))+'}:context.resolveRequest(context,name,platform);module.exports=c;');
writeFileSync(join(target,'index.tsx'),"import React from 'react';import{registerRootComponent}from'expo';import{StatusBar,ScrollView,Text,View,useWindowDimensions}from'react-native';import{SafeAreaProvider,SafeAreaView}from'react-native-safe-area-context';import{NavigationContainer}from'@react-navigation/native';import{createNativeStackNavigator}from'@react-navigation/native-stack';import{Colors,applyThemePalette}from'./src/constants/colors';applyThemePalette('"+theme+"');const{NativeOperatingBasePanel}=require('./src/components/tradexchange/NativeOperatingBasePanel');const Stack=createNativeStackNavigator();function Panel(){const metrics=useWindowDimensions();return <ScrollView contentContainerStyle={{alignItems:'center'}}><View style={{width:"+columnWidth+",maxWidth:'100%',padding:16,gap:16}}><Text style={{fontSize:16,color:Colors.textPrimary}}>Final offline fixture: "+columnWidth+"dp column; native font scale {metrics.fontScale}.</Text><Text style={{fontSize:16,color:Colors.textPrimary}}>Offline QA: synthetic owner, device reading and records. No server or private proof is accessed.</Text><NativeOperatingBasePanel capabilityId='qa-delivery'/></View></ScrollView>}function App(){return <SafeAreaProvider><SafeAreaView style={{flex:1,backgroundColor:Colors.bgPrimary}}><StatusBar barStyle='"+(theme==='dark'?'light-content':'dark-content')+"'/><NavigationContainer><Stack.Navigator screenOptions={{headerShown:false}}><Stack.Screen name='BusinessPayments' component={Panel}/></Stack.Navigator></NavigationContainer></SafeAreaView></SafeAreaProvider>}registerRootComponent(App);");
writeFileSync(join(target,'fixture-manifest.json'),JSON.stringify({theme,port,fixtureColumnWidthDp:columnWidth,hashes,scope:'Real native operating-base panel and controls; offline synthetic owner, location and records. No backend writes, permissions, private evidence, approval or money.'},null,2));
console.log(JSON.stringify({workspace:target,theme,port,copiedFiles:Object.keys(hashes).length}));
writeFileSync(join(tmpdir(),'cm-native-operating-base-workspace.txt'),target);
if(!process.argv.includes('--prepare-only')){
 const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>/^(PATH|SYSTEMROOT|WINDIR|TEMP|TMP|USERPROFILE|LOCALAPPDATA|APPDATA|COMSPEC|PATHEXT|PROCESSOR_ARCHITECTURE|NUMBER_OF_PROCESSORS)$/i.test(key)));
 const child=spawn(process.execPath,[join(app,'node_modules/expo/bin/cli'),'start','--go','--localhost','--port',String(port),'--max-workers','2'],{cwd:target,env:{...env,EXPO_NO_DOTENV:'1',EXPO_OFFLINE:'1',CI:'1'},stdio:'inherit'});
 child.on('exit',code=>{process.exitCode=code??1});
}
