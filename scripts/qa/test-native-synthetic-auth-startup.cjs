'use strict';
// Execute the actual native startup module with isolated dependencies: no network,
// genuine credentials, storage, device or provider data.
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const native = path.resolve(__dirname, '../../carmazium app/carmazium app');
const ts = require(path.join(native, 'node_modules/typescript'));
const source = fs.readFileSync(path.join(native, 'src/lib/supabase.ts'), 'utf8');
const js = ts.transpileModule(source, {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const sha='a'.repeat(40), local='http://127.0.0.1:54321', api='http://127.0.0.1:3110', key='synthetic.public.test-key';
const marker=Object.freeze({sourceSha:sha,apiOrigin:api,authOrigin:local,authAnonKey:key});
const env={EXPO_PUBLIC_SUPABASE_URL:local,EXPO_PUBLIC_SUPABASE_ANON_KEY:key,EXPO_PUBLIC_QA_COMMIT_SHA:sha,EXPO_PUBLIC_API_URL:api,EXPO_PUBLIC_NORMAL_APP_QA_DISABLE_PUSH:'1'};
function evaluate(e,m) {
  const calls=[], module={exports:{}};
  const ctx=vm.createContext({module,exports:module.exports,process:{env:e},console:{warn(){}},require(name){
    if(name==='@supabase/supabase-js')return {createClient(url,anon){calls.push({url,anon});return {auth:{}};}};
    if(name==='expo-secure-store'||name==='@react-native-async-storage/async-storage')return {};
    throw Error('unexpected dependency');
  }});
  if(m!==undefined)Object.defineProperty(ctx,'__CARMAZIUM_NORMAL_QA_BUILD__',{value:m,writable:false,configurable:false});
  let error; try{vm.runInContext(js,ctx,{timeout:2000});}catch(e){error=e;}
  return {calls,error};
}
for(const [name,e,m] of [
  ['missing URL',{...env,EXPO_PUBLIC_SUPABASE_URL:undefined},marker],
  ['missing key',{...env,EXPO_PUBLIC_SUPABASE_ANON_KEY:''},marker],
  ['hosted issuer',{...env,EXPO_PUBLIC_SUPABASE_URL:'https://example.supabase.co'},marker],
  ['incorrect port',{...env,EXPO_PUBLIC_SUPABASE_URL:'http://127.0.0.1:54320'},marker],
  ['lookalike URL',{...env,EXPO_PUBLIC_SUPABASE_URL:local+'@other.invalid'},marker],
  ['marker mismatched issuer',env,Object.freeze({...marker,authOrigin:'https://other.invalid'})],
  ['wrong key',{...env,EXPO_PUBLIC_SUPABASE_ANON_KEY:'other.public.test-key'},marker],
  ['wrong candidate',{...env,EXPO_PUBLIC_QA_COMMIT_SHA:'b'.repeat(40)},marker],
  ['wrong API',{...env,EXPO_PUBLIC_API_URL:'https://other.invalid'},marker],
  ['mutable marker',env,{...marker}],
  ['legacy marker',env,Object.freeze({sourceSha:sha,apiOrigin:api})],
  ['missing marker',env,undefined],
  ['hosted marker and URL',{...env,EXPO_PUBLIC_SUPABASE_URL:'https://example.supabase.co'},Object.freeze({...marker,authOrigin:'https://example.supabase.co'})],
  ['marker without flag, wrong key',{...env,EXPO_PUBLIC_NORMAL_APP_QA_DISABLE_PUSH:undefined,EXPO_PUBLIC_SUPABASE_ANON_KEY:'other'},marker],
]) test('QA rejects '+name+' before client creation',()=>{const r=evaluate(e,m);assert.match(r.error?.message||'',/Isolated QA Auth/);assert.equal(r.calls.length,0);});
test('exact isolated public configuration creates one client',()=>{const r=evaluate(env,marker);assert.equal(r.error,undefined);assert.deepEqual(r.calls,[{url:local,anon:key}]);});
test('ordinary configured app retains its existing issuer',()=>{const r=evaluate({EXPO_PUBLIC_SUPABASE_URL:'https://example.supabase.co',EXPO_PUBLIC_SUPABASE_ANON_KEY:key},undefined);assert.equal(r.error,undefined);assert.deepEqual(r.calls,[{url:'https://example.supabase.co',anon:key}]);});
