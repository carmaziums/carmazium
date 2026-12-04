import test from 'node:test';
import assert from 'node:assert/strict';
import {needsModelEvaluation, reviewedSecurityFiles, reviewedAccountPermissionFiles, reviewedControlledInventoryFiles, reviewedSourceNoticeFiles, reviewedCommercialReportingFiles, reviewedEmailDeliveryFiles, reviewedAccountNoticeFiles, reviewedControlledTestDeadlineFiles} from './mazium-evaluation-required.mjs';
import {execFileSync} from 'node:child_process';

test('reviewed security exemption is bound to exact old and new file contents', () => {
 const base='c8ba8e5813c15581271ab38c720202194d8dd25d';
 // Historical fixtures keep this test valid when future dependency changes correctly require evaluation.
 const reviewedHead='b5012c136eb0a5d28efd3ec92d9ade87d2ed96a2';
 const content=(side,file)=>{try{return execFileSync('git',['show',(side==='after'?reviewedHead:base)+':'+file],{encoding:'utf8',stdio:['ignore','pipe','ignore']});}catch{return null;}};
 const files=reviewedSecurityFiles(content);
 assert.equal(files.size,4);
 assert.equal(needsModelEvaluation([...files],()=>[],files),false);
 const altered=reviewedSecurityFiles((side,file)=>side==='after'&&file==='backend/Dockerfile'?content(side,file)+'# unreviewed change':content(side,file));
 assert.equal(altered.has('backend/Dockerfile'),false);
 assert.equal(needsModelEvaluation(['backend/Dockerfile'],()=>[],altered),true);
 assert.equal(needsModelEvaluation(['backend/src/ai/ai.service.ts'],()=>[],files),true);
});
test('disclosure modules require offline gates, not paid model calls',()=>assert.equal(needsModelEvaluation(['backend/src/listings/partner-disclosure.ts','src/lib/partnerDisclosure.ts'],()=>[]),false));
test('unknown backend/model/dependency changes retain paid gate',()=>{
 for(const file of ['backend/src/ai/prompt.ts','backend/package-lock.json','backend/src/chat/chat.service.ts','scripts/run-mazium-model-eval-on-fly.mjs']) assert.equal(needsModelEvaluation([file],()=>[]),true);
});
test('shared listing and schema exemptions reject unrelated changes',()=>{
 assert.equal(needsModelEvaluation(['backend/prisma/schema.prisma'],()=>['+  partnerDisclosureVersion String?']),false);
 assert.equal(needsModelEvaluation(['backend/prisma/schema.prisma'],()=>['+  passwordHash String?']),true);
 assert.equal(needsModelEvaluation(['backend/src/listings/listings.service.ts'],()=>['+    delete listing.id;']),true);
});

test('account permission cost exemption is limited to the exact reviewed code',()=>{
 const base='7c641c7cf433d3faf2e35d298590f4ff1ea143d4'; const head='306c6a81ee5b125e462eae3736906d2f9e56d224';
 const content=(side,file)=>{try{return execFileSync('git',['show',(side==='after'?head:base)+':'+file],{encoding:'utf8',stdio:['ignore','pipe','ignore']});}catch{return null;}};
 const reviewed=reviewedAccountPermissionFiles(content);
 assert.equal(reviewed.size,3);
 assert.equal(needsModelEvaluation([...reviewed],()=>[],reviewed),false);
 const altered=reviewedAccountPermissionFiles((side,file)=>side==='after'&&file.endsWith('listings.service.ts')?content(side,file)+'// unrelated change':content(side,file));
 assert.equal(altered.has('backend/src/listings/listings.service.ts'),false);
 assert.equal(needsModelEvaluation(['backend/src/listings/listings.service.ts'],()=>['+unreviewed()'],altered),true);
});


test('controlled inventory exemption rejects unrelated permission and referral changes',()=>{
 const base='aa73783ae6893984358dfb88dca6a6448aee6fa5', head='15cd19eeebbcad3cca5d29870dbe4842a1ec3e26';
 const content=(side,file)=>{try{return execFileSync('git',['show',(side==='after'?head:base)+':'+file],{encoding:'utf8',stdio:['ignore','pipe','ignore']});}catch{return null;}};
 const reviewed=reviewedControlledInventoryFiles(content);
 assert.equal(reviewed.size,2);
 assert.equal(needsModelEvaluation([...reviewed],()=>[],reviewed),false);
 const changed=reviewedControlledInventoryFiles((side,file)=>side==='after'?content(side,file)+'// unreviewed change':content(side,file));
 assert.equal(changed.size,0);
 assert.equal(needsModelEvaluation(['backend/src/partner-api/simpledms-referral.service.ts'],()=>[],changed),true);
});

