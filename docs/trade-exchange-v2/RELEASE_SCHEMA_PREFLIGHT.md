# Trade Exchange schema preflight and local restore rehearsal

Date: 5 December 2026. Scope: synthetic PostgreSQL 17 databases on the authorised development computer. No production access, deployment, flag changes, paid requests or external storage calls.

## Required ordering

The additive schema must exist **before deploying this backend**, even when creation flags remain off. Existing job history reads marketplace booking records, and legacy capacity protection checks accepted direct-booking obligations. Cancellation, expiry, chat and completion paths also retain schema dependencies. Disabling public creation routes is not a schema-compatibility guarantee.

This supersedes the schema-access and unconditional code-rollback statements in [the 2 December release note](release-verification-2026-12-02.md). That note's earlier 70-table restore remains historical evidence for its earlier candidate.

The runner records main `17c237dec1c069bed74656239b1ea77829eb8890`, the candidate HEAD, both Prisma schema hashes, exact migration SQL hashes and the runtime sources exercised in [the generated evidence](evidence/release-schema-rehearsal-local.json). Working-tree script hashes identify the rehearsal implementation separately from the candidate HEAD.

| Stage | Applied in the isolated rehearsal |
| --- | --- |
| Empty baseline | Recorded main Prisma schema only; `db push` is never used for the candidate |
| Main SQL foundations | Offering drafts, then marketplace publication/quotation SQL; replayed only after removing their three empty, newly created baseline tables |
| Manual prerequisites | Admin operations; team roles; provider verification; private-document public-table prefix; admin disputes/reviews; 7 November audit/settlement/job changes |
| Candidate | All 18 explicitly listed Prisma migration SQL files, in order, from capacity holds through payment fee accounting |
| Restore | Custom-format `pg_dump`, separate database `pg_restore --exit-on-error`, then data, schema, access, sequence and behavioral checks |

The private-document prefix includes storage-path columns, indexes and legacy CAPABILITY/DISPUTE URL remediation. Its Supabase storage/auth policy section is excluded explicitly and recorded with a separate applied-prefix hash. No replacement storage/auth schema is invented. Manual SQL runs once on a new baseline; this runner is not an idempotent migration tool or a substitute for reconciling an existing deployment's migration history.

## Repeatable local commands

From `backend`, with dependencies and PostgreSQL 17 installed:

```sh
node --test scripts/test-tradexchange-release-schema.test.mjs
node scripts/tradexchange-release-rehearsal.cjs
```

The second command requires these environment variables, supplied from the local fixture configuration:

| Variable | Required value |
| --- | --- |
| `TRADE_RELEASE_REHEARSAL_DATABASE_URL` | `postgresql://qa:<local-fixture-password>@127.0.0.1:5432/carmazium_trade_release_candidate_20261205` |
| `TRADE_RELEASE_RESTORE_DATABASE_URL` | Same local identity, database `carmazium_trade_release_restore_20261205` |
| `TRADE_RELEASE_PG_BIN` | Absolute directory containing the installed PostgreSQL 17 tools |

Both database names must be absent before the run. Existing `anon` and `authenticated` local fixture roles are required; the runner does not create or alter cluster roles. Other hosts, ports, users, database names, URL options and fragments are rejected. Inherited libpq `PG*` settings are discarded, including service and host-address overrides; subprocesses receive the exact loopback transport. Only databases created by this invocation are dropped during cleanup. No forced session termination is used.

The same runner supports `--preflight-only --contract <successful-evidence-json>`. It checks the allowlisted candidate database against the recorded migration/schema hashes, semantic schema fingerprint and review provenance with `default_transaction_read_only=on`. It creates nothing and does not overwrite evidence. Normal rehearsal calls this mode before deleting its two databases; a standalone use requires a separately prepared database with the exact allowlisted name. This command cannot target production.

## Verification recorded

