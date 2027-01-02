# 3D backend preparation: knowledge review

Reviewed on 2 January 2027 for the server-first stage based on main
`acb0fb9`, with the accepted backend changes from feature checkpoint
`6bfe067`. This review is not activation or evidence of a distributed client.

## Changed sources and factual disposition

| Reviewed source | Finding and knowledge decision |
| --- | --- |
| `backend/prisma/schema.prisma` | Adds nullable damage schema/model provenance and `MOTORHOME`. Null/absent legacy provenance is not backfilled. Recognising a server classification does not establish a new customer control or renderer. |
| `backend/src/listings/caravan-listings.spec.ts` | Extends motor-vehicle requirement coverage to `MOTORHOME`, alongside `CAMPERVAN`. Touring caravan requirements and photo exceptions are unchanged. The leisure topic now makes the motorised distinction explicit without promising a new client choice. |
| `backend/src/auctions/auction-damage-access.ts` | Adds the saved binding and a compatible-reader guard after existing access checks. Reports remain current seller declarations, including eligible ended/sold auction access; unrelated drafts remain private. |
| `backend/src/auctions/auctions.service.ts` | Adds capability-aware active/scheduled discovery and a versioned condition report. Auction fees, timing, bidding, reserve/provisional acceptance, handover and relisting rules cited by other topics are unchanged. |
| `backend/src/dealers/dealers.service.ts` | Selects the purchase snapshot when present, otherwise explicitly current listing data. Incompatible or malformed snapshot evidence is not substituted with a live report. KYC, verification charges and provider-approval facts cited elsewhere are unchanged. |
| `backend/src/listings/listings.service.ts` | Assigns fresh provenance after reuse resolution, preserves it across linked/channel paths, guards incompatible reads/writes and model-changing edits, and preserves seller-confirmed import classification. Existing valuation arithmetic, photo thresholds, payment/review publication and fees are unchanged. Relisting guidance now expressly preserves evidence provenance. |

Three additional implementation sources were reviewed and added to the
knowledge evidence list:

- `backend/src/damage/damage-model-version.ts`: default-off activation requires
  the enabled flag and a valid, reached activation time; explicit fresh intent
  is needed for a genuinely new row. Legacy and unknown versions are distinct.
  Existing model bindings cannot be replaced by ordinary edits, including an
  empty report. Unsupported readers receive an unavailable result. The final
  `DAMAGE_CLIENT_BOUNDARY_REVISION = 1` export identifies the completed server
  boundary to the release preflight; it does not activate model creation or
  assert that a client has shipped. Its addition changes no classification,
  access or inheritance behavior.
- `backend/src/damage/damage.service.ts`: complete matching version/model
  write envelopes are required even for an empty replacement. Exact new points
  must name the saved schema/model. Reciprocal evidence is checked before
  either side is replaced; older clients cannot clear new evidence.
- `backend/src/dealers/purchase-listing-record.ts`: new captures retain their
  own binding and damage. Existing captures are immutable, and delayed capture
  time is recorded. Current-listing fallback is never labelled purchase-time
  evidence.

## Guidance changes and release boundary

The damage topic now distinguishes legacy body-family approximation from
schema-2 fixed model identity/revision. Existing and reused drafts, relisting,
channel conversion and copied evidence do not become fresh merely because a
new model exists. Failed or unsupported reads are not a clean damage report.
The purchase topic distinguishes captured evidence from current information.

The stage does not contain the expanded-model client implementation. Guidance
therefore states that backend deployment/catalogue support does not prove
activation, a customer UI control or a compatible app release. Existing legacy
client guidance remains sourced from the unchanged stage clients and must be
reviewed again when the client release is prepared. No claim is made that a
server guard changes an already installed renderer or its cached screen.

The sole client source compatibility addition in this stage is `MOTORHOME` in
the existing `BODY_TYPES` array in
`src/components/dashboard/ListingEditModal.tsx`. It restores the existing
complete-API-options contract; it adds no capable-reader header or model code.
The unchanged `test-admin-vehicle-review.test.mjs` suite passes all five checks.

Six focused knowledge-retrieval regression cases cover conditional activation,
legacy versus fixed binding, inherited evidence, unavailable reports, purchase
source meaning and motorhome client availability. Source fingerprints are
updated only after this review and those assertions. The fingerprint validator,
paid model cases, evaluation classifier and approval gates are unchanged.

Validation: the platform-knowledge suite passes 57 tests; the existing drift
Jest case passes; the combined source/catalogue/navigation/Terms/parser checks
pass 37 tests, including the five unchanged admin option tests. The
one-product parity guard passes. The final manifest retains every previous
source, refreshes the six reviewed backend sources above and adds the three
explicit implementation sources, for 131 total.
