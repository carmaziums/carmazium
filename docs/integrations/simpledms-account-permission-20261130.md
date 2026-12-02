# One-time photo permission and listing source notice — 30 November 2026

## Confirmed mechanism

Stephen's reply at 16:39:59 UTC on 30 November confirms that photograph permission may be recorded once at account level. It separately requires the short Schedule C BuySmart source disclosure and published privacy link within the existing combined listing declaration, with a genuine acknowledgement for each eligible new listing. There is no second checkbox and no repeat photograph licence. This supersedes the earlier proposal to release account-only provenance after an approval flag.

The signed 36-page Revision 8 remains authoritative. Schedule C supporting annex page 35 supplies the exact short disclosure. The live SimpleDMS privacy page now contains section 18 at https://www.simpledms.co.uk/privacy#carmazium-buysmart, dated 30 November 2026. A direct live fetch verified that section; an earlier search extraction still showed the old page and was not used to deny publication.

## Implemented evidence

Account Terms remain version `2026-11-29` with their original hash, timestamp and channel. These protected idempotent receipts are not replaced or duplicated. The updated web/native combined declaration uses disclosure `2026-11-30.1`, includes the exact Schedule C short source disclosure, the published SimpleDMS link and a statement that photograph permission is already recorded through the account Terms. Existing vehicle-specific factual declarations remain.

A fresh authenticated seller acknowledgement with exact disclosure version/hash/channel is stored at its actual submission time when matching account Terms acceptance already exists. This listing acknowledgement takes priority over account-derived licence provenance. It does not reset the account receipt or fabricate a notice accepted on another device. Staff/admin actions cannot borrow a seller's acceptance or create the seller's acknowledgement.

An authenticated seller submission without the exact declaration may retain `ACCOUNT_TERMS:2026-11-29` provenance internally, but it is never eligible for the partner feed. The old account-approval boolean cannot bypass the requirement. Feed, count, detail and signed referrals require the current listing receipt and matching current Terms on an active seller account. Older installed clients can still perform ordinary marketplace work but cannot acknowledge text they have not seen.

New linked listings and conversions do not inherit another listing's source acknowledgement. The same listing's genuine acknowledgement survives publication without a timestamp reset. Mirrored photo changes do not manufacture acknowledgement for the other listing. Missing or stale declaration metadata remains excluded. Explicit withdrawal survives linked copies and photo changes; fresh exact seller acknowledgement is needed to lift it. Protected snapshot comparisons prevent overwriting a concurrent objection.

The shared resolver covers web/native/Quick List create, seller photo changes, draft publication, full conversion and linked creation. Paths without a genuine current acknowledgement stay out of partner distribution. No legacy backfill is performed.

## Sample and affected-person delivery

The earlier nominated independent seller's auction was repaired only to reflect its original account photo-permission provenance. That does not prove acknowledgement of this newly linked source notice. It remains excluded until its seller genuinely acknowledges the current listing disclosure and the remaining release requirements are met. The older retail advert remains unchanged. It is not Pulse Cars stock, and the director cannot grant its independent seller's copyright or acknowledgement.

For self-listed vehicles, present the source disclosure and linked notice in the authenticated listing flow and retain the actual versioned acknowledgement. Where a person lists on another affected person's behalf, the operator must not add the listing to the approved partner sample until applicable notice delivery to that person is established. Use existing direct service correspondence where appropriate and retain minimal protected evidence of recipient, notice version/URL, delivery channel and date. A seller checkbox alone is not proof of delivery to someone else. Unresolved cases stay excluded; no blanket Article 14 exemption is asserted. The initial controlled sample can use qualifying self-listed vehicles. There is no automated third-person delivery system claimed here.

## Controlled release and revocation

`PARTNER_API_SIMPLEDMS_LISTING_IDS` is a server-only comma-separated list of explicitly approved listing UUIDs. Unset, blank, wildcard, malformed or more than 100 entries returns no inventory. Duplicate IDs are collapsed; canonical lowercase UUIDs are required. This scope additionally restricts feed/count/detail, signed referrals and new attribution claims. Removing an ID stops fresh access with an earlier signed referral. Existing internal attribution history is retained.

Production scope stays empty. Global, partner and production approval switches remain OFF; the old account-basis switch remains OFF and no longer relaxes eligibility. No credential is issued or shared. Photograph/registration/current-bid/region/referral fields remain separately configured. Public CarMazium photo URLs are not revoked by revoking a partner key: downstream live display/copies must be removed under the agreed snapshot/withdrawal procedure and verified jointly. Historical records and saved reports exclude photographs and photo URLs.

## Notification and verification scope

Terms section 72 permits email or another appropriate channel. At the 12:16 UTC deployed checkpoint, 1,862 eligible accounts had protected in-app notices and zero were pending. These are delivery records, not acceptances or email receipts. First notice delivery was 29 November 18:45:27 UTC; that notice's 30-day period ends 29 December at the same time. Newly updated counts must be refreshed before launch.

Previous deployment and installed Android v140 verification are recorded in issue #564 comments 7276549842, 7277636483 and 7278211917. Those checks retain their historical scope; they did not verify this new source notice on an updated installed binary. Native source changes must go through the existing release path; preserve app IDs, certificates and the pending Apple submission. Old binaries stay excluded from partner eligibility.

Unit and isolated PostgreSQL tests verify account-only exclusion even with the former approval flag, genuine fresh listing acknowledgement, original Terms receipt preservation, same-listing publication, linked withdrawal, empty/invalid/single-selected inventory, cold restore/replay and corrupted-backup rejection. This is synthetic testing, not a full production database/Storage restore. The agreed initial-pilot recovery exception remains.

Stephen received the non-secret API/photo locations, fields, referral, withdrawal and revocation details in the reply sent on 30 November. Provider readiness, applicable source-notice delivery, joint live/historical acceptance and separate credential/data-sharing/launch authorisations remain prerequisites. No pilot start date is established by this change.
