# Operating base: private phase-one verification

Verified locally on 5 December 2026. This is a private prerequisite, not a completed radius-coverage feature. It does **not** enable BASE_RADIUS, public precise locations, provider publication, quotations or booking acceptance. Accepted jobs are unchanged.

## Identity, evidence and trust

The existing DealerProfile remains the shared business identity. Its monotonic operatingBaseRevision binds immutable business_operating_base_submissions and business_operating_base_reviews. There is no additional business profile or KYC registration.

The owner selects an existing businessAddress or KYC tradingAddress, confirms that a device reading was captured at the premises, and uses the existing private KYC proof-of-address object. The server selects that object; requests cannot supply a storage key, file URL, geocoder source or approval flag. Coordinates and reported accuracy are first-party declarations, not cryptographically authenticated location/provenance. They remain UNVERIFIED until an active platform administrator explicitly corroborates the point and current evidence. No Google-derived coordinates or postcode-centroid depot inference are introduced.

Current evidence versions bind the private object path and canonical proofOfAddress review metadata. Rejected, unknown or malformed proof review states are unusable. Absent/PENDING item review is only an unverified candidate for human review. This phase does not use overall KYC approval as operating-base authority.

**A future effective-base consumer must separately require current core KYC and the normal business, capability, payout, offering and publication eligibility. Base approval cannot override those gates.**

## API contract

All results below are inside StandardResponse.data. Responses use Cache-Control: private, no-store.

Owner prefix: `/services/operations/capabilities/:id/operating-base`
Admin prefix: `/admin/services/operations/capabilities/:id/operating-base`

| Method and route | Result |
|---|---|
| GET either prefix | Current shared-business revision, source choices and latest 20 submissions |
| POST owner prefix | New UNVERIFIED submission |
| GET either prefix + `/submissions/:submissionId/proof` | `{ url }`: short-lived private evidence preview |
| POST admin prefix + `/submissions/:submissionId/review` | Reviewed submission |

Owner access requires the actual capability/business owner and explicit `x-carmazium-workspace: dealer:<businessId>` selection. Personal, sibling-business, staff role and staff grant authority are insufficient. Admin access rechecks the active database ADMIN role. Signing preview URLs is followed by fresh actor, capability/business, revision and proof checks. Raw storage paths and source hashes are never response fields.

Owner POST accepts exactly:

```ts
{
  expectedRevision: number;
  addressSource: 'BUSINESS_ADDRESS' | 'KYC_TRADING_ADDRESS';
  latitude: number; longitude: number; accuracyMetres: number;
  capturedAt: string; // strict UTC ISO timestamp
  firstPartyAtPremises: true;
  useExistingPrivateAddressProof: true;
}
```

Latitude must be 49–61, longitude −9–2.5, and accuracy 1–100 metres. These numeric bounds do not prove a UK premises location. Capture time must be within the preceding 15 minutes, allowing at most 30 seconds of future clock skew. The current private proof must belong to the same business. Successful submission increments the shared revision.

Admin POST accepts exactly:

```ts
{
  expectedRevision: number;
  expectedReviewVersion: string;
  decision: 'APPROVED' | 'REJECTED';
  evidenceReviewed: true;
  pointCorroborated?: boolean; // true is mandatory for APPROVED
  reviewNote: string; // 10–1000 trimmed characters
}
```

GET data:

```ts
{
  businessId: string; currentRevision: number; radiusCoverageEnabled: false;
  addresses: { BUSINESS_ADDRESS: string | null; KYC_TRADING_ADDRESS: string | null };
  privateProofAvailable: boolean;
  submissions: SubmissionView[];
}
```

SubmissionView contains id, revision, addressSource, status (UNVERIFIED, APPROVED, REJECTED, STALE or WITHDRAWN), point (latitude, longitude, accuracyMetres, capturedAt, source FIRST_PARTY_DEVICE), submittedAt, submittedById, opaque reviewVersion, and review (null or decision/reviewedById/reviewedAt/note). An old APPROVED review remains in history when the effective submission becomes STALE.

## Invalidation and deployment order

Database triggers invalidate business-address, owner/deletion, KYC trading-address, private-proof-path and relevant proof-review changes. KYC insertion, deletion and reassignment are covered; reassignment locks affected businesses in deterministic order. Unrelated KYC field reviews do not invalidate the proof. Address, proof-path or proof-status A→B→A transitions cannot revive old approval.

Submit/review serialize on DealerProfile, without taking a KYC row lock in reverse order. Approval requires the exact current source revision and immutable review version. History is append-only, private tables have RLS/revoked direct public grants, and trigger replacement is atomic.

