# Policy-1 authenticated journeys — 3 December 2026

## Browser acceptance

Four actual signed-in browser journeys passed on the existing development branch, using the existing authorised provider and customer accounts. Each journey used the shared public profile calculator, address repricing, capacity hold, direct booking, provider confirmation, hosted Stripe sandbox Checkout, signed HTTP webhook, private PNG/PDF upload, customer previews, customer-generated completion code, provider completion, customer confirmation and exactly one source-linked sandbox transfer.

| Category | Customer total | Platform allocation | Provider transfer |
|---|---:|---:|---:|
| Delivery | £62.50 | £5.63 | £56.87 |
| Collection | £62.50 | £5.63 | £56.87 |
| Recovery | £62.50 | £5.63 | £56.87 |
| Inspection | £200.00 | £18.00 | £182.00 |

Actual application bearer authentication, Nest controllers/permissions/DTOs, multipart parsing and Supabase private storage were used. The customer signed-download bytes matched the independently validated PNG and PDF fixtures. Inspection recorded the required outcome and fault summary. Every booking used completion policy 1. Completion consumed one code and retained one immutable proof; payment remained PAID with no transfer until customer confirmation. Duplicate confirmation returned HTTP 400 without changing settlement, the quotation or the transfer count. Canonical Stripe API reads verified the charge, signed event, destination and source transaction.

[Sanitized four-category evidence](evidence/policy1-authenticated-browser.json). Delivery screenshots cover provider/customer light/dark panels and their lower controls: files named `policy1-delivery-browser-*.png`. Completion codes, tokens, signed URLs and credentials are not included.

## Isolation and limits

The web and Nest application ran on loopback against a new disposable `carmazium_policy1_ui_qa` clone. The preserved `carmazium_release_stage` database was not migrated or modified; seven table counts and full-row hashes matched the pre-test baseline. Existing local PostgreSQL and production application identities were preserved.

Eligibility, capability approval, future service windows, vehicle details, handover, addresses and road routes were explicitly synthetic. The postcode estimate was repriced for the synthetic full-address route. This demonstrates application integration, not actual road mileage, real geographic eligibility or a physical vehicle handover. Stripe used the existing sandbox and provider; all money objects were test mode. Scheduled tasks, outbound email and push were disabled/stubbed only in the isolated host. No production schema, account/profile, bucket policy or application configuration was changed.

These results supersede the earlier policy-0 hosted happy path for this scoped browser lifecycle. They do not complete actual staff sign-in, physical Android/iPhone, real road routing, bank payouts, commercial VAT/fees, the entire dispute/chargeback matrix or production cutover.

## Refund concurrency correction

The actual sandbox refund-webhook tests exposed a late-write race: another delivery could finalize settlement while an earlier refund request/webhook awaited Stripe. Its unconditional reference/status write could then rewrite the finalized payment audit row. No duplicate money movement was observed in the failing runs.

Refund, reversal and settlement-reference writes now condition their update on the still-current payment claim and refund amount. A late original request returns a conflict; a stale webhook returns without modifying the finalized payment. Existing final transaction guards, immutable agreed prices and Stripe idempotency keys remain in place.

Two deterministic PostgreSQL regressions reproduce late webhook and late original-response ordering. Two opt-in actual Stripe tests deliberately lose the successful refund-creation response, retain the pending claim, and recover from a real CLI-forwarded signed HTTP refund event. Duplicate signed deliveries preserve the finalized row; tampering is rejected; canonical refund/transfer counts remain one where expected. Full refund and partial held refund passed. Their paid-state setup, identities and admin service invocation are synthetic. See [refund reconciliation](DIRECT_BOOKING_FAILURE_RECONCILIATION.md).

## Verification

- Ordinary marketplace PostgreSQL regression: **81 passed, 11 external cases skipped**.
- Settlement/audit PostgreSQL suite: **31 passed**.
- Affected services/payment unit suites: **143 passed**.
- New real refund-webhook cases: **2 passed, 90 unrelated cases skipped**.
- Backend TypeScript and build passed. Reviewed knowledge facts remain accurate; 118 source fingerprints passed after updating the changed service fingerprint.

These are separate scoped runs; do not sum them with full CI or historical totals. Final-head CI is recorded in PR #1061. Weighted component acceptance remains **47.95%**, with **52.05% remaining**, because partial compound gates earn no extra credit. PR #1061 remains draft; no production deployment, live payment activation or store release is authorised by these results.

## Authenticated Android continuation

A fifth, separate delivery booking passed a mixed browser/native journey. The existing full native source ran in Expo Go on BlueStacks against the same loopback API and disposable clone. The original installed package `uk.carmazium.app` was not replaced. The provider signed in through the actual native login form, opened the new paid booking by its native deep link, started it, selected the validated PNG/PDF through Android's real document picker, entered the customer code and completed the job. Both downloaded private files matched their original bytes. The database retained one proof and one consumed code, with PAID funds and zero transfers before customer confirmation.

The provider signed out locally. The customer then signed in through the native login form, opened the same native job, viewed the retained evidence/summary and used Confirm Completion plus the explicit release confirmation. Canonical Stripe reads verified one source-linked £56.87 sandbox transfer from the £62.50 charge, and a duplicate authenticated HTTP confirmation was rejected unchanged.

[Android evidence](evidence/policy1-authenticated-android.json). Screenshots `policy1-android-provider-private-files-light.png`, `policy1-android-provider-completed.png`, `policy1-android-customer-confirm-dark.png`, `policy1-android-customer-evidence-dark.png` and `policy1-android-customer-released-dark.png` record actual authenticated screens. The solid dashboard defaults were also visually checked in the running app's light and dark themes; dark Sell/Buy and Business/Services captures are saved separately.

Booking/calculation, hosted Checkout and customer code generation in this fifth case used the browser. This does not establish a wholly native booking-to-Checkout-return journey or native customer code generation, all four native categories, a physical device, push notifications or a store binary release. Expo Go reports its known remote-push limitation; outbound push was disabled in the isolated backend. The theme choice was applied with an Expo process restart, not a production update.

Ten exact owned private-storage objects across these five jobs were removed after verification; retained local evidence/proof rows were preserved. [Cleanup evidence](evidence/policy1-storage-cleanup.json). No bucket-wide cleanup, policy change or production record deletion was performed.
