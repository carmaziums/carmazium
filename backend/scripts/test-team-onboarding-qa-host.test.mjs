import assert from 'node:assert/strict';
import {test} from 'node:test';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const host=fileURLToPath(new URL('./team-onboarding-qa-host.cjs',import.meta.url));
const local='postgresql://fixture:fixture@127.0.0.1:5432/carmazium_damage_qa';
const accounts='owner@invalid.example,staff@invalid.example';
const project={SUPABASE_URL:'https://bwtnzmevjlowwronylxm.supabase.co',SUPABASE_ANON_KEY:'fixture'};
for(const [name,env,message] of [
 ['missing opt-in',{},'Explicit team UI QA opt-in'],
 ['remote database',{TRADE_TEAM_UI_QA:'1',DATABASE_URL:'postgresql://fixture:fixture@example.invalid:5432/carmazium_damage_qa'},'Disposable local QA database'],
 ['preserved stage',{TRADE_TEAM_UI_QA:'1',DATABASE_URL:'postgresql://fixture:fixture@127.0.0.1:5432/carmazium_release_stage'},'Disposable local QA database'],
 ['missing accounts',{TRADE_TEAM_UI_QA:'1',DATABASE_URL:local},'Two distinct authorised accounts'],
 ['duplicate accounts',{TRADE_TEAM_UI_QA:'1',DATABASE_URL:local,TRADE_TEAM_UI_EMAILS:'same@invalid.example,same@invalid.example'},'Two distinct authorised accounts'],
 ['wrong project',{TRADE_TEAM_UI_QA:'1',DATABASE_URL:local,TRADE_TEAM_UI_EMAILS:accounts,SUPABASE_URL:'https://example.supabase.co',SUPABASE_ANON_KEY:'fixture'},'Existing authorised public configuration'],
 ['missing prepared UI',{TRADE_TEAM_UI_QA:'1',DATABASE_URL:local,TRADE_TEAM_UI_EMAILS:accounts,...project},'Prepared isolated UI assets'],
])for(const native of [false,true]){
 if(native&&name==='missing prepared UI')continue;
 test('team '+(native?'native':'browser')+' host rejects '+name+' before opening a database',()=>{
 const result=spawnSync(process.execPath,[host],{encoding:'utf8',timeout:5000,env:{...process.env,TRADE_TEAM_UI_QA:'',DATABASE_URL:'',TRADE_TEAM_UI_EMAILS:'',SUPABASE_URL:'',SUPABASE_ANON_KEY:'',TRADE_TEAM_UI_ASSETS:'',TRADE_TEAM_UI_NATIVE:native?'1':'',...env}});
 assert.equal(result.status,1);assert.ok(result.stderr.includes(message),result.stderr);
 assert.equal(result.stdout,'');assert.ok(!result.stderr.includes('fixture:fixture'));
});

}
