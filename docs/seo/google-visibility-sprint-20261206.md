# SEO measurement sprint — 6 December 2026

Tracker #568; follows merged PR #1073's 5 December checkpoint. Read baseline, checkpoint, current pages and open SEO/analytics PRs. No overlapping first-touch classifier fix found; Meta #791 and Trade Exchange #1061 remain separate.

## Verified defect and correction

The first-party attribution classifier in src/hooks/useAnalytics.ts used host.includes("google."). It classifies Android Gmail (com.google.android.gm), mail.google.com, accounts.google.com and lookalikes as google_organic. Read-only production aggregates confirm Gmail contamination: 24 of 35 Google-organic-labelled qualified_seller_listing events across 21 November–4 December came from com.google.android.gm.

Replace substring matching with anchored Google search domain patterns and the exact Android Google Search app host. Other Google services retain the existing referral fallback; no new email attribution is inferred. UTM and paid-click precedence, explicit-consent storage, existing per-tab attribution, GA4/Ads emission and historical rows remain unchanged. Existing sessionStorage classifications are deliberately not rewritten, so the correction applies to newly captured first touches.

Primary source reviewed 6 December: https://developers.google.com/search/docs/monitor-debug/identify-google-search-traffic/ (updated 1 December). Google Search uses Google web origins and the Android googlequicksearchbox app; shared-origin Discover/Images cannot be separated reliably with host alone. This first-party classification is not GA4's channel classification or GSC Web clicks.

19 focused executable tests pass: real search hosts and Android Search app; Gmail, accounts and lookalikes; UTM/paid click/cookie precedence; consent denial; existing attribution; blank referrer. Test harness executes the source function with synthetic browser storage; no real analytics hits. CI/deployment status belongs in PR; not live until verified.

## Matched fresh search evidence

Authenticated www GSC, UK Web; report updated 3.5 hours before observation. Equal complete weeks **21–27 November → 28 November–4 December**. Explicit non-brand exclusion is unchanged: query does not match regex carmazium|car mazium|carmezium|car mezium.

Non-brand: clicks **7 → 6**, impressions **7.71k → 7.09k**, CTR 0.1% both, average position 29.4 → 28.7. Query-filtered data omit anonymised queries; these are not property totals. No new all-brand total measured today.

Exact carwow alternatives: 47 → 6 impressions, 0 clicks both, CTR 0%, average position 8.1 → 4.2. **Desktop 43 → 0; mobile 4 → 4; tablet 0 → 2 impressions**, every device zero clicks. Desktop has no latest position, not position zero. Tiny samples and mostly pre-edit days do not establish first-page achievement or an edit effect. No indexing request.

The authenticated 3 December 500-click rolling-28-day www milestone (Gmail 1a2456aee4776c7c) remains property-wide context only; it does not establish rank, attribution or effect. Already reported; no additional milestone ping.

## Qualified-listing audit and limits

GA4 549182278 again returns Missing permissions / no access, plus internal error. Windsor has no GA4 account. No property settings or permissions changed. Do not reuse the historical 19 GA4 events as current or unique sellers.

Independent first-party analytics, UTC windows matching the calendar dates above, ALL countries, consented browser events:
- All-source qualified event occurrences: 107 → 83; distinct listing IDs 88 → 75; distinct authenticated user IDs 76 → 61. IDs not exported.
- Google-organic-labelled events: 21 → 14.
- Of those, Gmail referrer events: **11 → 13**, distinct listing IDs 10 → 11, authenticated user IDs 9 → 10.
- www.google.com referrer events: **10 → 1**, distinct listing IDs 7 → 1, authenticated user IDs 6 → 0 (latest event anonymous).
- Raw labelled page grouping has /sell 0 → 1 events; no Carwow/WeBuyAnyCar/condition/history guide rows. These are contaminated source labels, not reliable SEO attribution. Absence does not prove zero conversions.

The backend stores event payloads; a matching qualification payload is not independent approval or payment reconciliation. Source review confirms auction-review submission and paid retail lifecycle events, not completed sales. GA4 events can repeat; Ads transaction-id deduplication does not make GA4 counts unique sellers. First touch is captured on the first consented analytics event, potentially after landing; auth/dashboard paths dominate. Referrer/consent/browser-return gaps, anonymous users, multiple accounts and one seller listing multiple vehicles prevent unique-person inference. No enquiries or approved sales established.

## Public checks and tag audit

/sell, robots and sitemap HTTP 200. /sell self canonical and index/follow. Carwow and WeBuyAnyCar guides HTTP 200, one H1 each, self canonical, index/follow, parseable WebPage/BlogPosting/BreadcrumbList. Existing 3/5 December edits retained; no content churn.

Sitemap 1,121 locs, zero duplicate locs; no scoped admin/dashboard/auth/checkout/messages/settings routes. Old /blog/tag/WeBuyAnyCar absent. Read-only CMS query found no undeleted article with that exact tag or a direct body link to the old tag. Default-branch code search also returned no exact path. This is a scoped backlink audit, not proof no external link exists. Preserve 404/noindex rather than create a thin tag page. GSC's displayed 404 report remains dated 30 November; not fresh crawl telemetry.

## Next work / release

Complete CI and verify the production classifier before reporting the fix live. Reconcile future consented event rows after release; retain original historical data and use referrer-aware reporting. Restore GA4 access for landing-page event reports; do not alter paid campaign settings. Continue Carwow desktop investigation with adequate post-recrawl data. No spend, outreach, indexing requests, payment/schema/app identity changes.

## Reproducible read-only measurement query

```sql
with e as (
select case when "createdAt">=timestamp '2026-11-28' then '2026-11-28..2026-12-04' else '2026-11-21..2026-11-27' end period,payload,"userId"
from public.analytics_events where type='qualified_seller_listing' and "createdAt">=timestamp '2026-11-21' and "createdAt"<timestamp '2026-12-05' and payload->>'first_touch_source'='google_organic'
)
select period,payload->>'first_touch_landing_path' as landing_path,count(*) as events,count(distinct payload->>'listing_id') as distinct_listing_ids,count(distinct "userId") as distinct_authenticated_users,
count(*) filter(where "userId" is null) as anonymous_events,
count(*) filter(where upper(coalesce(payload->>'seller_role',''))='ADMIN') as admin_events,
count(*) filter(where (payload->>'qualification'='auction_review' and payload->>'outcome'='pending_review') or (payload->>'qualification'='retail_payment' and payload->>'payment_status'='paid')) as qualifying_payload_events
from e group by period,payload->>'first_touch_landing_path' order by period,events desc;
```
For source integrity, group the same event window by payload->>'first_touch_referrer_host' before interpreting google_organic labels. Distinct IDs must be computed within each desired scope, not summed across page rows.
