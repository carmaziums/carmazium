# PR #1086 MaziuM knowledge review — 18 December 2026

## Reviewed source

Reviewed native parity integration a8cd7a30be8fdc2730eaf13c95924ddb8d3eba67. The original PR head 09b9b6c2aa0ebbcd97a6299906fb491e19e6e7e0 failed the knowledge fingerprint check in Release Certification job 155200604672; the other 2,689 backend tests passed. This follow-up updates the public guidance and its source evidence.

The five stale sources were reviewed individually:

| Native source | Reviewed change |
| --- | --- |
| src/navigation/TabNavigator.tsx | Personal, dealer and provider navigation follows the selected workspace. Registered account role and server permission gates remain distinct. |
| src/screens/account/UnifiedDashboardScreen.tsx | Adds the workspace chooser to the personal dashboard. |
| src/screens/main/DealerProfileScreen.tsx | Adds the same chooser to the dealer dashboard. |
| src/screens/main/ProviderOverviewScreen.tsx | Adds the chooser, selects provider/business context, and keeps employer setup restricted to the owner. The unified card dashboard remains conditional on its rollout setting. |
| src/screens/main/ChatScreen.tsx | Binds pending operations and picker results to their originating account/workspace. Existing messaging, support and installation facts remain accurate. |

Paths in this table are relative to carmazium app/carmazium app.

## Guidance changes

- Supported updated Android and iPhone builds expose Personal/Work selection through dashboards, the drawer and Account Settings. The account-menu shortcut is explicitly limited to accounts with more than one workspace.
- Choosing Work preserves the registered account role, membership permissions and business verification requirements. Employer ownership controls remain with the owner; Personal remains available for the person's own account and any explicitly offered own-business setup.
- The guidance tells customers to save unfinished changes before switching, because current screens close.
- Provider tools use the relevant Work context. Opening a dashboard does not approve a service or grant quote permission.
- The Android update paragraph now follows the actual appUpdater and AndroidUpdateSettings code: both website-installed and Play-distributed customer builds open the official Google Play destination. The updater does not install another APK or use the iPhone compatible-update path.
- Optional update prompts are described as launch/foreground/while-open checks with a Later choice. The iPhone prompt's compatible update action is separate from App Store build availability.

Older-build and release-distribution caveats remain explicit. These facts do not claim that the new workspace build has been distributed, that an update was installed, or that a particular customer has been approved.

An independent source review checked the final wording against the chooser, drawer, routing, owner controls and update implementations before the fingerprint refresh. Its two precision requests—qualifying the account-menu shortcut and citing GlobalDrawer—were applied.

## Fingerprint review

The existing check-mazium-knowledge script was run with --update only after the content review. The manifest now contains 126 sources: five existing fingerprints changed, thirteen directly relevant native sources were added, and no sources were removed. The reviewed date remains 2026-12-18.

Added sources cover App.tsx; WorkspaceSelector, WebsiteTopBar, GlobalDrawer and DealerGate; nativeWorkspace, workspaceRoutes and workspaceStore; SettingsScreen; appUpdater and its .play re-export; AppUpdatePrompt; and AndroidUpdateSettings.

## Local verification

From backend:

    node node_modules/jest/bin/jest.js src/ai/mazium-platform-knowledge.spec.ts src/ai/mazium-knowledge-drift.spec.ts --runInBand

Result: 2 suites, 45 tests passed. This includes four new knowledge regressions for retrieval, conditional installed-build wording, employer/owner permissions and the Google Play update path.

From the repository root:

    node --test scripts/test-mazium-knowledge-sources.test.mjs
    node scripts/check-mazium-knowledge.mjs

Result: 3 parser tests passed; all 126 reviewed source fingerprints verified.

## Paid evaluation and release boundary

The paid model-evaluation classifier and approval gates are unchanged. The current classifier requires evaluation even for a fingerprint-only refresh of these five native paths; its metadata exemption permits only specific existing backend/web paths. The knowledge-text update also requires evaluation.

The evaluation dataset and runner are unchanged: 144 conversation cases plus 11 authenticated fixture canaries, totaling 155 cases. The first case is a fail-fast probe; the remaining queue uses three workers. This is a case count, not a provider-call or monetary-cost guarantee.

No paid model evaluation, approval-variable change, deployment, signed app build or store upload was performed for this review. Local tests establish source consistency; they do not replace the required model-evaluation gate or physical-device acceptance.
