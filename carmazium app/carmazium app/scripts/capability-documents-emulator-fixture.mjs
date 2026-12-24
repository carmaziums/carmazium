// Actual native documents, native multipart API and Android document picker in Expo Go.
// Only login/HTTP and the surrounding screen are isolated; production identity is untouched.
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,copyFileSync,symlinkSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join,resolve,extname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
const app=resolve(dirname(fileURLToPath(import.meta.url)),'..'),theme=process.argv.includes('--dark')?'dark':'light',port=8093;
const target=mkdtempSync(join(tmpdir(),'carmazium-capability-native-')),hashes={};
function copy(name){
 if(hashes[name]||name==='lib/apiClient.ts')return;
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
copy('components/tradexchange/ProviderDocumentsSection.tsx');
mkdirSync(join(target,'src/lib'),{recursive:true});
writeFileSync(join(target,'src/lib/apiClient.ts'),`
import * as FileSystem from 'expo-file-system/legacy';
export const session={token:'',role:'',capabilities:[] as any[],ownedPickerCopiesRemoved:0};
const origin='http://127.0.0.1:3108';
export async function apiClient<T>(path:string,options:any={}):Promise<T>{
 if(!path.startsWith('/services/operations/capabilities/')&&!path.startsWith('/qa/'))throw Error('Only document operations are available in isolated QA');
 const multipart=options.body instanceof FormData;
 const r=await fetch(origin+path,{...options,headers:{...(multipart?{}:{'Content-Type':'application/json'}),...(session.token?{Authorization:'Bearer '+session.token}:{}),'x-cm-qa-client':'native-documents'}});
 const value=await r.json().catch(()=>({}));if(!r.ok)throw Error(typeof value.message==='string'?value.message:'Request denied ('+r.status+')');
 // Remove only the copied synthetic picker files after their real HTTP upload succeeds.
 if(multipart)for(const part of options.body.getParts()){
  if(part.fieldName==='file'&&/^CM-Capability-QA-[a-z0-9-]+\\.(pdf|png)$/.test(part.name||'')&&part.uri?.startsWith('file://')&&part.uri.includes('/cache/')){
   await FileSystem.deleteAsync(part.uri,{idempotent:true});session.ownedPickerCopiesRemoved++;
  }
 }
 return value as T;
}
export async function login(email:string,password:string){
 const result=await apiClient<any>('/qa/login',{method:'POST',body:JSON.stringify({email,password})});session.token=result.access_token;
 const context=await apiClient<any>('/qa/bootstrap');session.role=context.role;session.capabilities=context.capabilities;
}
export function clearSession(){session.token='';session.role='';session.capabilities=[];}
`);
symlinkSync(join(app,'node_modules'),join(target,'node_modules'),process.platform==='win32'?'junction':'dir');
writeFileSync(join(target,'package.json'),JSON.stringify({name:'carmazium-capability-native-qa',version:'1.0.0',private:true,main:'index.tsx',dependencies:JSON.parse(readFileSync(join(app,'package.json'))).dependencies}));
writeFileSync(join(target,'app.json'),JSON.stringify({expo:{name:'CarMazium isolated documents QA',slug:'carmazium-capability-native-qa',version:'1.0.0',orientation:'portrait',newArchEnabled:true}}));
writeFileSync(join(target,'tsconfig.json'),JSON.stringify({extends:'expo/tsconfig.base',compilerOptions:{baseUrl:'.',paths:{'@/*':['src/*']}}}));
writeFileSync(join(target,'metro.config.js'),'const {getDefaultConfig}=require("expo/metro-config");const c=getDefaultConfig(__dirname);c.watchFolders=['+JSON.stringify(app)+'];c.resolver.nodeModulesPaths=['+JSON.stringify(join(app,'node_modules'))+'];module.exports=c;');
writeFileSync(join(target,'index.tsx'),`
import React,{useState} from 'react';
import {registerRootComponent} from 'expo';
import {Text,TextInput,View,ScrollView,StatusBar} from 'react-native';
import {SafeAreaProvider,SafeAreaView} from 'react-native-safe-area-context';
import {Colors,applyThemePalette} from './src/constants/colors';
applyThemePalette('%THEME%');
const {ProviderDocumentsSection}=require('./src/components/tradexchange/ProviderDocumentsSection');
const {Button}=require('./src/components/Button');
import{session,login,clearSession}from'./src/lib/apiClient';
function App(){
 const[signedIn,setSignedIn]=useState(false),[email,setEmail]=useState(''),[password,setPassword]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const field={color:Colors.textPrimary,backgroundColor:Colors.bgSurface,fontSize:18,minHeight:48,padding:12,borderWidth:1,borderColor:Colors.borderHi,borderRadius:8};
 return <SafeAreaProvider><SafeAreaView style={{flex:1,backgroundColor:Colors.bgPrimary}}>
 <StatusBar backgroundColor={Colors.bgPrimary} barStyle={'%THEME%'==='dark'?'light-content':'dark-content'}/>
 <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{padding:16,gap:12,maxWidth:390,width:'100%',alignSelf:'center'}}>
 <Text style={{fontSize:22,color:Colors.textPrimary}}>Isolated native documents QA</Text>
 <Text style={{fontSize:14,color:Colors.textPrimary}}>Real sign-in, Android picker and private upload. Synthetic local business/KYC/applications. No production activation.</Text>
 {!signedIn?<View style={{gap:12}}>
 <TextInput accessibilityLabel="QA email" value={email} onChangeText={setEmail} autoCapitalize="none" autoComplete="off" style={field}/>
 <TextInput accessibilityLabel="QA password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="off" importantForAutofill="no" style={field}/>
 <Button label="Sign in to isolated QA" disabled={busy} onPress={async()=>{if(busy)return;setBusy(true);setError('');try{await login(email,password);setPassword('');setSignedIn(true)}catch(e:any){setPassword('');setError(e.message)}finally{setBusy(false)}}}/>
 </View>:<>
 <Text style={{fontSize:14,color:Colors.textPrimary}}>Authenticated actor: {session.role}</Text>
 <Button label="Switch account" variant="outline" onPress={()=>{clearSession();setSignedIn(false);setError('')}}/>
 <ProviderDocumentsSection capabilities={session.capabilities}/>
 <Button label="Check picker cleanup" variant="outline" onPress={()=>setError('Owned picker copies removed: '+session.ownedPickerCopiesRemoved)}/>
 </>}
 <Text accessibilityRole="alert" style={{fontSize:16,color:Colors.textPrimary}}>{error}</Text>
 </ScrollView></SafeAreaView></SafeAreaProvider>;
}
registerRootComponent(App);
`.replaceAll('%THEME%',theme));
writeFileSync(join(target,'fixture-manifest.json'),JSON.stringify({theme,hashes,scope:'Actual native ProviderDocumentsSection, serviceOperationsApi and Android picker; isolated real-login HTTP adapter'},null,2));
const ts=createRequire(join(app,'package.json'))('typescript');
for(const file of ['index.tsx','src/lib/apiClient.ts']){
 const generated=ts.createSourceFile(file,readFileSync(join(target,file),'utf8'),ts.ScriptTarget.Latest,true,file.endsWith('tsx')?ts.ScriptKind.TSX:ts.ScriptKind.TS);
 if(generated.parseDiagnostics.length)throw Error('Generated native fixture contains invalid syntax');
}
if(!process.argv.includes('--prepare-only'))writeFileSync(join(tmpdir(),'cm-native-capability-workspace.txt'),target);
console.log(JSON.stringify({workspace:target,theme,port,copiedFiles:Object.keys(hashes).length}));
if(!process.argv.includes('--prepare-only')){
 const child=spawn(process.execPath,[join(app,'node_modules/expo/bin/cli'),'start','--go','--localhost','--port',String(port)],{cwd:target,env:{...process.env,EXPO_NO_DOTENV:'1',EXPO_OFFLINE:'1',CI:'1'},stdio:'inherit'});
 child.on('exit',code=>{process.exitCode=code??1});
}
