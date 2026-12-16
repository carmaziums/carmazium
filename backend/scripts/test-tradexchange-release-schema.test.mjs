import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const c = require('./tradexchange-release-schema.cjs');
const url = i => 'postgresql://qa:synthetic_only@127.0.0.1:5432/' + c.DATABASES[i];
function facts() {
  return { tables: c.TABLES.map(name => ({ name, rls: c.PRIVATE_TABLES.includes(name) })),
    columns: [{ table: 'marketplace_bookings', name: 'completionPolicyVersion', type: 'integer', required: true, default: '0' }],
    constraints: [{ table: 'service_customer_action_events', name: 'action_check', type: 'c', valid: true, definition: "CHECK (action='CUSTOMER_CHAT_READ')" }],
    indexes: [{ table: 'marketplace_completion_challenges', name: 'one_active', valid: true, definition: 'UNIQUE WHERE active' }],
    triggers: Object.entries(c.TRIGGERS).map(([name, [table, fn]]) => ({ name, table, function: fn, enabled: 'O', definition: name })),
    policies: [], publicGrants: [],
    sequenceAccess: ['service_offering_publications_sequence_seq', 'marketplace_booking_events_sequence_seq'].flatMap(name => ['anon', 'authenticated'].map(role => ({ name, role, access: false }))),
    exposure: c.TABLES.flatMap(table => ['anon', 'authenticated'].map(role => ({ table, role, table_access: false, column_access: false }))),
    functions: [{ name: 'reject_marketplace_history_change', definition: 'raises on update or delete' }] };
}
test('only the two exact loopback databases are accepted without leaking a rejected URL', () => {
  assert.equal(c.localTarget(url(0), 0).name, c.DATABASES[0]);
  assert.equal(c.localTarget(url(1), 1).name, c.DATABASES[1]);
  for (const bad of [url(1), url(0).replace('127.0.0.1', 'localhost'), url(0).replace('127.0.0.1', 'db.example.com'),
    url(0).replace(':5432', ':5433'), url(0).replace('qa:', 'postgres:'), url(0) + '?schema=public',
    url(0) + '#fragment', url(0) + '_other', url(0).replace('synthetic_only', ''), 'not-a-url']) {
    assert.throws(() => c.localTarget(bad, 0), error => !error.message.includes('synthetic_only') && /local|allowlisted/.test(error.message));
  }
});
test('candidate migration additions, omissions and duplicates require explicit review', () => {
  const list = c.CANDIDATE.map(n => 'backend/prisma/migrations/' + n + '/migration.sql');
  c.assertMigrationList(list);
  for (const changed of [list.slice(1), [...list, list[0]], [...list, 'backend/prisma/migrations/new/migration.sql']])
    assert.throws(() => c.assertMigrationList(changed), /manifest/);
});
test('private document prefix retains public remediation but excludes external storage/auth SQL', () => {
  const sql = 'alter table public.service_case_entries add column "storagePath" text;\nupdate public.service_case_entries set url=null;\ninsert into storage.buckets (\nexternal\n';
  const prefix = c.publicManualSql('20260919_tradexchange_private_documents.sql', sql);
  assert.match(prefix, /set url=null/); assert.doesNotMatch(prefix, /storage.buckets/);
  assert.throws(() => c.publicManualSql('20260919_tradexchange_private_documents.sql', 'changed'), /boundary/);
  assert.equal(c.publicManualSql('other.sql', sql), sql);
});
for (const [name, mutate] of [
  ['missing table', f => { f.tables = f.tables.filter(t => t.name !== 'marketplace_bookings'); }],
  ['disabled RLS', f => { f.tables.find(t => t.name === 'service_case_entries').rls = false; }],
  ['public privilege', f => { f.publicGrants.push({ table: 'service_settlement_operations', privilege: 'SELECT' }); }],
  ['column privilege', f => { f.exposure.find(t => t.table === 'service_case_entries' && t.role === 'authenticated').column_access = true; }],
  ['missing client role', f => { f.exposure = f.exposure.filter(t => t.role !== 'anon'); }],
  ['unexpected row policy', f => { f.policies.push({ table: 'marketplace_bookings', name: 'expose', qual: 'true' }); }],
  ['disabled trigger', f => { f.triggers[0].enabled = 'D'; }],
  ['wrong trigger function', f => { f.triggers[0].function = 'unrelated_trigger'; }],
  ['unvalidated constraint', f => { f.constraints[0].valid = false; }],
  ['missing private sequence', f => { f.sequenceAccess = []; }],
  ['private sequence grant', f => { f.sequenceAccess[0].access = true; }],
  ['invalid index', f => { f.indexes[0].valid = false; }],
]) test('preflight rejects ' + name, () => {
  const changed = facts(); mutate(changed); assert.throws(() => c.validateSchema(changed));
});
test('restore/preflight compares constraint expressions, column contracts and trigger function bodies', () => {
  const expected = facts(); c.assertSameSchema(expected, structuredClone(expected));
  for (const change of [
    f => { f.constraints[0].definition = 'CHECK (true)'; },
    f => { f.columns[0].required = false; },
    f => { f.indexes[0].definition = 'nonunique index'; },
    f => { f.functions[0].definition = 'returns without rejecting'; },
  ]) {
    const actual = structuredClone(expected); change(actual);
    assert.throws(() => c.assertSameSchema(expected, actual), /Schema drift/);
  }
});
test('SQL value/identifier quoting treats user-like strings as data', () => {
  assert.equal(c.literal("x';DROP TABLE t;--"), "'x'';DROP TABLE t;--'");
  assert.equal(c.identifier('x";DROP TABLE t;--'), '"x"";DROP TABLE t;--"');
});

