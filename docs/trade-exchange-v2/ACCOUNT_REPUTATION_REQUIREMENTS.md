# One account, one overall rating

Director instruction, 2 December 2026: every account has one overall rating across its capabilities. This is mandatory for Trade Exchange release, not a separate review product.

## Verified source findings

- `ProfilesService` already reuses the existing `SellerProfile`/`SellerReview` records for the shared account profile, including eligibility based on completed vehicle and service interactions.
- `ListingsService` calculates the personal dashboard's `sellerRating` from those reviews. This presentation must become account-wide rather than imply a different seller score.
- The customizable business dashboard introduces no new review table or rating algorithm.
- A pre-existing split remains: `service_reviews` and `tradexchange_refresh_contractor_rating()` maintain `ContractorProfile.rating` and `totalReviews` from service jobs only. Legacy provider listings consume these fields.
- The new fixed-price marketplace catalogue currently omits ratings deliberately. It must eventually consume the same account reputation as the shared profile, not introduce a new category average.
- Generic profile service reviews currently have no service-job foreign key. Adding service reviews to the same aggregate without resolving provenance could double-count feedback submitted through both entry points. Historical records must not be guessed, deleted or silently treated as distinct transactions.

## Read-only production data audit

An aggregate-only query of the existing production database on 2 December 2026 returned zero shared reviews, zero service reviews, zero contractor profiles with nonzero rating counters and zero potential cross-source overlaps. No identity or review content was retrieved and no production data was changed. This is a point-in-time count, not permission to skip migration safeguards.

## Required implementation and evidence

1. One authoritative account-level aggregation, keyed to the existing user/business identity, used by web and native APIs. Existing review records and attribution are preserved.
2. Extend the existing review architecture with transaction provenance where necessary. The same feedback must contribute once regardless of the submission or display route; enforce this under concurrent requests.
3. Audit historical cross-source overlaps before any backfill. Do not merge accounts or fabricate transaction attribution. Document unresolved records and migration/rollback behaviour.
4. Shared profile, dealer/personal dashboard, retail views and all service marketplace cards show identical overall stars and review counts for the same account.
5. Reviews may identify delivery, collection, recovery, inspection or vehicle transactions, but category context must not become a separate overall rating.
6. Preserve self-review prevention, completed-transaction eligibility, moderation, access control and privacy. Zero genuine reviews means no reviews, not invented stars.
7. Verify a multi-capability account across all surfaces, new and historical reviews, updates/moderation, duplicate submissions and supported application compatibility.
8. Keep operational reliability metrics distinct from customer star ratings; do not label an algorithmic reliability score as a second account rating.

Status: consolidation implemented on the existing development branch; migration, API and signed-in browser rehearsals passed in isolated staging. Production deployment and native runtime acceptance remain outstanding. See [implementation evidence](ACCOUNT_REPUTATION_VERIFICATION.md). The audit findings above describe the pre-change state.
