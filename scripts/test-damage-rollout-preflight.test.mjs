import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import {
  buildDamageRolloutRemote, runningApiMachineIds, verifiedMachineSummary, verifyDamageRollout,
} from './check-damage-rollout-on-fly.mjs';

const MACHINE = '1234abcd5678ef';
const OTHER_MACHINE = 'abcdef12345678';
const PREFIX = 'DAMAGE_ROLLOUT_MACHINE ';
const NOW = '2027-01-02T12:00:00.000Z';
const SECRET = 'synthetic-sensitive-value-never-print';
const moduleSource = readFileSync(new URL('../backend/src/damage/damage-model-version.ts', import.meta.url), 'utf8');
const exportedNames = [...moduleSource.matchAll(/^export (?:const|function) (\w+)/gm)].map(match => match[1]);
const executableModule = stripTypeScriptTypes(moduleSource)
  .replace(/^import \{ BadRequestException, ConflictException \} from '@nestjs\/common';\r?\n/m, '')
  .replace(/^export /gm, '') + '\n({' + exportedNames.join(',') + '});';

class FixedDate extends Date {
  constructor(...args) { super(...(args.length ? args : [NOW])); }
  static now() { return Date.parse(NOW); }
}
class ConflictException extends Error {
  getStatus() { return 409; }
}
class BadRequestException extends Error {
  getStatus() { return 400; }
}
const safeColumns = () => [
  { column_name: 'damageModelId', data_type: 'text', is_nullable: 'YES', column_default: null },
  { column_name: 'damageSchemaVersion', data_type: 'integer', is_nullable: 'YES', column_default: null },
];
const machine = (id = MACHINE, state = 'started', group = 'app', config = {}) => ({
  id, state, config: { metadata: { fly_process_group: group }, ...config },
});
const inactiveFlags = () => ({
  enabledExactlyTrue: false, activationConfigured: false, activationValidUtc: false,
  activationInFuture: false, effectiveActive: false,
});
const goodSummary = (id = MACHINE, overrides = {}) => ({
  machineId: id, readOnly: true, ready: true, boundaryRevision: 1, schemaReady: true,
  flags: inactiveFlags(), ...overrides,
});
const childResult = (body = goodSummary(), status = body.ready ? 0 : 1) => ({
  status, stdout: PREFIX + JSON.stringify(body) + '\n', stderr: SECRET,
});

// Execute the actual generated remote program and actual TypeScript contract
// with synthetic filesystem/Prisma dependencies. No Fly or database is accessed.
async function executeRemote(overrides = {}) {
  const state = { queries: [], writes: 0, disconnected: 0, constructors: 0, lines: [], moduleLoads: 0, envReads: [] };
  const values = Object.freeze({ FLY_MACHINE_ID: MACHINE, ...overrides.env });
  const env = new Proxy(values, {
    get(target, key) {
      assert.ok(['FLY_MACHINE_ID', 'DAMAGE_MODEL_V2_ENABLED', 'DAMAGE_MODEL_V2_ACTIVATED_AT'].includes(key));
      state.envReads.push(key);
      return target[key];
    },
    set() { state.writes += 1; throw new Error('Unexpected environment mutation'); },
    ownKeys() { throw new Error('Unexpected environment enumeration'); },
  });
  const process = { env, exitCode: 0 };
  const installed = runInNewContext(executableModule, {
    process, Date: FixedDate, ConflictException, BadRequestException,
  }, { timeout: 1000 });
  overrides.changeModule?.(installed);
  const write = () => { state.writes += 1; throw new Error('Unexpected database mutation'); };
  class PrismaService {
    constructor() { state.constructors += 1; }
    async $queryRawUnsafe(sql, ...params) {
      state.queries.push(sql);
      assert.equal(params.length, 0);
      assert.match(sql, /^SELECT /);
      if (overrides.queryError) throw new Error(SECRET);
      if (sql.includes('information_schema.columns')) {
        return Object.hasOwn(overrides, 'columns') ? overrides.columns : safeColumns();
      }
      assert.match(sql, /pg_type t JOIN pg_namespace n/);
      return Object.hasOwn(overrides, 'bodyType') ? overrides.bodyType : [{ motorhome: true }];
    }
    $executeRawUnsafe = write;
    $executeRaw = write;
    $transaction = write;
    async $disconnect() { state.disconnected += 1; }
  }
  const require = name => {
    if (name === 'node:fs') return {
      statSync(path) {
        assert.equal(path, '/app/dist/damage/damage-model-version.js');
        if (overrides.statError) throw Object.assign(new Error(SECRET), { code: overrides.statError });
        if (overrides.missingModule) throw Object.assign(new Error('Missing'), { code: 'ENOENT' });
        return { isFile: () => overrides.isFile ?? true };
      },
    };
    if (name === '/app/node_modules/reflect-metadata') return {};
    if (name === '/app/dist/damage/damage-model-version.js') {
      state.moduleLoads += 1;
      if (overrides.moduleLoadError) throw new Error(SECRET);
      return installed;
    }
    if (name === '/app/dist/prisma/prisma.service.js') return { PrismaService };
    throw new Error('Unexpected runtime dependency');
  };
  await runInNewContext(buildDamageRolloutRemote(MACHINE), {
    require, process, Date: FixedDate, console: { log: line => state.lines.push(line) },
  }, { timeout: 1000 });
  assert.equal(state.writes, 0);
  assert.equal(state.disconnected, state.constructors);
  assert.equal(state.lines.length, 1);
  assert.ok(!state.lines.join('\n').includes(SECRET));
  return { ...state, status: process.exitCode, result: JSON.parse(state.lines[0].slice(PREFIX.length)) };
}

