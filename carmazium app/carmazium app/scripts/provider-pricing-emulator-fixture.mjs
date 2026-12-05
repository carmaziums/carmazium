// Offline native pricing fixture. Real screen and controls, synthetic owner/API context.
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,copyFileSync,symlinkSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join,resolve,extname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
const app=resolve(dirname(fileURLToPath(import.meta.url)),'..'),theme=process.argv.includes('--dark')?'dark':'light',port=8095;
const target=mkdtempSync(join(tmpdir(),'carmazium-pricing-native-')),hashes={};
const stubs={
 'navigation/MainStackNavigator.tsx':'export type MainStackParamList={ProviderPricing:undefined};',
 'components/WebsiteTopBar.tsx':"import React from 'react';import{Text,Pressable}from'react-native';import{useNavigation}from'@react-navigation/native';import{Colors}from'../constants/colors';export function WebsiteTopBar(){const navigation=useNavigation<any>();return <Pressable accessibilityLabel='Open another QA screen' onPress={()=>navigation.navigate('QAOther')} style={{padding:12}}><Text style={{color:Colors.textPrimary}}>Offline owner pricing QA — open another screen</Text></Pressable>}",
 'store/authStore.ts':"export const useAuthStore=(select:any)=>select({user:{id:'qa-owner'}});",
 'lib/useNativeWorkspace.ts':"const workspace={userId:'qa-owner',selected:'dealer:qa-business',version:1};export const useNativeWorkspace=()=>workspace;",
 'lib/apiClient.ts':"export async function apiClient(){throw Error('No network in offline fixture')}",
 'lib/providerPricingApi.ts':"export type PricingScope=any;export type OwnerPricing=any;export const copyPricingData=(v:any)=>JSON.parse(JSON.stringify(v));export function assertPricingScope(){};let data=require('../../fixture-data.json');export async function loadOwnerPricing(){return copyPricingData(data)};export async function saveOwnerPricing(_scope:any,_previous:any,change:any){if(change.kind==='transport'){const rows=['delivery','collection','recovery'].map(category=>({id:category,capabilityId:'qa-delivery',category,revision:2,configuration:{...change.settings.defaults,...(change.settings.overrides[category]??{}),...(category==='delivery'?{transportSettings:change.settings}:{})}}));data={...data,rows:[...data.rows.filter((row:any)=>row.capabilityId!=='qa-delivery'),...rows]}}else{data={...data,rows:data.rows.map((row:any)=>row.category==='inspection'?{...row,revision:row.revision+1,configuration:change.configuration}:row)}}return copyPricingData(data)}"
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
copy('screens/main/ProviderPricingScreen.tsx');
for(const[name,source]of Object.entries(stubs)){mkdirSync(dirname(join(target,'src',name)),{recursive:true});writeFileSync(join(target,'src',name),source)}
const price={version:'qa',model:{kind:'MILEAGE',pencePerMile:175},billableLegs:['COLLECTION_TO_DESTINATION'],basePence:500,minimumPence:5000,discountTiming:'BEFORE_MINIMUM',tax:{mode:'INCLUSIVE',basisPoints:2000},charges:[{id:'qa-charge',label:'Large vehicle',amountPence:1000,minimumIncludes:true}],discounts:[{id:'qa-discount',label:'Small vehicle saving',kind:'PERCENT',basisPoints:500}]};
if(process.argv.includes('--tiered'))price.model={kind:'TIERED_MILEAGE',tiers:[{upToMiles:10,pencePerMile:200},{upToMiles:25,pencePerMile:150},{upToMiles:null,pencePerMile:100}]};
const config={schemaVersion:1,title:'Vehicle delivery',description:'Offline QA',vehicleTypes:['CAR','VAN'],collectionCoverage:{kind:'UK_NATIONWIDE'},destinationCoverage:{kind:'UK_NATIONWIDE'},pricing:price,inspectionPackages:[],availability:{timeZone:'Europe/London',weekly:[],unavailableDates:[],bookingMode:'PROVIDER_CONFIRMED'}};
writeFileSync(join(target,'fixture-data.json'),JSON.stringify({profile:{id:'qa-owner',dealerProfile:{id:'qa-business',userId:'qa-owner',companyName:'Synthetic owner business'}},capabilities:[{id:'qa-delivery',serviceType:'DELIVERY'},{id:'qa-inspection',serviceType:'INSPECTION'}],rows:[{id:'qa-delivery',capabilityId:'qa-delivery',category:'delivery',revision:1,configuration:config},{id:'qa-inspection',capabilityId:'qa-inspection',category:'inspection',revision:1,configuration:{...config,pricing:null,inspectionPackages:[{id:'qa-package',name:'Full inspection',description:'Synthetic package',vehicleTypes:['CAR'],includedChecks:['Mechanics'],durationMinutes:60,pricing:{...price,model:{kind:'FIXED',pricePence:20000},billableLegs:[]}}]}}]}));
symlinkSync(join(app,'node_modules'),join(target,'node_modules'),process.platform==='win32'?'junction':'dir');
writeFileSync(join(target,'package.json'),JSON.stringify({name:'carmazium-owner-pricing-qa',version:'1.0.0',private:true,main:'index.tsx',dependencies:JSON.parse(readFileSync(join(app,'package.json'))).dependencies}));
writeFileSync(join(target,'tsconfig.json'),JSON.stringify({extends:'expo/tsconfig.base',compilerOptions:{baseUrl:'.',paths:{'@/*':['src/*']}}}));
writeFileSync(join(target,'app.json'),JSON.stringify({expo:{name:'Offline owner pricing QA',slug:'carmazium-owner-pricing-qa',version:'1.0.0',orientation:'portrait',newArchEnabled:true}}));
writeFileSync(join(target,'metro.config.js'),'const {getDefaultConfig}=require("expo/metro-config");const c=getDefaultConfig(__dirname);c.watchFolders=['+JSON.stringify(app)+'];c.resolver.nodeModulesPaths=['+JSON.stringify(join(app,'node_modules'))+'];module.exports=c;');
writeFileSync(join(target,'index.tsx'),"import React from 'react';import{registerRootComponent}from'expo';import{StatusBar,View,Text,Pressable}from'react-native';import{SafeAreaProvider,SafeAreaView}from'react-native-safe-area-context';import{NavigationContainer}from'@react-navigation/native';import{createNativeStackNavigator}from'@react-navigation/native-stack';import{Colors,applyThemePalette}from'./src/constants/colors';applyThemePalette('"+theme+"');const{ProviderPricingScreen}=require('./src/screens/main/ProviderPricingScreen');const Stack=createNativeStackNavigator();function App(){return <SafeAreaProvider><SafeAreaView style={{flex:1,backgroundColor:Colors.bgPrimary}}><StatusBar barStyle='"+(theme==='dark'?'light-content':'dark-content')+"'/><NavigationContainer><Stack.Navigator screenOptions={{headerShown:false}}><Stack.Screen name='ProviderPricing' component={ProviderPricingScreen}/><Stack.Screen name='QAOther'>{({navigation})=><View style={{padding:30}}><Pressable accessibilityLabel='Return to draft' onPress={()=>navigation.goBack()}><Text>Return to draft</Text></Pressable></View>}</Stack.Screen></Stack.Navigator></NavigationContainer></SafeAreaView></SafeAreaProvider>}registerRootComponent(App);");
writeFileSync(join(target,'fixture-manifest.json'),JSON.stringify({theme,hashes,scope:'Real native pricing screen/controls/shared helpers; offline synthetic owner and API'},null,2));
console.log(JSON.stringify({workspace:target,theme,port,copiedFiles:Object.keys(hashes).length}));
writeFileSync(join(tmpdir(),'cm-native-pricing-workspace.txt'),target);
if(!process.argv.includes('--prepare-only')){
 const child=spawn(process.execPath,[join(app,'node_modules/expo/bin/cli'),'start','--go','--localhost','--port',String(port)],{cwd:target,env:{...process.env,EXPO_NO_DOTENV:'1',EXPO_OFFLINE:'1',CI:'1',EXPO_PUBLIC_TRADEXCHANGE_PROVIDER_DRAFTS_ENABLED:'true'},stdio:'inherit'});
 child.on('exit',code=>{process.exitCode=code??1});
}