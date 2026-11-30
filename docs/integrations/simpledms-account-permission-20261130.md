# Account permission and linked-auction correction — 30 November 2026

The owner requires one account Terms acceptance, not repeated photo licences for each vehicle. The accepted 29 November Terms already state in section 8 that submission confirms photograph rights without a separate signature; section 47 expressly licenses live partner distribution including SimpleDMS/BuySmart. This implementation uses that actual protected acceptance, not a fabricated acknowledgement of the separate listing disclosure.

## Provenance and exclusion

- `ACCOUNT_TERMS:2026-11-29` identifies account-derived permission. Its stored hash is the exact accepted Terms hash, **not** the listing disclosure hash. Its timestamp and channel are the original account receipt's values, including WEB when a later action happens on another device. The original receipt is never edited or duplicated.
- Only a fresh authenticated submission by the seller can derive this evidence. The account receipt must match the seller, version, document hash, allowed channel and precede submission. A different staff/admin actor cannot borrow the seller's Terms acceptance.
- Standard web/native create and Quick List share the create service. Seller photo edits, seller draft/rejection submission, full auction-to-retail conversion and linked retail/auction creation use the shared resolver. Admin approval, read requests, cron activation, Terms acceptance and notice delivery do not opt legacy listings in. Relisting unchanged records preserves their evidence; absent evidence remains excluded unless the seller makes a qualifying fresh submission.
- Unchanged linked copies can preserve an exact existing per-listing disclosure receipt without resetting its date. Old unversioned receipts do not qualify. Scraped imports do not receive permission merely from downloading photographs.
- An explicit withdrawal records a `WITHDRAWN` marker with a NULL acceptance time. It overrides account permission, propagates to the same owner's reciprocal linked advert, and survives clones and photo changes. A missing field cannot reverse it. A fresh exact explicit declaration is needed to lift it. Stale protected writes use a snapshot comparison to avoid overwriting a concurrent objection.
- List, count, detail and signed referral queries share the same permission predicate. Account-derived records also require the seller to remain active and retain the matching Terms receipt. Existing live/time/deletion checks, field allowlist and public-image restrictions remain.

## Contract confirmation gate

`PARTNER_API_SIMPLEDMS_ACCOUNT_TERMS_APPROVED` defaults OFF. Account-derived evidence can be recorded internally, but feed/count/detail and signed referral queries exclude that basis unless this flag is exactly `true`. It may be enabled only after written confirmation of the account-level disclosure mechanism and the applicable notice evidence. The existing three integration activation flags remain separate and OFF. Existing exact per-listing receipts retain their current eligibility rules. This avoids claiming that copyright permission proves the separate partner disclosure requirement.

A PostgreSQL regression test also verifies an AUCTION/BASIC draft can be repaired to FREE and submitted for review using the updated timestamp returned by the repair. It retains optimistic concurrency protection without rejecting the service's own change.

## Important limits

This provenance is contractual photograph permission, not a fabricated per-listing signature or blanket GDPR consent. The signed Revision 8 disclosure/privacy requirements, actual photograph rights and any indirect owner/keeper notice must still be established before the proposed production sample is released. Confirm the account-level implementation against the agreed source-transparency acceptance with SimpleDMS during joint acceptance. No production key, feed enablement, historical transfer or pilot start is performed by this change.

There is no bulk backfill or automatic repair of previously stored production rows. The director's proposed sample is a new auction linked to an older retail advert; the linked-create path previously omitted all four evidence fields. Any narrowly scoped correction must identify the new auction, verify the original receipt predates the submission, preserve its timestamp and channel, and record the repair separately. The old retail advert must remain unchanged.

## Notifications

Terms section 72 permits email **or another appropriate channel**. The approved implementation has protected in-app notice receipts, not email delivery receipts. At the read-only 30 November checkpoint: 1,861 active accounts, 1,861 protected notices, zero pending. First delivery was 29 November 18:45:27 UTC; its 30-day period has not elapsed. No duplicate broadcast or invented email-delivery claim is needed. Express acceptance and genuinely new submissions are assessed separately from passive notice expiry.

## Validation scope

Unit tests cover original timestamp/channel reuse, wrong seller, invalid/future/absent acceptance, old submissions, legacy exclusion, unchanged-copy evidence and withdrawal precedence. The isolated PostgreSQL 17 recovery exercise additionally invokes the real retail-to-auction service, verifies the account-derived linked row and actual partner detail query, and propagates a withdrawal across the linked adverts. It still verifies cold restore, suppression/correction/expiry replay and corrupted-backup rejection using synthetic data only. It is not a production database/Storage restore.

Existing native binaries, signing identities, Google Play production review and Apple submission are unchanged. No additional paid infrastructure is required.


## Controlled inventory scope

`PARTNER_API_SIMPLEDMS_LISTING_IDS` is a server-only comma-separated list of explicitly approved listing UUIDs. Unset, blank, wildcard, malformed or more than 100 entries yields no inventory. Duplicate IDs are collapsed. All IDs must use canonical lowercase UUID syntax. This scope is an additional restriction on feed, pagination counts, detail, signed referrals and new attribution claims; it never overrides live status, withdrawal, account-disclosure approval or the existing activation flags. Removing an ID stops fresh detail/referral access even while an earlier signed link has not expired. Existing internal attribution history is not erased.

Production scope is left empty. After the required pre-test checks and separate credential/data-sharing authorisation, an operator may configure only the approved sample IDs. The nominated independent seller's vehicle is not hardcoded or automatically opted into this scope. Expand only by explicitly approved IDs; no whole-inventory switch is introduced. Synthetic recovery tests configure only disposable fixture UUIDs and exercise absent/invalid scope, one permitted vehicle, excluded detail and excluded signed referral.

## Independent closeout evidence

Backend correction and production verification are recorded in issue #564 comment 7276549842; installed Android v140 account switching, preserved WEB receipts, private-account pre-acceptance prompt and recognition of the director's later WEB acceptance are recorded in comment 7277636483. The Terms acceptance service does not update account roles. A concurrent change to the second test account's role was observed and was not overwritten.

The sample's rights basis is its own seller's genuine accepted Terms sections 8/47 and later authenticated republication, with the protected provenance repair and media review; it is not Pulse Cars stock and does not require the director to grant an independent seller's copyright. No separate non-lister is established by the current keeper declaration. Whether further indirect notice applies is resolved against the actual partner processing and published notice, not inferred from public photographs or imposed automatically.

CarMazium engineering, notice delivery and installed Android checks are evidenced. Remaining pre-data dependencies are the partner's written Schedule C9–C10 mechanism confirmation, published source/privacy information and applicable delivery evidence, provider readiness and controlled joint acceptance. The existing initial-pilot recovery exception remains as agreed. This record does not authorise credentials, sharing, optional AI, launch or a Pilot Launch Date.
