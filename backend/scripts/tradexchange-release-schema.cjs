'use strict';
// Local-only release rehearsal contract. No production target or automatic migration runner.
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const BASE_SHA = '17c237dec1c069bed74656239b1ea77829eb8890';
const DATABASES = ['carmazium_trade_release_candidate_20261205', 'carmazium_trade_release_restore_20261205'];
const FOUNDATION = ['20261202150000_service_offering_drafts', '20261202180000_marketplace_publication_quotes'];
const CANDIDATE = [
  '20261202220000_marketplace_capacity_holds', '20261202223000_marketplace_direct_bookings',
  '20261202235000_unified_account_reputation', '20261203024500_marketplace_completion_proofs',
  '20261203170000_account_partner_notice', '20261203235000_marketplace_coverage_index',
  '20261204090000_marketplace_discovery_index', '20261204113000_service_liability_evidence_types',
  '20261204180000_simpledms_observation_state', '20261204210000_service_customer_permissions',
  '20261204215000_service_customer_action_events', '20261204223000_service_customer_lifecycle_actions',
  '20261205010000_service_customer_chat_actions', '20261205040000_business_operating_base_phase_one',
  '20261205050000_business_operating_base_withdrawal', '20261205060000_saved_marketplace_providers',
  '20261205150000_provider_fee_acceptance', '20261205170000_service_payment_fee_accounting', '20261205200000_supplier_recoveries', '20261205213000_commission_previews', '20261205235000_customer_charge_test_binding', '20261206210000_customer_dispute_consent', '20261206220000_customer_refund_cost_consent', '20261206230000_followup_refunds',
];
const MANUAL = [
  '20260913_trade_exchange_admin_operations.sql', '20260913_trade_exchange_team_roles.sql',
  '20260919_tradexchange_provider_verification.sql', '20260919_tradexchange_private_documents.sql',
  '20260919_tradexchange_admin_disputes_reviews_ops.sql',
  '20261107_tradexchange_audit_settlement_and_job_changes.sql',
];
const PRIVATE_TABLES = [
  'service_offering_revisions', 'service_offering_publications', 'marketplace_quotation_snapshots',
  'marketplace_capacity_holds', 'marketplace_capacity_cancellations', 'marketplace_bookings',
  'marketplace_booking_events', 'marketplace_completion_challenges', 'marketplace_completion_proofs',
  'marketplace_discovery_locations', 'service_customer_permissions', 'service_customer_permission_events',
  'service_customer_action_events', 'business_operating_base_submissions', 'business_operating_base_reviews',
  'business_operating_base_withdrawals', 'service_case_entries', 'trade_service_team_permissions',
  'trade_service_team_action_log', 'service_settlement_operations', 'service_capability_status_history',
  'service_reviews', 'service_payment_audit_events', 'account_partner_notices', 'simpledms_observation_states',
  'saved_marketplace_providers', 'provider_fee_acceptances', 'service_payment_fee_policies', 'service_payment_fee_evidence', 'supplier_recoveries', 'service_commission_previews', 'service_followup_refunds',
];
const TABLES = [...PRIVATE_TABLES, 'users', 'dealer_profiles', 'dealer_kycs', 'dealer_staff',
  'contractor_profiles', 'contractor_capabilities', 'service_jobs', 'service_quotes',
  'service_payments', 'seller_profiles', 'seller_reviews', 'listings', 'auctions', 'bids'];
