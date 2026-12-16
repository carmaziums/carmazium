import assert from 'node:assert/strict';
import {test} from 'node:test';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const host=fileURLToPath(new URL('./native-marketplace-qa-host.cjs',import.meta.url));
const local='postgresql://fixture:fixture@127.0.0.1:5432/carmazium_native_marketplace_qa';
for(const [name,env,message] of [
 ['missing opt-in',{},'Explicit local native QA opt-in'],
 ['remote database',{TRADE_NATIVE_HTTP_QA:'1',DATABASE_URL:'postgresql://fixture:fixture@example.invalid:5432/carmazium_native_marketplace_qa'},'Separate local native QA database'],
 ['historical local database',{TRADE_NATIVE_HTTP_QA:'1',DATABASE_URL:'postgresql://fixture:fixture@127.0.0.1:5432/carmazium_release_stage'},'Separate local native QA database'],
 ['wrong Supabase project',{TRADE_NATIVE_HTTP_QA:'1',DATABASE_URL:local,SUPABASE_URL:'https://example.supabase.co',SUPABASE_ANON_KEY:'fixture'},'Existing authorised public Supabase'],
 ['missing account allowlist',{TRADE_NATIVE_HTTP_QA:'1',DATABASE_URL:local,SUPABASE_URL:'https://bwtnzmevjlowwronylxm.supabase.co',SUPABASE_ANON_KEY:'fixture'},'Explicit existing-account allowlist'],
])test('isolated native HTTP host rejects '+name+' before opening a database',()=>{
 const result=spawnSync(process.execPath,[host],{encoding:'utf8',timeout:5000,env:{...process.env,TRADE_NATIVE_HTTP_QA:'',DATABASE_URL:'',SUPABASE_URL:'',SUPABASE_ANON_KEY:'',TRADE_NATIVE_QA_EMAILS:'',...env}});
 assert.equal(result.status,1);assert.ok(result.stderr.includes(message),result.stderr);assert.equal(result.stdout,'');assert.ok(!result.stderr.includes('fixture:fixture'));
});
