import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import vm from 'node:vm';import ts from 'typescript';
const source=fs.readFileSync(new URL('../src/lib/auctionListingEligibility.ts',import.meta.url),'utf8'), module={exports:{}};
vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{module,exports:module.exports});
const eligible=module.exports.eligibleAuctionListings;
const listing={id:'car',type:'AUCTION',status:'ACTIVE'};
test('completed unsold stock is available for relisting even when still ACTIVE',()=>{
 assert.equal(eligible([listing],[{listingId:'car',status:'ENDED'}]).length,1);
});
test('sales, live auctions and provisional offers are excluded',()=>{
 for(const status of ['ACTIVE','SCHEDULED'])assert.equal(eligible([listing],[{listingId:'car',status}]).length,0);
 assert.equal(eligible([listing],[{listingId:'car',status:'ENDED',winnerId:'buyer'}]).length,0);
 assert.equal(eligible([{...listing,status:'SOLD'}],[]).length,0);
 assert.equal(eligible([listing],[{listingId:'car',status:'ENDED',provisionalOfferBidId:'bid',provisionalOfferedAt:new Date().toISOString()}]).length,0);
});
test('an active retail listing can also auction, but linked duplicate copies are excluded',()=>{
 assert.equal(eligible([{...listing,type:'CLASSIFIED'}],[]).length,1);
 assert.equal(eligible([{...listing,type:'CLASSIFIED',linkedListingId:'copy'}],[]).length,0);
});
