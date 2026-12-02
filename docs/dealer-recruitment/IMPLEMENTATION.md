# Flat-fee dealer recruitment — 2 December 2026

Tracker: #1058. Separate development branch from Trade Exchange PR #1057. No production release or expenditure.

## Evidence and scope

Read and visually examined all four pages of the director's Dealer Fee Comparison Visual Handover PDF. Existing /pricing/traders already consumes PRICING.marketplace.auction.buyerFee; existing dealer CTA sends signed-in users to /dashboard/partner and new users to /auth/signup?role=dealer. These destinations and verification requirements remain.

Backend payments.service.ts uses AUCTION_BUYER_FEE = 125. Hosted checkout uses one line item with unit_amount = amount × 100, without an additional automatic_tax/tax_rates setting in that flow. Native PaymentSheet derives the same fee on the server. No payment code or fee configuration changed. The £125 cash charge in code is not evidence of a specific VAT classification or reclaimable VAT amount. Terms section on fees defers VAT treatment to the platform/invoice. Confirm current invoice/accounting treatment before public release.

Motorway official source supplied by director:
https://help.dealers.motorway.co.uk/hc/en-gb/articles/23946158609436-What-are-Motorway-fees-from-1st-January-2027

On 2 December: web retrieval inaccessible; independent laptop HTTP fetch returned 403. Official-domain search did not retrieve the January 2027 buyer-fee table. Seller service fees and third-party descriptions are not suitable substitutes. No named numerical comparison, fee bands or claims of an increase have been published in this implementation. Before adding them obtain old/new official tables, effective date, VAT basis, mandatory charges, payment-method conditions and source link. January 2027 fees must be labelled future-effective until then.

## Implemented navigation

| Existing destination | Change | Preserved |
| --- | --- | --- |
| /pricing/traders | IMPROVE: flat-fee hero, calculator at #compare-fees, purchase-value table | canonical, auctions link, retail link, Partner Account, seller-direct payment explanation |
| /become-a-partner | IMPROVE: reuse promotional component and account-aware CTA | same account, onboarding and insurance/verification guidance |
| DealerCtaButton | IMPROVE: clearer new-dealer label, wrapping on narrow screens | signed-in account destination and signup path |

No new page, dashboard, navigation menu, API, database migration, dependency or pricing policy. No change to vehicle bidding, checkout, grants, eligibility or account identities.

## Calculator

User-entered total payable fee, explicitly including any VAT and equivalent mandatory buyer charges, compared with current standard configured fee. No competitor data/default synthetic result. Positive differences labelled potential savings; negative differences labelled additional cost; zero explained. Annual extrapolation is monthly × 12, not a profit forecast or fixed-price promise. VAT recovery and account grants excluded. Amount parsing uses integer pennies, accepts at most two decimal places and rejects negative/exponential/ambiguous amounts; purchases are whole integers 0–10,000. Upper fee £100,000 maintains safe integer totals. Results require the user's comparison-basis confirmation.

## Verification

- Nine calculation/configuration tests passed, including £450 × 20 → £6,500 monthly / £78,000 annual difference, negative and zero differences, decimal pennies, malformed and maximum inputs.
- Website TypeScript check passed on local development source.
- Knowledge-source fingerprints checked after reviewing affected pricing/onboarding content; fee policy unchanged.
- Browser evidence and final branch/commit details recorded below after rendering.

## Release conditions

Draft development only. Confirm invoice VAT treatment and public disclosures; complete branch CI and browser checks before release. Named Motorway comparisons remain separately blocked on the official schedule. Outreach materials are prepared only. Additional expenditure £0; no emails, social posts, ads, production deployment, database writes or payment activation.

## Rendered browser evidence

Laptop Chrome, actual development routes /pricing/traders and /become-a-partner, localhost port 4320; backend/auth pointed only at isolated local QA. No real account sign-in, payments or production writes. Desktop 1440×1100 and mobile 390×844. User-entered illustrative £450/20 example, not competitor data. Cookie rejection and existing greeting dismissal used for unobstructed captures. Existing global chat launcher remains.

Four PNGs in evidence/: pricing-1440, pricing-390, calculator-1440, calculator-390; browser-checks.json records positive/negative/zero/equal/invalid/max calculations, comparison confirmation, CTA destinations and no horizontal overflow at both widths. Partner promotion/link verified. Screenshots reviewed; mobile top spacing reduced after review. Nine new automated tests and eleven existing pricing/signup regression tests passed; website TypeScript passed on laptop branch, 98 knowledge-source fingerprints verified. New fee tests added to existing Web Listing CI. Signed-in CTA retains existing useAuth routing; actual authenticated onboarding is not claimed verified here.

Reproduce: start Next locally on 127.0.0.1:4320 with isolated API/auth settings, use dedicated Chrome debugging profile at 127.0.0.1:9223, run node scripts/qa/dealer-promotion-browser.mjs. Never point this QA process at production accounts.

The feature branch was reconciled with verified main commit 246c91676 (the laptop remote-tracking ref was older). Only the knowledge fingerprint manifest required a merge resolution; current main fingerprints were retained and the two changed page hashes regenerated. Calculation and pricing/signup tests and desktop/mobile browser checks passed again after reconciliation. A stale generated Next dev route-types file from switching base revisions caused a TypeScript parse failure; it was removed from the local build cache and types regenerated before the final check. No tracked application source was relaxed to hide this error.

Targeted mailbox lookup also found no accessible official fee schedule: the Pulse Cars connector returned failedPrecondition; the authorised Gmail account search returned no matching announcement. These do not establish the competitor fee amounts.
