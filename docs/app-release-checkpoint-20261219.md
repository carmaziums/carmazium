## 19 December 2026 release checkpoint

Continue in [PR 1088](https://github.com/carmaziums/carmazium/pull/1088) on fix/registration-declaration-20261219. The app changes remain unreleased. Do not submit to Apple, promote Android, enable Trade Exchange payments or resend the clarification.

### Six verified checks out of sixteen

1. Live store inventory confirmed iOS 1.0.2 (15), Play internal 147 and production 146. No store changes.
2. Apple review and correspondence checked. Two messages in the submission, Apple's 17 December review and CarMazium's question about one-off fees. No newer answer there. Yahoo ITMS-90725 confirms build 15 used SDK 26.0. Before April 2027 validate Xcode 27 and iOS 27 SDK or newer on a supported runner with archived entitlements, signing, login, payment and device tests.
3. New disposable registration via the native Supabase SDK configuration reached Gmail inbox from noreply. Session absent until confirmation as expected. This was an SDK test on Windows.
4. POST /auth/send-verification returned 200 and the second email arrived from info. Both links targeted the native callback. The newest link returned HTTP 303 with session fields and GET /users/me returned 200 for the correct buyer. No credentials or message links included. The production application mail receipt provider observed was Gmail. The connected Resend list was empty.
5. Production recovery verified. Six Auth failures with SQLSTATE 42501 at commit came from enforce_verified_dealer_role locking public.users as supabase_auth_admin. Commit 6ca22bf3e limits the deferred user trigger to active rows. Production migration deferred_dealer_deletion applied once. No grants added. The owner-confirmed disposable dealer completed on automatic attempt seven. Both the identity and active profile were absent. Reproduce on disposable PGlite 0.3.14 with backend/scripts/test-deferred-dealer-deletion.mjs from repository root. Use a temporary install, not production. PGlite 0.6.3 did not reproduce the pre-fix error.
6. Fresh disposable buyer DELETE /users/me returned 200 and success on attempt one. Previous bearer access returned 401. Both deletion journals completed. No administrator or genuine customer was selected for testing.

### Ten open checks

1. Match the reported failed signup to its address and time. Earlier PR notes say two addresses were already verified. Resends intentionally do nothing for verified accounts. The server limits eligible resends to one per ten minutes and three per 24-hour window. UI now matches the interval and onboarding reports request errors. Verify the actual phone, SMTP events and delivery for the affected address.
2. Use an authorised test provider, save the declaration explicitly, reload, force-close, reopen and sign out/in. Confirm against the same capability. Five stored declarations had timestamps, including one recent record. Rendered tests passed, no customer declaration was changed.
3. Record physical iPhone Apple and Google sign-in, signup, cancellation, retry and return to the correct account.
4. Implement and verify Apple provider-token revocation. Supabase session removal alone does not revoke Apple. Confirm authorised server signing configuration and secure token storage, account binding, retry and legacy-user treatment before rollout. See Apple TN3194.
5. Close retention review including chat, orphaned uploads, historical partial deletions and in-flight access.
6. Obtain fee/IAP resolution and test actual Stripe methods on device. Commit 1ff6d9862 removes two unsupported wallet claims. Prior IPA evidence showed PassKit linkage without an Apple Pay entitlement.
7. Verify website and both device platforms, including dashboard roles, listings, photo 9 to 10, zoom, damage, tour sound, specifications, messages, notifications, accessibility, performance and update routing. Keep unfinished features gated.
8. Finish final CI, security triage and emulator tests. Local backend Jest passed 2694 with 157 skipped. Native Jest passed 73. Native script suite passed 454 after the resend adjustment. Native and backend TypeScript produced no diagnostics. Production dependency audits found 4 moderate backend findings and 1 low, 27 moderate, 3 high mobile findings after updates. Review image-size, postcss and tar compatibility with Expo and Metro.
9. Review the same release SHA for both signed candidates, verify version availability again and upload only to TestFlight and internal testing. Preserve automatic release and distribution excluding Mainland China.
10. Record deletion from Account Settings on the corrected physical iPhone build, including confirmation and sign-out. Check prior access is denied and review private evidence before any resubmission.
