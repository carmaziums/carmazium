// Read-only check of the deployed worker, database policy and cron metadata.
// Credentials remain on the existing Fly app. No claims or deletions are made.
import { spawnSync } from 'node:child_process';
const remote = `
require('/app/node_modules/reflect-metadata');
const {PrismaService}=require('/app/dist/prisma/prisma.service.js');
const {ConfigService}=require('/app/node_modules/@nestjs/config');
const {UnverifiedAccountCleanupService}=require('/app/dist/tasks/unverified-account-cleanup.service.js');
(async()=>{const db=new PrismaService();try{
const rows=await db.$queryRawUnsafe('SELECT retention_days, activated_at, enabled, activated_at + retention_days * interval \\'1 day\\' AS grace_until FROM carmazium_maintenance.signup_retention_policy');
const policy=rows[0],cron=Reflect.getMetadata('SCHEDULE_CRON_OPTIONS',UnverifiedAccountCleanupService.prototype.handleCleanup);
const worker=new UnverifiedAccountCleanupService(db,new ConfigService());
if(!worker.supabaseAdmin || policy?.retention_days!==30 || !policy.enabled || cron?.cronTime!=='30 3 * * *' || cron.timeZone!=='UTC')throw new Error('PolicyOrScheduleMismatch');
const result=await worker.cleanup(true);
console.log('SIGNUP_RETENTION '+JSON.stringify({policy,cron,result}));
}finally{await db.$disconnect();}})().catch(()=>{console.log('SIGNUP_RETENTION '+JSON.stringify({error:'ReadOnlyVerificationFailed'}));process.exitCode=1;});`;
const command = 'node -e ' + "'" + remote.replaceAll("'", "'\\''") + "'";
const result = spawnSync('flyctl', ['ssh','console','--app','carmazium-hjoh9w','--command',command], {encoding:'utf8',timeout:120000,maxBuffer:1024*1024});
const line = ((result.stdout||'')+'\n'+(result.stderr||'')).split('\n').find(x=>x.startsWith('SIGNUP_RETENTION '));
if(line) console.log(line);
if(!line || JSON.parse(line.slice(17)).error || result.status!==0){console.error('Deployed signup retention check failed');process.exitCode=1;}
