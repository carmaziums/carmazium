import assert from 'node:assert/strict';
import {test,after} from 'node:test';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const host=fileURLToPath(new URL('../backend/scripts/capability-activation-qa-host.cjs',import.meta.url));
const assets=mkdtempSync(join(tmpdir(),'activation-guard-'));writeFileSync(join(assets,'bundle.js'),'// guard-only fixture');after(()=>rmSync(assets,{recursive:true,force:true}));
const local='postgres://qa:sensitive-fixture-value@127.0.0.1:5432/carmazium_damage_qa';
const actors={CAPABILITY_UI_ROLES_VERIFIED:'1',CAPABILITY_UI_OWNER_EMAIL:'owner@example.invalid',CAPABILITY_UI_ADMIN_EMAIL:'admin@example.invalid',CAPABILITY_UI_OUTSIDER_EMAIL:'outsider@example.invalid'};
const config={CAPABILITY_ACTIVATION_QA:'1',DATABASE_URL:local,...actors,CAPABILITY_UI_ASSETS:assets,SUPABASE_URL:'https://bwtnzmevjlowwronylxm.supabase.co',SUPABASE_ANON_KEY:'sensitive-fixture-value',SUPABASE_SERVICE_KEY:'sensitive-fixture-value'};
function rejected(env,message){
 const result=spawnSync(process.execPath,[host],{env:{...process.env,CAPABILITY_ACTIVATION_QA:'',DATABASE_URL:'',CAPABILITY_UI_ROLES_VERIFIED:'',CAPABILITY_UI_OWNER_EMAIL:'',CAPABILITY_UI_ADMIN_EMAIL:'',CAPABILITY_UI_OUTSIDER_EMAIL:'',CAPABILITY_UI_ASSETS:'',SUPABASE_URL:'',SUPABASE_ANON_KEY:'',SUPABASE_SERVICE_KEY:'',STRIPE_SECRET_KEY:'',...env},encoding:'utf8',timeout:5000});
 assert.equal(result.status,1,result.stdout+result.stderr);assert.match(result.stderr,message);
 assert.equal(result.stdout,'');assert.doesNotMatch(result.stderr,/sensitive-fixture-value|sk_live_/);
}
test('activation requires explicit opt-in before configuration access',()=>rejected({},/Explicit activation QA opt-in/));
for(const url of ['postgres://qa:sensitive-fixture-value@example.invalid:5432/carmazium_damage_qa','postgres://qa:sensitive-fixture-value@127.0.0.1:5432/carmazium_release_stage','postgres://qa:sensitive-fixture-value@127.0.0.1:5433/carmazium_damage_qa']){
 test('activation rejects non-disposable target '+new URL(url).host+new URL(url).pathname,()=>rejected({...config,DATABASE_URL:url},/Disposable local QA database/));
}
test('activation requires verified distinct actors',()=>rejected({...config,CAPABILITY_UI_ROLES_VERIFIED:''},/Three distinct authorised/));
test('activation rejects duplicate actor identities',()=>rejected({...config,CAPABILITY_UI_ADMIN_EMAIL:actors.CAPABILITY_UI_OWNER_EMAIL},/Three distinct authorised/));
test('activation requires prepared isolated assets',()=>rejected({...config,CAPABILITY_UI_ASSETS:''},/Prepared isolated UI assets/));
test('activation rejects a different storage project',()=>rejected({...config,SUPABASE_URL:'https://example.supabase.co'},/Existing authorised project/));
test('activation rejects a missing sandbox key before any SDK/database connection',()=>rejected(config,/Existing sandbox key required/));
test('activation rejects a live Stripe key without printing it',()=>rejected({...config,STRIPE_SECRET_KEY:'sk_live_sensitive-fixture-value'},/Existing sandbox key required/));
