import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import * as crypto from 'node:crypto';
const source=readFileSync(new URL('./kyc-checkout-reconciliation.mjs',import.meta.url),'utf8');
const probe=source.slice(source.indexOf('const probe = async'),source.indexOf('\nconst result = await'))+'\nprobe();';
test('production probe uses GET-only Stripe calls and writes evidence without approving or charging',async()=>{
 const requests=[],events=[];let stdout='';
 class Db {async $queryRawUnsafe(sql){assert.match(sql,/^SELECT /);return [{id:'synthetic',stripeCheckoutSessionId:'cs_live_synthetic'}]};analyticsEvent={create:async x=>events.push(x)};async $disconnect(){}}
 await runInNewContext(probe,{require:path=>path==='/app/node_modules/@prisma/client'?{PrismaClient:Db}:crypto,process:{env:{STRIPE_SECRET_KEY:'synthetic-secret'},stdout:{write:s=>stdout+=s}},AbortSignal,
 fetch:async(url,options)=>{requests.push({url,options});return {status:200,json:async()=>url.endsWith('/account')?{id:'acct_synthetic'}:{status:'expired',payment_status:'unpaid',amount_total:100,currency:'gbp',livemode:true}}}});
 assert.equal(requests.length,2);assert.ok(requests.every(r=>!r.options.method||r.options.method==='GET'));
 assert.equal(events.length,1);assert.equal(events[0].data.type,'kyc_stripe_reconciliation');assert.equal(events[0].data.payload.paymentStatus,'unpaid');
 assert.deepEqual(JSON.parse(stdout),{completed:true,evidenceRecorded:true,stage:'complete'});assert.ok(!stdout.includes('synthetic'));
});
test('failed runtime initialisation exposes only a safe stage',async()=>{
 let stdout='';await runInNewContext(probe,{require:()=>{throw new Error('sensitive error')},process:{stdout:{write:s=>stdout+=s}}});
 assert.deepEqual(JSON.parse(stdout),{completed:false,evidenceRecorded:false,stage:'initialise'});assert.ok(!stdout.includes('sensitive'));
});
