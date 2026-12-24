// Isolated Expo Go fixture for the actual native completion panel.
// No account, backend, storage or payment access. Never imported by the application.
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, copyFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
const app = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const theme = process.argv.includes('--dark') ? 'dark' : 'light';
const phoneWidth = process.argv.includes('--phone') ? 390 : null;
const target = mkdtempSync(join(tmpdir(), 'carmazium-completion-emulator-'));
for (const dir of ['src/components', 'src/constants', 'src/lib']) mkdirSync(join(target, dir), { recursive: true });
for (const relative of ['src/components/CompletionEvidencePanel.tsx', 'src/constants/colors.ts']) {
  copyFileSync(join(app, relative), join(target, relative));
}
const sourceHash = createHash('sha256').update(readFileSync(join(app, 'src/components/CompletionEvidencePanel.tsx'))).digest('hex');
symlinkSync(join(app, 'node_modules'), join(target, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
writeFileSync(join(target, 'package.json'), JSON.stringify({ name: 'carmazium-completion-emulator-fixture', version: '1.0.0', private: true, main: 'index.tsx', dependencies: JSON.parse(readFileSync(join(app, 'package.json'))).dependencies }));
writeFileSync(join(target, 'app.json'), JSON.stringify({ expo: { name: 'CarMazium completion fixture', slug: 'carmazium-completion-fixture', version: '1.0.0', orientation: 'portrait', newArchEnabled: true } }));
writeFileSync(join(target, 'metro.config.js'), `const {getDefaultConfig}=require('expo/metro-config'); const c=getDefaultConfig(__dirname); c.watchFolders=[${JSON.stringify(app)}]; c.resolver.nodeModulesPaths=[${JSON.stringify(join(app, 'node_modules'))}]; module.exports=c;`);
writeFileSync(join(target, 'src/lib/apiClient.ts'), `
export const fixture = {
  entries: [] as any[], proof: null as any, rejectUpload: false, uploaded: 0, issued: 0,
  reset() { this.entries=[]; this.proof=null; this.rejectUpload=false; this.uploaded=0; this.issued=0; }
};
export async function apiClient<T>(endpoint: string, options: any = {}): Promise<T> {
  const method=options.method || 'GET';
  if (endpoint.endsWith('/completion-evidence') && method === 'GET') return {data:{entries:[...fixture.entries],proof:fixture.proof}} as T;
  if (endpoint.endsWith('/completion-evidence') && method === 'POST') {
    if (fixture.rejectUpload) throw new Error('Fixture: private storage unavailable. No file saved.');
    const parts=options.body?.getParts?.() || [];
    const file=parts.find((p:any)=>p.fieldName==='file');
    if (!file?.uri || !file?.name || !file?.type) throw new Error('Native multipart file is missing metadata.');
    fixture.uploaded++;
    const entry={id:'fixture-evidence-'+fixture.uploaded,kind:'PHOTO',label:file.name,url:null};
    fixture.entries.push(entry); return {data:entry} as T;
  }
  if (endpoint.endsWith('/completion-code') && method === 'POST') {
    if (!fixture.entries.length) throw new Error('Fixture evidence required.');
    fixture.issued++; return {data:{code:'12345678',expiresAt:new Date(Date.now()+15000).toISOString()}} as T;
  }
  throw new Error('Unexpected fixture request blocked: '+method+' '+endpoint);
}
`);
writeFileSync(join(target, 'index.tsx'), `
import React, {useState} from 'react';
import {registerRootComponent} from 'expo';
import {SafeAreaView, ScrollView, Text, View, Button, StatusBar} from 'react-native';
import {Colors, applyThemePalette} from './src/constants/colors';
applyThemePalette('${theme}');
const {CompletionEvidencePanel} = require('./src/components/CompletionEvidencePanel');
import type {CompletionInput} from './src/components/CompletionEvidencePanel';
import {fixture} from './src/lib/apiClient';
// Fail closed if a future component dependency attempts network access.
globalThis.fetch = async () => { throw new Error('Network disabled in completion fixture'); };
function App(){
 const [role,setRole]=useState<'provider'|'customer'>('provider');
 const [status,setStatus]=useState('IN_PROGRESS'),[generation,setGeneration]=useState(0);
 const [input,setInput]=useState<CompletionInput>({completionCode:'',completionSummary:'',completionEvidenceIds:[]});
 const next=(value:'provider'|'customer')=>{setRole(value);setGeneration(n=>n+1);};
 const reset=()=>{fixture.reset();setStatus('IN_PROGRESS');next('provider');};
 const complete=()=>{fixture.proof={summary:input.completionSummary,evidenceIds:input.completionEvidenceIds};setStatus('PROVIDER_COMPLETED');};
 return <SafeAreaView style={{flex:1,backgroundColor:Colors.bgPrimary,paddingTop:30}}>
  <StatusBar backgroundColor={Colors.bgPrimary} barStyle={'${theme}' === 'dark' ? 'light-content' : 'dark-content'}/><ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{padding:16,width:'100%',maxWidth:${phoneWidth ?? 900},alignSelf:'center'}}>
   <Text style={{color:Colors.textPrimary,fontWeight:'700',fontSize:20}}>ISOLATED NATIVE FIXTURE</Text>
   <Text style={{color:Colors.textPrimary}}>No real booking, upload, code validation or payment.</Text>
   <View style={{flexDirection:'row',flexWrap:'wrap',gap:8,marginVertical:10}}>
    <Button color="#B91C1C" title="Provider" onPress={()=>next('provider')}/><Button color="#B91C1C" title="Customer" onPress={()=>next('customer')}/>
    <Button color="#B91C1C" title="Complete fixture" onPress={complete}/><Button color="#B91C1C" title="Reset fixture" onPress={reset}/>
    <Button color="#B91C1C" title="Reject uploads" onPress={()=>{fixture.rejectUpload=true;setGeneration(n=>n+1);}}/>
   </View>
   <Text style={{color:Colors.textPrimary}}>Role: {role}; status: {status}</Text>
   <Text style={{color:Colors.textPrimary}}>Selected: {input.completionEvidenceIds.length}; code digits: {input.completionCode.length}; summary: {input.completionSummary.length}</Text>
   <CompletionEvidencePanel key={role+'-'+generation} jobId="emulator-fixture" status={status} role={role} onInput={setInput}/>
  </ScrollView>
 </SafeAreaView>;
}
registerRootComponent(App);
`);
writeFileSync(join(target, 'fixture-manifest.json'), JSON.stringify({ sourceHash, scope: 'native UI and Android file picker only; in-memory API fixture; network disabled' }, null, 2));
console.log(JSON.stringify({ workspace: target, sourceHash, theme, phoneWidth, port: 8089, scope: 'isolated native UI fixture' }));
const child = spawn(process.execPath, [join(app, 'node_modules/expo/bin/cli'), 'start', '--go', '--localhost', '--port', '8089'], {
 cwd:target, env:{...process.env,EXPO_NO_DOTENV:'1',EXPO_OFFLINE:'1',CI:'1'}, stdio:'inherit'
});
child.on('exit',code=>process.exit(code ?? 1));
