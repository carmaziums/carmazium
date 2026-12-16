# Explicit owner-grant controls - 4 December 2026

Continues draft PR #1061 from 121e74c3167f1e440f5f15e59c0bff1364759e62.

## Owner decision and scope

The director selected explicit owner approval for dealership service purchases. The existing team screen now contains gated website/native controls for booking management and payment permission, both default off. Payment requires booking permission. Dealer roles, auction-fee rights and provider-team permissions never imply either grant.

This is permission preparation, not delegated execution. The API returns delegationActive:false and the UI states that staff purchases are not active yet. No booking/payment endpoint substitutes the business owner based on these grants. The policy resolver is ready for subsequent integration, but it is not a transaction-locking guarantee for future mutations.

## Protection

Only the actual active business owner can read/manage these settings. Each grant belongs to the existing staff membership, with no duplicate account or KYC. Strict payload validation and optimistic revisions reject injected identities, non-boolean values and stale saves. Membership-row locks serialize owner saves. A database trigger clears both grants and records an event whenever membership active status changes, including removal/rejoining at an unchanged timestamp. Other membership updates invalidate grants through membership version matching.

Permission history is append-only, records actual actor/business identity, survives membership deletion, and is separate from payment records. Tables enable RLS and revoke public/client roles. Production migration is not applied.

Website/native controls share response validation and lifecycle handling. Business changes/unmounts invalidate pending results; duplicate taps produce one write; invalid or failed responses remove editable stale state and require a verified refresh.

## Verification

Local backend, website and native TypeScript checks passed. 52 focused actual-component/hook and existing team interaction tests passed, including 19 new permission tests.

New real-PostgreSQL/Nest HTTP tests are included in disposable CI: authentication, owner/Admin/outsider boundaries, all three staff-role defaults, malformed grants, separate booking/payment grants, personal/employer/own-business isolation, revocation/rejoining, simultaneous saves, disabled/deleted state and append-only/RLS protection. Real session authentication is exercised; agreement and throttling guards are overridden in this synthetic suite and are not claimed as newly tested. No real payment is created. Both tables are included in the existing synthetic database backup/restore checksum rehearsal.

Final exact-commit CI outcomes are recorded on PR #1061. No new Android visual/emulator or real Stripe proof is claimed for these controls.

## Remaining acceptance

Canonical business scope still needs integration and verification across quotations, capacity, jobs, payment, cancellation, completion, chat/reviews and actor audit. Native workspace propagation and transactional revocation enforcement remain part of that work. Keep delegated execution and production payments disabled until the entire path passes.

Weighted acceptance remains 55.21%; #1054 remains 1/4 inventory only. No partial compound credit, production deployment/migration, main merge, store release or live payment activation.
