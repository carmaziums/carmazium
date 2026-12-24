// Manual acceptance probe: no real Supabase client, network, storage or device.
// Usage: node scripts/qa/probe-native-synthetic-auth-startup.cjs <exact candidate SHA>
// Nonzero exit means the synthetic QA startup gate is not satisfied.
'use strict';
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const vm = require('node:vm');
const path = require('node:path');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const sha = process.argv[2];
assert.match(sha || '', /^[0-9a-f]{40}$/);
const native = 'carmazium app/carmazium app';
const ts = require(path.join(root, native, 'node_modules/typescript'));
const source = execFileSync('git', ['show', sha + ':' + native + '/src/lib/supabase.ts'], {cwd:root, encoding:'utf8'});
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const local = 'http://127.0.0.1:54321';
const fakeKey = 'synthetic.public.test-key'; // never a real key
const marker = Object.freeze({sourceSha:sha,apiOrigin:'http://127.0.0.1:3110',authOrigin:local,authAnonKey:fakeKey});
function evaluate(env, qa) {
  const calls = [];
  const module = { exports: {} };
  const ctx = vm.createContext({
    module, exports:module.exports, process:{env:{...env}},
    console:{warn(){}}, require(name) {
      if(name === '@supabase/supabase-js') return {createClient(url,key) {calls.push({url,key}); return {auth:{}};}};
      if(name === 'expo-secure-store' || name === '@react-native-async-storage/async-storage') return {};
      throw new Error('Unexpected import: '+name);
    }
  });
  if(qa) Object.defineProperty(ctx,'__CARMAZIUM_NORMAL_QA_BUILD__',{value:qa,writable:false,configurable:false});
  let rejected = false;
  try { vm.runInContext(js, ctx, {timeout:2000}); } catch(error) { rejected=true; }
  return {calls, rejected};
}
const env = (url,key=fakeKey) => ({EXPO_PUBLIC_SUPABASE_URL:url,EXPO_PUBLIC_SUPABASE_ANON_KEY:key,EXPO_PUBLIC_QA_COMMIT_SHA:sha,EXPO_PUBLIC_API_URL:'http://127.0.0.1:3110',EXPO_PUBLIC_NORMAL_APP_QA_DISABLE_PUSH:'1'});
const cases = [
  ['QA missing URL', {}, marker, null],
  ['QA missing key', env(local,''), marker, null],
  ['QA wrong hosted issuer', env('https://example.supabase.co'), marker, null],
  ['QA wrong loopback port', env('http://127.0.0.1:54320'), marker, null],
  ['QA URL lookalike', env('http://127.0.0.1:54321@other.invalid'), marker, null],
  ['QA mismatched marker origin', env(local), {...marker,authOrigin:'https://other.invalid'}, null],
  ['QA mismatched key', env(local,'other.public.test-key'), marker, null],
  ['QA missing marker', env(local), null, null],
  ['QA legacy marker', env(local), Object.freeze({sourceSha:sha,apiOrigin:marker.apiOrigin}), null],
  ['QA mutable marker', env(local), {...marker}, null],
  ['QA wrong SHA', {...env(local),EXPO_PUBLIC_QA_COMMIT_SHA:'b'.repeat(40)}, marker, null],
  ['QA wrong API', {...env(local),EXPO_PUBLIC_API_URL:'https://other.invalid'}, marker, null],
  ['QA approved origin', env(local), marker, local],
  ['ordinary app retains configured issuer', {EXPO_PUBLIC_SUPABASE_URL:'https://example.supabase.co',EXPO_PUBLIC_SUPABASE_ANON_KEY:fakeKey}, null, 'https://example.supabase.co'],
];
let failures = 0;
console.log('source='+sha+' blobSHA256='+crypto.createHash('sha256').update(source).digest('hex'));
for(const [name, input, qa, expected] of cases) {
  const {calls,rejected}=evaluate(input,qa);
  const pass = expected===null ? rejected && calls.length===0 : !rejected && calls.length===1 && calls[0].url===expected;
  if(!pass) failures++;
  console.log((pass?'PASS':'FAIL')+' '+name+' createClientCalls='+calls.length+' rejected='+rejected);
}
console.log((cases.length-failures)+'/'+cases.length+' startup requirements met; '+failures+' failures; no real client or network');
process.exitCode = failures ? 1 : 0;
