# Web visual review gate — 24 December 2026, 14:15 UK

Reviewed PR #1061 candidate `11d797b60fa4d0677aa2c3ba5bf0b1e9895bd793`. All 13 exact-head PR workflows returned completed/success. No new app build or deployment. Prior visual/performance lab source `a90f7319e688f2249976a910ae39529c26598470` is an ancestor (git merge-base exit 0). Full changed-path inventory is confined to native Supabase startup, QA scripts and documentation/evidence; git diff across src, public, package manifests and Next/TS/PostCSS config returned exit 0. This preserves web-source evidence, not proof of the new native binary or production behaviour.

## Owner review — web only

[Six verified screenshots at the integrated SHA](https://github.com/carmaziums/carmazium/tree/11d797b60fa4d0677aa2c3ba5bf0b1e9895bd793/docs/trade-exchange-v2/evidence/release-web-a90f731-ui-owned-headless). All six local PNGs decoded via System.Drawing and matched exact integrated Git blobs. Desktop 1440x844; mobile screenshots 1170x2532 (390 CSS px with device scaling). The earlier synthetic lab measured 53/53 HTTP/SEO and 24/24 valid local performance observations; no new timings collected here. Synthetic names, ratings and prices are not actual provider inventory.

| Screen | Desktop blob | Mobile blob |
| --- | --- | --- |
| Auction/services landing | fcc2ef94e67f7028f6743006d9e2a63cebb49997 | 18aa6e5188e5008079c296f3633195b6af215bac |
| Delivery directory | ee48afb34875419b33a5dfb98c4a781ff0581aaa | a9f240261a621789ccf8f9b81abc3968b0ac149c |
| Inspection directory | d670137b7b332d5233227571f02ef2431f5f7b7d | 12a2f49a566ca46a0d67e629595c3f78384c7eea |

Additional specialist evidence: `4a3bbe15` landing keyboard/target-size fixture and `188a8290` quotation/capacity layout fixture. Compared earlier web snapshot `7bacdda3` with integrated head: sole src/public/package difference is ProviderSaveButton.tsx; separate guest-save accessibility correction `5d81871d`. Do not describe older screenshots as new captures or full conformance. Earlier landing/quotation evidence paths were readable at specialist HEAD but direct git show on integrated SHA failed; Director should confirm availability before including them in an owner-facing consolidated pack.

Approval rubric: cinematic category imagery, red-X identity and premium visual hierarchy; all four categories equally discoverable, no legacy bidding; honest real-provider card content; clear comparison/calculator, charge disclosure and capacity/booking actions; light/dark and readable desktop/mobile. Owner web aesthetic approval not recorded. Signed Android/iPhone screen review, authenticated auction/retail/standalone and Personal/Work journeys, actual screen-reader/contrast limits and final release approval remain separate gates. A web-only aesthetic approval does not close #1054/#1055.

Next: Engine real isolated issuer/public anon key provenance and Director reviewed runner lease, then candidate-bound generator and signed app journeys. Keep legacy hosted Auth QA disabled. No production change, spend, dispatch, score or release approval. This file is evidence-only in work/tradexchange-ui-apps; Director owns integration and acceptance.
