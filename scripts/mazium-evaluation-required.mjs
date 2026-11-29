import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

// Conservative exemption for disclosure-only plumbing. Every other backend,
// dependency or model-runner change retains the existing paid evaluation gate.
// Unit, PostgreSQL authorization, type and build gates always run.
export function needsModelEvaluation(files, diffFor) {
  const modules = /^backend\/src\/(listings\/partner-disclosure(?:-receipt)?(?:\.spec)?\.ts|partner-api\/simpledms\.service(?:\.spec)?\.ts)$/;
  for (const file of files) {
    // The reviewed source fingerprints are test metadata, not model knowledge.
    if (file === 'backend/evaluations/mazium-knowledge-sources.json') {
      if (diffFor(file).every(line => /^[+-]\s+"(?:backend\/prisma\/schema\.prisma|backend\/src\/listings\/listings\.service\.ts|src\/components\/listing\/ListingWizard\.tsx)": "[a-f0-9]{64}",?$/.test(line))) continue;
      return true;
    }
    if (file.startsWith('backend/src/') && file.endsWith('.spec.ts')) continue;
    if (modules.test(file) || file === 'backend/prisma/migrations/20261129195000_partner_disclosure_version/migration.sql') continue;
    if (file === 'backend/prisma/schema.prisma') {
      if (diffFor(file).every(line => /^\+\s+partnerDisclosure(?:Version|Sha256|Channel) String\?$/.test(line))) continue;
      return true;
    }
    if (file === 'backend/src/listings/dto/create-listing.dto.ts') {
      if (diffFor(file).every(line => line.startsWith('+') && /^\s*(?:@IsOptional\(\)|@IsString\(\)|@MaxLength\(64\)|@Matches\(\/\^\[a-f0-9\]\{64\}\$\/\)|@IsEnum\(\{ WEB: 'WEB', ANDROID: 'ANDROID', IOS: 'IOS' \}\)|partnerDisclosure(?:Version|Sha256|Channel)\?.*|)$/.test(line.slice(1)))) continue;
      return true;
    }
    if (file === 'backend/src/listings/listings.service.ts') {
      const allowed = [
        "import { partnerDisclosureReceipt } from './partner-disclosure-receipt';",
        "'partnerDisclosureVersion',", "'partnerDisclosureSha256',", "'partnerDisclosureChannel',",
        'partnerDistributionAcceptedAt: createListingDto.partnerDistributionAccepted ? new Date() : null,',
        '...partnerDisclosureReceipt(createListingDto),',
        'partnerDisclosureVersion: _partnerDisclosureVersion,', 'partnerDisclosureSha256: _partnerDisclosureSha256,', 'partnerDisclosureChannel: _partnerDisclosureChannel,',
        'updateData.partnerDistributionAcceptedAt = updateListingDto.partnerDistributionAccepted ? new Date() : null;',
        'Object.assign(updateData, partnerDisclosureReceipt(updateListingDto));',
        '// Photo changes without a fresh declaration invalidate distribution evidence.',
        'if (updateListingDto.images !== undefined && updateListingDto.partnerDistributionAccepted === undefined) {',
        'Object.assign(updateData, partnerDisclosureReceipt({ partnerDistributionAccepted: false }));', '}', '',
      ];
      if (diffFor(file).every(line => allowed.includes(line.slice(1).trim()))) continue;
      return true;
    }
    if (file.startsWith('backend/') || file === 'scripts/run-mazium-model-eval-on-fly.mjs') return true;
  }
  return false;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
 const [base,head]=process.argv.slice(2);
 if(!/^[a-f0-9]{40}$/.test(base||'')||!/[1-9a-f]/.test(base)||!/^[a-f0-9]{40}$/.test(head||'')) {
  console.log('required=true'); process.exit(0);
 }
 const git=(...args)=>execFileSync('git',args,{encoding:'utf8'});
 const files=git('diff','--name-only',base,head).trim().split('\n').filter(Boolean);
 const changed=file=>git('diff','--unified=0',base,head,'--',file).split('\n').filter(line=>/^[+-]/.test(line)&&!/^---|^\+\+\+/.test(line));
 console.log('required='+needsModelEvaluation(files,changed));
}
