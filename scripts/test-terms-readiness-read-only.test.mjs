import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { buildTermsReadinessRemote, verifyTermsReadiness } from './check-terms-readiness-on-fly.mjs';

const documentSource = readFileSync(new URL('../backend/src/terms/terms-document.ts', import.meta.url), 'utf8');
const document = JSON.parse(documentSource.split('export const TERMS_DOCUMENT = ')[1].trim().slice(0, -1));
const expectedHash = createHash('sha256').update(document).digest('hex');
const publicPage = '<h1>29 November 2026</h1><p>Failure to object does not grant new copyright permissions</p>';
const safeRights = () => Array.from({ length: 2 }, () => ({ rls: true, anon_insert: false, authenticated_insert: false }));
const safeSchema = () => [{ anon_create: false, authenticated_create: false }];

// Execute the actual generated Fly program with synthetic Prisma/Terms
// dependencies. No Fly process, public HTTP request or database is used.
async function executeRemote(overrides = {}) {
  const state = { queries: [], previews: 0, writes: 0, disconnected: 0, lines: [] };
  const process = { env: { ...overrides.env }, exitCode: 0 };
  const write = () => { state.writes += 1; throw new Error('Unexpected mutation'); };
  class PrismaService {
    async $queryRawUnsafe(sql) {
      state.queries.push(sql);
      assert.match(sql, /^SELECT /);
      if (sql.includes('pg_class')) {
        return Object.hasOwn(overrides, 'rights') ? overrides.rights : safeRights();
      }
      assert.match(sql, /has_schema_privilege/);
      return Object.hasOwn(overrides, 'schema') ? overrides.schema : safeSchema();
    }
    $executeRawUnsafe = write;
    $executeRaw = write;
    $transaction = write;
    async $disconnect() { state.disconnected += 1; }
  }
  class TermsService {
    document() { return { version: '2026-11-29', sha256: expectedHash, ...overrides.document }; }
    async notificationPreview() {
      state.previews += 1;
      if (overrides.previewError) throw new Error('Synthetic read failure');
      return Object.hasOwn(overrides, 'preview') ? overrides.preview : { eligible: 3, notified: 3, pending: 0 };
    }
    notify = write;
    notifyBatch = write;
    status = write;
    accept = write;
  }
  const require = name => {
    if (name === '/app/node_modules/reflect-metadata') return {};
    if (name === '/app/dist/prisma/prisma.service.js') return { PrismaService };
    if (name === '/app/dist/terms/terms.service.js') return { TermsService };
    throw new Error(`Unexpected module ${name}`);
  };
  await runInNewContext(buildTermsReadinessRemote(expectedHash), {
    require, process, console: { log: line => state.lines.push(line) },
  }, { timeout: 1000 });
  assert.equal(state.writes, 0, 'the verifier must never invoke a notice or database mutation');
  assert.equal(state.disconnected, 1, 'the verifier must release its database connection');
  return { ...state, status: process.exitCode, result: JSON.parse(state.lines.at(-1).slice('TERMS_READINESS '.length)) };
}

function runnerDependencies(overrides = {}) {
  const calls = { fetch: [], spawn: [], logs: [], errors: [] };
  const deps = {
    fetchImpl: async (...args) => {
      calls.fetch.push(args);
      if (overrides.fetchError) throw new Error('Synthetic HTTP failure');
      return { ok: overrides.pageOk ?? true, text: async () => overrides.page ?? publicPage };
    },
    spawnImpl: (...args) => {
      calls.spawn.push(args);
      return overrides.child ?? { status: 0, stdout: 'TERMS_READINESS {"readOnly":true,"pending":0}\n', stderr: '' };
    },
    log: line => calls.logs.push(line),
    error: line => calls.errors.push(line),
  };
  return { calls, deps };
}