test('source notice exemption is limited to the reviewed seller acknowledgement changes',()=>{
 const base='afd1ddda825df8e5967444e6cd9f0525377f8f4e', head='5f52dee517aae6b5a73ea221befe170ac041720a';
 const content=(side,file)=>{try{return execFileSync('git',['show',(side==='after'?head:base)+':'+file],{encoding:'utf8',stdio:['ignore','pipe','ignore']});}catch{return null;}};
 const reviewed=reviewedSourceNoticeFiles(content);
 assert.equal(reviewed.size,2);
 assert.equal(needsModelEvaluation([...reviewed],()=>[],reviewed),false);
 const changed=reviewedSourceNoticeFiles((side,file)=>side==='after'?content(side,file)+'// unrelated change':content(side,file));
 assert.equal(changed.size,0);
 assert.equal(needsModelEvaluation(['backend/src/listings/listings.service.ts'],()=>['+unreviewed()'],changed),true);
});


test('commercial reporting exemption rejects any unreviewed shared service or AI change',()=>{
 const base='5364497c7db94e65facaddacbb7a3571b980eaaf', head='b5de815fcbcd601312714be206451b0e622a0d01';
 const content=(side,file)=>{try{return execFileSync('git',['show',(side==='after'?head:base)+':'+file],{encoding:'utf8',stdio:['ignore','pipe','ignore']});}catch{return null;}};
 const reviewed=reviewedCommercialReportingFiles(content);
 assert.equal(reviewed.size,3);
 assert.equal(needsModelEvaluation([...reviewed],()=>[],reviewed),false);
 const changed=reviewedCommercialReportingFiles((side,file)=>side==='after'?content(side,file)+'// unrelated change':content(side,file));
 assert.equal(changed.size,0);
 assert.equal(needsModelEvaluation(['backend/src/admin/admin.service.ts'],()=>['+unreviewed()'],changed),true);
 assert.equal(needsModelEvaluation(['backend/src/ai/ai.service.ts'],()=>[],reviewed),true);
});


test('reviewed admin navigation fingerprint metadata does not change model knowledge',()=>{
 const file='backend/evaluations/mazium-knowledge-sources.json';
 assert.equal(needsModelEvaluation([file],()=>['+  "reviewedAt": "2026-11-30",','+    "src/components/dashboard/DashboardSidebar.tsx": "'+ 'a'.repeat(64)+'",']),false);
 assert.equal(needsModelEvaluation([file],()=>['+  "policy": "unreviewed model change",']),true);
});


test('email-delivery exception accepts only reviewed changes and rejects any AI edit',()=>{
 const base='5699aacd882467967919ae7fd4ea352f159c5bb3';
 const content=(side,file)=>{try{return execFileSync('git',['show',(side==='after'?'84480601bc93b92717bd117d6091dd3ed3bc8535':base)+':'+file],{encoding:'utf8',stdio:['ignore','pipe','ignore']});}catch{return null;}};
 const reviewed=reviewedEmailDeliveryFiles(content);
 assert.ok(reviewed.size>=10);
 assert.equal(needsModelEvaluation([...reviewed],()=>[],reviewed),false);
 const altered=reviewedEmailDeliveryFiles((side,file)=>side==='after'?content(side,file)+'// unreviewed':content(side,file));
 assert.equal(altered.size,0);
 assert.equal(needsModelEvaluation(['backend/src/ai/ai.service.ts'],()=>[],reviewed),true);
});


test('reviewed TradeXchange page fingerprints avoid paid calls while AI edits retain the gate',()=>{
 const file='backend/evaluations/mazium-knowledge-sources.json';
 const diff=['-  "reviewedAt": "2026-12-01",','+  "reviewedAt": "2026-12-02",','-    "src/app/auctions/page.tsx": "'+ 'a'.repeat(64)+'",','+    "src/app/auctions/page.tsx": "'+ 'b'.repeat(64)+'",'];
 assert.equal(needsModelEvaluation([file,'src/app/auctions/page.tsx'],()=>diff),false);
 assert.equal(needsModelEvaluation([file,'backend/src/ai/mazium-platform-knowledge.ts'],()=>diff),true);
 assert.equal(needsModelEvaluation([file],()=>['+    "backend/src/ai/ai.service.ts": "'+ 'b'.repeat(64)+'",']),true);
 assert.equal(needsModelEvaluation([file],()=>['+    "src/app/auctions/page.tsx": "unreviewed"']),true);
});

