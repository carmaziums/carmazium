// Read-only pre-deploy inspection. Uses the existing Fly authentication in the
// runner; never prints raw machine inventories, environment values or stderr.
// CLI flags verified against official Fly documentation:
// https://docs.fly.io/flyctl/cmd/fly_machine_list
// https://docs.fly.io/flyctl/cmd/fly_ssh_console
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const APP = 'carmazium-hjoh9w';
const PREFIX = 'DAMAGE_ROLLOUT_MACHINE ';
const MACHINE_ID = /^[a-f0-9]{8,32}$/;
const SAFE_FAILURE_CODES = new Set([
  'MachineIdentityMismatch', 'InstalledBoundaryInspectionFailed', 'InstalledBoundaryRevisionUnknown',
  'InstalledBoundaryContractMismatch', 'AdditiveSchemaNotReady', 'InitialActivationMustBeDisabled',
  'ReadOnlyInspectionFailed',
]);
const REQUIRED_MODELS = [
  'sedan-v1', 'hatchback-v1', 'suv-v1', 'estate-v1', 'coupe-v1', 'convertible-v1',
  'mpv-v1', 'van-v1', 'pickup-v1', 'motorcycle-v1', 'campervan-v1', 'motorhome-v1',
  'caravan-v1', 'hgv-tractor-v1', 'hgv-box-v1', 'hgv-curtain-v1', 'hgv-flatbed-v1',
  'hgv-tipper-v1', 'hgv-tanker-v1', 'hgv-transporter-v1',
];

/** Unknown/transitional inventories fail instead of silently missing an API machine. */
export function runningApiMachineIds(machines) {
  if (!Array.isArray(machines) || !machines.length) throw new Error('Machine inventory unavailable');
  const seen = new Set();
  const ids = [];
  for (const machine of machines) {
    if (!machine || typeof machine.id !== 'string' || !MACHINE_ID.test(machine.id) || seen.has(machine.id)
      || typeof machine.state !== 'string') throw new Error('Unrecognised machine inventory');
    seen.add(machine.id);
    if (['stopped', 'suspended', 'destroyed'].includes(machine.state)) continue;
    const group = machine.config?.metadata?.fly_process_group;
    if (typeof group !== 'string' || !group) throw new Error('Machine process group unavailable');
    if (machine.config.services !== undefined && !Array.isArray(machine.config.services)) {
      throw new Error('Machine service inventory unavailable');
    }
    if (group !== 'app') {
      if (machine.config.services?.length) throw new Error('Unexpected serving process group');
      continue;
    }
    if (machine.state !== 'started') throw new Error('API machine is changing state');
    // The current deployment uses one container/process per Machine. A future
    // multi-container deployment needs an explicit reviewed container selector.
    if (machine.config.containers !== undefined
      && (!Array.isArray(machine.config.containers) || machine.config.containers.length)) {
      throw new Error('API container selection requires review');
    }
    ids.push(machine.id);
  }
  if (!ids.length) throw new Error('No running API machine to inspect');
  return ids.sort();
}

