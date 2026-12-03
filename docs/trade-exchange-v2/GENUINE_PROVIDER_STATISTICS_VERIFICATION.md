# Genuine provider statistics — 3 December 2026

## Definition and implementation

Marketplace cards and native shared-profile service summaries now display the account's recorded **completed paid service jobs**. It is one count across service capabilities, alongside the existing single overall account rating. Multi-vehicle jobs count once; offering revisions, service categories and reviews do not multiply the total. No self-reported profile total is used.

The read-only catalogue query requires a released job with completion and confirmation timestamps, no cancellation, a matching released payment/customer/provider/gross amount, positive gross, paid/released timestamps, a recorded live-mode Checkout identifier and payment/transfer references. Missing or sandbox Checkout mode, incomplete/unpaid/cancelled jobs, refunds/refund requests and dispute records are excluded. This conservative count is not a bank-payout claim. Refunds/disputes can reduce the displayed count; historical records remain unchanged.

Clients show an explicit unavailable message for a missing or invalid count, rather than inventing zero. A genuine database zero is displayed as zero. The explanation states that the count spans all services and excludes test, refunded and disputed jobs. No job IDs, payment references, customer identities or private addresses are returned in the statistic. The existing overall seller-review aggregate remains the account rating; no new rating table or average is created.

## Production read-only source check

On 3 December at 22:29:07 UTC, an explicitly read-only transaction against the existing Supabase project found **10 service-job rows, zero service-payment rows, zero qualifying completed paid jobs and zero providers with a qualifying count**. No production rows, schema, flags or configuration were changed. The existing authorised provider account's canonical seller-review aggregate was separately read: no reviews, average null. Synthetic local QA ratings must not be presented as that production account's rating.

The production check verifies truthful zero/source mapping. Positive-count and exclusion behaviour is tested in disposable PostgreSQL; it does not claim real paid production completions or new bank payouts.

## Verification

- Catalogue/comparison unit suites: **79 passed**, including recorded/zero/invalid count handling and the existing single-account-rating assertions.
- Complete local marketplace PostgreSQL suite: **86 passed; 11 external cases skipped**. The new matrix counts two synthetic settled jobs, counts a two-vehicle job once, excludes incomplete, cancelled, self-customer, mismatched-price/customer, unpaid, sandbox/unknown-mode, missing-reference, refund and dispute cases, preserves one count across service categories, and updates it after a refund. Stripe-shaped IDs are synthetic local fixture strings; no Stripe API call occurs.
- Web/native rendered comparison and marketplace tests: **40 passed**, covering zero, singular/plural and unavailable count labels with the existing overall rating. Counts overlap broader CI and are not added to it.
- Backend, web and native TypeScript passed; shared native contract sync and 118 reviewed knowledge fingerprints passed.
- An initial database fixture was rejected because its default radius coverage lacked verified coordinates. The fixture was corrected to explicit synthetic postcode coverage; eligibility enforcement was preserved and the complete suite rerun successfully.

## Acceptance

This completes the previously uncredited **genuine statistics** development criterion in #1048. The other five marketplace/storefront component criteria were already credited in the existing register. Its assessment moves from 5/6 to 6/6: **+2.50 weighted points**, taking verified component acceptance from **47.95% to 50.45%**, with **49.55% remaining** (using the original unrounded fractions).

This is development component acceptance, not commercial operation or release approval. No credit is added to the compound routing, full-native/completion, payments/commercial or release gates; #1052 remains 4/7 and #1053 uncredited. The marketplace stays disabled in production. No production deployment, migration, payment activation or store release occurred.

## Routing dependency checked in parallel

All five connected CarMazium Vercel projects were inspected through environment-variable metadata without decrypting or printing values; none had a Maps routing credential, and none reported hidden production variables. The known current laptop checkout/configuration locations had no matching Maps key. The existing Google Cloud account requires owner re-verification. The director was asked to complete that on the laptop, without sharing a password. No API, key, billing or production routing setting was changed.

## Final Android readability check

Actual native provider cards passed light and dark visual inspection at 390 dp content width and 130% system text. The zero count, existing overall rating and complete exclusion explanation are readable without overlap. These are isolated synthetic API fixtures in Expo Go, not authenticated full-app or physical-device acceptance. Source and screenshot SHA-256 hashes are recorded in the JSON evidence. Screenshots: [light](evidence/marketplace-stats-light-phone130.png), [dark](evidence/marketplace-stats-dark-phone130.png).

Owned Metro processes, the 8090 reverse connection and the three owned fixture directories were removed. System font scale was restored to 1.0. The installed original application identity was preserved.