test('account notice cost classification is limited to exact reviewed non-AI bytes',()=>{
 const base='ebe9553450318dbfc52da972d70bf3d7896b4d29',head='09aaf42ae16db62c4c54df026f3d825c937a7cd8';
 const content=(side,file)=>{try{return execFileSync('git',['show',(side==='after'?head:base)+':'+file],{encoding:'utf8',stdio:['ignore','pipe','ignore']});}catch{return null;}};
 const reviewed=reviewedAccountNoticeFiles(content);
 assert.equal(reviewed.size,10);
 assert.equal(needsModelEvaluation([...reviewed],()=>[],reviewed),false);
 for(const file of reviewed){
  const altered=reviewedAccountNoticeFiles((side,p)=>side==='after'&&p===file?content(side,p)+'// unreviewed change':content(side,p));
  assert.equal(altered.has(file),false);
  assert.equal(needsModelEvaluation([file],()=>['+unreviewed()'],altered),true);
 }
 for(const file of ['backend/src/ai/ai.service.ts','backend/src/ai/mazium-platform-knowledge.ts','backend/src/ai/mazium-assistant-tools.ts','backend/package-lock.json'])
  assert.equal(needsModelEvaluation([file],()=>[],reviewed),true);
});

test('approved account notice deployment leaves every other runtime change subject to evaluation',()=>{
 const file='backend/fly.toml';
 const before=execFileSync('git',['show','70abc92764eb8be1ccdff9cc83ccc88d725f14a5:'+file],{encoding:'utf8'});
 const after=before.replace('[env]\n','[env]\n  # SD-ACCOUNT-20261203-1 has both companies\' written approval (issue #564).\n  # This enables the one-time account notice only; partner access stays separately gated.\n  PARTNER_API_SIMPLEDMS_ACCOUNT_NOTICE_APPROVED = "true"\n');
 const content=(side,path)=>path===file?(side==='before'?before:after):null;
 const reviewed=reviewedAccountNoticeFiles(content);
 assert.equal(reviewed.has(file),true);
 assert.equal(needsModelEvaluation([file],()=>[],reviewed),false);
 const changed=reviewedAccountNoticeFiles((side,path)=>side==='after'&&path===file?after.replace('MAZIUM_SUPPORT_MAX_DAILY_REPLIES = "200"','MAZIUM_SUPPORT_MAX_DAILY_REPLIES = "201"'):content(side,path));
 assert.equal(changed.has(file),false);
 assert.equal(needsModelEvaluation([file],()=>[],changed),true);
});

test('controlled-test deadline exemption rejects any unreviewed authentication change', () => {
  const base = '6df4801f98384718f726e4b827a68cc6e778fdc4';
  const head = 'a91170e532c07550e8cbc040fb34c9824f8d877d';
  const file = 'backend/src/partner-api/simpledms.guard.ts';
  const content = (side, path) => execFileSync('git', ['show', (side === 'before' ? base : head) + ':' + path], {encoding: 'utf8'});
  const reviewed = reviewedControlledTestDeadlineFiles(content);
  assert.deepEqual([...reviewed], [file]);
  assert.equal(needsModelEvaluation([file], () => [], reviewed), false);
  for (const sideToAlter of ['before', 'after']) {
    const changed = reviewedControlledTestDeadlineFiles((side, path) =>
      content(side, path) + (side === sideToAlter ? '// unreviewed authentication change' : ''));
    assert.equal(changed.size, 0);
    assert.equal(needsModelEvaluation([file], () => [], changed), true);
  }
  assert.equal(needsModelEvaluation(['backend/src/ai/ai.service.ts'], () => [], reviewed), true);
});

import { reviewedSimpleDmsPhaseOneFiles } from './mazium-evaluation-required.mjs';

test('Phase One cost classification is restricted to exact reviewed non-AI source', () => {
  const base='760825a253e3e456a627e5bf36224d520dffca90';
  const head='288e084afafaf2bb78f4423f7b19081eafbae36e';
  const content=(side,file)=>{try{return execFileSync('git',['show',(side==='before'?base:head)+':'+file],
    {encoding:'utf8',stdio:['ignore','pipe','ignore']});}catch{return null;}};
  const reviewed=reviewedSimpleDmsPhaseOneFiles(content);
  assert.equal(reviewed.size,5);
  assert.equal(needsModelEvaluation([...reviewed],()=>[],reviewed),false);
  for(const file of reviewed) {
    const changed=reviewedSimpleDmsPhaseOneFiles((side,p)=>side==='after'&&p===file
      ?content(side,p)+'// unreviewed change':content(side,p));
    assert.equal(changed.has(file),false);
    assert.equal(needsModelEvaluation([file],()=>['+unreviewed()'],changed),true);
  }
  for(const file of ['backend/src/ai/ai.service.ts','backend/src/ai/mazium-assistant-tools.ts',
    'backend/src/ai/mazium-platform-knowledge.ts','backend/package-lock.json','backend/fly.toml'])
    assert.equal(needsModelEvaluation([file],()=>[],reviewed),true);
});