- 20 focused Node tests pass, including URL isolation, inherited libpq redirection, migration inventory drift, exact private-document slicing, client access, required triggers, constraints/indexes, sequence access, semantic fingerprints and ambiguous review provenance.
- Two foundation, six manual and 20 candidate SQL files apply successfully. Eight selected account, payment, quotation and case-history tables remain byte-equivalent at the row-JSON fingerprint level across the candidate migrations.
- All 98 public tables restore with matching row counts and content fingerprints. All public sequence settings and values match; the two history sequences allocate above existing rows and are then returned to their saved state.
- The generated evidence records the current semantic table, column, constraint, index and trigger fingerprints. Twenty-seven required trigger/table/function bindings are explicitly checked. All 29 private tables retain RLS and deny client table/column access, inherited PUBLIC access and row policies; private history sequences deny client use.
- Nine transactional tampering probes reject disabled/rebound triggers, widened audit vocabulary, PUBLIC/column/sequence grants, an unexpected policy, disabled RLS and a missing partial challenge index. Eighteen write probes reject immutable-history changes, direct-booking reopening and unknown customer audit actions.
- Five prerequisite probes reject duplicate active completion challenges, completion evidence without paid work or a private file, and an incompatible historical evidence type during constraint validation. Invalid data is rejected rather than scrubbed.
- Valid legacy review provenance passes; ambiguous legacy review attribution fails without choosing a historical winner. A real payment-status transition produces its audit entry inside a rolled-back transaction.
- Actual current `ServicesService.myJobs` reads both legacy and direct jobs with configuration flags false. Actual legacy capacity protection still protects accepted direct work. These checks run against the restored database, with no API server or external service started.
- Every rollback probe preserves the restored rows and schema. Both owned databases and the temporary dump/helper directory are removed; the evidence records zero remaining owned databases.

The saved-provider continuation also restores an actual personal bookmark row with the same checksum, canonical account/business foreign keys and default-deny RLS. The 20 release-schema boundary tests passed. Its candidate HEAD is d338c8b7b92e0edcaa6e3abe9de665d08b72a3bf plus the explicitly hashed pending saved-provider migration/schema and rehearsal changes. This records working-tree provenance without claiming those additions already belonged to that commit.

Independent source review covered target isolation, manual prerequisite order, prefix handling, SQL-only candidate migration, preservation checks, restore semantics and flags-off behavior. The existing backend workflow's backup/restore checks remain useful but are narrower; workflow registration of this additional local runner is a separate reviewed change.

## Pause and rollback boundaries

A verified operational pause keeps new creation/payment flags off while the compatible current backend continues reading and serving existing obligations. Preserve all additive tables, accepted booking/completion records, audit history, private evidence references and money facts. Do not apply a destructive schema rollback or candidate `db push`.

Reverting to an older backend is a separate compatibility decision. This rehearsal does not run that older binary against the candidate obligations and therefore does not certify it can serve them. A code rollback requires that explicit compatibility check; otherwise retain the compatible version and repair forward while creation is paused.

This is a migration and logical backup/restore rehearsal with synthetic fixtures, not proof of production data compatibility, production backup recovery, Supabase storage objects/policies, external payment reconciliation or release approval. The scripts do not apply migrations to a deployment, change feature flags, publish an application, or claim acceptance-percentage credit.

## Provider fee receipt continuation

The 8eefb2d7811f33ddced36c0feae13af353eebee5 working-tree continuation adds the seventeenth candidate migration and an actual synthetic provider acknowledgement. All 94 tables, including that receipt, restored with identical row fingerprints. Post-restore updates/deletes of the receipt and insertion attributed to a staff member are rejected. Existing eight historical fingerprints remain unchanged.

The first rehearsal detected PostgreSQL normalising a combined BETWEEN expression during restore. The new, undeployed fee migration now writes the first range as explicit lower/upper comparisons with identical limits. The strict schema comparison then passed without relaxing constraint checks. Schema-drift failures now include up to three differing definitions for diagnosis. Twenty release-schema tests and eleven PostgreSQL/HTTP fee-consent tests passed after this correction. Both owned databases were removed; source QA and production databases were untouched.

## Payment accounting continuation

The eighteenth candidate migration adds private immutable payment policy and original processing-fee evidence. A synthetic accepted v2 quotation, payment, policy and verified original fee survive the 96-table restore. Six additional write probes reject changed/deleted policy or fee evidence and changes to the evidence-bound payment gross or Stripe reference. The current working-tree source hashes identify the actual code exercised, including flags-off legacy history reads. Both owned databases are cleaned up. These fixtures do not certify live Stripe integration or provider-net settlement.

The nineteenth candidate adds private supplier receipts. Both a synthetic receipt and its compensating correction survived the 97-table restore. Direct deletion was rejected. See the current rehearsal JSON for hashes and probe results.

The twentieth candidate adds private sandbox commission previews. A synthetic original and linked credit survived the 98-table restore. The deletion probe was rejected.
