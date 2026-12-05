# Provider fee acknowledgement: persistence and interfaces

5 December 2026. Continues the director's confirmed processing-fee and retained-refund-fee decisions. This change prepares explicit provider acknowledgement; it does not activate the new settlement policy.

The existing business owner can review the versioned disclosure and explicitly accept it through private authenticated endpoints. The server derives provider identity from the authenticated owner; staff purchase rights, submitted provider IDs and workspace selections cannot confer signing authority. A request must carry the current actor, version, SHA-256, a literal accepted=true and WEB/NATIVE channel. The server stores the full canonical text, hash, actor and database timestamp. Concurrent repeats preserve one original receipt. Inconsistent stored content fails closed.

The additive provider_fee_acceptances table has foreign keys, one receipt per provider/version, bounded content, an owner-binding insertion trigger, update/delete rejection, RLS and no direct public/client-role access. Soft deletion or loss of verified identity blocks further acceptance, including idempotent repeat attempts. Existing businesses, jobs, quotations, publication and payments are unchanged.

Web service settings and native owner service prices show the same server disclosure with an initially unchecked consent control. Account changes invalidate old reads. Native requests also carry the existing expected-actor request binding and check the active pricing workspace. A lost response requires a status reload; acceptance is never inferred from an attempted write. Successful acknowledgement explicitly does not imply payment activation.

## Subsequent version 2 continuation

The supplier chargeback decision and current VAT confirmation are now included in a distinct v2 document. Existing v1 text/hash/receipts are preserved, and fresh v2 acceptance is required. Private quotation preparation binds that acceptance under a default-off flag; reservation and legacy checkout remain blocked for marked quotations. The complete 17-migration restore rehearsal has since passed. See [updated verification and remaining boundaries](SUPPLIER_CHARGEBACK_POLICY_2026-12-05.md). Earlier sections below record the original v1 verification.

## Validation

- 46 backend calculation/acceptance tests passed, including 30 new acceptance cases.
- 11 real PostgreSQL and Nest HTTP checks passed on the exact empty disposable database carmazium_provider_fee_acceptance_qa_20261205. HTTP authentication and existing Partner Agreement approval were synthetic fixtures; owner authorization, SQL constraints, persistence and concurrency were real.
- 85 web/native fee, pricing and publication rendered checks passed, including 12 new fee-interface tests. They cover explicit consent, account switching, lost responses, duplicate callbacks, mismatched receipts and default-off behavior.
- Backend, web and native TypeScript passed; Prisma schema validation passed with explicit disposable database configuration.
- Shared web/native API generation and product parity passed. The schema-only knowledge impact was reviewed: existing recorded public wording already says the fee policy is not connected to checkout/settlement/refunds. No public claim of activated deductions was added.

## Activation and remaining work

TRADEXCHANGE_PROVIDER_FEE_ACCEPTANCE_ENABLED and corresponding NEXT_PUBLIC_/EXPO_PUBLIC_ flags default off. No environment flag was enabled, no live acknowledgement was submitted and no production migration was applied. This acknowledgement interface must be reviewed with the complete applicable service terms before production collection.

The release manifest now includes the additive migration, private table and both triggers. Prior full-release backup/restore evidence predates this migration; a new complete rehearsal is still required before release.

This receipt is not yet copied/bound into immutable quotation, booking or payment records, and does not authorize a transfer. Canonical fee persistence, settlement/refund reconciliation, returned-fee evidence, provider-liability recovery, invoices and the continuous sandbox lifecycle remain open. The processor's contracted fees, chargeback-loss allocation and current tax status remain separate facts/decisions. Historical 9%/91% obligations retain their existing implementation.

No weighted compound criterion is newly complete. The component score remains 63.21%; production and store activation remain off.
