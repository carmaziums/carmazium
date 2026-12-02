# Dealer recruitment implementation — 2 December 2026

Tracker #1058; draft PR #1059. This is separate from Trade Exchange PR #1057. No production release, fee change or additional expenditure.

## Targeted design correction
The approved £125 Flat banner remains. Three compact pastel benefit cards now show the configured £125 auction buyer fee, £0 retail buyer fee and retail listings from £1 until sold. The calculator follows immediately; secondary education is below it. The existing partner recruitment page reuses the promotion.

The calculator opens with an explicitly labelled illustrative £450 total fee and 20 purchases per month, producing £6,500 monthly and £78,000 annual potential fee difference. These are NOT Motorway rates. Inputs are editable immediately. Colourful bars and separate monthly/annual figures update on change. Negative differences display additional cost; equal/zero inputs are honest. Money uses integer pennies, strict parsing and bounded whole purchase counts. No guaranteed savings, stock, profit or permanent fee freeze.

All amounts compared are total payable cash fees before VAT recovery. The existing £125 checkout total is unchanged; invoice VAT classification still requires confirmation. Account-specific grants are preserved and excluded from the generic calculator.

## Same-account dealer activation
Existing dealer/admin accounts open the dealer dashboard. Other signed-in accounts open the existing profile account section at #upgrade-role; signed-out users enter existing unified dealer signup. Existing service providers can now see Activate Dealer Access, which was previously hidden by the partner-role condition. The existing role-elevation endpoint is reused; shared business and service records are not recreated. Dealer approval remains required for restricted auction access.

A targeted backend regression verifies a provider-to-dealer request changes only the same user's role and does not create or overwrite a business profile. Existing dealer-role and auction-access guard tests remain passing. This is source/unit verification, not an authenticated staging journey.

## Official Motorway source
The director's supplied official article opened successfully in authorised laptop Chrome after earlier HTTP retrieval returned 403:
https://help.dealers.motorway.co.uk/hc/en-gb/articles/23946158609436-What-are-Motorway-fees-from-1st-January-2027

The article states the new rate card applies from the first auction on 1 January 2027 at 4:30 pm. Its embedded official rate-card image (attachment 32289773496860) was visually read; all 18 2027 buyer-fee bands are recorded in src/lib/motorwayFeeSchedule.ts. [Source capture](evidence/motorway-official-2027.png). This supersedes the earlier inaccessible-source finding.

Motorway general terms, https://pro.motorway.co.uk/terms, section 6: fees normally VAT-exclusive unless the platform says otherwise (6.8); transport, Protect and other services are separately charged (6.4); winning bid determines the band except Motorway Pay uses final purchase price (6.1–6.2). Standard UK VAT is 20%: https://www.gov.uk/vat-rates. A schedule/platform exception and account-specific arrangements must be checked before publication.

The named table is implemented for INTERNAL REVIEW ONLY. It adds 20% VAT to the verified schedule and compares to CarMazium's unchanged checkout total, clearly marking the remaining invoice-basis and mandatory-charge review. It shows vehicle value, both fees, monetary and percentage difference, effective date, source and material service/payment differences. It requires NODE_ENV=development AND DEALER_COMPARISON_REVIEW=true; the flag alone cannot publish it in production. No named numerical comparison is live or approved for advertising.

## Verification
- 24 JavaScript tests passed: 13 comparison/activation checks plus 11 existing pricing/signup checks.
- 10 backend tests passed across provider activation preservation, dealer role integrity and auction access guard suites.
- Website TypeScript passed; affected knowledge fingerprints updated.
- Actual laptop Chrome routes /pricing/traders and /become-a-partner, using isolated local API/auth settings. All seven widths 320, 360, 390, 430, 768, 1024, 1440 passed overflow, CTA, initial illustrative result, immediate editing, positive/negative/equal/zero/invalid and maximum-value checks. Partner promotion and comparison link passed.
- [Desktop page](evidence/pricing-1440.png), [mobile page](evidence/pricing-390.png), [desktop calculator](evidence/calculator-1440.png), [mobile calculator](evidence/calculator-390.png).
- Machine evidence: evidence/browser-checks.json. Runner: scripts/qa/dealer-promotion-browser.mjs. Review-only table has a separate runner, screenshots and checks.
- No genuine account signed in or altered during browser tests; no test payment made. Native dealer activation/browser parity remains unverified.

## Release gates and unchanged systems
Confirm CarMazium invoice VAT classification, comparable mandatory charges and relevant service differences before publishing named comparisons; finish signed-in staging and current-head CI. Prepared outreach remains unsent. No auction bidding, price configuration, account grants, checkout, payment handling, KYC requirement, production database, feature activation or store release changed. No new page, dashboard or duplicate account architecture.

## Final visual refinement
The mobile banner spacing and secondary links were compacted after screenshot review. The seven-width browser suite and all 24 JavaScript tests passed again. A malformed generated .next/dev/types/validator.ts caused a TypeScript parse error after development hot reload; the local development server was stopped and that generated file was regenerated with Next typegen. No tracked source or compiler rule was weakened. Final TypeScript exit status is recorded in the PR verification comment.
