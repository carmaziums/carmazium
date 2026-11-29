const crypto = require('node:crypto');
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
function reason(user, plan, now = Date.now()) {
  if (now >= Date.parse(plan.expiresAt)) return 'authorization_expired';
  if (!user || !plan.accountHashes.includes(hash(user.id))) return 'outside_cohort';
  if (user.email_confirmed_at) return 'already_verified';
  if (user.deleted_at || (user.banned_until && Date.parse(user.banned_until) > now)) return 'inactive';
  if (user.app_metadata?.provider !== 'email' || !user.email) return 'not_email_signup';
  if (plan.blockedHashes.includes(hash(user.id))) return 'known_bounce';
  if (!plan.allowedDomains.includes(user.email.toLowerCase().split('@')[1])) return 'address_needs_correction';
  if ([user.recovery_sent_at,user.confirmation_sent_at].some(value => value && Date.parse(value) >= Date.parse(plan.startedAt))) return 'already_requested_today';
  return null;
}
async function run({ client, plan, apply, send, emit, pause = ms => new Promise(r => setTimeout(r,ms)) }) {
  if (Date.now() >= Date.parse(plan.expiresAt)) throw new Error('AuthorizationExpired');
  const candidates = [], found = new Set();
  for (let page=1;page<=20;page++) {
    const { data,error } = await client.auth.admin.listUsers({page,perPage:1000});
    if (error) throw new Error('AccountReadFailed');
    for (const u of data.users) if (plan.accountHashes.includes(hash(u.id))) { candidates.push(u);found.add(hash(u.id)); }
    if (data.users.length < 1000) break;
    if (page===20) throw new Error('AccountPageLimit');
  }
  if (candidates.length>112 || new Set(candidates.map(u=>u.id)).size!==candidates.length) throw new Error('InvalidCohort');
  const summary={mode:apply?'send':'dry_run',found:found.size,eligible:0,accepted:0,skipped:0,failed:0};
  for (const original of candidates) {
    let skip=reason(original,plan);
    if (!skip && apply) {
      const {data,error}=await client.auth.admin.getUserById(original.id);
      if (error) throw new Error('AccountRecheckFailed');
      skip=reason(data.user,plan);
      if (!skip && data.user.email!==original.email) skip='email_changed';
    }
    const key=hash(original.id);
    if(skip){summary.skipped++;emit({key,status:'skipped',reason:skip});continue;}
    summary.eligible++;
    if(!apply){emit({key,status:'eligible'});continue;}
    try {await send(original.email);summary.accepted++;emit({key,status:'accepted'});}
    catch {summary.failed++;emit({key,status:'failed_no_retry'});break;}
    await pause(1000);
  }
  emit({summary});return summary;
}
module.exports={hash,reason,run};
if(require.main===module){
  (async()=>{
    const fs=require('node:fs'),path=require('node:path');
    const plan=JSON.parse(fs.readFileSync(path.join(__dirname,'plan.json'),'utf8'));
    const {createClient}=require('/app/node_modules/@supabase/supabase-js');
    if(!process.env.SUPABASE_SERVICE_KEY) throw new Error('MissingServerCredential');
    const client=createClient(process.env.SUPABASE_URL,process.env.SUPABASE_SERVICE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
    const quiet={log(){},warn(){},error(){},debug(){},verbose(){}};
    const {EmailService}=require('/app/dist/email/email.service.js');
    const {AuthService}=require('/app/dist/auth/auth.service.js');
    const emailService=new EmailService(); emailService.logger=quiet;
    const send=email=>AuthService.prototype.sendVerificationEmail.call({supabase:client,emailService,logger:quiet},email,'https://www.carmazium.com/auth/callback?redirect_to=%2Fauth%2Fonboarding');
    const result=await run({client,plan,apply:plan.apply===true,send,emit:row=>console.log('VERIFY_BATCH '+JSON.stringify(row))});
    emailService.transporter?.close();process.exitCode=result.failed?1:0;
  })().catch(error=>{console.log('VERIFY_BATCH '+JSON.stringify({fatal:error.name==='Error'?error.message:'OperationFailed'}));process.exitCode=1;});
}
