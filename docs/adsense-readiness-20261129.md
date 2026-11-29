# AdSense remediation — 29 November 2026

## Observed decision

Publisher `pub-4507155809658636`, site `carmazium.com`: Needs attention,
Low-value content, decision dated 21 November 2026. Google does not identify a
specific offending URL. This remediation does not guarantee approval.

## Live audit

- Both HTTP and HTTPS apex `/ads.txt` redirect to the www file; www returns HTTP
  200, text/plain, with `google.com, pub-4507155809658636, DIRECT, f08c47fec0942fa0`.
  The file already existed. AdSense's Not found status was stale at audit time.
- robots.txt allows public content. The sitemap returned HTTP 200 with 1,034 URLs.
- Public blog API returned 116 published posts. Shortest article: 1,043 words.
  Exact eight-word passage comparison found no pair sharing over 18% of the
  shorter article. This is a duplication screen, not an originality certification
  or a substitute for editorial review. Samples contain topic-specific advice,
  examples and official source links; no bulk article deletion was justified.
- About, contact, terms, privacy, cookie, blog, body-type guide, how-it-works,
  pricing and six linked buying guides all returned 200 and an H1 (15 samples).
- AdSense onboarding: payment profile complete; ads settings confirmed.
- European regulations message “CarMazium UK and European consent”: Published.
- Disabled Auto ads and Auto optimise, including automatic experiment winners.
  AdSense displayed a processing error after saving, but a full reload showed
  both switches persisted OFF. The AdSense preview itself could not load.

## Changes

- Removed the global AdSense script and ads from valuation forms and archives.
  Explicit placements now own the script and require the existing consent and
  production guards. Only article and retail detail URL shapes are eligible.
- Articles require PUBLISHED status, index eligibility and nonempty content.
  Their ad follows the article. Retail ads require active classified stock and
  nonempty descriptions. No changes to auction access or customer transactions.
- Added a public editorial information/corrections page with commercial
  disclosure and explanation of the team byline, evidence and illustrative art.
  Linked it from articles, the blog, footer and sitemap. Removed the misleading
  “Independent-style” description of marketplace-authored content.
- Added six existing, verified buyer guides to topic navigation. No fabricated
  credentials, reviews, traffic, inspection claims or extra bulk articles.

## Validation

- 42 focused advertising, blog and SEO regression tests passed.
- Full frontend TypeScript check passed.
- Production Next.js build passed.
- Advertising eligibility regressions included in Release Certification CI.

Deployment, production verification and the subsequent AdSense review result
must be recorded from their actual outcomes, not inferred from these local checks.
Native app binaries, Apple submission and signing identities are untouched.
