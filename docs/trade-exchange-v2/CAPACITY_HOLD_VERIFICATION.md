# Capacity hold implementation and verification — 2 December 2026

Later development: [Direct booking verification](DIRECT_BOOKING_VERIFICATION.md) supersedes the unimplemented conversion/legacy-acceptance items below. This document preserves the original capacity-hold milestone evidence.

Parent #1046; booking work #1052; successor development after merged PR #1057.

## Implemented on the development branch

The existing shared-profile quotation calculator now offers an authenticated availability check after full-address repricing. The customer selects a published working window, explicitly accepts the immutable quoted total and may hold capacity for at most ten minutes (never beyond quotation expiry). The interface calls the real application API and can release the hold. It explicitly says this is not a confirmed booking and no payment is taken.

Delivery, collection and recovery share capacity through their existing contractor capability. Inspection uses the same reservation service with its own capability, package and duration. No new business identity, storefront, competitive service quote or payment record is created.

The server locks the existing capability and current eligibility, checks the owner of the quotation, current publication, service-date insurance, working hours, holidays, exact price acceptance, capacity and existing outstanding jobs. Retries of the same active hold are idempotent. Conflicting requests fail rather than overwrite it. Expired/cancelled holds require a new quotation. Cancellation remains available after a provider loses eligibility and appends a record rather than deleting history.

Capacity is conservatively counted per capability/day, including active holds and existing scheduled committed jobs. An unscheduled outstanding legacy job blocks new capacity. UK date handling rejects ambiguous/nonexistent clock-change times. This is a foundation; see activation limits below.

## Verification

- Backend TypeScript check and build passed.
- Frontend TypeScript check passed; an obsolete generated local-fixture route in .next/dev/types was removed before the successful check. No test route was added to source.
- Changed React components pass ESLint.
- Services/dashboard regression: 456 tests passed, 59 skipped across 32 passing suites. Skipped database suites are not represented as passing.
- Isolated PostgreSQL/calendar run: 35 tests passed across two suites (26 real database tests plus nine calendar tests). Includes simultaneous requests for the final capacity, idempotent retry, cancellation, private access, price tampering, expiry, publication pause, future insurance expiry, inspection duration and shared transport capacity.
- Five-table PostgreSQL 17 backup/restore rehearsal matched row counts/checksums and retained RLS and all five immutable triggers. [Evidence](evidence/capacity-backup-restore.json).
- Real authorised test login against an isolated database/API, existing shared-profile route and a synthetic eligible provider: delivery, collection, recovery and inspection each completed quotation → address repricing → availability → hold → cancellation. Authentication was not replaced with a fixture. Routing was deliberately mocked and non-billable.
- All four journeys were rendered at 1440px and 390px, without horizontal overflow. This is browser verification, not native application acceptance.

| Category | Browser/API evidence | Desktop | Mobile |
| --- | --- | --- | --- |
| Delivery | [Results](evidence/capacity-staging-delivery.json) | [1440px](evidence/capacity-staging-delivery-1440.png) | [390px](evidence/capacity-staging-delivery-390.png) |
| Collection | [Results](evidence/capacity-staging-collection.json) | [1440px](evidence/capacity-staging-collection-1440.png) | [390px](evidence/capacity-staging-collection-390.png) |
| Recovery | [Results](evidence/capacity-staging-recovery.json) | [1440px](evidence/capacity-staging-recovery-1440.png) | [390px](evidence/capacity-staging-recovery-390.png) |
| Inspection | [Results](evidence/capacity-staging-inspection.json) | [1440px](evidence/capacity-staging-inspection-1440.png) | [390px](evidence/capacity-staging-inspection-390.png) |

Synthetic transport example: £50 minimum at £1.25/mile gives £50 for the mocked two-mile postcode route; mocked full-address route of 50 miles recalculates to £62.50. Inspection package remains £200, with £18/£182 allocation in the existing server snapshot. These are test configurations, not published provider prices or actual road-distance evidence.

## Migration, rollback and release limits

New additive migration: 20261202220000_marketplace_capacity_holds. Two private tables reference the existing immutable quotation. No production migration has been applied. Existing account and financial rows are unchanged. The old application ignores these tables; rollback is to the preceding application build with the hold flag disabled, preserving append-only evidence. Do not drop historical data as rollback.

TRADEXCHANGE_CAPACITY_HOLDS_ENABLED defaults false and additionally requires the marketplace flag. Only the isolated laptop staging environment enabled it. No production feature flag, store build, payment setting or fee was changed in this increment.

Do not publicly activate yet:
- A hold is not an accepted ServiceJob. Provider confirmation, final booking acceptance and conversion of capacity into committed work remain to implement.
- Existing legacy acceptance does not yet acquire this capacity lock. The final unified acceptance path must coordinate both flows and recheck capacity before activation; the current tests prove competing holds, not all possible legacy/new booking races.
- Instant booking, customer completion evidence/codes, disputes, refunds, settlement and reconciliation remain incomplete.
- Test-mode marketplace payments, commercial VAT/fee responsibility and payout arrangements still require verification; live payment activation remains off.
- Real routing, authoritative geographic coverage, full provider eligibility journeys and physical application acceptance remain separate release gates.
- Cross-session recovery of active holds belongs in the existing booking/history destination when committed bookings are integrated.

No additional paid mapping or payment calls were made by this increment. Earlier paid model evaluation usage from the dashboard release is still awaiting invoice reconciliation.

The last weighted component assessment remains approximately 44%; no complete booking/payment acceptance gate is credited solely for this temporary-hold increment.