function runner(overrides = {}) {
  const calls = { spawn: [], logs: [], errors: [] };
  const deps = {
    spawnImpl(command, args, options) {
      calls.spawn.push({ command, args, options });
      if (args[0] === 'machine') {
        return overrides.inventoryResult ?? {
          status: 0, stdout: JSON.stringify(overrides.machines ?? [machine()]), stderr: SECRET,
        };
      }
      const id = args[args.indexOf('--machine') + 1];
      return overrides.children?.[id] ?? childResult(goodSummary(id));
    },
    log: line => calls.logs.push(line),
    error: line => calls.errors.push(line),
  };
  return { calls, deps };
}

test('initial rollout requires nullable additive fields and MOTORHOME, with activation disabled', async () => {
  const run = await executeRemote({ missingModule: true });
  assert.equal(run.status, 0);
  assert.equal(run.moduleLoads, 0);
  assert.equal(run.queries.length, 2);
  assert.deepEqual(run.result, goodSummary(MACHINE, { boundaryRevision: null }));
  assert.match(run.queries[0], /table_schema = 'public' AND table_name = 'listings'/);
  assert.match(run.queries[1], /t\.typname = 'body_type' AND e\.enumlabel = 'MOTORHOME'/);
});

for (const [label, timestamp, valid, future] of [
  ['missing', undefined, false, false],
  ['malformed', 'not-a-date', false, false],
  ['invalid calendar', '2027-02-30T00:00:00Z', false, false],
  ['past', '2026-12-31T00:00:00Z', true, false],
  ['future', '2027-01-03T00:00:00Z', true, true],
]) {
  test('initial enabled flag blocks regardless of activation timestamp: ' + label, async () => {
    const run = await executeRemote({ missingModule: true, env: {
      DAMAGE_MODEL_V2_ENABLED: 'true', DAMAGE_MODEL_V2_ACTIVATED_AT: timestamp,
    } });
    assert.equal(run.status, 1);
    assert.equal(run.result.error, 'InitialActivationMustBeDisabled');
    assert.equal(run.result.flags.activationValidUtc, valid);
    assert.equal(run.result.flags.activationInFuture, future);
    assert.equal(run.result.flags.effectiveActive, valid && !future);
  });
}

for (const [label, timestamp, enabled, valid, future, active] of [
  ['valid past', '2026-12-31T00:00:00Z', 'true', true, false, true],
  ['valid now', NOW, 'true', true, false, true],
  ['fractional past', '2026-12-31T00:00:00.1Z', 'true', true, false, true],
  ['valid future', '2027-01-03T00:00:00Z', 'true', true, true, false],
  ['invalid calendar', '2027-02-30T00:00:00Z', 'true', false, false, false],
  ['timezone offset', '2026-12-31T00:00:00+00:00', 'true', false, false, false],
  ['missing', undefined, 'true', false, false, false],
  ['disabled', '2026-12-31T00:00:00Z', 'false', true, false, false],
  ['non-exact flag', '2026-12-31T00:00:00Z', 'TRUE', true, false, false],
]) {
  test('completed compatible boundary reports effective flags without blocking later rollout: ' + label, async () => {
    const run = await executeRemote({ env: {
      DAMAGE_MODEL_V2_ENABLED: enabled, DAMAGE_MODEL_V2_ACTIVATED_AT: timestamp,
    } });
    assert.equal(run.status, 0);
    assert.equal(run.moduleLoads, 1);
    assert.deepEqual(run.result.flags, {
      enabledExactlyTrue: enabled === 'true', activationConfigured: !!timestamp,
      activationValidUtc: valid, activationInFuture: future, effectiveActive: active,
    });
    assert.equal(run.result.boundaryRevision, 1);
  });
}