test('verified zero-pending readiness retains all aggregate evidence and performs only reads', async () => {
  const run = await executeRemote();
  assert.equal(run.status, 0);
  assert.equal(run.previews, 1);
  assert.equal(run.queries.length, 2);
  assert.match(run.queries[0], /public\.terms_acceptances/);
  assert.match(run.queries[0], /public\.terms_notice_deliveries/);
  assert.deepEqual(run.result, {
    version: '2026-11-29', sha256: expectedHash, readOnly: true,
    partnerFlagsDisabled: true, inventoryScopeEmpty: true, partnerCredentialConfigured: false,
    acceptanceRls: true, noticeReceiptRls: true, publicSchemaCreateRestricted: true,
    noticeChannel: 'IN_APP', noticesBefore: 3, noticesAfter: 3, eligible: 3, pending: 0,
  });
});

test('pending notices fail release without notifying users or changing receipt counts', async () => {
  const run = await executeRemote({ preview: { eligible: 3, notified: 1, pending: 2 } });
  assert.equal(run.status, 1);
  assert.equal(run.previews, 1);
  assert.equal(run.result.pending, 2);
  assert.equal(run.result.noticesBefore, 1);
  assert.equal(run.result.noticesAfter, 1);
  assert.equal(run.result.readOnly, true);
});

for (const document of [{ version: 'old-version' }, { sha256: 'different-hash' }]) {
  test(`a deployed document mismatch fails before database reads: ${Object.keys(document)[0]}`, async () => {
    const run = await executeRemote({ document });
    assert.equal(run.status, 1);
    assert.equal(run.queries.length, 0);
    assert.equal(run.previews, 0);
    assert.equal(run.result.error, 'ReadinessVerificationFailed');
  });
}

for (const flag of ['PARTNER_API_ENABLED', 'PARTNER_API_SIMPLEDMS_ENABLED', 'PARTNER_API_SIMPLEDMS_PRODUCTION_APPROVED', 'PARTNER_API_SIMPLEDMS_ACCOUNT_TERMS_APPROVED']) {
  test(`the existing disabled-partner gate remains enforced: ${flag}`, async () => {
    const run = await executeRemote({ env: { [flag]: 'true' } });
    assert.equal(run.status, 1);
    assert.equal(run.queries.length, 0);
    assert.equal(run.previews, 0);
  });
}

test('partner inventory scope still requires separate review', async () => {
  const run = await executeRemote({ env: { PARTNER_API_SIMPLEDMS_LISTING_IDS: 'synthetic-listing' } });
  assert.equal(run.status, 1);
  assert.equal(run.queries.length, 0);
});

test('configured partner credentials are reported only as a boolean and do not activate a partner', async () => {
  const run = await executeRemote({ env: { PARTNER_API_SIMPLEDMS_KEY_SHA256: 'synthetic-test-marker' } });
  assert.equal(run.status, 0);
  assert.equal(run.result.partnerCredentialConfigured, true);
  assert.equal(run.result.partnerFlagsDisabled, true);
  assert.equal(run.lines.join('\n').includes('synthetic-test-marker'), false);
});

for (const index of [0, 1]) {
  for (const [field, invalidValue] of [['rls', false], ['anon_insert', true], ['authenticated_insert', true]]) {
    test(`each acceptance/notice table retains ${field} protection: table ${index + 1}`, async () => {
      const rights = safeRights();
      rights[index][field] = invalidValue;
      const run = await executeRemote({ rights });
      assert.equal(run.status, 1);
      assert.equal(run.previews, 0);
    });
  }
}

test('missing or malformed table privilege evidence fails closed', async () => {
  for (const rights of [[], safeRights().slice(0, 1), [{ rls: true }, { rls: true }]]) {
    const run = await executeRemote({ rights });
    assert.equal(run.status, 1);
    assert.equal(run.previews, 0);
  }
});

for (const role of ['anon_create', 'authenticated_create']) {
  test(`the public-schema CREATE restriction remains enforced for ${role}`, async () => {
    const run = await executeRemote({ schema: [{ ...safeSchema()[0], [role]: true }] });
    assert.equal(run.status, 1);
    assert.equal(run.previews, 0);
  });
}

test('missing or malformed public-schema privilege evidence fails closed', async () => {
  for (const schema of [[], [{}], [{ anon_create: false }]]) {
    const run = await executeRemote({ schema });
    assert.equal(run.status, 1);
    assert.equal(run.previews, 0);
  }
});

