import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';

// Conservative exemption for disclosure-only plumbing and the exact reviewed
// security refresh below. AI source, OpenAI SDK, prompts and knowledge are unchanged.
const reviewedSecurityRefresh = {
  "backend/package.json": {
    "before": "caa9c075afa367bebd93d15deed8dc1f7490dfa172f5b52b37a5681f761be553",
    "after": "dc3d99ed5f971d3dd7fb3d65f3417a55b1d5cc900512eeb3a16d56de66b14998"
  },
  "backend/package-lock.json": {
    "before": "2ad8e68d554a256ccaed0615989997f8664174f7c5d98b42adec32d2a5063b2e",
    "after": "11d2bc0aaa825269c6edeb42dc4cd00b2bbf9975d591e7fb6c35c4eb4c79d334"
  },
  "backend/Dockerfile": {
    "before": "bc83fdf17664d65f893b9bd0b1849b04ed12e989a54159fe73552805b60c019a",
    "after": "ef26f1ee3bb1d17927df3e4496afac61af949dfd2068800bf4f4e0ad50f81360"
  },
  "backend/scripts/security-runtime-compatibility.cjs": {
    "before": null,
    "after": "8a2beed053dfc79a2326f6347152fc0107144a9f852adaf38225563987ab43af"
  }
};
export function reviewedSecurityFiles(contentFor) {
  const digest = value => value === null ? null : createHash('sha256').update(value).digest('hex');
  return new Set(Object.entries(reviewedSecurityRefresh).filter(([file, expected]) =>
    digest(contentFor('before', file)) === expected.before &&
    digest(contentFor('after', file)) === expected.after).map(([file]) => file));
}
// Exact reviewed non-AI account-permission changes. Unrecognised edits to
// shared listing/referral code continue to require the usual evaluation gate.
const reviewedAccountPermissionRefresh = {
  "backend/src/listings/account-partner-permission.ts": {
    "before": "d9f0f3dc56a62812f4c9e1d573ddc8f84a74aa7541b52674b67bcd68dcb135e2",
    "after": "0d90fa164183d02dd4d069fc237faeb6cbe6f4c35789cf977e6e869ff85b10ab"
  },
  "backend/src/listings/listings.service.ts": {
    "before": "a01ffa52ced5e95a0e1efa5e347c9f95be9ce3a70a1a7c6033fce32aa5d7cc9b",
    "after": "46fe94356bbc94fcb322b4ed00dddd4c26e86b6d2b7daa8948b1bf48c54d3d1d"
  },
  "backend/src/partner-api/simpledms-referral.service.ts": {
    "before": "f299ecbaedc99a3faa053f27821188d63698869ac6dbee925774a6cd389d56b5",
    "after": "60f5fa0ccc9f9cf08a6c392f31369a6bf7c66fcd2eba690a4c31685c80842664"
  }
};
export function reviewedAccountPermissionFiles(contentFor) {
  const digest = value => value === null ? null : createHash('sha256').update(value).digest('hex');
  return new Set(Object.entries(reviewedAccountPermissionRefresh).filter(([file, expected]) =>
    digest(contentFor('before', file)) === expected.before &&
    digest(contentFor('after', file)) === expected.after).map(([file]) => file));
}
// Exact reviewed controlled-inventory restriction; no model or prompt changes.
const reviewedControlledInventoryRefresh = {
  "backend/src/listings/account-partner-permission.ts": {
    "before": "0d90fa164183d02dd4d069fc237faeb6cbe6f4c35789cf977e6e869ff85b10ab",
    "after": "2ace214c8713df65842c26207686e4be898121782525097e76bb94506ed110de"
  },
  "backend/src/partner-api/simpledms-referral.service.ts": {
    "before": "60f5fa0ccc9f9cf08a6c392f31369a6bf7c66fcd2eba690a4c31685c80842664",
    "after": "f4d00e0dd1321e2743342de028d9e79ac2f6b0014e297faabfb18e8992ad9bf1"
  }
};
export function reviewedControlledInventoryFiles(contentFor) {
  const digest = value => value === null ? null : createHash('sha256').update(value).digest('hex');
  return new Set(Object.entries(reviewedControlledInventoryRefresh).filter(([file, expected]) =>
    digest(contentFor('before', file)) === expected.before &&
    digest(contentFor('after', file)) === expected.after).map(([file]) => file));
}
// Exact reviewed source-notice changes; no AI model or prompt changes.
const reviewedSourceNoticeRefresh = {
  "backend/src/listings/account-partner-permission.ts": {
    "before": "2ace214c8713df65842c26207686e4be898121782525097e76bb94506ed110de",
    "after": "2fd158ed742a1a1ee37cb3f707b869c7a4f0fbc4fe4fc9fce05b34805eba2a55"
  },
  "backend/src/listings/listings.service.ts": {
    "before": "46fe94356bbc94fcb322b4ed00dddd4c26e86b6d2b7daa8948b1bf48c54d3d1d",
    "after": "e83d4e2bfd875454d9dfa49071ca23f55c77af4a51abf46d6f10da1c9ca6b2e5"
  }
};
export function reviewedSourceNoticeFiles(contentFor) {
  const digest = value => value === null ? null : createHash('sha256').update(value).digest('hex');
  return new Set(Object.entries(reviewedSourceNoticeRefresh).filter(([file, expected]) =>
    digest(contentFor('before', file)) === expected.before &&
    digest(contentFor('after', file)) === expected.after).map(([file]) => file));
}
// Exact reviewed read-only commercial reporting changes. No AI prompt, model,
// knowledge, account tool, dependency or runtime behavior is changed. Keep all
// unit, authorization, PostgreSQL and build gates mandatory.
const reviewedCommercialReporting = {
  "backend/src/admin/admin.controller.ts": {
    "before": "b45767e52f91b61362a4156efe382dc69eb48f483d97a96d58d08351ef175705",
    "after": "1c34c38223e4e15220117c116e2b8f9a1a1db083dab3849a5d9cfc6f8c5e55cf"
  },
  "backend/src/admin/admin.service.ts": {
    "before": "f8e7404f056235527b9715225279c10eb1779d63b77e8345801f579801bedf43",
    "after": "6e725d82d2fc854c04cdab7fff5d671be750b3244415568cf230625c25dec4ae"
  },
  "backend/src/admin/commercial-performance.ts": {
    "before": null,
    "after": "05d10174bfffe56f0882d257797f4b369740be9131626b9ebdbe44afbded1e0e"
  }
};
export function reviewedCommercialReportingFiles(contentFor) {
  const digest = value => value === null ? null : createHash('sha256').update(value).digest('hex');
  return new Set(Object.entries(reviewedCommercialReporting).filter(([file, expected]) =>
    digest(contentFor('before', file)) === expected.before &&
    digest(contentFor('after', file)) === expected.after).map(([file]) => file));
}
// Exact reviewed email delivery and accounting classification changes. Model prompts,
// tools and knowledge are unchanged; dependency, runtime and offline checks remain required.
const reviewedEmailDelivery = {
  "backend/package-lock.json": {
    "before": "11d2bc0aaa825269c6edeb42dc4cd00b2bbf9975d591e7fb6c35c4eb4c79d334",
    "after": "7439fb2253dd8d815735da36cd4c718f580dacf8534ec299331f3d75635c7f34"
  },
  "backend/package.json": {
    "before": "dc3d99ed5f971d3dd7fb3d65f3417a55b1d5cc900512eeb3a16d56de66b14998",
    "after": "f727a92ecd328404a554abe41c41d1b06e473c7a8e369ed68984843b38986fc3"
  },
  "backend/src/admin/commercial-performance.ts": {
    "before": "05d10174bfffe56f0882d257797f4b369740be9131626b9ebdbe44afbded1e0e",
    "after": "b5ab9422388129724f1d5db2146c352ada1ffbd4cb74ff203738f93b774999ea"
  },
  "backend/src/auth/auth.controller.ts": {
    "before": "79496fae5d353d78a53969a221ff0126dd9e5ba082dac01b29a038ce54ed8396",
    "after": "b1ce84f0a3f5c55af12c56d699ac915fa0599c0c672fba1357ebd417e843c609"
  },
  "backend/src/auth/auth.service.ts": {
    "before": "47e68e74a5990eebdc11c47bd6e8b0351ed42af0fe12e5c630baad347508ec93",
    "after": "249c285373176126dbd5482cc4109f0e906637aedaad68f3fc32171ad44b8c49"
  },
  "backend/src/email/email.module.ts": {
    "before": "210355931e17763cb29086d83ce6c6c6940a3f88994f527af36a77e1d1b2aff7",
    "after": "dfce55048f7299cefef05d1db686444c8664efd04fcf5d3774a0f98afb527ef9"
  },
  "backend/src/email/email.service.ts": {
    "before": "e65d64d4df3f55d9e882051f2af88410f805f0a6c8efcac183704584914f31e9",
    "after": "8a13591a7575ea38d46035ccc7121297552f5e4c9ca6051771d2c39bc0cf255b"
  },
  "backend/src/tasks/marketplace-health.service.ts": {
    "before": "377da2bfebb15bf65a0207a7c13499b30da59a6aad2ccf6f2fbe0f68975af288",
    "after": "823cd43e4bef77a726856efdafe28f55d5aef2409bfeb0f1e0a47a9879921155"
  },
  "backend/prisma/manual-migrations/20261130_email_delivery_controls.sql": {
    "before": null,
    "after": "1e0eda0e3d1ba30eca119b4e59477f6ec9a4a54c150899f84b2533b8fada7406"
  },
  "backend/src/email/email-delivery-policy.ts": {
    "before": null,
    "after": "afc5254f8fc7c7a924f587889c0b3f786bc0a01b5482511511bb4607038bb8fe"
  },
  "backend/src/email/email-delivery.service.ts": {
    "before": null,
    "after": "9c87096d0eb5004f3a2fb011092742c0dfdd0c277075151be661502c5b890df0"
  },
  "backend/src/email/gmail-bounce-monitor.service.ts": {
    "before": null,
    "after": "c62e0a34b26e81d9c49319de29c2468120cc2b39aec46ac546fbc1b077f0be70"
  },
  "backend/src/email/gmail-delivery-report.ts": {
    "before": null,
    "after": "1e29c7881dd5a0b38443773184da09cab7c5c7d5199d5f2e31adf2ee56188896"
  }
};
export function reviewedEmailDeliveryFiles(contentFor) {
 const digest = value => value === null ? null : createHash('sha256').update(value).digest('hex');
 return new Set(Object.entries(reviewedEmailDelivery).filter(([file, expected]) =>
   digest(contentFor('before', file)) === expected.before && digest(contentFor('after', file)) === expected.after).map(([file]) => file));
}
// Exact reviewed account-notice plumbing (SD-ACCOUNT-20261203-1). No model,
// prompt, knowledge, AI tool or provider processing change. The existing AI
// listing tool selects an explicit unchanged field set. All offline build,
// security and PostgreSQL gates remain mandatory; any byte change loses this exemption.
const reviewedAccountNotice = {
  // Bilaterally approved account-notice switch only; all AI settings are unchanged.
  "backend/fly.toml": {
    "before": "abe8c9231fdfd75c3ee5453763cadffd8f6e9417a363a590dbdbf1590f61c2cd",
    "after": "96cc239ebc468eda0507caf2127bc4a5079f7b0131ae9a7303fa627ed94d59c7"
  },
  "backend/.env.example": {
    "before": "f85a2965f71f426649a88732656ce28251d277f320a505c8deb7d2340458f615",
    "after": "945ed7b07a8c0585416ae88d7ba17cfad2e3a244057781c13bc7bdc403b298e4"
  },
  "backend/prisma/migrations/20261203170000_account_partner_notice/migration.sql": {
    "before": null,
    "after": "980fee398e2e12f79a3b68974f254b282103c8a9b7a12e12dda34896d8c1f354"
  },
  "backend/prisma/schema.prisma": {
    "before": "fc5404cb564dd787d152659a2eae96a5802e72c4d2ca4f33485210b0c649bd80",
    "after": "68a901d3589857ef9a2bfd863d6bcad51116f3827700e5e056b3ab59c93cc309"
  },
  "backend/src/admin/admin.service.ts": {
    "before": "6e725d82d2fc854c04cdab7fff5d671be750b3244415568cf230625c25dec4ae",
    "after": "d0993f72ff55f7b84e3c39d123cde2799f775ce95b8dc8c98c736a395438520a"
  },
  "backend/src/listings/account-partner-permission.ts": {
    "before": "2fd158ed742a1a1ee37cb3f707b869c7a4f0fbc4fe4fc9fce05b34805eba2a55",
    "after": "b863aeb676c1726ccd85e3596e7838b04962b8c4a621809eab339599889ee3eb"
  },
  "backend/src/listings/listings.service.ts": {
    "before": "b7dbe57d04615ed526872ff6d4470fea164588b834bc8c4ef56ce5734d4644f6",
    "after": "858838c560703a3dc62fa9356a24bf4823d205875152cc7f9978d1374a8b844a"
  },
  "backend/src/partner-api/simpledms-referral.service.ts": {
    "before": "f4d00e0dd1321e2743342de028d9e79ac2f6b0014e297faabfb18e8992ad9bf1",
    "after": "7e47f980d9770e5e096200916f037b5c4eb3bec16c79f6b7bdfd3efa18d81ae0"
  },
  "backend/src/terms/account-partner-notice.ts": {
    "before": null,
    "after": "516fe963f489fd06a263e0e59daf0ef8d2b5329f5331f1bb4134066f60484a0e"
  },
  "backend/src/terms/terms.controller.ts": {
    "before": "e990aecdb42d1197f8681a10482f3a63b29c4b19656f1a4b14c86c1e74f914b3",
    "after": "725c71d3e43c8ee5772e4b7491b4a7eae67ef26ecdba187244c5c79dcfb74d32"
  },
  "backend/src/terms/terms.service.ts": {
    "before": "7d3ee72f3e6dc2b2bd2b5f0f912b58dd93bda9658ae785755fcf58b5323b8b2c",
    "after": "53684efe334081241e02f5883a9e82f51e419390025d28b17d03795a9972ac84"
  }
};
export function reviewedAccountNoticeFiles(contentFor) {
  const digest = value => value === null ? null : createHash('sha256').update(value).digest('hex');
  return new Set(Object.entries(reviewedAccountNotice).filter(([file, expected]) =>
    digest(contentFor('before', file)) === expected.before &&
    digest(contentFor('after', file)) === expected.after).map(([file]) => file));
}
// Conservative exemption for disclosure-only plumbing. Every other backend,
// dependency or model-runner change retains the existing paid evaluation gate.
// Unit, PostgreSQL authorization, type and build gates always run.
// Exact non-AI request-deadline change. All offline security and build gates remain required.
const reviewedControlledTestDeadline = {
  "backend/src/partner-api/simpledms.guard.ts": {
    "before": "7a07108580e6a2a85eecbe0bee96c4e7997d55be1307173c68ffd2e64eea2021",
    "after": "ef3a61270e822f37e9323a8705d798ab430bfc347a1ca512caccc183d351fa40"
  }
};
export function reviewedControlledTestDeadlineFiles(contentFor) {
  const digest = value => value === null ? null : createHash('sha256').update(value).digest('hex');
  return new Set(Object.entries(reviewedControlledTestDeadline).filter(([file, expected]) =>
    digest(contentFor('before', file)) === expected.before &&
    digest(contentFor('after', file)) === expected.after).map(([file]) => file));
}
// Exact reviewed Phase One partner-only plumbing: no AI prompt, tool, provider,
// dependency or runtime flag changes. All offline gates remain mandatory.
const reviewedSimpleDmsPhaseOne = {
  "backend/prisma/schema.prisma": {
    "before": "68a901d3589857ef9a2bfd863d6bcad51116f3827700e5e056b3ab59c93cc309",
    "after": "a78af206e41d596065d8adf4248f29a26c939533e5be4ef877bfd2004f4918e3"
  },
  "backend/prisma/migrations/20261204180000_simpledms_observation_state/migration.sql": {
    "before": null,
    "after": "747e96164c03ffba6a16b0b7d2c357f531dde7e3d3ea4d3cf981de0ef7521e6d"
  },
  "backend/src/partner-api/simpledms.controller.ts": {
    "before": "00396f27ddfd2d1341fe34f58b2fec831f6f9ec7bfc92074db0c7f1d79e1ba4a",
    "after": "3f98714c70a1d9afa6493c82631e1ab55d5dd3aa2d8feb30e636a10b324aa837"
  },
  "backend/src/partner-api/simpledms-phase-one.ts": {
    "before": null,
    "after": "0f993a15d9fb4ccd136a80c8b5d00788812f5985ce3bb49ba180794f6c74352e"
  },
  "backend/scripts/test-simpledms-phase-one-postgres.cjs": {
    "before": null,
    "after": "336de9019316c32b5f87490660661ae7a0aee1c7d4be1c02c8f47235a477b2bf"
  }
};
export function reviewedSimpleDmsPhaseOneFiles(contentFor) {
  const digest = value => value === null ? null : createHash('sha256').update(value).digest('hex');
  return new Set(Object.entries(reviewedSimpleDmsPhaseOne).filter(([file, expected]) =>
    digest(contentFor('before', file)) === expected.before &&
    digest(contentFor('after', file)) === expected.after).map(([file]) => file));
}
export function needsModelEvaluation(files, diffFor, reviewed = new Set()) {
  const modules = /^backend\/src\/(listings\/partner-disclosure(?:-receipt)?(?:\.spec)?\.ts|partner-api\/simpledms\.service(?:\.spec)?\.ts)$/;
  for (const file of files) {
    if (reviewed.has(file)) continue;
    // The reviewed source fingerprints are test metadata, not model knowledge.
    if (file === 'backend/evaluations/mazium-knowledge-sources.json') {
      if (diffFor(file).every(line => /^[+-]\s+"(?:backend\/prisma\/schema\.prisma|backend\/src\/listings\/listings\.service\.ts|src\/components\/listing\/ListingWizard\.tsx|backend\/src\/admin\/admin\.controller\.ts|src\/components\/dashboard\/DashboardSidebar\.tsx|src\/app\/auctions\/page\.tsx)": "[a-f0-9]{64}",?$/.test(line) || /^[+-]\s+"reviewedAt": "\d{4}-\d{2}-\d{2}",$/.test(line))) continue;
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
 const content=(side,file)=>{try{return git('show',(side==='before'?base:head)+':'+file);}catch{return null;}};
 const reviewed=new Set([...reviewedSecurityFiles(content),...reviewedAccountPermissionFiles(content),...reviewedControlledInventoryFiles(content),...reviewedSourceNoticeFiles(content),...reviewedCommercialReportingFiles(content),...reviewedEmailDeliveryFiles(content),...reviewedAccountNoticeFiles(content),...reviewedControlledTestDeadlineFiles(content),...reviewedSimpleDmsPhaseOneFiles(content)]);
 console.log('required='+needsModelEvaluation(files,changed,reviewed));
}
