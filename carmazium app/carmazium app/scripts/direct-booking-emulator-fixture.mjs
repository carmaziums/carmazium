// Isolated actual-component fixture. No accounts, backend, storage or Stripe access.
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, copyFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
const app=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const theme=process.argv.includes('--dark')?'dark':'light';
const target=mkdtempSync(join(tmpdir(),'carmazium-direct-booking-emulator-'));
const sourceFiles=['src/components/DirectBookingPanel.tsx','src/components/Button.tsx','src/constants/colors.ts','src/constants/typography.ts','src/lib/servicesApi.ts'];
for(const dir of ['src/components','src/constants','src/lib'])mkdirSync(join(target,dir),{recursive:true});
const hashes={};
for(const file of sourceFiles){copyFileSync(join(app,file),join(target,file));hashes[file]=createHash('sha256').update(readFileSync(join(app,file))).digest('hex');}
symlinkSync(join(app,'node_modules'),join(target,'node_modules'),process.platform==='win32'?'junction':'dir');
writeFileSync(join(target,'package.json'),JSON.stringify({name:'carmazium-direct-booking-fixture',version:'1.0.0',private:true,main:'index.tsx',dependencies:JSON.parse(readFileSync(join(app,'package.json'))).dependencies}));
writeFileSync(join(target,'app.json'),JSON.stringify({expo:{name:'CarMazium direct booking fixture',slug:'carmazium-direct-booking-fixture',version:'1.0.0',orientation:'portrait',newArchEnabled:true}}));
writeFileSync(join(target,'metro.config.js'),'const {getDefaultConfig}=require("expo/metro-config"); const c=getDefaultConfig(__dirname); c.watchFolders=['+JSON.stringify(app)+']; c.resolver.nodeModulesPaths=['+JSON.stringify(join(app,'node_modules'))+']; module.exports=c;');
writeFileSync(join(target,'src/lib/apiClient.ts'),`
export const fixture={viewer:'provider',status:'AWAITING_PROVIDER',fail:false,mutations:0};
export async function apiClient<T>(endpoint:string,options:any={}):Promise<T>{
 if(!endpoint.startsWith('/services/marketplace/bookings/emulator-fixture'))throw Error('Unexpected fixture request');
 if(fixture.fail)throw Error('Synthetic offline error. Refresh to retry; no payment was taken.');
 if(options.method==='POST'){
  fixture.mutations++;
  if(endpoint.endsWith('/checkout'))throw Error('Synthetic checkout unavailable. No payment was taken.');
  const {action}=JSON.parse(options.body);
  fixture.status=action==='CONFIRM'?'AWAITING_PAYMENT':'CANCELLED';
 }
 return {data:{jobId:'emulator-fixture',status:fixture.status,viewer:fixture.viewer,
  grossPence:10000,providerPence:9100,platformFeePence:900,
  canConfirm:fixture.viewer==='provider'&&fixture.status==='AWAITING_PROVIDER',
  canCancel:['AWAITING_PROVIDER','AWAITING_PAYMENT'].includes(fixture.status),
  paymentAvailable:fixture.viewer==='customer'&&fixture.status==='AWAITING_PAYMENT',
  testMode:true,message:'Synthetic fixed-price booking. No real work or payment is authorised.',
  deadline:new Date(Date.now()+3600000).toISOString()}} as T;
}
`);
writeFileSync(join(target,'index.tsx'),`
import React,{useState} from 'react';
import {registerRootComponent} from 'expo';
import {SafeAreaView,ScrollView,Text,View,Button,StatusBar} from 'react-native';
import {Colors,applyThemePalette} from './src/constants/colors';
applyThemePalette('%THEME%');
const {DirectBookingPanel}=require('./src/components/DirectBookingPanel');
import {fixture} from './src/lib/apiClient';
globalThis.fetch=async()=>{throw Error('Network disabled in native fixture');};
function App(){
 const [generation,setGeneration]=useState(0);
 const next=(viewer:string)=>{fixture.viewer=viewer;fixture.status=viewer==='provider'?'AWAITING_PROVIDER':'AWAITING_PAYMENT';fixture.fail=false;setGeneration(n=>n+1);};
 return <SafeAreaView style={{flex:1,backgroundColor:Colors.bgPrimary,paddingTop:30}}>
 <StatusBar backgroundColor={Colors.bgPrimary} barStyle={'%THEME%'==='dark'?'light-content':'dark-content'}/>
 <ScrollView contentContainerStyle={{padding:16,width:'100%',maxWidth:390,alignSelf:'center'}}>
 <Text style={{color:Colors.textPrimary,fontSize:18,fontWeight:'700'}}>ISOLATED NATIVE FIXTURE</Text>
 <Text style={{color:Colors.textPrimary,fontSize:16}}>Synthetic data; no account or payment.</Text>
 <View style={{flexDirection:'row',gap:8,marginVertical:12}}>
 <Button color="#B91C1C" title="Provider" onPress={()=>next('provider')}/>
 <Button color="#B91C1C" title="Customer" onPress={()=>next('customer')}/>
 <Button color="#B91C1C" title="Offline" onPress={()=>{fixture.fail=true;setGeneration(n=>n+1);}}/>
 </View>
 <DirectBookingPanel key={generation} jobId="emulator-fixture" onChange={()=>setGeneration(n=>n+1)}/>
 </ScrollView></SafeAreaView>;
}
registerRootComponent(App);
`.replaceAll('%THEME%',theme));
writeFileSync(join(target,'fixture-manifest.json'),JSON.stringify({theme,hashes,scope:'actual native components; synthetic in-memory API; network disabled'},null,2));
console.log(JSON.stringify({workspace:target,theme,port:8090,hashes}));
const child=spawn(process.execPath,[join(app,'node_modules/expo/bin/cli'),'start','--go','--localhost','--port','8090'],{cwd:target,env:{...process.env,EXPO_NO_DOTENV:'1',EXPO_OFFLINE:'1',CI:'1'},stdio:'inherit'});
child.on('exit',code=>process.exit(code??1));
