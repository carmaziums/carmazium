# Authenticated capability documents — 4 December 2026

## Verified journey

Three existing authorised Supabase accounts signed in successfully as provider, administrator and unrelated user. Their existing production roles were checked read-only before testing. No role or account was changed. The browser used the actual ProviderDocumentsSection, administrator application-review page and serviceOperationsApi module, with an isolated loopback login/HTTP/navigation adapter.

The provider uploaded three clearly synthetic files through the real multipart controllers into the existing private tradexchange-documents bucket:

| Service | Requirement | File | Result |
|---|---|---|---|
| Collection / delivery / recovery | Motor Trade Insurance | Valid 675-byte PDF | Pending → actual administrator approved |
| Collection / delivery / recovery | Public Liability Insurance | Valid 75-byte PNG | Pending → actual administrator approved |
| Inspection | Public Liability Insurance | Valid 675-byte PDF | Pending → actual administrator approved |

The administrator reviewed each displayed document revision through the existing page. All three signed browser downloads returned HTTP 200 with exactly the uploaded SHA-256 and byte length. The provider signed in again and saw two current approved requirements for transport and one for inspection. Both verification checklists became READY while both capabilities remained PENDING; final activation stayed disabled because Stripe Connect was incomplete.

Actual unrelated-user reads, admin reads and uploads returned 403; anonymous reads returned 401. The denied upload was rejected by authorisation before file validation. The unrelated user's screen displayed the ownership error without documents. SQL confirmed one shared provider extension, unchanged core KYC, and review attribution to the local projection of the authenticated administrator.

## Readability correction and validation

Browser inspection exposed weak light-mode status colours and dark-mode red actions. Status/warning/error/link colours now vary by theme. Evidence areas keep the deeper brand red for white button labels in both themes; customer dashboard colour preferences are unaffected. Document history, open, edit and delete actions have 48-pixel minimum targets.

Final source-built CSS and actual screens were checked in light/dark Chrome at 390 and 1440 pixels, plus 320 pixels at 130% root text size. No horizontal overflow or sampled text-contrast failures remained. Minimum measured ratios: provider 5.80:1 light / 5.66:1 dark; administrator 5.39:1 light / 5.29:1 dark. Open/Edit targets measured 48 pixels normally and 62.4 pixels at 130%. Disabled activation retains its prerequisite explanation. This sampled browser inspection is not a full accessibility or assistive-technology certification.

- [Provider light](evidence/capability-browser-provider-light.png) / [dark](evidence/capability-browser-provider-dark.png)
- [Administrator light](evidence/capability-browser-admin-light.png) / [dark](evidence/capability-browser-admin-dark.png)
- [Unrelated user denied](evidence/capability-browser-outsider-denied.png)
- [HTTP, database and cleanup evidence](evidence/capability-documents-browser.json)
- [Browser checks and source hashes](evidence/capability-documents-browser-ui.json)

Six new host rejection tests passed, covering absent opt-in, remote/wrong-port/preserved-stage databases, unverified actors and reused actor identities. Eleven existing rendered provider/admin interaction tests passed, including stale/missing review versions. Web TypeScript, fixture/host syntax and source CSS/bundle builds passed. These subsets overlap subsequent CI and must not be added to full-suite totals.

## Isolation and cleanup

The opt-in host binds only 127.0.0.1:3108 and requires exactly carmazium_damage_qa on local PostgreSQL 5432. Business identity projections, declaration, KYC and applications are synthetic local fixtures. Actual bearer authentication, Nest guards/controllers, review version checks, private storage and PostgreSQL were exercised. No main AppModule, background jobs, notifications, email, Stripe or Maps services were started. Final capability-decision routes were unavailable in this host.

All local writes, including migration rehearsals, occurred in an outer rollback transaction with nested savepoints. Each run removed only its three freshly generated storage paths and verified their absence; both transactions rolled back and temporary login sessions were signed out locally. The first run used five temporary sessions and the final run seven. Six test objects were removed across the two runs; the final machine record describes only its three. Production accounts, profiles, schema, bucket policies/configuration and historical records were unchanged. Existing project keys were recovered in process memory; none were created, rotated, written or committed. Owned helper scripts, tabs and assets were removed after verification.

## Reproduction and boundaries

Build the existing backend and run scripts/capability-documents-browser-fixture.cjs to compile the actual screens and current CSS into an owned temporary directory. The host backend/scripts/capability-documents-qa-host.cjs requires explicit opt-in, the exact disposable database, three distinct authorised role-verified actors and existing private storage configuration supplied securely in memory. Sign in through its local form; upload the validated synthetic PNG/PDF fixtures; review with the actual admin; test outsider/anonymous denial; use Finish verification and clean up. Finishing fails closed unless the three approvals, ownership/KYC checks and denial events are present. Cleanup must be verified before accepting the record.

This establishes authenticated browser document upload/review acceptance, not insurance authenticity, normal full-application navigation, complete capability activation, native document acceptance, physical-device verification, payout readiness or commercial release. No production migration/deployment, marketplace/live-payment activation or store release occurred.

Weighted acceptance remains **53.79% complete / 46.21% remaining**. #1051 stays 6/7 because complete capability activation is still open; #1052 stays 4/7 and #1053 remains uncredited. No partial compound-gate credit is taken.
