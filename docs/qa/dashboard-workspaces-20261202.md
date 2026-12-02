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

## Validation before PR
- Web TypeScript passed.
- Backend TypeScript and 2,551 unit tests passed; 124 integration/optional tests intentionally skipped locally.
- 67 navigation/workspace/auction eligibility tests passed before the final additional provider-default regression.
- Synthetic browser fixture on the owner's laptop: Personal/employer selection, permission-filtered mobile All tools, scheduled edit submission, archive/restore, private trade-access guidance.
- Responsive checks cover 320, 360, 390, 768, 1024, 1440 and 1920 CSS pixels.
- New disposable PostgreSQL integration verifies concurrent archive updates and preservation of unrelated preferences; included in the required backend CI job.
- Full backend build, database integration, runtime security and required MaziuM evaluation remain release gates.

## Limits
This website change does not release new native binaries. Legacy clients retain their existing default business scope. No production bids, payments, vehicle deletions or customer communications were executed for testing.
