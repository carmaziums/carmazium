import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {test} from 'node:test';
import assert from 'node:assert/strict';
const yaml=readFileSync(new URL('../.github/workflows/backend-fly.yml',import.meta.url),'utf8');
const job=yaml.split('  intelligence-evaluation:')[1].split('  deploy:')[0];
const condition=job.match(/    if: >-\r?\n([\s\S]*?)    needs:/)[1].trim();
const approval=job.match(/PAID_EVALUATION_APPROVED: \$\{\{ (.*?) \}\}/)[1];
const context=(event='pull_request',overrides={})=>({
 github:{event_name:event,ref:event==='push'?'refs/heads/main':'refs/pull/1057/merge',repository:'carmaziums/carmazium',event:{pull_request:{head:{sha:'reviewed-head',repo:{full_name:'carmaziums/carmazium'}}}}},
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
 c.vars.MAZIUM_PAID_EVALUATION_APPROVED='true';assert.equal(evaluate(approval,c),true);
 c.github.ref='refs/heads/other';assert.equal(evaluate(condition,c),false);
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
 c.needs['intelligence-evaluation'].result='failure';assert.equal(evaluate(expression,c),false);
});

test('synchronised PR evaluation compares the complete candidate with its target base',()=>{
 const base=yaml.match(/BASE_SHA: \$\{\{ (.*?) \}\}/)[1];
 const head=yaml.match(/HEAD_SHA: \$\{\{ (.*?) \}\}/)[1];
 const c=context();c.github.event.before='previous-pr-head';c.github.event.pull_request.base={sha:'target-base'};c.github.sha='temporary-merge';
 assert.equal(evaluate(base,c),'target-base');assert.equal(evaluate(head,c),'reviewed-head');
 c.github.event_name='push';c.github.event.before='previous-main';c.github.sha='new-main';
 assert.equal(evaluate(base,c),'previous-main');assert.equal(evaluate(head,c),'new-main');
});
