# Dashboard workspace and auction correction — 2 December 2026

Approved scope: retain one Dashboard entry; add Personal/Work choice for mixed accounts; restore mobile All tools; expose auction actions appropriate to lifecycle.

## Behavior
- Personal activity remains on the signed-in person. Selecting an employer uses an active membership and the existing per-action permissions. Selection never changes the stored account role.
- A legacy unverified owned dealer profile no longer overrides an explicitly selected verified employer.
- Private accounts opening dealer pages receive Personal navigation and optional business access. Shared settings and downloads follow selected scope.
- Workspace API compatibility is checked before scoped calls, preventing an old backend from silently ignoring selection during rollout.
- Mobile All tools includes permitted secondary pages even if their home cards are hidden.
- Scheduled auctions can edit terms and eligible vehicle details. Unsold historical auctions may relist. Pending offers, live auctions and sales retain their existing restrictions.
- Archive is a reversible per-user working-list preference, bound to the auction run. It never deletes bids, listings, sales or handover records. A subsequent relist reappears.
- Relist loads the complete paginated inventory and explains retired copies instead of silently presenting an empty selection.
- Profile load failures offer retry/sign-in recovery.
- Live auction controls use the selected workplace, verified employer and per-action permissions, including accounts whose primary role is BUYER.
- Restored browser Back/Forward pages reload current identity and workspace instead of retaining a frozen business screen.

## Validation before PR
- Web TypeScript passed.
- Backend TypeScript and 2,551 unit tests passed; 124 integration/optional tests intentionally skipped locally.
- 67 navigation/workspace/auction eligibility tests passed before the final additional provider-default regression.
- Synthetic browser fixture on the owner's laptop: Personal/employer selection, permission-filtered mobile All tools, scheduled edit submission, archive/restore, private trade-access guidance.
- Responsive checks cover 320, 360, 390, 768, 1024, 1440 and 1920 CSS pixels.
- New disposable PostgreSQL integration verifies concurrent archive updates and preservation of unrelated preferences; included in the required backend CI job.
- Backend CI, disposable PostgreSQL authorization/archive concurrency/restore, runtime image security and web build passed on the reviewed candidate.
- The final live-auction permission regressions and navigation suite passed (35 tests), along with web TypeScript.
- Laptop browser Back test reproduced a stale Work screen, then verified the correction: Personal boundary visible and Work auction actions absent.
- Required MaziuM evaluation remains a release gate. A completed 155-case run exposed one dealer-registration fallback; the verified /dashboard route and narrow anonymous registration guidance are corrected, with 101 targeted AI tests passing.

## Limits
This website change does not release new native binaries. Legacy clients retain their existing default business scope. No production bids, payments, vehicle deletions or customer communications were executed for testing.
