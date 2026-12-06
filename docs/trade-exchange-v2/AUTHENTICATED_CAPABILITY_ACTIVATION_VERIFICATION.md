# Authenticated capability activation — 4 December 2026

The existing authorised add-capability journey now has integrated development acceptance through final approval. This closes the remaining scored component in #1051; it does not establish production activation, full installed-app navigation, payment settlement or store readiness.

## Executed journey

Three existing authorised accounts signed in through real Supabase authentication. Actual source components and Nest bearer guards/controllers operated against a loopback-only, rollback transaction in the disposable PostgreSQL database. The owner used the existing team panel to add Delivery and Inspection to the shared business, saved both business declarations and distinct postcode coverage, and uploaded three synthetic PNG insurance fixtures through the existing Documents & Insurance component. No capability or declaration was seeded.

The administrator used the existing review page to approve delivery Motor Trade Insurance, delivery Public Liability and inspection Public Liability, then approve both capabilities. The actual PaymentsService readiness method read the existing synthetic Connect provider in the existing Mazium Stripe sandbox. Platform identity and non-live balance were checked before proceeding; its SDK wrapper permits only that provider's account retrieval. Four real readiness reads returned submitted details, enabled payouts, active transfers and no outstanding requirements. No Stripe account, onboarding link, charge, transfer or refund was created.

Both capabilities ended APPROVED / VERIFIED with current declarations and expiry 31 January 2027, bounded by the test insurance. SQL confirmed exactly two capabilities, one shared provider extension/business name, one unchanged core KYC and refreshed local payout readiness. Repeating both applications returned the same approved IDs without duplicating identity or resetting approval.

Eight access checks passed: owner and unrelated-account administrator writes returned 403, anonymous writes 401, and unrelated declaration writes 403. Two genuine administrator attempts before insurance approval returned 400 for the missing requirements, despite successful real Stripe readiness. Final positive approvals used the source administrator UI.

The existing Android document component ran in Expo Go on emulator-5554 with real owner sign-in, native API and the same backend transaction. Both services displayed Approved and current with the correct expiry. Three real Android picker uploads were already accepted in the preceding native document checkpoint; this run adds continuity after final activation, using browser uploads. Screenshots were visually inspected for readable text and unclipped controls.

## Evidence and preservation

- [Acceptance, HTTP events, document hashes and cleanup](evidence/activation-20261204/acceptance.json)
- [Access denials, incomplete-approval rejection and same-ID reapplication](evidence/activation-20261204/access-and-reuse.json)
- [Tested source manifest](evidence/activation-20261204/tested-source-manifest.json)
- [Delivery administrator approval](evidence/activation-20261204/admin-delivery-approved.png)
- [Inspection administrator approval](evidence/activation-20261204/admin-inspection-approved.png)
- [Android delivery](evidence/activation-20261204/android-delivery-approved.png)
- [Android inspection](evidence/activation-20261204/android-inspection-approved.png)

All three private test objects were removed and absence verified. The transaction rolled back; the existing local synthetic Connect account link was restored exactly. Four successful temporary sign-ins were signed out locally. Outbound notifications and email were captured/suppressed. Test credentials remained in process memory; none are in committed fixtures or evidence. Production business records, database schema, bucket settings and payment flags were unchanged.

The run started from 102ed95101f611d07b30708d4e0fc6fbabba4111. A subsequent message-only correction removes the obsolete invitation to quote on jobs and directs successful applicants to shared service settings; the source manifest records the version exercised by the integrated run. Ten new activation-host isolation guards and six preceding document-host guards passed, as did 106 affected backend tests. Backend build and both browser fixture builds passed. Exact final-head CI is recorded in PR #1061.

## Reproduction and boundaries

Build the backend, then run scripts/capability-activation-browser-fixture.cjs. Start backend/scripts/capability-activation-qa-host.cjs only with CAPABILITY_ACTIVATION_QA=1, the exact disposable loopback DB, three authorised role-verified account emails, prepared assets, the existing project storage configuration, and an existing sk_test sandbox credential supplied in memory. CAPABILITY_UI_EVIDENCE selects the sanitized output file. The host expires after 45 minutes, rolls back its SQL, removes only its owned object prefixes and signs out only its own sessions. Its ordinary CI tests exercise refusal paths and require no credentials or external network.

Business identity, paid dealer KYC and service-enabled flags are synthetic local projections. Real accounts authenticate against the existing project; production account eligibility is not modified or certified. The UI uses isolated login/navigation adapters, not the normal installed application shell. The existing sandbox onboarding was reused, so this is not a fresh hosted-onboarding acceptance. Full emulator navigation, staff job completion, iOS/Windows continuity, geography/advanced pricing, commercial/payment reconciliation and release gates remain open. No physical Android phone is required for the authorised emulator continuation.

#1051 advances from 6/7 to 7/7 scored development components, adding 10/7 weighted points. Using the existing unrounded fractions gives **55.21% verified component acceptance / 44.79% remaining**. Extra dashboard addendum, normal app/device and production-release gates remain independently open; this is not a claim that the marketplace is commercially operational.