**Apply `20261205040000_business_operating_base_phase_one/migration.sql` before starting a backend built against the expanded Prisma schema.** Prisma db push alone does not install the required checks/triggers. The migration also tolerates Prisma-precreated tables and installs 14 named checks and four guards. No production or original QA database migration was performed for this verification.

### Explicit withdrawal

Admin POST `/admin/services/operations/capabilities/:id/operating-base/submissions/:submissionId/withdraw` accepts exactly:

```ts
{
  expectedRevision: number;
  expectedReviewVersion: string;
  reason: string; // 10–1000 trimmed characters
}
```

The result is `{ businessId, currentRevision, submission: SubmissionView }`. The server rechecks the active admin, canonical business, exact current APPROVED revision, current evidence and opaque version under the shared business lock. It atomically increments the revision and appends a private withdrawal audit. There is no owner/staff withdrawal endpoint.

SubmissionView now also includes `withdrawal: null | { withdrawnById, withdrawnAt, reason, revokedRevision }`. WITHDRAWN takes precedence over STALE for explicit withdrawal history. The original APPROVED review is immutable. The action is available only for the current APPROVED submission; restoration requires a new owner submission and review, and cannot revive an old approval.

The new `business_operating_base_withdrawals` table has one audit per submission, an immutable trigger and RLS/revoked direct public grants. Its named composite foreign key binds submissionId/submissionRevision to the original submission id/revision. A database check requires revokedRevision to be greater than that bound revision. Service transactions increment exactly once and store that resulting revision.

**Also apply `20261205050000_business_operating_base_withdrawal/migration.sql` after the first migration and before running the expanded backend.** Together the migrations install 17 checks and five guards. The integration suite applies both, including after Prisma db push.

### Internal approved-base snapshots

`resolveApprovedBases(businessIds, client = prisma)` accepts at most 100 canonical business identifiers and returns a Map keyed by business ID. It queries one parameterized SQL snapshot of active shared businesses/owners, their current KYC source, exact-revision APPROVED submissions and absent withdrawals, then revalidates the canonical address/private proof fingerprint. Unknown, malformed and rejected proof review states fail closed. No owner session or workspace impersonation is used.

Values contain only `{ businessId, revision, submissionId, point: { latitude, longitude, accuracyMetres } }`. This is internal transient authority data, never a public response or log payload. No proof path, source hash or document URL is returned.

The resolver takes no row locks. Browsing receives a normal current database snapshot that can become stale. Admission consumers must pass their existing transaction after acquiring the agreed canonical source/business locks, use a fresh applicable snapshot, and stamp/recheck the revision before committing a quotation or reservation. Do not introduce a business→KYC lock inversion: catalogue lock ordering has a separate migration preflight regression.

Core KYC, capability, payout, offering and publication eligibility remain independent requirements; a base snapshot alone is not booking eligibility. No catalogue/routing consumer or radius enablement is introduced here.

Existing screen hooks are the owner service-verification/business setup screen and the admin provider details/documents screen at `/dashboard/admin/services/providers/:id`. They should reuse the shared address and private evidence, explain human review, and show stale state; no new registration or separate approval menu is required. These UI/native hooks are not implemented by this phase.

## Validation and cleanup

- 50 unit tests and 34 real PostgreSQL tests passed, covering the full private authority plus withdrawal and internal resolver.
- The strengthened real sibling-business withdrawal denial and named FK/index assertions were rerun successfully after migration reinstallation (two focused cases).
- Another 21 existing controller/lifecycle compatibility cases passed during phase-one implementation.
- PostgreSQL coverage includes ownership/workspace isolation, proof status/path/address ABA, malformed proof restoration, signing-time revocation/rejection, duplicate reviews/withdrawals, immutable history, transaction-local visibility, and caller-held locks serializing approval/invalidation and withdrawal.
- A fresh empty owned database was populated with Prisma db push before applying both migrations. The named composite withdrawal FK, referenced unique index, one-withdrawal unique index, all five guards and 17 checks were verified. Repeat installation retained 38 submissions, 29 reviews and four withdrawals.
- Prisma generation, backend typecheck and focused diff checks passed. Source review found no blocking issue in the private authority; the separate catalogue lock-order regression remains part of migration preflight.
- Storage signing was synthetic; no external geocoder, existing storage object, production account or physical device was exercised.
- Only fresh clones named `carmazium_damage_qa_operating_base_20261205` were used locally. The clone was dropped and confirmed absent; all owned temporary helper/log/result files were removed.

CI runs `src/services/business-operating-base.integration.spec.ts` with TRADE_POSTGRES_TEST=1 after preparing its disposable local PostgreSQL schema. The test guard accepts only 127.0.0.1:5432 and the exact disposable CI/base-clone database names.