test('compact schema fingerprint retains semantic drift detection without catalog OIDs or row data', () => {
  const original = facts(), expected = c.schemaFingerprint(original);
  c.assertSchemaFingerprint(expected, structuredClone(original));
  assert.ok(Object.values(expected).every(v => v.count >= 0 && /^[a-f0-9]{64}$/.test(v.sha256)));
  const changed = structuredClone(original); changed.functions[0].definition = 'silently accepts updates';
  assert.throws(() => c.assertSchemaFingerprint(expected, changed), /Schema drift in functions/);
  assert.throws(() => c.assertSchemaFingerprint({}, original), /categories changed/);
});
test('review provenance preflight rejects each known ambiguity without choosing historical winners', () => {
  const valid = { ambiguous: false, self_review: false, identity_conflict: false };
  c.assertReviewProvenance(() => JSON.stringify([valid]));
  for (const key of Object.keys(valid)) {
    assert.throws(() => c.assertReviewProvenance(() => JSON.stringify([{ ...valid, [key]: true }])), /provenance requires reconciliation/);
  }
});

test('inherited libpq service and host-address settings cannot redirect local subprocesses', () => {
  const inherited = { PATH: 'keep', PGHOST: 'remote', PGHOSTADDR: '203.0.113.1', PGPORT: '6432', PGUSER: 'production',
    PGSERVICE: 'production', PGSERVICEFILE: 'external.conf', PGPASSFILE: 'external-passwords', PGOPTIONS: '-c default_transaction_read_only=off', pgHostAddr: '203.0.113.2' };
  const env = c.localPostgresEnv(inherited, c.localTarget(url(0), 0), true);
  assert.equal(env.PATH, 'keep'); assert.equal(env.PGHOST, '127.0.0.1'); assert.equal(env.PGHOSTADDR, '127.0.0.1');
  assert.equal(env.PGPORT, '5432'); assert.equal(env.PGUSER, 'qa'); assert.equal(env.PGPASSWORD, 'synthetic_only');
  assert.equal(env.PGOPTIONS, '-c timezone=UTC -c default_transaction_read_only=on');
  for (const key of ['PGSERVICE', 'PGSERVICEFILE', 'PGPASSFILE', 'pgHostAddr']) assert.equal(Object.hasOwn(env, key), false);
  assert.equal(inherited.PGHOSTADDR, '203.0.113.1');
});
