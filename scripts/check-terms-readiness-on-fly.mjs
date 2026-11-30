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
 const disabled=['PARTNER_API_ENABLED','PARTNER_API_SIMPLEDMS_ENABLED','PARTNER_API_SIMPLEDMS_PRODUCTION_APPROVED','PARTNER_API_SIMPLEDMS_ACCOUNT_TERMS_APPROVED'].every(k=>process.env[k]!=='true');
 if(!disabled)throw new Error('PartnerActivationRequiresSeparateReview');
 const inventoryScopeEmpty=!(process.env.PARTNER_API_SIMPLEDMS_LISTING_IDS||'').trim();
 const partnerCredentialConfigured=!!(process.env.PARTNER_API_SIMPLEDMS_KEY_SHA256||'').trim();
 if(!inventoryScopeEmpty)throw new Error('PartnerInventoryRequiresSeparateReview');
 const rights=await db.$queryRawUnsafe("SELECT c.relrowsecurity AS rls, has_table_privilege('anon',c.oid,'INSERT') AS anon_insert, has_table_privilege('authenticated',c.oid,'INSERT') AS authenticated_insert FROM pg_class c WHERE c.oid IN ('public.terms_acceptances'::regclass,'public.terms_notice_deliveries'::regclass)");
 if(rights.length!==2||rights.some(r=>!r.rls||r.anon_insert||r.authenticated_insert))throw new Error('AcceptanceTableAccessMismatch');
 const schema=await db.$queryRawUnsafe("SELECT has_schema_privilege('anon','public','CREATE') AS anon_create, has_schema_privilege('authenticated','public','CREATE') AS authenticated_create");
 if(schema[0]?.anon_create||schema[0]?.authenticated_create)throw new Error('PublicSchemaCreationNotRestricted');
 const before=await service.notificationPreview();
 let after=before;
 if(${publishNotices}){for(let i=0;i<100&&after.pending>0;i++){after=await service.notifyBatch();if(after.processed===0)break;}}
 console.log('TERMS_READINESS '+JSON.stringify({version:doc.version,sha256:doc.sha256,partnerFlagsDisabled:disabled,inventoryScopeEmpty,partnerCredentialConfigured,acceptanceRls:true,noticeReceiptRls:true,publicSchemaCreateRestricted:true,noticeChannel:'IN_APP',noticesBefore:before.notified,noticesAfter:after.notified,eligible:after.eligible,pending:after.pending}));
 if(${publishNotices}&&after.pending>0)process.exitCode=1;
}finally{await db.$disconnect();}})().catch(()=>{console.log('TERMS_READINESS '+JSON.stringify({error:'ReadinessVerificationFailed'}));process.exitCode=1;});`;
const command='node -e '+"'"+remote.replaceAll("'","'\\''")+"'";
const result=spawnSync('flyctl',['ssh','console','--app','carmazium-hjoh9w','--command',command],{encoding:'utf8',timeout:120000,maxBuffer:1024*1024});
const line=((result.stdout||'')+'\n'+(result.stderr||'')).split('\n').find(x=>x.startsWith('TERMS_READINESS '));
if(line)console.log(line);
if(!line||JSON.parse(line.slice(16)).error||result.status!==0){console.error('Terms readiness verification failed');process.exitCode=1;}
