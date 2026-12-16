// Actual native team screen in Expo Go, with an isolated login/HTTP adapter.
// Only surrounding navigation headers are omitted; original app identity is untouched.
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,copyFileSync,symlinkSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join,resolve,extname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
const app=resolve(dirname(fileURLToPath(import.meta.url)),'..'),theme=process.argv.includes('--dark')?'dark':'light',port=8092;
const target=mkdtempSync(join(tmpdir(),'carmazium-team-native-')),hashes={};
const stubs=new Set(['components/WebsiteTopBar.tsx','components/dealer/DealerPageTabs.tsx','lib/apiClient.ts']);
function copy(name){
 if(hashes[name]||stubs.has(name))return;
 const source=readFileSync(join(app,'src',name),'utf8');
 mkdirSync(dirname(join(target,'src',name)),{recursive:true});copyFileSync(join(app,'src',name),join(target,'src',name));
 hashes[name]=createHash('sha256').update(source.replace(/\r\n/g,'\n')).digest('hex');
 for(const m of source.matchAll(/(?:from\s*|require\(\s*)['"]([^'"]+)['"]/g)){
  const spec=m[1];if(!spec.startsWith('.')&&!spec.startsWith('@/'))continue;
  const absolute=spec.startsWith('@/')?join(app,'src',spec.slice(2)):resolve(dirname(join(app,'src',name)),spec);
  const found=['','.ts','.tsx','.json','/index.ts','/index.tsx'].map(e=>absolute+e).find(f=>existsSync(f)&&extname(f));
  if(!found)throw Error('Missing fixture dependency '+spec);
  copy(found.slice(join(app,'src').length+1).replaceAll('\\','/'));
 }
}
copy('screens/main/DealerTeamScreen.tsx');
for(const [name,exported] of [['components/WebsiteTopBar.tsx','WebsiteTopBar'],['components/dealer/DealerPageTabs.tsx','DealerPageTabs']]){
 mkdirSync(dirname(join(target,'src',name)),{recursive:true});writeFileSync(join(target,'src',name),'export const '+exported+'=()=>null;');
}
mkdirSync(join(target,'src/lib'),{recursive:true});
writeFileSync(join(target,'src/lib/apiClient.ts'),`
export const session={token:'',businessId:'',role:''};
const origin='http://127.0.0.1:3107';
export async function apiClient<T>(path:string,options:any={}):Promise<T>{
 if(!path.startsWith('/services/team')&&path!=='/dealers/staff'&&!path.startsWith('/qa/'))throw Error('This operation is unavailable in isolated team QA');
 const r=await fetch(origin+path,{...options,headers:{'Content-Type':'application/json',...(session.token?{Authorization:'Bearer '+session.token}:{}),...(session.businessId?{'x-carmazium-workspace':'dealer:'+session.businessId}:{})}});
 const value=await r.json().catch(()=>({}));if(!r.ok)throw Error(typeof value.message==='string'?value.message:'Request denied ('+r.status+')');return value as T;
}
export async function login(email:string,password:string){
 const result=await apiClient<any>('/qa/login',{method:'POST',body:JSON.stringify({email,password})});session.token=result.access_token;
 const context=await apiClient<any>('/qa/bootstrap');session.businessId=context.businessId;session.role=context.role;
}
export function clearSession(){session.token='';session.businessId='';session.role='';}
`);
symlinkSync(join(app,'node_modules'),join(target,'node_modules'),process.platform==='win32'?'junction':'dir');
writeFileSync(join(target,'package.json'),JSON.stringify({name:'carmazium-team-native-qa',version:'1.0.0',private:true,main:'index.tsx',dependencies:JSON.parse(readFileSync(join(app,'package.json'))).dependencies}));
writeFileSync(join(target,'app.json'),JSON.stringify({expo:{name:'CarMazium isolated team QA',slug:'carmazium-team-native-qa',version:'1.0.0',orientation:'portrait',newArchEnabled:true}}));
writeFileSync(join(target,'tsconfig.json'),JSON.stringify({extends:'expo/tsconfig.base',compilerOptions:{baseUrl:'.',paths:{'@/*':['src/*']}}}));
writeFileSync(join(target,'metro.config.js'),'const {getDefaultConfig}=require("expo/metro-config");const c=getDefaultConfig(__dirname);c.watchFolders=['+JSON.stringify(app)+'];c.resolver.nodeModulesPaths=['+JSON.stringify(join(app,'node_modules'))+'];module.exports=c;');
writeFileSync(join(target,'index.tsx'),`
import React,{useState} from 'react';
import {registerRootComponent} from 'expo';
import {Text,TextInput,View,StatusBar} from 'react-native';
import {GestureHandlerRootView} from 'react-native-gesture-handler';
import {SafeAreaProvider,SafeAreaView} from 'react-native-safe-area-context';
import {NavigationContainer} from '@react-navigation/native';
import {createNativeStackNavigator} from '@react-navigation/native-stack';
import {Colors,applyThemePalette} from './src/constants/colors';
applyThemePalette('%THEME%');
const {DealerTeamScreen}=require('./src/screens/main/DealerTeamScreen');
const {Button}=require('./src/components/Button');
import{session,login,clearSession,apiClient}from'./src/lib/apiClient';
const Stack=createNativeStackNavigator();
function Screen(){
 const[signedIn,setSignedIn]=useState(false),[email,setEmail]=useState(''),[password,setPassword]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const field={color:Colors.textPrimary,backgroundColor:Colors.bgSurface,fontSize:18,minHeight:48,padding:12,borderWidth:1,borderColor:Colors.borderHi,borderRadius:8};
 if(!signedIn)return <SafeAreaView style={{flex:1,backgroundColor:Colors.bgPrimary,padding:24,gap:12}}>
 <Text style={{fontSize:22,color:Colors.textPrimary}}>Isolated native team verification</Text>
 <Text style={{fontSize:16,color:Colors.textPrimary}}>Real account sign-in; synthetic local membership/KYC. Every database write rolls back. No messages or payments.</Text>
 <TextInput accessibilityLabel="QA email" value={email} onChangeText={setEmail} autoCapitalize="none" autoComplete="off" style={field}/>
 <TextInput accessibilityLabel="QA password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="off" importantForAutofill="no" style={field}/>
 <Button label="Sign in to isolated QA" disabled={busy} onPress={async()=>{if(busy)return;setBusy(true);setError('');try{await login(email,password);setPassword('');setSignedIn(true)}catch(e:any){setError(e.message)}finally{setBusy(false)}}}/>
 <Text accessibilityRole="alert" style={{fontSize:16,color:Colors.textPrimary}}>{error}</Text></SafeAreaView>;
 return <SafeAreaView style={{flex:1,backgroundColor:Colors.bgPrimary,maxWidth:390,width:'100%',alignSelf:'center'}}>
 <StatusBar backgroundColor={Colors.bgPrimary} barStyle={'%THEME%'==='dark'?'light-content':'dark-content'}/>
 <Text style={{color:Colors.textPrimary,fontSize:16,padding:6}}>ISOLATED QA - authenticated {session.role}; local synthetic membership</Text>
 <View style={{flexDirection:'row',gap:8,padding:6}}>
 <Button label="Switch account" onPress={()=>{clearSession();setSignedIn(false);setError('')}}/>
 {session.role==='owner'&&<Button label="Finish and roll back" onPress={async()=>{try{await apiClient('/qa/evidence');await apiClient('/qa/finish',{method:'POST'});clearSession();setSignedIn(false);setError('Verification finished. Check host rollback/session cleanup.')}catch(e:any){setError(e.message)}}}/>}
 </View>
 <DealerTeamScreen/>
 </SafeAreaView>;
}
function App(){return <GestureHandlerRootView style={{flex:1}}><SafeAreaProvider><NavigationContainer><Stack.Navigator screenOptions={{headerShown:false}}><Stack.Screen name="TeamFixture" component={Screen}/></Stack.Navigator></NavigationContainer></SafeAreaProvider></GestureHandlerRootView>}
registerRootComponent(App);
`.replaceAll('%THEME%',theme));
writeFileSync(join(target,'fixture-manifest.json'),JSON.stringify({theme,hashes,scope:'Actual DealerTeamScreen/servicesApi and UI dependencies; header stubs and isolated real-login HTTP adapter'},null,2));
const ts=createRequire(join(app,'package.json'))('typescript');
const generated=ts.createSourceFile('index.tsx',readFileSync(join(target,'index.tsx'),'utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
if(generated.parseDiagnostics.length)throw Error('Generated native fixture contains invalid JSX');
if(!process.argv.includes('--prepare-only'))writeFileSync(join(tmpdir(),'cm-native-team-workspace.txt'),target);
console.log(JSON.stringify({workspace:target,theme,port,copiedFiles:Object.keys(hashes).length}));
if(!process.argv.includes('--prepare-only')){
const child=spawn(process.execPath,[join(app,'node_modules/expo/bin/cli'),'start','--go','--localhost','--port',String(port)],{cwd:target,env:{...process.env,EXPO_NO_DOTENV:'1',EXPO_OFFLINE:'1',CI:'1'},stdio:'inherit'});
child.on('exit',code=>{process.exitCode=code??1});

}
