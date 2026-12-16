'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');
const contract = require('./tradexchange-release-schema.cjs');
const root = path.resolve(__dirname, '../..'), backend = path.join(root, 'backend');
const { literal: l, identifier: id } = contract;
function main() {
  const targets = [contract.localTarget(process.env.TRADE_RELEASE_REHEARSAL_DATABASE_URL, 0),
    contract.localTarget(process.env.TRADE_RELEASE_RESTORE_DATABASE_URL, 1)];
  if (targets[0].password !== targets[1].password) throw Error('Rehearsal targets must use one local fixture identity.');
  const preflightOnly = process.argv.includes('--preflight-only');
  let temp;
  const owned = [], result = { date: '2026-12-05', scope: 'LOCAL_SYNTHETIC_RELEASE_REHEARSAL', success: false,
    baseSha: contract.BASE_SHA, productionTouched: false, externalCalls: 0, candidateDbPush: false };
  const bin = process.env.TRADE_RELEASE_PG_BIN;
  if (!bin || !fs.existsSync(path.join(bin, process.platform === 'win32' ? 'psql.exe' : 'psql'))) throw Error('Provide the installed local PostgreSQL17 bin directory.');
  const executable = name => path.join(bin, name + (process.platform === 'win32' ? '.exe' : ''));
  const env = contract.localPostgresEnv(process.env, targets[0], preflightOnly);
  function run(file, args, options = {}) {
    const p = spawnSync(file, args, { cwd: backend, env, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, ...options });
    if (p.status !== 0) throw Error(path.basename(file) + ' failed: ' + String(p.stderr || p.error || p.stdout).replaceAll(targets[0].password, '[redacted]').slice(-5000));
    return p.stdout?.trim() ?? '';
  }
  const args = db => ['-h', '127.0.0.1', '-p', '5432', '-U', 'qa', '-d', db];
  const query = (db, sql) => run(executable('psql'), [...args(db), '-X', '-A', '-t', '-q', '-v', 'ON_ERROR_STOP=1', '-f', '-'], { input: sql });
  const candidate = sql => query(targets[0].name, sql), restored = sql => query(targets[1].name, sql);
  const git = (...a) => run('git', ['-C', root, ...a]);
  const apply = (file, name) => {
    let sql = fs.readFileSync(file, 'utf8');
    if (name) sql = contract.publicManualSql(name, sql);
    candidate(sql);
    return { file: path.relative(root, file).replaceAll('\\', '/'), appliedSqlSha256: contract.sha256(sql) };
  };
  try {
    assert.match(query('postgres', 'SHOW server_version_num;'), /^17\d{4}$/);
    assert.equal(query('postgres', "SELECT count(*) FROM pg_roles WHERE rolname IN ('anon','authenticated') AND NOT rolcanlogin;"), '2', 'Use the existing local NOLOGIN client-role fixtures.');
    if (preflightOnly) {
      const argument = process.argv.indexOf('--contract');
      const file = argument < 0 ? path.join(root, 'docs/trade-exchange-v2/evidence/release-schema-rehearsal-local.json') : process.argv[argument + 1];
      const reference = JSON.parse(fs.readFileSync(file, 'utf8'));
      assert.equal(reference.success, true, 'A successful candidate-specific rehearsal contract is required.');
      assert.equal(reference.baseSha, contract.BASE_SHA);
      assert.deepEqual(reference.migrationHashes, contract.migrationManifest(root), 'Migration hashes changed.');
      assert.equal(reference.candidateSchemaSha256, contract.sha256(fs.readFileSync(path.join(backend, 'prisma/schema.prisma'))));
      contract.assertSchemaFingerprint(reference.schemaContract, contract.inspectSchema(candidate));
      contract.assertReviewProvenance(candidate);
      console.log(JSON.stringify({ preflight: 'PASS', readOnly: true, productionTouched: false }));
      return;
    }
    for (const t of targets) assert.equal(query('postgres', 'SELECT count(*) FROM pg_database WHERE datname=' + l(t.name) + ';'), '0', 'Refuse an existing database: ' + t.name);
    temp = fs.mkdtempSync(path.join(os.tmpdir(), 'trade-release-rehearsal-'));
    result.candidateSha = git('rev-parse', 'HEAD');
    result.migrationHashes = contract.migrationManifest(root);
    contract.assertMigrationList(git('diff', '--name-only', contract.BASE_SHA, '--', 'backend/prisma/migrations').split(/\r?\n/).filter(Boolean));
    const baselineSchema = git('show', contract.BASE_SHA + ':backend/prisma/schema.prisma');
    result.baseSchemaSha256 = contract.sha256(baselineSchema);
    result.candidateSchemaSha256 = contract.sha256(fs.readFileSync(path.join(backend, 'prisma/schema.prisma')));
    fs.writeFileSync(path.join(temp, 'schema.prisma'), baselineSchema);
    for (const t of targets) {
      run(executable('createdb'), ['-h', '127.0.0.1', '-p', '5432', '-U', 'qa', t.name]);
      owned.push(t.name);
    }
    // Only the empty owned baseline gets db-push, using recorded MAIN, never candidate.
    run(process.execPath, [path.join(backend, 'node_modules/prisma/build/index.js'), 'db', 'push', '--skip-generate',
      '--schema', path.join(temp, 'schema.prisma')], { env: { ...env, DATABASE_URL: process.env.TRADE_RELEASE_REHEARSAL_DATABASE_URL,
        DIRECT_URL: process.env.TRADE_RELEASE_REHEARSAL_DATABASE_URL } });
    assert.equal(candidate('SELECT count(*) FROM users;'), '0');
    // Prisma does not install SQL-only guards. Replay the two MAIN foundations only while empty.
    candidate('DROP TABLE marketplace_quotation_snapshots; DROP TABLE service_offering_publications; DROP TABLE service_offering_revisions;');
    result.appliedFoundation = contract.FOUNDATION.map(n => apply(path.join(backend, 'prisma/migrations', n, 'migration.sql')));
    result.appliedManual = contract.MANUAL.map(n => apply(path.join(backend, 'prisma/manual-migrations', n), n));
    candidate(BASELINE_SQL);
    const preservedTables = ['users', 'service_jobs', 'service_payments', 'service_offering_revisions',
      'service_offering_publications', 'marketplace_quotation_snapshots', 'service_case_entries', 'service_settlement_operations'];
    const before = contract.fingerprints(candidate).filter(t => preservedTables.includes(t.table));
    assert.throws(() => contract.inspectSchema(candidate), /Missing table:/, 'Flags-off code still requires the additive schema.');
    result.oldSchemaRejectedBeforeDeployment = true;
    contract.assertReviewProvenance(candidate);
    const ambiguous = sql => candidate("BEGIN; INSERT INTO seller_profiles(id,\"userId\",\"updatedAt\") VALUES ('release-ambiguous-profile','release-owner',now()); INSERT INTO seller_reviews(id,\"sellerId\",\"reviewerId\",rating,\"updatedAt\") VALUES ('release-ambiguous-review','release-ambiguous-profile','release-customer',4,now()); " + sql + ' ROLLBACK;');
    assert.throws(() => contract.assertReviewProvenance(ambiguous), /provenance requires reconciliation/);
    result.reviewProvenancePreflight = { validHistoryPassed: true, ambiguousHistoryRejectedWithoutGuessing: true };

    result.appliedCandidate = contract.CANDIDATE.map(n => apply(path.join(backend, 'prisma/migrations', n, 'migration.sql')));
    assert.deepEqual(contract.fingerprints(candidate).filter(t => preservedTables.includes(t.table)), before, 'Existing account, money and quotation facts must survive migration.');
    result.existingHistoryPreserved = before.map(t => ({ table: t.table, rows: t.rows, checksumMatch: true }));
    candidate(CANDIDATE_SQL);
    const expected = contract.inspectSchema(candidate), data = contract.fingerprints(candidate), seq = contract.sequences(candidate);
    result.schemaContract = contract.schemaFingerprint(expected);
    result.implementationHashes = Object.fromEntries(['scripts/tradexchange-release-schema.cjs', 'scripts/tradexchange-release-rehearsal.cjs', 'src/services/services.service.ts', 'src/services/marketplace-legacy-capacity.ts'].map(p => [p, contract.sha256(fs.readFileSync(path.join(backend, p)))]));
    result.migrationChecks = { foundation: result.appliedFoundation.length, manual: result.appliedManual.length, candidate: result.appliedCandidate.length };
    const dump = path.join(temp, 'candidate.dump');
    run(executable('pg_dump'), [...args(targets[0].name), '-Fc', '-f', dump]);
    result.backupSha256 = contract.sha256(fs.readFileSync(dump));
    run(executable('pg_restore'), [...args(targets[1].name), '--exit-on-error', dump]);
    contract.assertSameSchema(expected, contract.inspectSchema(restored));
    assert.deepEqual(contract.fingerprints(restored), data, 'All public table rows and fingerprints must restore.');
    assert.deepEqual(contract.sequences(restored), seq, 'Sequence settings and current state must restore.');
    result.restoredTables = data.map(t => ({ table: t.table, rows: t.rows, checksumMatch: true }));
    result.restoredSequences = seq.map(s => ({ name: s.name, stateMatch: true }));
    for (const [sequence, table] of [['service_offering_publications_sequence_seq', 'service_offering_publications'], ['marketplace_booking_events_sequence_seq', 'marketplace_booking_events']]) {
      const state = seq.find(s => s.name === sequence).state;
      const maximum = BigInt(restored('SELECT COALESCE(max(sequence),0) FROM ' + id(table) + ';'));
      const next = BigInt(restored('SELECT nextval(' + l(sequence) + ');'));
      assert.ok(next > maximum, 'Restored sequence must allocate beyond existing history.');
      restored('SELECT setval(' + l(sequence) + ',' + state.last_value + ',' + (state.is_called ? 'true' : 'false') + ');');
    }
    assert.deepEqual(contract.sequences(restored), seq);
    result.historySequenceAllocationVerifiedAndRestored = true;

    const referenceFile = path.join(temp, 'preflight-contract.json');
    fs.writeFileSync(referenceFile, JSON.stringify({ ...result, success: true }));
    const preflight = run(process.execPath, [__filename, '--preflight-only', '--contract', referenceFile]);
    assert.equal(JSON.parse(preflight).readOnly, true);
    result.readOnlyPreflightCli = { passed: true, writesDisabledAtDatabaseSession: true };
    const runtimeFile = path.join(temp, 'flags-off.cjs');
    fs.writeFileSync(runtimeFile, [
      "const assert=require('node:assert/strict');",
      "const {PrismaService}=require(" + JSON.stringify(path.join(backend, 'src/prisma/prisma.service.ts')) + ");",
      "const {ServicesService}=require(" + JSON.stringify(path.join(backend, 'src/services/services.service.ts')) + ");",
      "const {lockLegacyServiceCapacity}=require(" + JSON.stringify(path.join(backend, 'src/services/marketplace-legacy-capacity.ts')) + ");",
      "(async()=>{const db=new PrismaService();try{const service=new ServicesService(db,{},{},{},{get:()=> 'false'});",
      "const rows=await service.myJobs('release-customer');assert.equal(rows.length,2);assert.equal(rows.find(r=>r.id==='release-direct').directBooking,true);",
      "await assert.rejects(db.$transaction(tx=>lockLegacyServiceCapacity(tx,'release-provider','DELIVERY',null)),/Choose a service date/);",
      "console.log(JSON.stringify({flagsOffHistory:true,legacyCapacityProtected:true}));}finally{await db.$disconnect();}})().catch(e=>{console.error(e.message);process.exitCode=1;});",
    ].join('\n'));
    const runtime = run(process.execPath, ['-r', path.join(backend, 'node_modules/ts-node/register/transpile-only'), runtimeFile],
      { env: { ...env, DATABASE_URL: process.env.TRADE_RELEASE_RESTORE_DATABASE_URL, DIRECT_URL: process.env.TRADE_RELEASE_RESTORE_DATABASE_URL, TS_NODE_PROJECT: path.join(backend, 'tsconfig.json') } });
    result.flagsOffCompatibility = JSON.parse(runtime);

    result.negativeSchemaProbes = [
      ['disabled immutable trigger', 'ALTER TABLE marketplace_quotation_snapshots DISABLE TRIGGER marketplace_quotation_snapshot_immutable'],
      ['rebound immutable trigger', 'DROP TRIGGER marketplace_quotation_snapshot_immutable ON marketplace_quotation_snapshots; CREATE TRIGGER marketplace_quotation_snapshot_immutable BEFORE UPDATE OR DELETE ON marketplace_quotation_snapshots FOR EACH ROW EXECUTE FUNCTION retain_business_operating_base_history()'],
      ['widened audit vocabulary', 'ALTER TABLE service_customer_action_events DROP CONSTRAINT service_customer_action_events_action_check; ALTER TABLE service_customer_action_events ADD CONSTRAINT service_customer_action_events_action_check CHECK(true)'],
      ['public table grant', 'GRANT SELECT ON marketplace_quotation_snapshots TO PUBLIC'],
      ['private sequence grant', 'GRANT USAGE ON SEQUENCE marketplace_booking_events_sequence_seq TO authenticated'],
      ['client column grant', 'GRANT SELECT(details) ON marketplace_quotation_snapshots TO authenticated'],
      ['private row policy', 'CREATE POLICY release_bad_policy ON marketplace_quotation_snapshots FOR SELECT TO authenticated USING(true)'],
      ['disabled private RLS', 'ALTER TABLE marketplace_quotation_snapshots DISABLE ROW LEVEL SECURITY'],
      ['missing partial challenge index', 'DROP INDEX marketplace_completion_one_active_idx'],
    ].map(([name, mutate]) => {
      const changed = sql => restored('BEGIN; ' + mutate + '; ' + sql + ' ROLLBACK;');
      assert.throws(() => contract.assertSameSchema(expected, contract.inspectSchema(changed)), /Missing table|Private table|Required trigger|Schema drift|sequence exposed/, name);
      return { name, rejected: true, rolledBack: true };
    });
    result.immutableProbes = [
      ['payment fee policy', "UPDATE service_payment_fee_policies SET \"testMode\"=false WHERE \"paymentId\"='release-fee-payment'"],
      ['payment fee policy deletion', "DELETE FROM service_payment_fee_policies WHERE \"paymentId\"='release-fee-payment'"],
      ['commission preview deletion', "DELETE FROM service_commission_previews WHERE number='TEST-ORIGINAL'"],
      ['external receipt deletion', "DELETE FROM supplier_recoveries WHERE id='release-receipt'"],
      ['original fee evidence', "UPDATE service_payment_fee_evidence SET \"processingFeePence\"=0 WHERE \"paymentId\"='release-fee-payment'"],
      ['fee evidence deletion', "DELETE FROM service_payment_fee_evidence WHERE \"paymentId\"='release-fee-payment'"],
      ['fee-bound gross', "UPDATE service_payments SET \"grossPence\"=10001 WHERE id='release-fee-payment'"],
      ['fee-bound Stripe reference', "UPDATE service_payments SET \"stripePaymentIntentId\"='pi_other' WHERE id='release-fee-payment'"],
      ['provider fee receipt', "UPDATE provider_fee_acceptances SET channel='NATIVE' WHERE id='release-fee-acceptance'"],
      ['provider fee receipt deletion', "DELETE FROM provider_fee_acceptances WHERE id='release-fee-acceptance'"],
      ['quotation history', "UPDATE marketplace_quotation_snapshots SET details='{}' WHERE id='release-quote'"],
      ['accepted booking', "DELETE FROM marketplace_bookings WHERE \"jobId\"='release-direct'"],
      ['permission history', "UPDATE service_customer_permission_events SET \"canPay\"=false WHERE id='release-permission-event'"],
      ['base withdrawal history', "DELETE FROM business_operating_base_withdrawals WHERE id='release-withdrawal'"],
      ['completion proof', "DELETE FROM marketplace_completion_proofs WHERE \"jobId\"='release-direct'"],
      ['completion evidence', "UPDATE service_case_entries SET note='changed' WHERE id='release-completion-file'"],
      ['direct bidding', "UPDATE service_jobs SET status='OPEN' WHERE id='release-direct'"],
      ['unknown audit action', "INSERT INTO service_customer_action_events (id,\"actorUserId\",\"businessOwnerUserId\",\"staffId\",\"grantRevision\",action,\"resourceId\") VALUES ('bad','release-staff','release-owner','release-member',1,'FUTURE','release-direct')"],
    ].map(([name, sql]) => { assert.throws(() => restored('BEGIN; ' + sql + '; ROLLBACK;'), name === 'direct bidding' ? /cannot reopen/ : name === 'unknown audit action' ? /action_check/ : /append-only|immutable/, name); return { name, rejected: true }; });
    contract.assertSameSchema(expected, contract.inspectSchema(restored));
    assert.deepEqual(contract.fingerprints(restored), data, 'Rollback probes must preserve every synthetic row.');

    const reject = (name, sql, pattern) => {
      assert.throws(() => restored('BEGIN; ' + sql + '; ROLLBACK;'), pattern, name);
      return { name, rejected: true, rowsPreserved: true };
    };
    result.prerequisiteProbes = [
      reject('provider fee receipt owner binding', "INSERT INTO provider_fee_acceptances(id,\"contractorId\",\"actorUserId\",\"policyVersion\",\"documentSha256\",\"documentText\",channel) VALUES ('bad-owner','release-provider','release-staff','SYNTHETIC_OTHER',repeat('b',64),'Synthetic wrong owner','WEB')", /must be made by its current owner/),
      reject('one active completion challenge', "INSERT INTO marketplace_completion_challenges(id,\"jobId\",\"customerId\",salt,hash,\"expiresAt\") VALUES ('duplicate','release-direct','release-customer',repeat('a',32),repeat('b',64),now()+interval '1 hour')", /marketplace_completion_one_active_idx/),
      reject('completion evidence requires paid work', "INSERT INTO service_case_entries(id,scope,\"entityId\",kind,note,\"storagePath\") VALUES ('bad-work','COMPLETION','release-legacy','PHOTO','Synthetic evidence','private/path.jpg')", /requires paid work/),
      reject('completion evidence requires private file', "INSERT INTO service_case_entries(id,scope,\"entityId\",kind,note) VALUES ('bad-file','COMPLETION','release-direct','PHOTO','Synthetic evidence')", /requires a private uploaded file/),
    ];
    const liability = fs.readFileSync(path.join(backend, 'prisma/migrations/20261204113000_service_liability_evidence_types/migration.sql'), 'utf8');
    result.prerequisiteProbes.push(reject('liability validation never scrubs incompatible history',
      "ALTER TABLE service_case_entries DROP CONSTRAINT service_case_entries_evidence_type_check; INSERT INTO service_case_entries(id,scope,\"entityId\",kind,note,\"evidenceType\") VALUES ('future-type','CAPABILITY','release-cap','NOTE','Synthetic future type','FUTURE'); " + liability, /service_case_entries_evidence_type_check/));
    const auditBefore = restored('SELECT count(*) FROM service_payment_audit_events WHERE "paymentId"=' + l('release-payment') + ';');
    const auditAfter = restored('BEGIN; UPDATE service_payments SET status=' + l('REFUNDED') + ' WHERE id=' + l('release-payment') + '; SELECT count(*) FROM service_payment_audit_events WHERE "paymentId"=' + l('release-payment') + '; ROLLBACK;');
    assert.equal(Number(auditAfter), Number(auditBefore) + 1);
    result.paymentAuditTransitionRolledBack = true;
    assert.deepEqual(contract.fingerprints(restored), data);
    contract.assertSameSchema(expected, contract.inspectSchema(restored));
    result.preservedAfterRollbackProbes = true;
    result.success = true;
  } finally {
    for (const name of owned.reverse()) run(executable('dropdb'), ['-h', '127.0.0.1', '-p', '5432', '-U', 'qa', name]);
    result.cleanup = { ownedDatabasesDropped: owned.length,
      remaining: query('postgres', 'SELECT count(*) FROM pg_database WHERE datname IN (' + contract.DATABASES.map(l).join(',') + ');'),
      temporaryDirectoryRemoved: false };
    if (temp) fs.rmSync(temp, { recursive: true, force: true });
    result.cleanup.temporaryDirectoryRemoved = !temp || !fs.existsSync(temp);
    if (!preflightOnly) fs.writeFileSync(path.join(root, 'docs/trade-exchange-v2/evidence/release-schema-rehearsal-local.json'), JSON.stringify(result, null, 2) + '\n');
  }
  console.log(JSON.stringify({ success: result.success, migrations: result.migrationChecks, tables: result.restoredTables.length, cleanup: result.cleanup }));
}
const BASELINE_SQL = `
INSERT INTO users (id,email,"passwordHash",role,"updatedAt") VALUES
 ('release-owner','release-owner@invalid.example','SYNTHETIC','DEALER',now()),
 ('release-customer','release-customer@invalid.example','SYNTHETIC','BUYER',now()),
 ('release-admin','release-admin@invalid.example','SYNTHETIC','ADMIN',now()),
 ('release-staff','release-staff@invalid.example','SYNTHETIC','BUYER',now());
UPDATE users SET "isEmailVerified"=true WHERE id='release-owner';
INSERT INTO dealer_profiles (id,"userId","companyName","vatNumber","updatedAt") VALUES ('release-business','release-owner','Synthetic release business','SYNTHETIC',now());
INSERT INTO dealer_staff (id,"userId","dealerProfileId",role,"updatedAt") VALUES ('release-member','release-staff','release-business','ADMIN',now());
INSERT INTO contractor_profiles (id,"userId","serviceTypes",certifications,"updatedAt") VALUES ('release-provider','release-owner',ARRAY['DELIVERY'],ARRAY[]::text[],now());
INSERT INTO contractor_capabilities (id,"contractorId","serviceType",status,"updatedAt") VALUES ('release-cap','release-provider','DELIVERY','PENDING',now());
INSERT INTO service_jobs (id,"customerId","contractorId","serviceType",status,title,"expiresAt","agreedAmountPence","platformFeePence","contractorAmountPence","updatedAt")
 VALUES ('release-legacy','release-customer','release-provider','DELIVERY','RELEASED','Synthetic historic service',now()+interval '1 day',5000,450,4550,now());
INSERT INTO service_payments (id,"jobId","customerId","contractorId","grossPence","platformFeeRate","platformFeePence","contractorPence",status,"updatedAt")
 VALUES ('release-payment','release-legacy','release-customer','release-provider',5000,0.09,450,4550,'RELEASED',now());
INSERT INTO service_reviews(id,"jobId","customerId","contractorId",rating) VALUES ('release-review','release-legacy','release-customer','release-provider',4);
INSERT INTO service_case_entries(id,scope,"entityId","submittedById",kind,note) VALUES ('release-case','DISPUTE','release-legacy','release-customer','NOTE','Synthetic retained dispute evidence');
INSERT INTO service_settlement_operations(id,"jobId","paymentId","adminId",outcome,status,note) VALUES ('release-settlement','release-legacy','release-payment','release-admin','RELEASE','SUCCEEDED','Synthetic historical allocation');
INSERT INTO service_offering_revisions(id,"capabilityId",category,revision,configuration,"createdById") VALUES ('release-revision','release-cap','delivery',1,'{"schemaVersion":1}','release-owner');
INSERT INTO service_offering_publications("revisionId","actorUserId",action) VALUES ('release-revision','release-owner','PUBLISH');
INSERT INTO marketplace_quotation_snapshots(id,"customerId","revisionId",snapshot,details,"expiresAt") VALUES
 ('release-quote','release-customer','release-revision','{"price":{"grossPence":5000,"platformFeePence":450,"contractorPence":4550}}','{"vehicleCondition":"RUNNING"}',now()+interval '1 day');
`;
const CANDIDATE_SQL = `
INSERT INTO provider_fee_acceptances(id,"contractorId","actorUserId","policyVersion","documentSha256","documentText",channel)
 VALUES ('release-fee-acceptance','release-provider','release-owner','SYNTHETIC_REHEARSAL',repeat('a',64),'Synthetic provider acknowledgement for backup restore only','WEB');
INSERT INTO saved_marketplace_providers("userId","businessId") VALUES ('release-customer','release-business');
INSERT INTO service_jobs(id,"customerId","contractorId","serviceType",status,title,"expiresAt","updatedAt") VALUES
 ('release-direct','release-customer','release-provider','DELIVERY','IN_PROGRESS','Synthetic accepted direct service',now()+interval '1 day',now());
INSERT INTO service_payments(id,"jobId","customerId","contractorId","grossPence","platformFeeRate","platformFeePence","contractorPence",status,"updatedAt") VALUES
 ('release-direct-payment','release-direct','release-customer','release-provider',5000,0.09,450,4550,'PAID',now());
INSERT INTO marketplace_capacity_holds(id,"quotationId","serviceDate","startMinute","endMinute","capacityLimit","expiresAt")
 VALUES ('release-hold','release-quote',CURRENT_DATE,540,1020,1,now()+interval '1 hour');
INSERT INTO marketplace_bookings("jobId","holdId",mode,"completionPolicyVersion") VALUES ('release-direct','release-hold','INSTANT',1);
INSERT INTO marketplace_booking_events("jobId","actorUserId",action) VALUES ('release-direct','release-customer','REQUESTED'),('release-direct','release-owner','CONFIRMED');
INSERT INTO service_case_entries(id,scope,"entityId","submittedById",kind,note,"storagePath") VALUES
 ('release-completion-file','COMPLETION','release-direct','release-owner','PHOTO','Synthetic private evidence','release-direct/completion/synthetic.jpg');
INSERT INTO marketplace_completion_challenges(id,"jobId","customerId",salt,hash,"expiresAt") VALUES
 ('release-challenge','release-direct','release-customer',repeat('a',32),repeat('b',64),now()+interval '1 hour');
INSERT INTO marketplace_completion_proofs("jobId","challengeId","actorUserId",summary,"evidenceIds") VALUES
 ('release-direct','release-challenge','release-owner','Synthetic completion proof retained','["release-completion-file"]');
INSERT INTO service_customer_permissions("staffId","canBook","canPay",revision,"membershipUpdatedAt","grantedById")
 VALUES ('release-member',true,true,1,now(),'release-owner');
INSERT INTO service_customer_permission_events(id,"staffId","businessOwnerUserId","actorUserId","canBook","canPay",revision,"membershipUpdatedAt")
 VALUES ('release-permission-event','release-member','release-owner','release-owner',true,true,1,now());
INSERT INTO service_customer_action_events(id,"actorUserId","businessOwnerUserId","staffId","grantRevision",action,"resourceId")
 VALUES ('release-action','release-staff','release-owner','release-member',1,'CUSTOMER_CHAT_READ','release-direct');
INSERT INTO business_operating_base_submissions(id,"dealerProfileId",revision,"addressSource","sourceAddressHash",latitude,longitude,"accuracyMetres","capturedAt","submittedById","evidencePath","evidenceVersion")
 VALUES ('release-base','release-business',1,'BUSINESS_ADDRESS',repeat('a',64),52.500000,-1.900000,5,now(),'release-owner','release-business/proofOfAddress/synthetic.pdf',repeat('b',64));
INSERT INTO business_operating_base_reviews(id,"submissionId",decision,"reviewedById",note)
 VALUES ('release-base-review','release-base','APPROVED','release-admin','Synthetic reviewed base evidence');
INSERT INTO business_operating_base_withdrawals(id,"submissionId","submissionRevision","revokedRevision","expectedReviewVersion","withdrawnById",reason)
 VALUES ('release-withdrawal','release-base',1,2,repeat('c',64),'release-admin','Synthetic withdrawal retained');
-- Separate synthetic accounting obligation; existing legacy customer still has exactly two jobs.
INSERT INTO provider_fee_acceptances(id,"contractorId","actorUserId","policyVersion","documentSha256","documentText",channel)
 VALUES ('release-accounting-consent','release-provider','release-owner','SYNTHETIC_ACCOUNTING',repeat('d',64),'Synthetic accounting consent, never a real provider acceptance','WEB');
INSERT INTO marketplace_quotation_snapshots(id,"customerId","revisionId",snapshot,details,"expiresAt")
 SELECT 'release-fee-quote','release-admin','release-revision',
 '{"businessUserId":"release-owner","price":{"grossPence":10000,"platformFeePence":900,"contractorPence":9100}}'::jsonb,
 jsonb_build_object('providerFeePolicy',jsonb_build_object('acceptanceId',id,'contractorId',"contractorId",'actorUserId',"actorUserId",
 'termsVersion',"policyVersion",'documentSha256',"documentSha256",'acceptedAt',to_char("acceptedAt",'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'allocationVersion','provider-processing-2026-12-05-v1')),
 now()+interval '1 day' FROM provider_fee_acceptances WHERE id='release-accounting-consent';
INSERT INTO marketplace_capacity_holds(id,"quotationId","serviceDate","startMinute","endMinute","capacityLimit","expiresAt")
 VALUES ('release-fee-hold','release-fee-quote',CURRENT_DATE,540,600,1,now()+interval '1 hour');
INSERT INTO service_jobs(id,"customerId","contractorId","serviceType",status,title,"expiresAt","agreedAmountPence","platformFeePence","contractorAmountPence","updatedAt")
 VALUES ('release-fee-job','release-admin','release-provider','DELIVERY','ACCEPTED','Synthetic fee-bound service',now()+interval '1 day',10000,900,9100,now());
INSERT INTO marketplace_bookings("jobId","holdId",mode,"completionPolicyVersion") VALUES ('release-fee-job','release-fee-hold','INSTANT',1);
INSERT INTO service_payments(id,"jobId","customerId","contractorId","grossPence","platformFeeRate","platformFeePence","contractorPence",status,"updatedAt")
 VALUES ('release-fee-payment','release-fee-job','release-admin','release-provider',10000,0.09,900,9100,'PENDING',now());
INSERT INTO service_payment_fee_policies("paymentId","quotationId","acceptanceId","allocationVersion","testMode","approvedFeeSource")
 VALUES ('release-fee-payment','release-fee-quote','release-accounting-consent','provider-processing-2026-12-05-v1',true,'STANDARD_CARD_BALANCE_TRANSACTION');
UPDATE service_payments SET status='PAID',"stripeCheckoutSessionId"='cs_test_release_fee',"stripePaymentIntentId"='pi_release_fee' WHERE id='release-fee-payment';
INSERT INTO service_payment_fee_evidence("paymentId","checkoutSessionId","paymentIntentId","chargeId","balanceTransactionId","grossPence","processingFeePence")
 VALUES ('release-fee-payment','cs_test_release_fee','pi_release_fee','ch_release_fee','txn_release_fee',10000,170);
INSERT INTO service_commission_previews(number,"paymentId",revision,kind,"amountPence","balancePence","actorId","reviewId",snapshot)
 VALUES ('TEST-ORIGINAL','release-fee-payment',1,'INVOICE',900,900,'synthetic-admin',repeat('a',64),'{"parties":{"name":"Synthetic"}}');
INSERT INTO service_commission_previews(number,"paymentId",revision,"originalNumber",kind,"amountPence","balancePence","actorId","reviewId",snapshot)
 VALUES ('TEST-CREDIT','release-fee-payment',2,'TEST-ORIGINAL','CREDIT',-360,540,'synthetic-admin',repeat('b',64),'{"parties":{"name":"Synthetic"}}');
INSERT INTO supplier_recoveries(id,"paymentId","actorId",reference,"amountPence") VALUES ('release-receipt','release-fee-payment','synthetic-admin','REHEARSAL-001',50);
INSERT INTO supplier_recoveries(id,"paymentId","actorId","cancelsId","amountPence") VALUES ('release-correction','release-fee-payment','synthetic-admin','release-receipt',-50);

`;
if (require.main === module) { try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; } }
module.exports = { main };