test('failed or malformed notice-count reads cannot be reported as zero pending', async () => {
  for (const overrides of [
    { previewError: true },
    { preview: { eligible: 3, notified: 3 } },
    { preview: { eligible: 3, notified: 3, pending: '0' } },
    { preview: { eligible: 3, notified: -1, pending: 0 } },
  ]) {
    const run = await executeRemote(overrides);
    assert.equal(run.status, 1);
    assert.equal(run.result.error, 'ReadinessVerificationFailed');
  }
});

test('the read-only runner always validates the public page before invoking the exact remote program', async () => {
  const run = await executeRemote();
  const { calls, deps } = runnerDependencies({ child: { status: run.status, stdout: run.lines.join('\n'), stderr: '' } });
  assert.equal(await verifyTermsReadiness(deps), 0);
  assert.deepEqual(calls.fetch, [['https://www.carmazium.com/terms']]);
  assert.equal(calls.spawn.length, 1);
  const [executable, args, options] = calls.spawn[0];
  assert.equal(executable, 'flyctl');
  assert.deepEqual(args.slice(0, 5), ['ssh', 'console', '--app', 'carmazium-hjoh9w', '--command']);
  const remote = args[5].slice("node -e '".length, -1).replaceAll("'\\''", "'");
  assert.equal(remote, buildTermsReadinessRemote(expectedHash));
  assert.equal(options.timeout, 120000);
  assert.deepEqual(calls.errors, []);
});

test('a publication flag is rejected before public HTTP or Fly access', async () => {
  const { calls, deps } = runnerDependencies();
  assert.equal(await verifyTermsReadiness({ ...deps, args: ['--publish-notices'] }), 1);
  assert.equal(calls.fetch.length, 0);
  assert.equal(calls.spawn.length, 0);
  assert.match(calls.errors[0], /read-only/);
});

for (const [name, overrides] of [
  ['failed HTTP', { pageOk: false }],
  ['missing effective date', { page: 'Failure to object does not grant new copyright permissions' }],
  ['missing rights wording', { page: '29 November 2026' }],
  ['network error', { fetchError: true }],
]) {
  test(`public-page verification still blocks Fly readiness: ${name}`, async () => {
    const { calls, deps } = runnerDependencies(overrides);
    assert.equal(await verifyTermsReadiness(deps), 1);
    assert.equal(calls.spawn.length, 0);
  });
}

test('the runner fails on pending notices even if the SSH process loses the nonzero remote status', async () => {
  const run = await executeRemote({ preview: { eligible: 2, notified: 1, pending: 1 } });
  const { deps } = runnerDependencies({ child: { status: 0, stdout: run.lines.join('\n'), stderr: '' } });
  assert.equal(await verifyTermsReadiness(deps), 1);
});

test('missing, malformed, error, non-read-only and failed child results fail closed', async () => {
  for (const child of [
    { status: 0, stdout: '' },
    { status: 0, stdout: 'TERMS_READINESS invalid-json' },
    { status: 0, stdout: 'TERMS_READINESS {"error":"ReadinessVerificationFailed"}' },
    { status: 0, stdout: 'TERMS_READINESS {"pending":0}' },
    { status: 1, stdout: 'TERMS_READINESS {"readOnly":true,"pending":0}' },
    { status: null, stdout: 'TERMS_READINESS {"readOnly":true,"pending":0}' },
  ]) {
    const { deps } = runnerDependencies({ child });
    assert.equal(await verifyTermsReadiness(deps), 1);
  }
});

test('backend CI exercises this read-only verifier and deploy no longer requests publication', () => {
  const workflow = readFileSync(new URL('../.github/workflows/backend-fly.yml', import.meta.url), 'utf8');
  const deployment = workflow.split('  deploy:')[1];
  assert.match(workflow, /run: node --test scripts\/test-terms-readiness-read-only\.test\.mjs/);
  assert.match(deployment, /run: node scripts\/check-terms-readiness-on-fly\.mjs\s*$/m);
  assert.doesNotMatch(deployment, /check-terms-readiness-on-fly\.mjs --publish-notices/);
});
