// One-off owner-requested cleanup. Uses the deployed worker and its deletion guard.
// Server credentials stay on Fly; only aggregate counts leave the server.
import { spawnSync } from 'node:child_process';
const apply = process.env.APPLY_EXPIRED_SIGNUP_CLEANUP === 'owner-request-20261129';
const remote = `
require('/app/node_modules/reflect-metadata');
const {PrismaService}=require('/app/dist/prisma/prisma.service.js');
const {ConfigService}=require('/app/node_modules/@nestjs/config');
const {UnverifiedAccountCleanupService}=require('/app/dist/tasks/unverified-account-cleanup.service.js');
(async()=>{const db=new PrismaService();try{
if(new Date()>=new Date('2026-11-30T00:00:00Z'))throw new Error('OneOffWindowExpired');
const definition=await db.$queryRawUnsafe("SELECT pg_get_functiondef('carmazium_maintenance.can_purge_signup(uuid)'::regprocedure) AS source");
if(definition[0].source.includes('greatest(a.created_at') || !definition[0].source.includes('a.created_at + p.retention_days'))throw new Error('CreationDatePolicyRequired');
const worker=new UnverifiedAccountCleanupService(db,new ConfigService());
if(!worker.supabaseAdmin)throw new Error('ServerCredentialsMissing');
const before=await worker.cleanup(true);
console.log('SIGNUP_PURGE '+JSON.stringify({stage:'preflight',...before}));
if(before.scanned>45)throw new Error('ReviewedBatchSizeExceeded');
if(${apply}){
 const result=await worker.cleanup(false);
 console.log('SIGNUP_PURGE '+JSON.stringify({stage:'applied',...result}));
 const after=await worker.cleanup(true);
 console.log('SIGNUP_PURGE '+JSON.stringify({stage:'after',...after}));
 if(result.failed || after.scanned)throw new Error('CleanupNeedsReview');
}
}finally{await db.$disconnect();}})().catch(e=>{console.log('SIGNUP_PURGE '+JSON.stringify({stage:'error',error:['OneOffWindowExpired','CreationDatePolicyRequired','ServerCredentialsMissing','ReviewedBatchSizeExceeded','CleanupNeedsReview'].includes(e.message)?e.message:'UnexpectedFailure'}));process.exitCode=1;});`;
const command='node -e '+"'"+remote.replaceAll("'","'\\''")+"'";
const result=spawnSync('flyctl',['ssh','console','--app','carmazium-hjoh9w','--command',command],{encoding:'utf8',timeout:300000,maxBuffer:1024*1024});
const lines=((result.stdout||'')+'\n'+(result.stderr||'')).split('\n').filter(x=>x.startsWith('SIGNUP_PURGE '));
for(const line of lines)console.log(line);
const records=lines.map(line=>JSON.parse(line.slice(13)));
if(result.status!==0 || records.some(r=>r.error) || !records.some(r=>r.stage===(apply?'after':'preflight'))){console.error('Cleanup did not finish; review aggregate results before retrying.');process.exitCode=1;}
