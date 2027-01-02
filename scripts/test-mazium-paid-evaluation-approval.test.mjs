import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {test} from 'node:test';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
const yaml=readFileSync(new URL('../.github/workflows/backend-fly.yml',import.meta.url),'utf8');
const job=yaml.split('  intelligence-evaluation:')[1].split('  deploy:')[0];
const condition=job.match(/    if: >-\r?\n([\s\S]*?)    needs:/)[1].trim();
const approval=job.match(/PAID_EVALUATION_APPROVED: \$\{\{ (.*?) \}\}/)[1];
const context=(event='pull_request',overrides={})=>({
 format:(pattern,...values)=>pattern.replace(/\{(\d+)\}/g,(_,index)=>values[index]??''),
 github:{sha:'a'.repeat(40),run_id:'53270000001',run_attempt:'2',event_name:event,ref:event==='push'?'refs/heads/main':'refs/pull/1057/merge',repository:'carmaziums/carmazium',event:{pull_request:{head:{sha:'reviewed-head',repo:{full_name:'carmaziums/carmazium'}}}}},
 vars:{},needs:{'model-relevance':{outputs:{required:'true'}}},...overrides,
});
const evaluate=(expression,c)=>runInNewContext(expression.replace(/needs\.([a-z-]+)/g, (_, key) => "needs[" + JSON.stringify(key) + "]"),c);
test('PR paid evaluation requires the approved exact head in the same repository',()=>{
 const c=context();assert.equal(evaluate(condition,c),false);assert.equal(evaluate(approval,c),false);
 c.vars.MAZIUM_PAID_EVALUATION_APPROVED='true';assert.equal(evaluate(condition,c),false);
 c.vars.MAZIUM_APPROVED_EVALUATION_SHA='old-head';assert.equal(evaluate(condition,c),false);
 c.vars.MAZIUM_APPROVED_EVALUATION_SHA='reviewed-head';assert.equal(evaluate(condition,c),true);assert.equal(evaluate(approval,c),true);
 c.github.event.pull_request.head.repo.full_name='untrusted/fork';assert.equal(evaluate(condition,c),false);assert.equal(evaluate(approval,c),false);
});
test('PR approval cannot authorise paid execution on main',()=>{
 const c=context('push');c.vars.MAZIUM_APPROVED_EVALUATION_SHA='reviewed-head';
 assert.equal(evaluate(condition,c),true);assert.equal(evaluate(approval,c),false);
 c.vars.MAZIUM_PAID_EVALUATION_APPROVED='true';assert.equal(evaluate(approval,c),false);
 c.vars.MAZIUM_PAID_EVALUATION_APPROVED='push:'+c.github.sha+':53270000001:2';
 assert.equal(evaluate(approval,c),true);
 c.github.ref='refs/heads/other';assert.equal(evaluate(condition,c),false);assert.equal(evaluate(approval,c),false);
});
test('paid main approval expires on any change to source, run, attempt or event',()=>{
 const c=context('push'), grant='push:'+c.github.sha+':53270000001:2';
 for(const value of ['', 'false', 'true', c.github.sha, grant.slice(5), grant+' ', grant+':3', 'push:::', '*']){
  c.vars.MAZIUM_PAID_EVALUATION_APPROVED=value;
  assert.equal(evaluate(approval,c),false,value);
 }
 c.vars.MAZIUM_PAID_EVALUATION_APPROVED=grant;
 assert.equal(evaluate(condition,c),true);assert.equal(evaluate(approval,c),true);
 for(const change of [{sha:'b'.repeat(40)},{run_id:'53270000002'},{run_attempt:'3'},{sha:''},{run_id:''},{run_attempt:''},{event_name:'workflow_dispatch'},{event_name:'pull_request'}]){
  assert.equal(evaluate(approval,{...c,github:{...c.github,...change}}),false,JSON.stringify(change));
 }
 c.needs['model-relevance'].outputs.required='false';assert.equal(evaluate(condition,c),false);
 const pr=context();pr.vars.MAZIUM_PAID_EVALUATION_APPROVED=grant;
 assert.equal(evaluate(condition,pr),false);assert.equal(evaluate(approval,pr),false);
});
test('security, integration, build and classification precede the guard and all billable work',()=>{
 assert.match(job,/needs: \[test-build, integration-security, model-relevance, runtime-security\]/);
 assert.match(job,/steps:\s+- name: Require explicit approval before paid model testing/);
 for(const step of ['actions/checkout','npm ci','FLY_API_TOKEN','run-mazium-model-eval-on-fly.mjs']){
  assert.ok(job.indexOf(step)>job.indexOf('No matching single-attempt approval'));
 }
});
test('actual Bash guard requires exact bytes even if Actions compares strings case insensitively',()=>{
 const script=job.match(/        shell: bash\r?\n        run: \|\r?\n([\s\S]*?)\r?\n      - uses:/)[1];
 const binding=job.match(/PUSH_APPROVAL: \$\{\{ (.*?) \}\}/)[1];
 const c=context('push'), grant='push:'+c.github.sha+':53270000001:2';
 c.vars.MAZIUM_PAID_EVALUATION_APPROVED=grant;
 assert.equal(evaluate(binding,c),grant);
 const run=(value,approved='true',event='push',ref='refs/heads/main')=>{
  const r=spawnSync('bash',['-e','-o','pipefail','-c',script],{encoding:'utf8',env:{
   PATH:process.env.PATH,GITHUB_EVENT_NAME:event,GITHUB_REF:ref,GITHUB_SHA:c.github.sha,
   GITHUB_RUN_ID:c.github.run_id,GITHUB_RUN_ATTEMPT:c.github.run_attempt,
   PUSH_APPROVAL:value,PAID_EVALUATION_APPROVED:approved,
  }});
  assert.ifError(r.error);assert.equal(r.stderr,'');return r.status;
 };
 assert.equal(run(grant),0);assert.equal(run(grant,'false'),1);
 assert.equal(run(grant,'true','push','refs/heads/other'),1);
 for(const value of ['', 'true', grant.toUpperCase(), grant+'\n', grant.replace(':2',':3'), grant.replace('53270000001','53270000002'), grant.replace('a','b')]){
  assert.equal(run(value),1,value);
 }
 assert.equal(run('','true','pull_request','refs/pull/1057/merge'),0);
 assert.equal(run('','false','pull_request','refs/pull/1057/merge'),1);
});
test('irrelevant changes do not trigger paid PR execution',()=>{
 const c=context();c.vars.MAZIUM_APPROVED_EVALUATION_SHA='reviewed-head';c.needs['model-relevance'].outputs.required='false';
 assert.equal(evaluate(condition,c),false);
});
test('a successful approved PR evaluation cannot deploy production',()=>{
 const expression=yaml.split('  deploy:')[1].match(/    if: >-\r?\n([\s\S]*?)    needs:/)[1].trim();
 const c=context();c.always=()=>true;
 for(const name of ['test-build','integration-security','model-relevance','runtime-security','intelligence-evaluation'])c.needs[name]={...c.needs[name],result:'success'};
 assert.equal(evaluate(expression,c),false);
 c.github.event_name='push';c.github.ref='refs/heads/main';assert.equal(evaluate(expression,c),true);
 for(const name of ['test-build','integration-security','model-relevance','runtime-security','intelligence-evaluation']){
  for(const result of ['failure','skipped','cancelled']){
   c.needs[name].result=result;assert.equal(evaluate(expression,c),false,name+' '+result);
  }
  c.needs[name].result='success';
 }
 c.needs['model-relevance'].outputs.required='false';c.needs['intelligence-evaluation'].result='skipped';
 assert.equal(evaluate(expression,c),true);
});

test('synchronised PR evaluation compares the complete candidate with its target base',()=>{
 const base=yaml.match(/BASE_SHA: \$\{\{ (.*?) \}\}/)[1];
 const head=yaml.match(/HEAD_SHA: \$\{\{ (.*?) \}\}/)[1];
 const c=context();c.github.event.before='previous-pr-head';c.github.event.pull_request.base={sha:'target-base'};c.github.sha='temporary-merge';
 assert.equal(evaluate(base,c),'target-base');assert.equal(evaluate(head,c),'reviewed-head');
 c.github.event_name='push';c.github.event.before='previous-main';c.github.sha='new-main';
 assert.equal(evaluate(base,c),'previous-main');assert.equal(evaluate(head,c),'new-main');
});