for (const revision of [undefined, null, 0, 2, '1']) {
  test('present intermediate or unknown boundary revision fails: ' + String(revision), async () => {
    const run = await executeRemote({ changeModule: module => { module.DAMAGE_CLIENT_BOUNDARY_REVISION = revision; } });
    assert.equal(run.status, 1);
    assert.equal(run.result.error, 'InstalledBoundaryRevisionUnknown');
    assert.equal(run.queries.length, 0);
  });
}

for (const [label, changeModule] of [
  ['missing function', module => { delete module.assertDamageWriteEnvelope; }],
  ['unsafe read', module => { module.supportsDamageRead = () => true; }],
  ['read assertion omitted', module => { module.assertCompatibleDamageRead = () => {}; }],
  ['discovery filter omitted', module => { module.damageCompatibleListingWhere = () => ({}); }],
  ['write guard omitted', module => { module.assertDamageWriteEnvelope = () => {}; }],
  ['classification guard omitted', module => { module.assertDamageModelClassificationEdit = () => {}; }],
  ['inherited binding lost', module => { module.inheritedDamageModelBinding = () => ({}); }],
  ['legacy intent upgraded', module => { module.freshDamageModelBinding = () => ({ damageSchemaVersion: 2, damageModelId: 'motorcycle-v1' }); }],
  ['catalogue incomplete', module => {
    const original = module.getDamageModelCapabilities;
    module.getDamageModelCapabilities = now => ({ ...original(now), models: [] });
  }],
  ['activation capability inconsistent', module => {
    const original = module.getDamageModelCapabilities;
    module.getDamageModelCapabilities = now => ({ ...original(now), activeSchemaVersion: 2 });
  }],
]) {
  test('marker alone does not replace installed behavioral contract checks: ' + label, async () => {
    const run = await executeRemote({ changeModule });
    assert.equal(run.status, 1);
    assert.equal(run.result.error, 'InstalledBoundaryContractMismatch');
    assert.equal(run.queries.length, 0);
  });
}

for (const [label, overrides, code] of [
  ['wrong machine', { env: { FLY_MACHINE_ID: OTHER_MACHINE } }, 'MachineIdentityMismatch'],
  ['unknown filesystem result', { statError: 'EACCES' }, 'ReadOnlyInspectionFailed'],
  ['non-file module', { isFile: false }, 'InstalledBoundaryInspectionFailed'],
  ['module load failure', { moduleLoadError: true }, 'ReadOnlyInspectionFailed'],
  ['database read failure', { queryError: true }, 'ReadOnlyInspectionFailed'],
]) {
  test('unknown or failed machine inspection remains closed and sanitized: ' + label, async () => {
    const run = await executeRemote(overrides);
    assert.equal(run.status, 1);
    assert.equal(run.result.error, code);
    assert.equal(run.result.ready, false);
  });
}

for (const [label, columns] of [
  ['missing', []], ['malformed', null], ['one field', safeColumns().slice(0, 1)],
  ['duplicate field', [safeColumns()[0], safeColumns()[0]]],
  ['wrong SQL type', safeColumns().map(row => ({ ...row, data_type: 'text' }))],
  ['not nullable', safeColumns().map(row => ({ ...row, is_nullable: 'NO' }))],
  ['default backfill', safeColumns().map(row => ({ ...row, column_default: '1' }))],
  ['missing default metadata', safeColumns().map(row => {
    const copy = { ...row };
    delete copy.column_default;
    return copy;
  })],
]) {
  test('unsafe or incomplete additive schema blocks before deployment: ' + label, async () => {
    const run = await executeRemote({ columns });
    assert.equal(run.status, 1);
    assert.equal(run.result.error, 'AdditiveSchemaNotReady');
    assert.equal(run.queries.length, 1);
  });
}
for (const bodyType of [[], null, [{ motorhome: false }], [{ motorhome: 'true' }], [{}]]) {
  test('missing or malformed MOTORHOME enum evidence blocks: ' + JSON.stringify(bodyType), async () => {
    const run = await executeRemote({ bodyType });
    assert.equal(run.status, 1);
    assert.equal(run.result.error, 'AdditiveSchemaNotReady');
    assert.equal(run.queries.length, 2);
  });
}

