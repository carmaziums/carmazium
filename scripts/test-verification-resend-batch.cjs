const {test}=require('node:test'),assert=require('node:assert/strict');
const {hash,reason,run}=require('./verification-resend-batch.cjs');
const user={id:'synthetic',email:'test@example.com',app_metadata:{provider:'email'}};
const plan={accountHashes:[hash(user.id)],blockedHashes:[],allowedDomains:['example.com'],startedAt:'2026-11-29T11:50:00Z',expiresAt:'2099-01-01T00:00:00Z'};
test('only reviewed unverified email accounts qualify',()=>{
 assert.equal(reason(user,plan),null);
 for(const update of [{email_confirmed_at:'2026-11-28'},{deleted_at:'2026-11-28'},{banned_until:'2099-01-01'},{app_metadata:{provider:'apple'}},{id:'outside'},{email:'test@typo.invalid'}]) assert.ok(reason({...user,...update},plan));
 assert.equal(reason(user,{...plan,blockedHashes:[hash(user.id)]}),'known_bounce');
 assert.equal(reason({...user,recovery_sent_at:'2026-11-29T11:54:00Z'},plan),'already_requested_today');
 assert.equal(reason(user,{...plan,expiresAt:'2026-01-01'}),'authorization_expired');
});
test('dry run never sends',async()=>{
 let sends=0;const client={auth:{admin:{listUsers:async()=>({data:{users:[user]}})}}};
 const result=await run({client,plan,apply:false,send:async()=>sends++,emit(){}});assert.equal(sends,0);assert.equal(result.eligible,1);
});
test('freshly verified, changed or already mailed accounts are skipped before send',async()=>{
 for(const update of [{email_confirmed_at:'2026-11-29'},{email:'changed@example.com'},{recovery_sent_at:'2026-11-29T12:00:00Z'}]) {
  let sends=0;const client={auth:{admin:{listUsers:async()=>({data:{users:[user]}}),getUserById:async()=>({data:{user:{...user,...update}}})}}};
  const result=await run({client,plan,apply:true,send:async()=>sends++,emit(){}});assert.equal(sends,0);assert.equal(result.skipped,1);
 }
});
test('send failure is not retried',async()=>{
 let sends=0;const client={auth:{admin:{listUsers:async()=>({data:{users:[user]}}),getUserById:async()=>({data:{user}})}}};
 const result=await run({client,plan,apply:true,send:async()=>{sends++;throw new Error('SMTP refused');},emit(){},pause:async()=>{}});assert.equal(sends,1);assert.equal(result.failed,1);
});
