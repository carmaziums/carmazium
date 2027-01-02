// Read-only verification of the existing Fly deployment. Outputs only
// aggregate counts and booleans. Notice delivery requires separate authority;
// this deployment check never creates receipts or customer notifications.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const PREFIX = 'TERMS_READINESS ';

export function buildTermsReadinessRemote(expectedHash) {
  return `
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
 if(rights.length!==2||rights.some(r=>r.rls!==true||r.anon_insert!==false||r.authenticated_insert!==false))throw new Error('AcceptanceTableAccessMismatch');
 const schema=await db.$queryRawUnsafe("SELECT has_schema_privilege('anon','public','CREATE') AS anon_create, has_schema_privilege('authenticated','public','CREATE') AS authenticated_create");
 if(schema.length!==1||schema[0].anon_create!==false||schema[0].authenticated_create!==false)throw new Error('PublicSchemaCreationNotRestricted');
 const notices=await service.notificationPreview();
 if(!['eligible','notified','pending'].every(k=>Number.isSafeInteger(notices[k])&&notices[k]>=0))throw new Error('NoticePreviewMismatch');
 console.log('TERMS_READINESS '+JSON.stringify({version:doc.version,sha256:doc.sha256,readOnly:true,partnerFlagsDisabled:disabled,inventoryScopeEmpty,partnerCredentialConfigured,acceptanceRls:true,noticeReceiptRls:true,publicSchemaCreateRestricted:true,noticeChannel:'IN_APP',noticesBefore:notices.notified,noticesAfter:notices.notified,eligible:notices.eligible,pending:notices.pending}));
 if(notices.pending!==0)process.exitCode=1;
}finally{await db.$disconnect();}})().catch(()=>{console.log('TERMS_READINESS '+JSON.stringify({error:'ReadinessVerificationFailed'}));process.exitCode=1;});`;
}

export async function verifyTermsReadiness({
  args = [],
  fetchImpl = globalThis.fetch,
  spawnImpl = spawnSync,
  log = console.log,
  error = console.error,
} = {}) {
  if (args.length) {
    error('Terms readiness is read-only and accepts no publication flags.');
    return 1;
  }

  try {
    const source = readFileSync(new URL('../backend/src/terms/terms-document.ts', import.meta.url), 'utf8');
    const document = JSON.parse(source.split('export const TERMS_DOCUMENT = ')[1].trim().slice(0, -1));
    const expectedHash = createHash('sha256').update(document).digest('hex');

    const response = await fetchImpl('https://www.carmazium.com/terms');
    const page = await response.text();
    if (!response.ok || !page.includes('29 November 2026') ||
        !page.includes('Failure to object does not grant new copyright permissions')) {
      throw new Error('PublicTermsMismatch');
    }

    const remote = buildTermsReadinessRemote(expectedHash);
    const command = 'node -e ' + "'" + remote.replaceAll("'", "'\\''") + "'";
    const result = spawnImpl('flyctl', ['ssh', 'console', '--app', 'carmazium-hjoh9w', '--command', command], {
      encoding: 'utf8', timeout: 120000, maxBuffer: 1024 * 1024,
    });
    const line = ((result.stdout || '') + '\n' + (result.stderr || '')).split('\n').find(value => value.startsWith(PREFIX));
    if (line) log(line);
    const readiness = line ? JSON.parse(line.slice(PREFIX.length)) : null;
    if (!readiness || readiness.error || readiness.readOnly !== true || readiness.pending !== 0 || result.status !== 0) {
      throw new Error('ReadinessVerificationFailed');
    }
    return 0;
  } catch {
    error('Terms readiness verification failed; this read-only check did not deliver notices.');
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await verifyTermsReadiness({ args: process.argv.slice(2) });
}