test('inventory checks every started app machine and skips stopped machines and non-serving workers', () => {
  assert.deepEqual(runningApiMachineIds([
    machine(OTHER_MACHINE), machine('00001111222233', 'stopped', undefined),
    machine('33334444555566', 'started', 'worker'), machine(),
  ]), [MACHINE, OTHER_MACHINE].sort());
});
for (const [label, inventory] of [
  ['empty', []], ['malformed', {}], ['numeric id', [machine(12345678)]],
  ['duplicate id', [machine(), machine()]], ['invalid id', [machine('not-a-machine')]],
  ['missing process group', [machine(MACHINE, 'started', null)]],
  ['transitional API', [machine(MACHINE, 'starting')]],
  ['malformed services', [machine(MACHINE, 'started', 'app', { services: {} })]],
  ['unexpected serving process', [machine(), machine(OTHER_MACHINE, 'started', 'other', { services: [{ internal_port: 8080 }] })]],
  ['multi-container API', [machine(MACHINE, 'started', 'app', { containers: [{}] })]],
  ['malformed containers', [machine(MACHINE, 'started', 'app', { containers: {} })]],
  ['no running API', [machine(MACHINE, 'stopped')]],
]) {
  test('ambiguous machine inventory fails: ' + label, () => {
    assert.throws(() => runningApiMachineIds(inventory));
  });
}
test('remote program refuses untrusted or non-string machine selectors', () => {
  for (const id of [undefined, null, 12345678, '$(secret)', 'abc']) assert.throws(() => buildDamageRolloutRemote(id));
});

