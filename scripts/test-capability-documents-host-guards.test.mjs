import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const host=fileURLToPath(new URL('../backend/scripts/capability-documents-qa-host.cjs',import.meta.url));
const base={...process.env,CAPABILITY_UI_QA:'',DATABASE_URL:'',CAPABILITY_UI_OWNER_EMAIL:'',CAPABILITY_UI_ADMIN_EMAIL:'',CAPABILITY_UI_OUTSIDER_EMAIL:'',CAPABILITY_UI_ROLES_VERIFIED:''};
function rejected(env,message){
 const result=spawnSync(process.execPath,[host],{env:{...base,...env},encoding:'utf8',timeout:5000});
 assert.equal(result.status,1,result.stdout+result.stderr);
 assert.match(result.stderr,message);
 assert.doesNotMatch(result.stdout+result.stderr,/sensitive-fixture-value|ready.*true/);
}
test('document browser host requires explicit opt-in before accessing configuration',()=>{
 rejected({DATABASE_URL:'postgres://sensitive-fixture-value@remote.invalid/live'},/Explicit capability UI QA opt-in required/);
});
for(const database of ['postgres://qa:sensitive-fixture-value@remote.invalid:5432/carmazium_damage_qa','postgres://qa:sensitive-fixture-value@127.0.0.1:5432/carmazium_release_stage','postgres://qa:sensitive-fixture-value@127.0.0.1:5433/carmazium_damage_qa']){
 test('document browser host rejects non-disposable target '+new URL(database).host+new URL(database).pathname,()=>{
  rejected({CAPABILITY_UI_QA:'1',DATABASE_URL:database},/Disposable local QA database required/);
 });
}
test('document browser host rejects unverified or missing test actors before connecting',()=>{
 rejected({CAPABILITY_UI_QA:'1',DATABASE_URL:'postgres://qa:sensitive-fixture-value@127.0.0.1:5432/carmazium_damage_qa'},/Three distinct authorised role-verified accounts required/);
});
test('document browser host rejects one account assigned to multiple test actors',()=>{
 rejected({CAPABILITY_UI_QA:'1',DATABASE_URL:'postgres://qa:sensitive-fixture-value@127.0.0.1:5432/carmazium_damage_qa',CAPABILITY_UI_ROLES_VERIFIED:'1',CAPABILITY_UI_OWNER_EMAIL:'qa@example.invalid',CAPABILITY_UI_ADMIN_EMAIL:'qa@example.invalid',CAPABILITY_UI_OUTSIDER_EMAIL:'stranger@example.invalid'},/Three distinct authorised role-verified accounts required/);
});
