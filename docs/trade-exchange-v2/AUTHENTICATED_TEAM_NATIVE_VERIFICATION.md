# Authenticated native team setup — 4 December 2026

## Result and correction

Two existing authorised Supabase accounts exercised the actual native `DealerTeamScreen` and `servicesApi` against actual Nest bearer authentication, controllers, workspace guards, DTO validation and disposable PostgreSQL. The owner submitted Delivery and Inspection applications and saved exactly Delivery / View jobs / Manage job for the synthetic local staff membership. Both applications remained PENDING; refresh retained the selected permissions. SQL verified one provider extension on the shared business, unchanged core KYC and no separate staff provider/payout identity.

The staff account received 403 for both `GET /dealers/staff` and `GET /services/team`. The first emulator run exposed misleading zero staff counts, an empty-team message and an invitation button after a denied staff read. The screen now suppresses staff rows, counts, pending invitations, empty-state messaging and invitation controls until the staff response succeeds. A failed refresh hides previously loaded staff, and a successful retry restores verified data. Errors and retry controls remain visible.

The final corrected native screen was verified in a fresh Expo fixture in dark mode at Android font scale 1.3. It showed only error/retry controls after denied access, with no invented counts, empty state or invitation button. The owner then submitted both applications, saved the same permissions and refreshed them successfully.

## Actual emulator evidence

BlueStacks `emulator-5554`, 900 × 1600 portrait pixels, density 240, 390 dp fixture content column. The real screen and its dependencies were copied with normalized SHA-256 provenance; the app's palette and native controls were used. Light mode used font scale 1.0; dark mode used 1.3. Labels and disabled-control explanations were visually readable without overlap. Observed switches and Save controls were 72 physical pixels high, equivalent to 48 dp.

- [Light application states](evidence/team-native-light-applications.png)
- [Light permissions after refresh](evidence/team-native-light-permissions.png)
- [Original denied-state defect](evidence/team-native-denial-before.png)
- [Corrected dark denied state at 130% text](evidence/team-native-dark-denied-130.png)
- [Dark disabled permissions at 130% text](evidence/team-native-dark-disabled-130.png)
- [Dark saved permissions at 130% text](evidence/team-native-dark-permissions-130.png)
- [Dark applications and saved confirmation after refresh](evidence/team-native-dark-applications-130.png)
- [Light HTTP/SQL evidence](evidence/team-native-authenticated.json)
- [Dark HTTP/SQL evidence](evidence/team-native-dark.json)
- [Light source manifest](evidence/team-native-light-manifest.json)
- [Corrected dark source manifest](evidence/team-native-dark-manifest.json)

The dark host records two staff logins: its initial app launch still used Metro's cached pre-fix bundle. Metro was restarted with a freshly generated fixture before the second staff login and the final screenshots. The first light finish request encountered a transient network timeout; a later explicit finish succeeded. Neither interrupted attempt is described as an independent passed journey.

## Automated verification

- 467 native-directory regression tests passed, including 23 web/native team lifecycle cases, three new staff-error display cases within those 23, and two generated-fixture syntax cases. The earlier 25- and 35-test subsets overlap this total.
- 13 isolated-host guard cases passed across browser/native modes: explicit opt-in, localhost disposable database, preserved-stage rejection, distinct account allowlist and exact authorised project. Browser mode also requires prepared assets.
- Native TypeScript, backend build and 118 reviewed knowledge source fingerprints passed.
- Generated fixture TSX is parsed before Metro starts; `--prepare-only` supports CI verification of both palettes without starting a server. Mobile CI includes these cases.

## Isolation and cleanup

The shared QA host gains only the actual staff-list read in native mode. Every other dealer route is blocked before its controller. The host excludes AppModule, schedulers, payment/storage clients and message sending. Business identity, KYC, eligibility and staff membership are synthetic local projections inside one rollback-only transaction per run.

Both transactions rolled back; all six temporary login sessions were signed out with local scope. Owned Metro processes, ADB reverse connections, generated workspaces and helper scripts were removed. Font scale was restored to 1.0; original `uk.carmazium.app` remained installed. [Cleanup verification](evidence/team-native-cleanup.json). Credentials stayed in process memory and are absent from the retained evidence.

This is an authenticated native **component** journey using an isolated login/HTTP adapter, real navigation context and omitted surrounding header/tab components. Expo Go's outer window/status bar is not application-shell acceptance. It does not verify the normal app login/navigation, capability documents or administrator approval, staff job completion, physical phones, financial reconciliation or store releases. No production account/profile/schema/configuration, notification, payment or store changes were made.

## Acceptance

#1051 remains 6/7; complete capability activation is still open. #1052 remains 4/7 and #1053 remains uncredited. **53.79% verified weighted component acceptance / 46.21% remaining.** No partial compound gate is credited, and Trade Exchange 2.0 remains commercially inactive.
