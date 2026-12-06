# Nearby providers, mobile filters and dispute review

6 December 2026, draft PR #1061. No production rollout.

## Search and navigation

With a postcode, saved retail centre or device coordinates, web and native provider directories now default to nearest first. Without a centre the default remains alphabetical. Choosing alphabetical order overrides the distance default. Price comparisons continue to rank by calculated customer total. A search radius measures straight-line distance and does not determine billable mileage.

The live GB postcode test used public postcode fixtures and synthetic businesses. A London centre returned London, Birmingham, Cardiff and Edinburgh in that order. Five miles retained only London. The separate Birmingham, regional, alphabetical and unknown postcode checks passed.

The signed-in Chrome exercise used a disposable database with two synthetic providers. Only in the clone, one provider was assigned SW1A 1AA and the synthetic dealer was given a fictional contact number to exercise the normal dashboard. The other provider retained B19 1ES. No provider was approved or published in production.

At SW1A 1AA, the directory placed the London supplier first at 0.0 miles and the Birmingham business second at 102.4 miles. Choosing A–Z reversed the order. A background tab previously lost its search on reload because saving waited for animation frames. The corrected page saved submitted filters immediately and restored both tested orders on reload.

Resizing the hidden desktop tab to 390 CSS pixels left a stale sidebar and only 38 pixels for results. After the fix the desktop sidebar measured 288 pixels at 1440, collapsed at 390, and left 350 pixels for results with no horizontal overflow. Opening Filters displayed the mobile dialog and submitting nearest first returned the correct order. This is a responsive browser check.

The provider page previously invited users to post competing requests even when the customer link opened published prices. The marketplace version now explains earlier requests and directs customers to compare prices. My Work opened the assigned history with original allocations. Legacy mode retains its original customer intake link. Browser form and route checks used programmatic activation in a background tab and do not count as a full physical tap audit.

## Financial review

Three negative cases reproduced an incorrect allocation before the fix. A dispute larger than the captured payment could pass after full or partial restoration. A dispute marked lost could also pass after the entire principal returned. These now require review. Legitimate partial recoveries, fully restored wins and existing retained-fee review rules are preserved. No fee allocation policy, recovery instruction, transfer or payout was changed.

## Verification

The search and dispute changes began at 0d57e8072. Commit 2d7a7d1da synchronised the generated native contract, adding the unused web restoration helper. The web fixes exercised in the local preview were committed in 7704bb888. Web and native type checks passed, along with 195 marketplace and saved-provider tests, 60 QA build tests and 77 focused backend tests. The optional GB network test passed separately. Counts across suites overlap.

## Staff and customer access

At dfabb1a18 the staff view explains the owner grant needed for business bookings. In Chrome, a synthetic staff member whose permission had been revoked saw no business requests. Switching to Personal showed the three requests belonging to that user. The identifiers matched the database. No grants changed during the browser exercise. Both isolated browser sessions were revoked.

The supporting checks passed 14 backend tests, 30 permission UI tests and 61 web tests. The web type check and knowledge fingerprints passed. A further 16 PostgreSQL permission integration tests passed in a disposable copy with only the test database name guard adapted to that copy. It was dropped afterwards.

## Signed Android QA

The first isolated APK (100179, 0d57e8072) reproduced the London and Birmingham distances, alphabetical override and five-mile exclusion in BlueStacks. It also exposed alphabetical radius choices and incorrect singular wording. Commit 863732a44 corrected the heading and picker while preserving alphabetical sorting for other pickers.

Build 100180 (run 47679806422) showed 5, 10, 25, 50, 100 miles and Any distance in order. The five-mile query returned the London supplier alone. The footer still said “1 matching providers”. A rendered test reproduced the failure. Commit 839bdbaa3 shares the count between heading and footer. Both positions are tested with zero and one result for providers and journey prices. All 114 tests in the focused rerun passed and native type checking passed. GitHub's backend job on that commit passed 3,899 tests and skipped 686.

Build 100181 ([run 47682313152](https://github.com/carmaziums/carmazium/actions/runs/47682313152), source 839bdbaa3) passed archive, signer, package, configuration and installed APK digest checks. SHA-256 was c9cc7b5eb7ded3725161979b5762c30c9ec7904863cb29be15dd2c85db926c69. In the signed-in delivery directory the radius choices remained in numeric order. Searching SW1A 1AA within five miles showed only Westminster, London at 0.0 straight-line miles. Both the heading and footer read “1 matching provider”.

## Scope and release status

The installed QA builds use local signing, a loopback API, synthetic accounts and synthetic road routing. Production links, over-the-air updates and native Stripe payments were disabled. Postcode search was exercised. Android device location permission, physical phones, iOS and production road mileage were outside these checks.

After testing, sorted full-row digests matched the source fixture for four bookings, twelve booking events, four service jobs, one customer permission and empty payment and settlement-operation tables. The temporary server was stopped and the disposable database removed. The original fixture was retained.

Reuse the retail location flow for voluntary location sharing and manual postcode searches. Keep manual entry available when permission is declined. Do not turn straight-line proximity into a chargeable road distance. No new mapping account, licence enquiry or billing change was made.

The existing weighted acceptance measure stays at 63.21%. Remaining work includes real supplier and operating-base validation, a route source suitable for retained quotes and Northern Ireland coverage, actual fee evidence and end-to-end payment, refund, dispute, reversal and payout reconciliation, remaining role and platform handoffs, and controlled release approval. Keep the PR in draft and live booking and payment switches off.
