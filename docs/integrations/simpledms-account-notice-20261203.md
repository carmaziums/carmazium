# SimpleDMS account acknowledgement — SD-ACCOUNT-20261203-1

Status: both companies have approved the Schedule D alternative; account-notice-only activation is configured for the normal deployment pipeline. Runtime activation must be verified after deployment. Prepared 3 December 2026 against Revision 8 (10 November 2026), Schedule D pages 23–24 and clause 20. The signed execution pack remains authoritative and privately archived. No signature is added or represented by this record.

## Bilateral approval and account-notice release

SimpleDMS Ltd expressly approved SD-ACCOUNT-20261203-1 in Stephen's 3 December reply (Gmail `1a23d065ebab2e6e`). The director authorised CarMazium's written confirmation, sent in the same thread as `1a23d08330626b03`. The approval record is [issue #564](https://github.com/carmaziums/carmazium/issues/564#issuecomment-7387176422). The six provisions below remain unchanged.

PR #1070 was merged and deployed with the notice disabled. The additive production migration, protected table grants and zero backfill were verified. This subsequent configuration enables only `PARTNER_API_SIMPLEDMS_ACCOUNT_NOTICE_APPROVED`. It does not set partner API activation flags, credentials or inventory IDs. Existing accounts must genuinely acknowledge missing account-level information; old Terms receipts remain unchanged. No customer acknowledgement is inserted by this release.

Rollback: set only `PARTNER_API_SIMPLEDMS_ACCOUNT_NOTICE_APPROVED=false` and redeploy. Preserve all genuine receipts and withdrawal records. Separate director authorisation for credentials/live data and bilateral written launch approval remain required.

The sections below retain the original implementation and verification checkpoint; their then-pending approval/deployment statements are superseded by this release record and the runtime evidence in issue #564.

## Proposed mechanism and purpose assessment

Stephen's 1 December 15:49 reply accepted the account mechanism in principle and requested both companies' written Schedule D approval before use. The detailed proposal SD-ACCOUNT-20261203-1 was sent to Stephen and Patricia on 3 December; formal confirmation remains outstanding.

1. An authenticated seller sees the current Terms, account-scoped BuySmart notice and linked privacy notices before acknowledging them once. New accounts use the existing acceptance action. Existing accounts acknowledge only missing information; the original Terms receipt is preserved.
2. The server protects identity, notice version/hash, original timestamp and channel. Subsequent eligible listings and relistings link to that real receipt, with derivation time and actor. An authorised platform admin can relist for the same seller without impersonating a fresh seller acknowledgement.
3. Repeated unchanged photo permission or BuySmart acknowledgement is not required for each upload or relisting. Vehicle-specific factual declarations remain accurate and separate. Unresolved on-behalf cases remain excluded.
4. Missing/outdated evidence, rights objections or withdrawals prevent sharing. No blanket legacy backfill, retrospective acceptance or presumption that old Terms acceptance proves presentation of an unseen notice. Material notice/scope changes require appropriate renewed transparency and action before sharing.
5. This changes acknowledgement timing and evidence, not authorised purposes, recipients, data fields or retention. The focused purpose-compatibility assessment identifies no new processing purpose: the live-inventory and restricted historical dealer-research purposes remain those already assessed. Prior transparency, applicable owner/keeper notices, effective objections and withdrawals, and separate consent wherever required remain prerequisites. Copyright permission is not blanket GDPR consent.
6. All other contract safeguards and commercial terms remain unchanged. Both companies' written approval of this alternative is required before use. It does not authorise credential issuance, live sharing, joint production testing, production activation or a Pilot Launch Date.

The former 2 December provisional test slot has passed. A replacement window and a suitable existing identity-restricted expiring vault have been requested. No customer record or credential was emailed.

## Implementation

- New account notice: `2026-12-03.account.1`, SHA-256 `ba379c3f184513b18517dfa882e93a0765b49a8a2d3005806a1c87cf2efe7211`. Hash covers the exact manifest including linked notices.
- Existing Terms version/hash and the 83-section documents remain unchanged.
- `account_partner_notices` is server-only, unique per account/version, with immutable acceptance upserts and a separate withdrawal marker. Repeated acknowledgement cannot lift withdrawal.
- A composite foreign key binds each derived listing receipt to its actual seller. Listing provenance includes the original account notice ID and the derivation actor/time. Public listing responses omit that metadata.
- The shared listing creation helper covers website, native and Quick List submissions. Conversion, linked listings, publication, seller relisting and authorised admin relisting use the same evidence rule. Reading Terms/status does not backfill existing listings.
- The alternative query requires current account notice and Terms evidence, no account withdrawal, and a self-keeper listing without unresolved on-behalf indicators. Existing operator-approved listing IDs and live-state checks still apply to list, detail and referral routes.
- Web/native account UI presents the notice once. If Terms were already accepted, the action is “Acknowledge notice once.” With this route enabled, listing forms retain vehicle facts without asking for another BuySmart acknowledgement. Older clients continue under the existing per-listing rule; no unseen notice is inferred for them.

`PARTNER_API_SIMPLEDMS_ACCOUNT_NOTICE_APPROVED=false` by default. The old `ACCOUNT_TERMS_APPROVED` boolean still cannot grant account-notice eligibility. Do not enable the new flag until the bilateral record is complete. Partner credentials, feed activation and pilot launch retain their separate approvals.

## Verification at this checkpoint

- Backend full suite: 2,592 passed; 150 intentionally skipped integration/environment-dependent cases. The separately executed PostgreSQL test below is not counted as those skipped cases.
- Backend, website and native TypeScript checks pass.
- Eleven rendered native acceptance tests pass, including Android/iOS missing-notice acknowledgement, failed save, identity switching and preserving existing acceptance.
- Existing three Terms/disclosure parity tests pass.
- Disposable PostgreSQL 17: exact additive migration, concurrent acceptance idempotency, seller binding, default-off query, actual shared creation, actual admin and seller relisting, conversion/publication, no legacy backfill, on-behalf exclusions, client read/write denial and withdrawal across listings pass.
- Existing synthetic PostgreSQL cold restore/replay regression passes, preserving acceptance/expiry clocks and suppression. This is not a full production database/Storage restore.
- No production migration, deployment, new installed app verification or activation is claimed by these local results. Store submissions/signing identities have not been changed.

## Release and joint acceptance

1. Complete normal repository CI/release gates. This non-AI receipt change uses the existing exact-before/after-hash review mechanism to avoid unnecessary paid model calls. AI prompts, knowledge and tools remain unchanged; unknown backend/AI changes still require their normal evaluation. No paid evaluation was requested or run.
2. Apply the additive migration and deploy with the new flag off; verify protected grants/provenance and authenticated account flows in the deployed build. Preserve existing app/store identities and pending reviews.
3. Record both companies' exact written approval, then enable only the account-notice mechanism after its deployed checks. This alone must not turn on partner access.
4. Choose and freshly review a small real-data sample for the rescheduled test. At the read-only 3 December checkpoint, 15 active auctions matched current receipt and keeper checks; they were not automatically approved or shared. The handover auction had ended and its saved provenance still covered Terms only.
5. Obtain the director's separate credential/live-test authority, verify the agreed secure handover, run controlled joint acceptance, revoke and delete test data, record redacted evidence, then obtain both companies' written launch approval and precise Pilot Launch Date.
