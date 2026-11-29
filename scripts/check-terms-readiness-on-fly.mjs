// Runs inside the existing Fly deployment. Outputs only aggregate counts and
// booleans. Never exports credentials, customer identities or acceptance rows.
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const source=readFileSync(new URL('../backend/src/terms/terms-document.ts',import.meta.url),'utf8');
const document=JSON.parse(source.split('export const TERMS_DOCUMENT = ')[1].trim().slice(0,-1));
const expectedHash=createHash('sha256').update(document).digest('hex');
const publishNotices=process.argv.includes('--publish-notices');
if(publishNotices){
 const response=await fetch('https://www.carmazium.com/terms');
 const page=await response.text();
 if(!response.ok||!page.includes('29 November 2026')||!page.includes('Failure to object does not grant new copyright permissions'))throw new Error('Public Terms must be deployed before notices are delivered');
}
const remote=`
require('/app/node_modules/reflect-metadata');
const {PrismaService}=require('/app/dist/prisma/prisma.service.js');
const {TermsService}=require('/app/dist/terms/terms.service.js');
(async()=>{const db=new PrismaService();try{
 const service=new TermsService(db),doc=service.document();
 if(doc.version!=='2026-11-29'||doc.sha256!==${JSON.stringify(expectedHash)})throw new Error('DocumentMismatch');
 const disabled=['PARTNER_API_ENABLED','PARTNER_API_SIMPLEDMS_ENABLED','PARTNER_API_SIMPLEDMS_PRODUCTION_APPROVED'].every(k=>process.env[k]!=='true');
 if(!disabled)throw new Error('PartnerActivationRequiresSeparateReview');
 const before=await service.notificationPreview();
 let after=before;
 if(${publishNotices}){for(let i=0;i<100&&after.pending>0;i++){after=await service.notifyBatch();if(after.processed===0)break;}}
 const rights=await db.$queryRawUnsafe("SELECT c.relrowsecurity AS rls, has_table_privilege('anon','public.terms_acceptances','INSERT') AS anon_insert, has_table_privilege('authenticated','public.terms_acceptances','INSERT') AS authenticated_insert FROM pg_class c WHERE c.oid='public.terms_acceptances'::regclass");
 if(!rights[0]?.rls||rights[0]?.anon_insert||rights[0]?.authenticated_insert)throw new Error('AcceptanceTableAccessMismatch');
 console.log('TERMS_READINESS '+JSON.stringify({version:doc.version,sha256:doc.sha256,partnerFlagsDisabled:disabled,acceptanceRls:true,noticeChannel:'IN_APP',noticesBefore:before.notified,noticesAfter:after.notified,eligible:after.eligible,pending:after.pending}));
 if(${publishNotices}&&after.pending>0)process.exitCode=1;
}finally{await db.$disconnect();}})().catch(()=>{console.log('TERMS_READINESS '+JSON.stringify({error:'ReadinessVerificationFailed'}));process.exitCode=1;});`;
const command='node -e '+"'"+remote.replaceAll("'","'\\''")+"'";
const result=spawnSync('flyctl',['ssh','console','--app','carmazium-hjoh9w','--command',command],{encoding:'utf8',timeout:120000,maxBuffer:1024*1024});
const line=((result.stdout||'')+'\n'+(result.stderr||'')).split('\n').find(x=>x.startsWith('TERMS_READINESS '));
if(line)console.log(line);
if(!line||JSON.parse(line.slice(16)).error||result.status!==0){console.error('Terms readiness verification failed');process.exitCode=1;}
