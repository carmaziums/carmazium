import test from 'node:test';
import assert from 'node:assert/strict';
import {needsModelEvaluation} from './mazium-evaluation-required.mjs';
test('disclosure modules require offline gates, not paid model calls',()=>assert.equal(needsModelEvaluation(['backend/src/listings/partner-disclosure.ts','src/lib/partnerDisclosure.ts'],()=>[]),false));
test('unknown backend/model/dependency changes retain paid gate',()=>{
 for(const file of ['backend/src/ai/prompt.ts','backend/package-lock.json','backend/src/chat/chat.service.ts','scripts/run-mazium-model-eval-on-fly.mjs']) assert.equal(needsModelEvaluation([file],()=>[]),true);
});
test('shared listing and schema exemptions reject unrelated changes',()=>{
 assert.equal(needsModelEvaluation(['backend/prisma/schema.prisma'],()=>['+  partnerDisclosureVersion String?']),false);
 assert.equal(needsModelEvaluation(['backend/prisma/schema.prisma'],()=>['+  passwordHash String?']),true);
 assert.equal(needsModelEvaluation(['backend/src/listings/listings.service.ts'],()=>['+    delete listing.id;']),true);
});