const TRIGGERS = {
  service_payment_fee_policies_immutable: ['service_payment_fee_policies', 'retain_service_payment_fee_history'],
  customer_charge_split_immutable: ['service_payments', 'retain_customer_charge_split'],
  service_payment_fee_policies_binding: ['service_payment_fee_policies', 'bind_service_payment_fee_policy'],
  commission_preview_validate: ['service_commission_previews', 'validate_service_commission_preview'],
  commission_preview_immutable: ['service_commission_previews', 'retain_service_payment_fee_history'],
  service_followup_history: ['service_followup_refunds', 'guard_service_followup_refund'],
  supplier_recovery_validate: ['supplier_recoveries', 'validate_supplier_recovery'],
  supplier_recovery_immutable: ['supplier_recoveries', 'retain_service_payment_fee_history'],
  service_payment_fee_evidence_immutable: ['service_payment_fee_evidence', 'retain_service_payment_fee_history'],
  service_payment_fee_evidence_binding: ['service_payment_fee_evidence', 'bind_service_payment_fee_evidence'],
  service_payments_fee_binding_immutable: ['service_payments', 'retain_service_payment_fee_binding'],
  provider_fee_acceptances_immutable: ['provider_fee_acceptances', 'retain_provider_fee_acceptance'],
  provider_fee_acceptances_owner: ['provider_fee_acceptances', 'bind_provider_fee_acceptance_owner'],
  service_offering_revision_immutable: ['service_offering_revisions', 'reject_service_offering_revision_change'],
  service_offering_publication_immutable: ['service_offering_publications', 'reject_marketplace_history_change'],
  marketplace_quotation_snapshot_immutable: ['marketplace_quotation_snapshots', 'reject_marketplace_history_change'],
  marketplace_capacity_hold_immutable: ['marketplace_capacity_holds', 'reject_marketplace_history_change'],
  marketplace_capacity_cancellation_immutable: ['marketplace_capacity_cancellations', 'reject_marketplace_history_change'],
  marketplace_booking_immutable: ['marketplace_bookings', 'reject_marketplace_history_change'],
  marketplace_booking_event_immutable: ['marketplace_booking_events', 'reject_marketplace_history_change'],
  marketplace_completion_proof_immutable: ['marketplace_completion_proofs', 'reject_marketplace_history_change'],
  service_completion_evidence_immutable: ['service_case_entries', 'retain_completion_evidence'],
  service_completion_evidence_insert_guard: ['service_case_entries', 'guard_completion_evidence_insert'],
  service_job_direct_no_reopen: ['service_jobs', 'prevent_direct_booking_bidding'],
  service_quote_direct_no_bidding: ['service_quotes', 'prevent_direct_booking_bidding'],
  service_customer_permission_events_immutable: ['service_customer_permission_events', 'retain_service_customer_permission_event'],
  service_customer_membership_revoke: ['dealer_staff', 'revoke_service_customer_membership_grants'],
  service_customer_action_events_immutable: ['service_customer_action_events', 'retain_service_customer_action_event'],
  business_operating_base_submissions_immutable: ['business_operating_base_submissions', 'retain_business_operating_base_history'],
  business_operating_base_reviews_immutable: ['business_operating_base_reviews', 'retain_business_operating_base_history'],
  business_operating_base_withdrawals_immutable: ['business_operating_base_withdrawals', 'retain_business_operating_base_history'],
  business_operating_base_profile_invalidation: ['dealer_profiles', 'invalidate_business_operating_base_profile'],
  business_operating_base_kyc_invalidation: ['dealer_kycs', 'invalidate_business_operating_base_kyc'],
};
const sha256 = value => createHash('sha256').update(value).digest('hex');
const literal = value => "'" + String(value).replaceAll("'", "''") + "'";
const identifier = value => '"' + String(value).replaceAll('"', '""') + '"';
function localTarget(value, index) {
  let url; try { url = new URL(value); } catch { throw Error('A local rehearsal database URL is required.'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.hostname !== '127.0.0.1' || url.port !== '5432' ||
      url.pathname !== '/' + DATABASES[index] || url.username !== 'qa' || !url.password || url.search || url.hash)
    throw Error('Only the exact allowlisted local rehearsal database is permitted.');
  return { name: DATABASES[index], host: '127.0.0.1', port: '5432', user: 'qa', password: decodeURIComponent(url.password) };
}
function localPostgresEnv(inherited, target, readOnly = false) {
  const env = Object.fromEntries(Object.entries(inherited).filter(([name]) => !/^PG/i.test(name)));
  return { ...env, PGHOST: '127.0.0.1', PGHOSTADDR: '127.0.0.1', PGPORT: '5432', PGUSER: 'qa',
    PGPASSWORD: target.password, PGTZ: 'UTC', PGOPTIONS: '-c timezone=UTC' + (readOnly ? ' -c default_transaction_read_only=on' : '') };
}
function assertMigrationList(actual) {
  const expected = CANDIDATE.map(n => 'backend/prisma/migrations/' + n + '/migration.sql');
  if (JSON.stringify([...actual].sort()) !== JSON.stringify([...expected].sort()))
    throw Error('Candidate migration set changed; review and update the release manifest before rehearsal.');
}
function migrationManifest(root) {
  const paths = [...FOUNDATION, ...CANDIDATE].map(n => 'backend/prisma/migrations/' + n + '/migration.sql')
    .concat(MANUAL.map(n => 'backend/prisma/manual-migrations/' + n));
  return Object.fromEntries(paths.map(p => [p, sha256(fs.readFileSync(path.join(root, p)))]));
}
function publicManualSql(name, sql) {
  if (name !== '20260919_tradexchange_private_documents.sql') return sql;
  const marker = '\ninsert into storage.buckets (';
  const index = sql.indexOf(marker);
  if (index < 0 || sql.indexOf(marker, index + 1) >= 0) throw Error('Private storage migration boundary changed.');
  return sql.slice(0, index);
}
function jsonQuery(query, select) {
  return JSON.parse(query("SELECT COALESCE(json_agg(f ORDER BY row_to_json(f)::text),'[]'::json)::text FROM (" + select + ') f;'));
}
function inspectSchema(query) {
  const scope = TABLES.map(literal).join(',');
  const facts = {
    tables: jsonQuery(query, "SELECT c.relname AS name,c.relrowsecurity AS rls FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' AND c.relname IN (" + scope + ')'),
    columns: jsonQuery(query, "SELECT c.relname AS table,a.attname AS name,format_type(a.atttypid,a.atttypmod) AS type,a.attnotnull AS required,pg_get_expr(d.adbin,d.adrelid) AS default FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace LEFT JOIN pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum WHERE n.nspname='public' AND a.attnum>0 AND NOT a.attisdropped AND c.relname IN (" + scope + ')'),
    constraints: jsonQuery(query, "SELECT c.relname AS table,k.conname AS name,k.contype AS type,k.convalidated AS valid,pg_get_constraintdef(k.oid) AS definition FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname IN (" + scope + ')'),
    indexes: jsonQuery(query, "SELECT c.relname AS table,ic.relname AS name,i.indisvalid AS valid,pg_get_indexdef(i.indexrelid) AS definition FROM pg_index i JOIN pg_class c ON c.oid=i.indrelid JOIN pg_class ic ON ic.oid=i.indexrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname IN (" + scope + ')'),
    triggers: jsonQuery(query, "SELECT c.relname AS table,t.tgname AS name,t.tgenabled AS enabled,p.proname AS function,pg_get_triggerdef(t.oid) AS definition FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND NOT t.tgisinternal AND c.relname IN (" + scope + ')'),
    policies: jsonQuery(query, "SELECT tablename AS table,policyname AS name,roles,cmd,qual,with_check FROM pg_policies WHERE schemaname='public' AND tablename IN (" + scope + ')'),
    exposure: jsonQuery(query, "SELECT c.relname AS table,r.rolname AS role,has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS table_access,has_any_column_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,REFERENCES') AS column_access FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN pg_roles r WHERE n.nspname='public' AND c.relname IN (" + scope + ") AND r.rolname IN ('anon','authenticated')"),
    publicGrants: jsonQuery(query, "SELECT c.relname AS table,a.privilege_type AS privilege FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN LATERAL aclexplode(COALESCE(c.relacl,acldefault('r',c.relowner))) a WHERE n.nspname='public' AND c.relname IN (" + scope + ') AND a.grantee=0'),
    sequenceAccess: jsonQuery(query, "SELECT c.relname AS name,r.rolname AS role,has_sequence_privilege(r.oid,c.oid,'USAGE,SELECT,UPDATE') AS access FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN pg_roles r WHERE n.nspname='public' AND c.relkind='S' AND c.relname IN ('service_offering_publications_sequence_seq','marketplace_booking_events_sequence_seq') AND r.rolname IN ('anon','authenticated')"),
    functions: jsonQuery(query, "SELECT DISTINCT p.proname AS name,pg_get_function_identity_arguments(p.oid) AS arguments,pg_get_functiondef(p.oid) AS definition FROM pg_proc p JOIN pg_trigger t ON t.tgfoid=p.oid JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND NOT t.tgisinternal AND c.relname IN (" + scope + ')'),
  };
  validateSchema(facts);
  return facts;
}
function validateSchema(facts) {
  for (const name of TABLES) if (!facts.tables.some(t => t.name === name)) throw Error('Missing table: ' + name);
  for (const name of PRIVATE_TABLES) {
    if (!facts.tables.find(t => t.name === name)?.rls) throw Error('Private table RLS disabled: ' + name);
    if (facts.policies.some(p => p.table === name) || facts.publicGrants.some(p => p.table === name) ||
        facts.exposure.some(p => p.table === name && (p.table_access || p.column_access))) throw Error('Private table exposed: ' + name);
    if (facts.exposure.filter(p => p.table === name).length !== 2) throw Error('Both client roles must be inspected: ' + name);
  }
  for (const [name, [table, fn]] of Object.entries(TRIGGERS)) {
    if (!facts.triggers.some(t => t.name === name && t.table === table && t.function === fn && t.enabled === 'O'))
      throw Error('Required trigger missing, disabled or rebound: ' + name);
  }
  for (const name of ['service_offering_publications_sequence_seq', 'marketplace_booking_events_sequence_seq']) {
    if (!Array.isArray(facts.sequenceAccess) || facts.sequenceAccess.filter(s => s.name === name).length !== 2)
      throw Error('Private history sequence or client role missing: ' + name);
  }
  if (facts.sequenceAccess.some(s => s.access)) throw Error('Private history sequence exposed.');
  if (facts.constraints.some(c => !c.valid) || facts.indexes.some(i => !i.valid)) throw Error('Unvalidated constraint or invalid index.');
}
function assertSameSchema(expected, actual) {
  validateSchema(actual);
  for (const kind of Object.keys(expected)) if (JSON.stringify(expected[kind]) !== JSON.stringify(actual[kind]))
    throw Error('Schema drift in ' + kind + '. ' + JSON.stringify({ expectedOnly: expected[kind].filter(v => !actual[kind].some(a => JSON.stringify(a) === JSON.stringify(v))).slice(0, 3), actualOnly: actual[kind].filter(v => !expected[kind].some(e => JSON.stringify(e) === JSON.stringify(v))).slice(0, 3) }));
}
function schemaFingerprint(facts) {
  validateSchema(facts);
  return Object.fromEntries(Object.entries(facts).map(([kind, values]) => [kind, { count: values.length, sha256: sha256(JSON.stringify(values)) }]));
}
function assertSchemaFingerprint(expected, actual) {
  const current = schemaFingerprint(actual);
  if (JSON.stringify(Object.keys(expected).sort()) !== JSON.stringify(Object.keys(current).sort())) throw Error('Schema contract categories changed.');
  for (const kind of Object.keys(current)) if (JSON.stringify(expected[kind]) !== JSON.stringify(current[kind])) throw Error('Schema drift in ' + kind + '.');
}
function assertReviewProvenance(query) {
  const [state] = jsonQuery(query, "SELECT EXISTS(SELECT 1 FROM service_reviews sr JOIN contractor_profiles cp ON cp.id=sr.\"contractorId\" JOIN seller_profiles sp ON sp.\"userId\"=cp.\"userId\" JOIN seller_reviews r ON r.\"sellerId\"=sp.id AND r.\"reviewerId\"=sr.\"customerId\" WHERE r.\"listingId\" IS NULL AND r.id NOT LIKE 'service-review:%') AS ambiguous, EXISTS(SELECT 1 FROM service_reviews sr JOIN contractor_profiles cp ON cp.id=sr.\"contractorId\" WHERE cp.\"userId\"=sr.\"customerId\") AS self_review, EXISTS(SELECT 1 FROM service_reviews sr JOIN contractor_profiles cp ON cp.id=sr.\"contractorId\" JOIN seller_reviews r ON r.id='service-review:'||sr.id JOIN seller_profiles sp ON sp.id=r.\"sellerId\" WHERE sp.\"userId\"<>cp.\"userId\" OR r.\"reviewerId\"<>sr.\"customerId\" OR r.\"listingId\" IS NOT NULL) AS identity_conflict");
  if (Object.values(state).some(Boolean)) throw Error('Review provenance requires reconciliation before migration.');
}
function fingerprints(query) {
  const tables = jsonQuery(query, "SELECT tablename AS name FROM pg_tables WHERE schemaname='public'").map(t => t.name);
  return jsonQuery(query, tables.map(t => "SELECT " + literal(t) + "::text AS table,count(*)::text AS rows,md5(COALESCE(string_agg(row_to_json(x)::text,',' ORDER BY row_to_json(x)::text),'')) AS checksum FROM public." + identifier(t) + ' x').join(' UNION ALL '));
}
function sequences(query) {
  const rows = jsonQuery(query, "SELECT c.relname AS name,seq.seqstart::text AS start,seq.seqincrement::text AS increment,seq.seqmin::text AS min,seq.seqmax::text AS max,seq.seqcache::text AS cache,seq.seqcycle AS cycle FROM pg_sequence seq JOIN pg_class c ON c.oid=seq.seqrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'");
  return rows.map(s => ({ ...s, state: jsonQuery(query, 'SELECT last_value::text,is_called FROM public.' + identifier(s.name))[0] }));
}
module.exports = { BASE_SHA, DATABASES, FOUNDATION, CANDIDATE, MANUAL, PRIVATE_TABLES, TABLES, TRIGGERS,
  sha256, literal, identifier, localTarget, localPostgresEnv, assertMigrationList, migrationManifest, publicManualSql,
  jsonQuery, inspectSchema, validateSchema, assertSameSchema, schemaFingerprint, assertSchemaFingerprint, assertReviewProvenance, fingerprints, sequences };