/** Inspect installed contracts and schema without starting Nest, timers or workers. */
export function buildDamageRolloutRemote(machineId) {
  if (typeof machineId !== 'string' || !MACHINE_ID.test(machineId)) throw new Error('Invalid machine ID');
  return String.raw`
const expectedMachineId = ${JSON.stringify(machineId)};
const prefix = ${JSON.stringify(PREFIX)};
const requiredModels = ${JSON.stringify(REQUIRED_MODELS)};
const fail = code => { throw new Error(code); };
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const conflict = operation => {
  try { operation(); } catch (error) { if (error?.getStatus?.() === 409) return; throw error; }
  fail('InstalledBoundaryContractMismatch');
};
const verifyBoundary = (installed, flags, now) => {
  if (installed.DAMAGE_CLIENT_BOUNDARY_REVISION !== 1) fail('InstalledBoundaryRevisionUnknown');
  for (const name of ['getDamageModelCapabilities','supportsDamageRead','assertCompatibleDamageRead',
    'damageCompatibleListingWhere','assertDamageWriteEnvelope','assertDamageModelClassificationEdit',
    'freshDamageModelBinding','inheritedDamageModelBinding']) {
    if (typeof installed[name] !== 'function') fail('InstalledBoundaryContractMismatch');
  }
  const capability = installed.getDamageModelCapabilities(now);
  if (!capability || capability.activeSchemaVersion !== (flags.effectiveActive ? 2 : 1)
    || !same(capability.supportedSchemaVersions, [1, 2]) || !Array.isArray(capability.models)) {
    fail('InstalledBoundaryContractMismatch');
  }
  const ids = capability.models.map(model => model?.id);
  if (ids.some(id => typeof id !== 'string' || !id) || new Set(ids).size !== ids.length
    || requiredModels.some(id => !ids.includes(id))) fail('InstalledBoundaryContractMismatch');
  const legacy = { damageSchemaVersion: null, damageModelId: null };
  const bike = { damageSchemaVersion: 2, damageModelId: 'motorcycle-v1', vehicleType: 'MOTORCYCLE' };
  const manual = { damageSchemaVersion: 2, damageModelId: null };
  const unknown = { damageSchemaVersion: 999, damageModelId: 'motorcycle-v1' };
  for (const [binding, header, expected] of [
    [legacy, undefined, true], [{ damageSchemaVersion: 1 }, undefined, true],
    [bike, undefined, false], [bike, '2', true], [bike, '3', false], [bike, '2, 2', false],
    [manual, undefined, false], [manual, '2', true], [unknown, '2', false],
    [{ damageSchemaVersion: 2 }, '2', false],
    [{ damageSchemaVersion: 2, damageModelId: '__unsupported_preflight__' }, '2', false],
  ]) {
    if (installed.supportsDamageRead(binding, header) !== expected) fail('InstalledBoundaryContractMismatch');
    if (expected) installed.assertCompatibleDamageRead(binding, header);
    else conflict(() => installed.assertCompatibleDamageRead(binding, header));
  }
  const legacyWhere = [{ damageSchemaVersion: null }, { damageSchemaVersion: 1 }];
  if (!same(installed.damageCompatibleListingWhere(), { OR: legacyWhere })
    || !same(installed.damageCompatibleListingWhere('3'), { OR: legacyWhere })
    || !same(installed.damageCompatibleListingWhere('2'), { OR: [...legacyWhere, {
      damageSchemaVersion: 2, OR: [{ damageModelId: null }, { damageModelId: { in: ids } }],
    }] })) fail('InstalledBoundaryContractMismatch');
  installed.assertDamageWriteEnvelope(legacy);
  installed.assertDamageWriteEnvelope(bike, { schemaVersion: 2, modelId: 'motorcycle-v1' });
  installed.assertDamageWriteEnvelope(manual, { schemaVersion: 2, modelId: null });
  conflict(() => installed.assertDamageWriteEnvelope(bike));
  conflict(() => installed.assertDamageWriteEnvelope(bike, { schemaVersion: 2, modelId: 'sedan-v1' }));
  conflict(() => installed.assertDamageWriteEnvelope(legacy, { schemaVersion: 2, modelId: 'motorcycle-v1' }));
  conflict(() => installed.assertDamageWriteEnvelope(unknown, { schemaVersion: 999, modelId: 'motorcycle-v1' }));
  conflict(() => installed.assertDamageModelClassificationEdit(bike, { vehicleType: 'CAR', bodyType: 'SEDAN' }));
  if (!same(installed.inheritedDamageModelBinding(bike), { damageSchemaVersion: 2, damageModelId: 'motorcycle-v1' })
    || !same(installed.freshDamageModelBinding('LEGACY', 'MOTORCYCLE', undefined, now), legacy)
    || !same(installed.freshDamageModelBinding(undefined, 'MOTORCYCLE', undefined, now), legacy)
    || !same(installed.freshDamageModelBinding('V2_FRESH', 'MOTORCYCLE', undefined, now),
      flags.effectiveActive ? { damageSchemaVersion: 2, damageModelId: 'motorcycle-v1' } : legacy)) {
    fail('InstalledBoundaryContractMismatch');
  }
};
(async () => {
  let db;
  try {
    if (process.env.FLY_MACHINE_ID !== expectedMachineId) fail('MachineIdentityMismatch');
    const now = new Date();
    const raw = process.env.DAMAGE_MODEL_V2_ACTIVATED_AT || '';
    const activatedAt = Date.parse(raw);
    const valid = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(raw)
      && Number.isFinite(activatedAt) && new Date(activatedAt).toISOString().slice(0, 19) === raw.slice(0, 19);
    const enabled = process.env.DAMAGE_MODEL_V2_ENABLED === 'true';
    const flags = {
      enabledExactlyTrue: enabled, activationConfigured: !!raw, activationValidUtc: valid,
      activationInFuture: valid && activatedAt > now.getTime(),
      effectiveActive: enabled && valid && activatedAt <= now.getTime(),
    };
    const modulePath = '/app/dist/damage/damage-model-version.js';
    let present = false;
    try {
      const stat = require('node:fs').statSync(modulePath);
      if (!stat.isFile()) fail('InstalledBoundaryInspectionFailed');
      present = true;
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
    require('/app/node_modules/reflect-metadata');
    if (present) verifyBoundary(require(modulePath), flags, now);
    const { PrismaService } = require('/app/dist/prisma/prisma.service.js');
    db = new PrismaService();
    const columns = await db.$queryRawUnsafe("SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'listings' AND column_name IN ('damageSchemaVersion', 'damageModelId') ORDER BY column_name");
    if (!Array.isArray(columns) || columns.length !== 2) fail('AdditiveSchemaNotReady');
    for (const [name, type] of [['damageSchemaVersion', 'integer'], ['damageModelId', 'text']]) {
      const matches = columns.filter(column => column.column_name === name);
      if (matches.length !== 1 || matches[0].data_type !== type || matches[0].is_nullable !== 'YES'
        || matches[0].column_default !== null) fail('AdditiveSchemaNotReady');
    }
    const bodyType = await db.$queryRawUnsafe("SELECT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace JOIN pg_enum e ON e.enumtypid = t.oid WHERE n.nspname = 'public' AND t.typname = 'body_type' AND e.enumlabel = 'MOTORHOME') AS motorhome");
    if (!Array.isArray(bodyType) || bodyType.length !== 1 || bodyType[0].motorhome !== true) fail('AdditiveSchemaNotReady');
    const ready = present || !enabled;
    console.log(prefix + JSON.stringify({ machineId: expectedMachineId, readOnly: true, ready,
      boundaryRevision: present ? 1 : null, schemaReady: true, flags,
      ...(ready ? {} : { error: 'InitialActivationMustBeDisabled' }),
    }));
    if (!ready) process.exitCode = 1;
  } catch (error) {
    const known = new Set(['MachineIdentityMismatch','InstalledBoundaryInspectionFailed','InstalledBoundaryRevisionUnknown',
      'InstalledBoundaryContractMismatch','AdditiveSchemaNotReady']);
    console.log(prefix + JSON.stringify({ machineId: expectedMachineId, readOnly: true, ready: false,
      error: known.has(error?.message) ? error.message : 'ReadOnlyInspectionFailed' }));
    process.exitCode = 1;
  } finally {
    if (db) await db.$disconnect();
  }
})().catch(() => { process.exitCode = 1; });
`;
}

