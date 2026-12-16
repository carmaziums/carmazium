# AdSense remediation — 7 December 2026

## Decision and account checks

Google's email to info@carmazium.com arrived at 10:57 GMT on 7 December 2026.
The authenticated AdSense Sites page confirmed publisher `pub-4507155809658636`,
site `carmazium.com`, **Needs attention — Low-value content**, updated at the same time.
Google did not identify an offending URL. It requested substantial unique value,
ongoing curation and maintenance, and sustained genuine user interest.

Ownership is verified and ads.txt is **Authorised**. The payment profile is complete.
Privacy and messaging reports one active European consent message. The separate
Policy centre reports no current issues; this does not override the Sites rejection.
No additional billing, identity information or publisher account was needed.

## Evidence from the live site

The audit found 1,124 sitemap URLs, including 123 published guides and 913 retail
vehicle detail URLs. Sixteen article samples and 131 internal article destinations
returned without HTTP errors or not-found titles. Thirty-five distributed retail
sitemap samples returned 200 with active-stock structured data. This is sampling,
not a claim that every article or seller statement is accurate.

Some active seller descriptions are extremely sparse: `kia-picanto-2012-ceed`
says “Ok”; `bmw-x1-2018-537d` says “No issue at all”; and
`bmw-120-m-sport-mhev-auto-2025-b7a3` says “BMW 1 Series M Sport”. The prior
nonempty-description gate qualified these pages for display ads. Specifications
and photographs remain useful marketplace information, so inventory is preserved.

The Nissan Juke at `/buy-cars/nissan-nissan-juke-2023-9dc7` has public source values
`price: 10.2` and `engineSize: 1`. The page stated “1 cc” while schema silently
assumed litres. Its finance illustration rounded a positive payment to £0.
The intended asking price needs seller confirmation; it must not be guessed.

## Changes

- Restrict AdSense placements and route eligibility to published, indexable
  editorial articles. Preserve consent and production guards. Remove retail ads
  without removing listings, changing prices, or changing customer transactions.
- Add a working break-even calculator to the existing dealer break-even guide.
  Inputs are the reader's costs, contribution and surplus target. Whole-penny
  arithmetic, complete-car rounding, invalid-input handling and explicit
  assumptions make the existing worked model usable without publishing filler.
- Make finance illustrations show GBP pennies and handle invalid prices and stale
  deposits safely. Do not invent provider minimums or alter the existing APR model.
- Treat ambiguous tiny engine entries as awaiting confirmation in public displays
  and omit unsupported displacement schema. Do not convert unverified units or
  change the stored vehicle record.
- Explain that a current MOT does not establish current roadworthiness, with a
  link to the official GOV.UK safety guidance. Preserve seller descriptions.
- Exclude the empty, visitor-specific comparison workspace from search indexing
  and the sitemap while retaining its normal comparison functionality and links.

These are specific quality improvements, not proof of the exact rejection cause.
A CMS score, word count, or successful build cannot guarantee Google approval.

## Official references

- https://support.google.com/adsense/answer/10015918
- https://support.google.com/adsense/answer/81904?hl=en
- https://support.google.com/publisherpolicies/answer/11112688?hl=en
- https://www.gov.uk/check-vehicle-safe

## Validation

- 39 focused advertising, calculator, vehicle-data, sitemap and blog-cache tests passed.
- Full frontend TypeScript check passed.
- Targeted ESLint on both calculators and their new helpers passed.
- Browser checks confirmed the worked 8/12-car example, changed 7/10-car scenario,
  invalid-contribution handling, reset behaviour and no horizontal overflow at
  390px. The local vehicle page shows awaiting-confirmation engine information,
  no guessed displacement schema, the MOT-safety link and no AdSense unit.
- Independent source review found no concrete blocker.

The production build, CI, deployed verification and actual review-request outcome
must be checked separately. Submitting a review is not approval.
