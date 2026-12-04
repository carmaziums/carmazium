// Actual account chooser with synthetic local identity; no network, bookings or payments.
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, copyFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
const app=resolve(dirname(fileURLToPath(import.meta.url)),'..'),port=8095;
const theme=process.argv.includes('--dark')?'dark':'light';
const target=mkdtempSync(join(tmpdir(),'carmazium-workspace-native-')),hashes={};
for(const name of ['components/NativeWorkspaceSelector.tsx','lib/nativeWorkspace.ts','lib/useNativeWorkspace.ts','constants/colors.ts','constants/typography.ts']){
 const source=readFileSync(join(app,'src',name),'utf8');
 mkdirSync(dirname(join(target,'src',name)),{recursive:true});
 copyFileSync(join(app,'src',name),join(target,'src',name));
 hashes[name]=createHash('sha256').update(source.replace(/\r\n/g,'\n')).digest('hex');
}
mkdirSync(join(target,'src/store'),{recursive:true});
writeFileSync(join(target,'src/store/authStore.ts'),`
import {create} from 'zustand';
import {hydrateWorkspaceProfile,selectWorkspace,clearWorkspace} from '../lib/nativeWorkspace';
const profile={id:'synthetic-staff',role:'BUYER',dealerStaffMemberships:[
 {dealerProfile:{id:'north',companyName:'Northside Vehicle Services'}},
 {dealerProfile:{id:'south',companyName:'South Coast Collection and Recovery'}}
]};
hydrateWorkspaceProfile(profile);
export const useAuthStore=create<any>(()=>({user:{id:profile.id},chooseWorkspace:(id:string)=>selectWorkspace(profile.id,id)}));
export function logout(){clearWorkspace();useAuthStore.setState({user:null});}
export function login(){hydrateWorkspaceProfile(profile);useAuthStore.setState({user:{id:profile.id}});}
`);
symlinkSync(join(app,'node_modules'),join(target,'node_modules'),process.platform==='win32'?'junction':'dir');
writeFileSync(join(target,'package.json'),JSON.stringify({name:'carmazium-workspace-native-qa',version:'1.0.0',private:true,main:'index.tsx',dependencies:JSON.parse(readFileSync(join(app,'package.json'))).dependencies}));
writeFileSync(join(target,'app.json'),JSON.stringify({expo:{name:'CarMazium account chooser QA',slug:'carmazium-workspace-native-qa',version:'1.0.0',orientation:'portrait',newArchEnabled:true}}));
writeFileSync(join(target,'metro.config.js'),'const {getDefaultConfig}=require("expo/metro-config");const c=getDefaultConfig(__dirname);c.watchFolders=['+JSON.stringify(app)+'];c.resolver.nodeModulesPaths=['+JSON.stringify(join(app,'node_modules'))+'];module.exports=c;');
writeFileSync(join(target,'index.tsx'),`
import React from 'react';
import {registerRootComponent} from 'expo';
import {ScrollView,View,Text,TouchableOpacity,StatusBar} from 'react-native';
import {SafeAreaProvider,SafeAreaView} from 'react-native-safe-area-context';
import {useFonts,Inter_400Regular,Inter_500Medium,Inter_600SemiBold,Inter_700Bold} from '@expo-google-fonts/inter';
import {Colors,applyThemePalette} from './src/constants/colors';
import {useNativeWorkspace} from './src/lib/useNativeWorkspace';
import {workspaceHeaders} from './src/lib/nativeWorkspace';
import {logout,login} from './src/store/authStore';
applyThemePalette('%THEME%');
const {NativeWorkspaceSelector}=require('./src/components/NativeWorkspaceSelector');
function App(){
 const [fonts]=useFonts({Inter_400Regular,Inter_500Medium,Inter_600SemiBold,Inter_700Bold});
 const workspace=useNativeWorkspace();if(!fonts)return null;
 return <SafeAreaProvider><SafeAreaView style={{flex:1,backgroundColor:Colors.bgPrimary}}>
 <StatusBar barStyle={'%THEME%'==='dark'?'light-content':'dark-content'}/>
 <ScrollView contentContainerStyle={{padding:16,gap:16}}>
 <Text style={{fontSize:22,color:Colors.textPrimary}}>Account selection</Text>
 <Text style={{fontSize:16,color:Colors.textSecondary}}>Isolated visual check. Synthetic accounts; no requests or payments.</Text>
 <View style={{maxWidth:360,width:'100%',alignSelf:'center',backgroundColor:Colors.bgCard,borderWidth:1,borderColor:Colors.border,borderRadius:12}}>
 <NativeWorkspaceSelector/>
 </View>
 <Text style={{fontSize:16,color:Colors.textSecondary}}>Request scope: {workspaceHeaders('header.eyJzdWIiOiJzeW50aGV0aWMtc3RhZmYifQ.signature')['X-Carmazium-Workspace']||'none'}</Text>
 <Text accessibilityLabel="Current selection" style={{fontSize:18,color:Colors.textPrimary}}>Current: {workspace.selected||'Signed out'}</Text>
 <TouchableOpacity accessibilityRole="button" style={{minHeight:52,padding:12}} onPress={workspace.userId?logout:login}>
 <Text style={{fontSize:18,color:Colors.accent}}>{workspace.userId?'Sign out of fixture':'Restore fixture account'}</Text>
 </TouchableOpacity>
 </ScrollView></SafeAreaView></SafeAreaProvider>;
}
registerRootComponent(App);
`.replaceAll('%THEME%',theme));
writeFileSync(join(target,'fixture-manifest.json'),JSON.stringify({theme,hashes,scope:'Actual chooser/workspace state; synthetic local auth adapter, no API'},null,2));
console.log(JSON.stringify({workspace:target,theme,port}));
if(!process.argv.includes('--prepare-only')){
 writeFileSync(join(tmpdir(),'cm-native-workspace-qa.txt'),target);
 const child=spawn(process.execPath,[join(app,'node_modules/expo/bin/cli'),'start','--go','--localhost','--port',String(port)],{cwd:target,env:{...process.env,EXPO_NO_DOTENV:'1',EXPO_OFFLINE:'1',CI:'1'},stdio:'inherit'});
 child.on('exit',code=>{process.exitCode=code??1});
}
