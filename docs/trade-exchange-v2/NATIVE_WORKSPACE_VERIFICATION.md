# Native business selection — 4 December 2026

Continues draft PR #1061 from 2594b5cb9f0e487c1703fa1835298740e22504ff. No activation or production release.

## Behaviour

The native Personal/Work control previously changed presentation without carrying a chosen business to API calls. Mixed staff accounts now choose Personal or a named available business in the existing account menu and dashboard drawer. Dedicated owners retain their own business default; mixed accounts default to Personal. Providers retain their own service-provider workspace. Platform administrators do not inherit a staff workspace.

Selection is in memory, bound to the freshly hydrated account and valid profile choices. Token subject, workspace version and server workspace-support confirmation protect scoped API calls. Missing/revoked/unsupported scope fails closed. An expired session prompts sign-in only if its request still belongs to the current account. Bootstrap profile/session calls omit business scope while retaining response-version checks.

Changing account or workspace resets navigation and surrounding context providers. Pending responses and old permission loads cannot populate the new selection. The permission cache is partitioned by workspace version and rejects another business identity. Explicit and forced sign-out clear local authority before waiting for asynchronous work. Owner booking/payment grants remain separate backend requirements; a role or menu choice grants no purchase authority.

The complete account dropdown is height-bounded and scrollable, including Settings and Sign Out. Labels wrap and chooser targets are at least 52 dp. Personal mode offers business selection instead of sending a member to dealer verification.

## Automated evidence

- 25 new tests exercise actual workspace state, API request timing, compatibility rejection, JWT binding, permission cache/hook, chooser, account-menu layout, auth hydration and sign-out.
- Cases include switching during token acquisition, compatibility lookup, network response and body parsing; old 401 responses; mismatched business responses; removed memberships; admin isolation; disabled permission views.
- The affected dashboard/service command passed 349 cases before the final two focused guards and contrast case were added; all additional cases passed in the 25-test suite. Final full CI counts and exact head are recorded on PR #1061.
- 13 existing auth/deep-link tests passed separately. Counts overlap the broader service suite.
- Native TypeScript and 132 reviewed knowledge fingerprints passed; final CI is recorded on PR #1061.

These are component/module tests with synthetic identities and API responses. They do not establish authenticated normal-app delegation.

## Android evidence

The reproducible workspace-emulator-fixture.mjs copies the actual chooser, workspace state and visual tokens into separate Expo Go. Its auth adapter is synthetic and local; no backend calls, bookings, payments or production credentials are used. The original uk.carmazium.app identity is preserved.

BlueStacks Android displayed a 360 dp chooser card at 100% and 130% text. Personal-to-business selection and fixture sign-out cleared and updated the selection correctly. The dark 130% case also exercised actual JWT subject/header construction on Android, displaying the selected request scope. Long business names wrap. Selected labels and the selection indicator use the theme text colour; the final rendered contrast test verifies at least 4.5:1 for every chooser label in both real palettes.

Screenshots: [light/default](evidence/native-workspace/light.png), [light/130%](evidence/native-workspace/light-130.png), [dark/130%](evidence/native-workspace/dark-130.png). The light and dark fixture manifests retain exact copied-source hashes. The full app navigation and account-dropdown integration have automated component evidence, not a new authenticated full-app visual claim. Font scale and owned emulator resources are restored/removed after verification; cleanup is confirmed on the PR checkpoint.

## Limits and remaining work

Client checks cannot cancel a server mutation already dispatched. Server transactions and fresh owner-grant checks remain authoritative. An already issued external payment session still needs the existing cancellation/reconciliation process.

Customer job/history, completion/dispute/reschedule/chat/review delegation and full authenticated normal-app continuity remain unfinished. TRADEXCHANGE_STAFF_PURCHASES_ENABLED stays default off; owner permission controls continue to advertise preparation only. No main merge, production migration/deployment, store release or live booking/payment activation.

Programme acceptance stays 55.21% verified / 44.79% remaining. #1054 stays 1/4 for inventory only; no partial compound acceptance credit.
