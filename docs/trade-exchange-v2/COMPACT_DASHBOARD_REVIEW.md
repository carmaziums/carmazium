# Compact dashboard correction — 2 December 2026

Continues #1046 / #1051 / draft PR #1057. Supersedes the earlier one-column mobile visual evidence, not the shared account or preference architecture.

## Implemented
- Compact cards are the default; explicit standard/wide preferences remain available.
- Shared administration card shell retains pastel gradients, coloured icons, rounded corners and readable figures. Compact cards omit repeated descriptions while preserving meaningful financial context and accessible labels.
- Available container width determines columns: two on mobile, three from 600px, four from 800px and five from 1000px. The editor uses fewer columns for usable controls.
- Native uses the same column rules; larger system fonts deliberately reduce to one column. Native cards are compact by default with an optional larger size.
- The existing MaziuM launcher docks in the business controls row rather than floating over cards. Other pages retain their existing launcher.
- Permissions, account-saved layouts, capacity to add/remove/hide/reorder/recolour/resize/reset and permanent essential alerts are retained. No database migration or fee change.

## Verified evidence
Actual laptop Chrome, actual reusable components, isolated synthetic API. These are NOT authenticated production or native-device screenshots.

| Width | Columns | Horizontal overflow | Assistant docked | Essential alerts |
| --- | --- | --- | --- | --- |
| 320 | 2 | None | Yes | Visible |
| 360 | 2 | None | Yes | Visible |
| 390 | 2 | None | Yes | Visible |
| 430 | 2 | None | Yes | Visible |
| 768 | 3 | None | Yes | Visible |
| 1024 | 4 | None | Yes | Visible |
| 1440 | 5 | None | Yes | Visible |

The mobile editor focused Save, kept it visible after scrolling, and did not overflow. Reordering and changing a card to rose/wide survived Refresh through the isolated API. Reset restored defaults. The initial visibility assertion read coordinates during smooth scrolling; waiting for scroll completion resolved the test without changing the UI.

- [Desktop](evidence/compact-dashboard-1440.png)
- [Mobile 320](evidence/compact-dashboard-320.png)
- [Mobile 390](evidence/compact-dashboard-390.png)
- [Tablet](evidence/compact-dashboard-768.png)
- [Laptop](evidence/compact-dashboard-1024.png)
- [Measured browser results](evidence/compact-dashboard-checks.json)
- Reproducible browser runner: scripts/qa/compact-dashboard-browser.mjs, with the existing opt-in isolated fixture running.

30 client/card parity/navigation tests passed. Web and native TypeScript passed. No backend business logic changed in this correction; previously recorded database/concurrency tests were not misrepresented as rerun.

## Remaining acceptance
Signed-in staging with genuine data, native Android/iPhone rendered screenshots, native touch and large-text accessibility verification, and release rollout remain outstanding. Responsive web captures do not substitute for native-device testing. The fixture route is untracked and excluded from commits. All production flags remain unchanged/off; no store release, payment activation, production deployment or additional expenditure.

This is tested component work, not a completed commercial Trade Exchange journey. Weighted end-to-end programme acceptance remains unchanged.