test('runner uses explicit documented machine selectors for every inspected API and prints only whitelist facts', () => {
  const { calls, deps } = runner({ machines: [machine(OTHER_MACHINE), machine()] });
  assert.equal(verifyDamageRollout(deps), 0);
  assert.deepEqual(calls.spawn[0].args, ['machine', 'list', '--app', 'carmazium-hjoh9w', '--json']);
  assert.equal(calls.spawn.length, 3);
  for (const [index, id] of [MACHINE, OTHER_MACHINE].sort().entries()) {
    const call = calls.spawn[index + 1];
    assert.equal(call.command, 'flyctl');
    assert.deepEqual(call.args.slice(0, 7), ['ssh', 'console', '--app', 'carmazium-hjoh9w', '--machine', id, '--command']);
    assert.ok(call.args[7].startsWith("node -e '"));
    assert.ok(call.options.timeout > 0);
  }
  assert.match(calls.logs.at(-1), /"inspectedMachines":2/);
  assert.equal(calls.errors.length, 0);
  assert.ok(!JSON.stringify(calls.logs).includes(SECRET));
});
test('sanitized failed inspection is reported while release still fails and no later machine is accessed', () => {
  const failed = { machineId: MACHINE, readOnly: true, ready: false, error: 'AdditiveSchemaNotReady', leak: SECRET };
  const { calls, deps } = runner({ machines: [machine(), machine(OTHER_MACHINE)], children: { [MACHINE]: childResult(failed) } });
  assert.equal(verifyDamageRollout(deps), 1);
  assert.equal(calls.spawn.length, 2);
  assert.deepEqual(JSON.parse(calls.logs[0].slice(PREFIX.length)), {
    machineId: MACHINE, readOnly: true, ready: false, error: 'AdditiveSchemaNotReady',
  });
  assert.equal(calls.logs.length, 1);
  assert.ok(!JSON.stringify([calls.logs, calls.errors]).includes(SECRET));
});
test('success and failure summaries discard unrecognized child fields and raw stderr', () => {
  assert.deepEqual(verifiedMachineSummary(childResult(goodSummary(MACHINE, { leak: SECRET })), MACHINE), goodSummary());
  for (const error of ['InitialActivationMustBeDisabled', 'MachineIdentityMismatch', 'InstalledBoundaryRevisionUnknown',
    'InstalledBoundaryContractMismatch', 'InstalledBoundaryInspectionFailed', 'ReadOnlyInspectionFailed']) {
    assert.deepEqual(verifiedMachineSummary(childResult({
      machineId: MACHINE, readOnly: true, ready: false, error, leak: SECRET,
    }), MACHINE), { machineId: MACHINE, readOnly: true, ready: false, error });
  }
});
for (const [label, child] of [
  ['SSH failure', { status: 255, stdout: SECRET }],
  ['timeout', { status: null, stdout: SECRET, error: new Error(SECRET) }],
  ['missing evidence', { status: 0, stdout: SECRET }],
  ['malformed JSON', { status: 0, stdout: PREFIX + '{' }],
  ['duplicate evidence', { status: 0, stdout: childResult().stdout.repeat(2) }],
  ['wrong machine', childResult(goodSummary(OTHER_MACHINE))],
  ['unknown revision', childResult(goodSummary(MACHINE, { boundaryRevision: 2 }))],
  ['no schema evidence', childResult(goodSummary(MACHINE, { schemaReady: undefined }))],
  ['inconsistent flags', childResult(goodSummary(MACHINE, { flags: { ...inactiveFlags(), effectiveActive: true } }))],
  ['initial activation enabled', childResult(goodSummary(MACHINE, { boundaryRevision: null, flags: { ...inactiveFlags(), enabledExactlyTrue: true } }))],
  ['unknown failure code', childResult({ machineId: MACHINE, readOnly: true, ready: false, error: SECRET })],
  ['success exit on failure evidence', childResult({ machineId: MACHINE, readOnly: true, ready: false, error: 'AdditiveSchemaNotReady' }, 0)],
  ['failure exit on success evidence', childResult(goodSummary(), 1)],
]) {
  test('unverifiable child evidence fails without exposing output: ' + label, () => {
    assert.throws(() => verifiedMachineSummary(child, MACHINE));
    const { calls, deps } = runner({ children: { [MACHINE]: child } });
    assert.equal(verifyDamageRollout(deps), 1);
    assert.equal(calls.logs.length, 0);
    assert.ok(!JSON.stringify(calls.errors).includes(SECRET));
  });
}
test('mutation arguments are rejected before any Fly access', () => {
  const { calls, deps } = runner();
  assert.equal(verifyDamageRollout({ ...deps, args: ['--enable'] }), 1);
  assert.equal(calls.spawn.length, 0);
});
test('unusable inventory never starts an SSH inspection or exposes raw output', () => {
  for (const inventoryResult of [
    { status: 1, stdout: SECRET, stderr: SECRET },
    { status: 0, stdout: SECRET },
    { status: 0, stdout: '[]' },
  ]) {
    const { calls, deps } = runner({ inventoryResult });
    assert.equal(verifyDamageRollout(deps), 1);
    assert.equal(calls.spawn.length, 1);
    assert.ok(!JSON.stringify([calls.logs, calls.errors]).includes(SECRET));
  }
});
test('existing release job runs this read-only check immediately before deploy and tests it on PRs', () => {
  const workflow = readFileSync(new URL('../.github/workflows/backend-fly.yml', import.meta.url), 'utf8');
  const preflight = workflow.indexOf('      - name: Verify damage schema and initial activation before deployment');
  const deployment = workflow.indexOf('      - name: Deploy existing Fly app');
  assert.ok(preflight > 0 && deployment > preflight);
  const interval = workflow.slice(preflight, deployment);
  assert.equal(interval.match(/      - name:/g).length, 1);
  assert.match(interval, /run: node scripts\/check-damage-rollout-on-fly\.mjs/);
  assert.match(interval, /FLY_API_TOKEN: \$\{\{ secrets\.FLY_API_TOKEN \}\}/);
  assert.match(workflow, /run: node --test scripts\/test-damage-rollout-preflight\.test\.mjs/);
  assert.equal(workflow.match(/- 'scripts\/check-damage-rollout-on-fly\.mjs'/g).length, 2);
  assert.equal(workflow.match(/- 'scripts\/test-damage-rollout-preflight\.test\.mjs'/g).length, 2);
  assert.match(workflow, /needs\.intelligence-evaluation\.result == 'success'/);
  assert.match(workflow, /needs\.runtime-security\.result == 'success'/);
});