/** Accept and print only the whitelisted facts produced by the exact inspector. */
export function verifiedMachineSummary(result, machineId) {
  if (typeof machineId !== 'string' || !MACHINE_ID.test(machineId)
    || ![0, 1].includes(result?.status) || result.error || typeof result.stdout !== 'string') {
    throw new Error('Machine inspection failed');
  }
  const lines = (result.stdout ?? '').split('\n').filter(line => line.startsWith(PREFIX));
  if (lines.length !== 1) throw new Error('Machine inspection evidence unavailable');
  const body = JSON.parse(lines[0].slice(PREFIX.length));
  if (result.status === 1 && body?.machineId === machineId && body.readOnly === true
    && body.ready === false && SAFE_FAILURE_CODES.has(body.error)) {
    return { machineId, readOnly: true, ready: false, error: body.error };
  }
  const flags = body?.flags;
  if (result.status !== 0 || body?.machineId !== machineId || body.readOnly !== true || body.ready !== true || body.schemaReady !== true
    || body.error || ![null, 1].includes(body.boundaryRevision) || !flags
    || ['enabledExactlyTrue','activationConfigured','activationValidUtc','activationInFuture','effectiveActive']
      .some(name => typeof flags[name] !== 'boolean')
    || (flags.activationValidUtc && !flags.activationConfigured)
    || (flags.activationInFuture && !flags.activationValidUtc)
    || flags.effectiveActive !== (flags.enabledExactlyTrue && flags.activationValidUtc && !flags.activationInFuture)
    || (body.boundaryRevision === null && flags.enabledExactlyTrue)) {
    throw new Error('Machine inspection evidence is incompatible');
  }
  return { machineId, readOnly: true, ready: true, boundaryRevision: body.boundaryRevision, schemaReady: true,
    flags: Object.fromEntries(['enabledExactlyTrue','activationConfigured','activationValidUtc','activationInFuture','effectiveActive']
      .map(name => [name, flags[name]])) };
}

export function verifyDamageRollout({ args = [], spawnImpl = spawnSync, log = console.log, error = console.error } = {}) {
  try {
    if (args.length) throw new Error('This read-only verifier accepts no mutation arguments');
    const inventory = spawnImpl('flyctl', ['machine', 'list', '--app', APP, '--json'], {
      encoding: 'utf8', timeout: 60000, maxBuffer: 4 * 1024 * 1024,
    });
    if (inventory?.status !== 0 || inventory.error) throw new Error('Machine inventory unavailable');
    const ids = runningApiMachineIds(JSON.parse(inventory.stdout));
    for (const id of ids) {
      const remote = buildDamageRolloutRemote(id);
      const command = 'node -e ' + "'" + remote.replaceAll("'", "'\\''") + "'";
      const result = spawnImpl('flyctl', ['ssh', 'console', '--app', APP, '--machine', id, '--command', command], {
        encoding: 'utf8', timeout: 120000, maxBuffer: 1024 * 1024,
      });
      const summary = verifiedMachineSummary(result, id);
      log(PREFIX + JSON.stringify(summary));
      if (!summary.ready) throw new Error('Machine inspection failed');
    }
    log('DAMAGE_ROLLOUT_PREFLIGHT ' + JSON.stringify({ readOnly: true, ready: true, inspectedMachines: ids.length }));
    return 0;
  } catch {
    // Child output may contain secrets or connection diagnostics. Never echo it.
    error('Damage rollout preflight failed. No data, machine or activation changes were made by this checker.');
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = verifyDamageRollout({ args: process.argv.slice(2) });
}
