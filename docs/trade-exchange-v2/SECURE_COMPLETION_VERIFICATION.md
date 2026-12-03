# Secure completion codes and private evidence — 3 December 2026

Development continuation of #1046 / #1052 in draft PR #1061. This is not production or commercial acceptance.

## Implemented

New direct bookings select completion policy version 1. Existing bookings default to version 0 and retain the lifecycle they accepted. One account, shared business profile, core KYC and overall account rating are unchanged.

For paid work in progress, only the actual booking customer can generate an eight-digit code. Codes expire after 15 minutes; replacement has a one-minute cooldown and revokes the preceding code. Storage contains a random salt and scrypt hash, never the plaintext. There are five wrong attempts per code, twenty per booking and twenty issuances per booking. Generation and evidence responses use private/no-store headers. The UI clears expired codes.

The assigned provider (or appropriately authorised staff member) uploads private photos/PDFs through the existing document service, enters a summary and the customer's code, and selects one to ten files. Transport requires at least one handover photo; existing inspection outcome/fault requirements remain. Files have validated content signatures, a 10 MB limit, random non-overwriting storage paths and ten-minute signed previews. Other participants cannot upload provider completion evidence.

A PostgreSQL job lock serializes code issuance, completion and evidence insertion. Wrong attempts commit even when completion is refused. Successful completion, code consumption and an append-only proof are one transaction. Evidence and proof cannot be overwritten or deleted by routine application operations. A database insert guard enforces twenty files per booking even under simultaneous uploads and rejects uploads once paid work is no longer in progress; failed attachment insertion removes the just-uploaded object through the existing cleanup path.

The code records provider completion. It does not confirm customer satisfaction or immediately release payment. Existing customer confirmation, dispute protection and the 48-hour review window remain. Customer/provider web and native job pages reuse their existing completion controls.

## Verification and limits

- 70 real PostgreSQL marketplace cases passed, including 18 new completion cases: competing completion, persistent concurrent wrong guesses, ownership, replacement/cooldown/expiry, missing/foreign/duplicate evidence, wrong provider, disputed/refunded work, handover-photo requirement, immutable records, concurrent file cap and job-wide code limits.
- 37 unit cases passed across private completion evidence and existing service operations. New storage calls use an SDK mock; actual private bucket upload/download remains a separate acceptance requirement.
- Broader backend regression run: 2,743 passed, with only the expected source-fingerprint check failing before reviewed knowledge refresh. Its exact rerun and CI are recorded on the PR.
- Backend/web/native TypeScript checks passed during implementation; final build/CI results are recorded on the PR.
- Chrome component checks passed at 320, 390, 768 and 1440 pixels: upload/selection, completion payload, customer-only code visibility, replacement expiry, completed-proof rendering and no horizontal overflow. This is an isolated page with mocked HTTP responses, not a signed-in backend/storage journey. The temporary fixture page is removed before commit.
- Evidence: [browser checks](evidence/completion-browser-checks.json), [provider mobile](evidence/completion-provider-390.png), [provider desktop](evidence/completion-provider-1440.png), [customer mobile](evidence/completion-customer-390.png).

## Migration and release boundary

The additive migration requires the existing private service_case_entries infrastructure and preceding marketplace migrations. Historical bookings default to version 0; no prices or accepted terms are rewritten. CI backup/restore now checks nine marketplace tables and ten history/evidence triggers, plus private RLS. Rollback is an application/feature-flag rollback, not deletion of retained proof or financial history.

No production migration, merge, payment activation, store upload or new bank payout was performed. New completion behaviour still needs authenticated customer/provider/staff upload-to-completion acceptance using the actual private storage service, inspection report and physical devices. BlueStacks ADB was discoverable, but no device was attached during this check.

Weighted verified acceptance remains 47.95% / 52.05% remaining. #1052 remains 4/7 until its compound completion-evidence criterion passes the remaining acceptance. #1053 remains uncredited. Previously recorded four-category Stripe sandbox happy paths are historical evidence for the earlier lifecycle, not proof of this new version-1 code/evidence flow.


## Android emulator continuation — 3 December

[Android verification](ANDROID_EMULATOR_VERIFICATION.md) records actual emulator login/navigation and the isolated native completion panel. Android file selection, native multipart metadata, selection/input, fixture expiry/completion and failure/oversize controls were exercised. The director-reported contrast defect was corrected; theme-matched surfaces, readable text/outlines, disabled-state explanation and 48 dp controls now have eight rendered readability regressions and visual light/dark/enlarged-text evidence. The existing provider page handles taps while text entry is focused.

Completion API/storage responses in the native fixture are synthetic. This does not close the authenticated private-storage or physical-device criteria and adds no weighted acceptance credit. No production or store release.

## Real private storage continuation — 3 December

[Private storage verification](PRIVATE_STORAGE_VERIFICATION.md) now records four passing local HTTP network cases with actual provider/customer Supabase logins, real private PNG/PDF uploads, signed downloads, expired/tampered/public access rejection, staff permission checks, customer codes and immutable completion proof. Eight final-run test objects were removed and cleanup verified. Synthetic staff sessions, eligibility, routes, prices and paid state are explicitly recorded. This supersedes the earlier missing server-configuration blocker, but does not establish browser/native UI, physical-device or combined policy-1 payment lifecycle acceptance. No production deployment/migration or weighted credit.

## Authenticated policy-1 continuation — 3 December

Later verification now covers four actual authenticated browser policy-1 Checkout/private-evidence/code/customer-confirmation/settlement journeys, plus a fifth mixed browser/Android journey with real native provider uploads/completion and native customer confirmation. These supersede the earlier narrower pending statements above only within their documented scope. Ten owned private objects were removed and exact absence verified. [Current evidence, synthetic setup, test counts and remaining native/staff/physical/commercial limits](POLICY1_AUTHENTICATED_JOURNEYS.md). No production release or additional compound-gate credit.
