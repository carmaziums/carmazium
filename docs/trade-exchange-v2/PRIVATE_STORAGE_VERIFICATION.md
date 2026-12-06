# Private completion storage verification — 3 December 2026

Continuation of #1046 / #1052 in draft PR #1061. Supabase sign-in was restored by the director. No production application deployment, schema migration, booking activation, live payment or store release was performed.

## Verified

Four opt-in network cases passed: **delivery, collection, recovery and inspection**. They invoke the real Nest controllers, session/bearer authentication guard, provider/staff permission resolver, multipart interceptor, DTO validation, application services and completion transactions against disposable local PostgreSQL.

The provider and customer used actual successful password logins to the existing authorised Supabase test accounts. Their bearer tokens were verified by the application's AuthService. The existing email lookup projects those identities onto this run's synthetic local fixture accounts; the temporary local email substitutions are restored afterwards. Neither remote account nor its business profile, KYC, role or rating was changed.

Staff and unrelated-user sessions are signed-cookie fixtures against real local database users. Staff access is denied before completion permission is granted, then allowed for the assigned shared business. This is not a real employee sign-in or browser/native UI test.

Real network operations use the existing **private** `tradexchange-documents` bucket in project `bwtnzmevjlowwronylxm`. Each case uploads a synthetic PNG and a valid, readable one-page synthetic PDF through the application. Downloaded bytes match the uploaded SHA-256 hashes.

| Check | Observed result |
|---|---|
| Missing authentication / invalid session / invalid bearer | 401 |
| Unrelated user / customer upload / staff without completion permission | 403 |
| Spoofed PNG / file larger than 10 MB | 400 / 413 |
| Provider photo / permitted staff PDF upload | 201 |
| Customer signed preview | 200; exact original bytes |
| Public URL / unsigned private URL | 400; no file returned |
| Tampered signed token | Rejected |
| Application preview lifetime | Signed token contains 600 seconds |
| Separately issued one-second preview, fetched after expiry | 400 |
| Code generation by provider | 404 |
| Code generation by actual customer | 201; private/no-store |
| Incorrect completion code | 409; committed wrong-attempt count |
| Staff completion with correct code and evidence | 201; one consumed code and immutable proof |
| Duplicate completion / upload after completion | Rejected |
| Inspection missing outcome or fault summary | Rejected |
| Valid synthetic inspection outcome and summary | Recorded with the proof |

The final job is COMPLETED with customer confirmation still pending. Payment remains PAID with no Stripe transfer. This test does not invoke payment release, refunds or Stripe APIs. Existing customer confirmation, dispute and review-window behavior is unchanged.

Each case verifies database evidence immutability and staff attribution. Eight uploaded test objects across the four final cases were removed using only the fresh job/actor prefixes, and empty-prefix cleanup was verified. Cleanup does not delete existing customer files, change bucket policies, make the bucket public or erase production records. Disposable database proof rows reference test files that have been deliberately removed; they are not retained real customer evidence.

## Evidence and reproducibility

- [Combined manifest](evidence/private-completion-storage.json)
- [Delivery](evidence/private-completion-storage-delivery.json)
- [Collection](evidence/private-completion-storage-collection.json)
- [Recovery](evidence/private-completion-storage-recovery.json)
- [Inspection](evidence/private-completion-storage-inspection.json)
- Executable cases: `backend/src/services/marketplace-offerings.integration.spec.ts`
- HTTP/network fixture: `backend/src/services/marketplace-private-storage.network-fixture.ts`

Explicit opt-in requires `TRADE_POSTGRES_TEST=1`, `TRADE_STORAGE_NETWORK_TEST=1`, the exact disposable loopback database `carmazium_damage_qa`, the named project's URL and a server storage credential in process memory. Optional `TRADE_STORAGE_PROVIDER_TOKEN` and `TRADE_STORAGE_CUSTOMER_TOKEN` select real account bearer authentication; omitting both uses seeded session fixtures and must not be reported as real account login acceptance. `TRADE_STORAGE_EVIDENCE_PATH` selects the output manifest prefix.

Run Jest with `--runInBand --testNamePattern "uploads real private completion evidence"`. Ordinary CI skips external network cases; it does not receive production storage credentials or account tokens. Server credentials, passwords, bearer/refresh tokens, signed file URLs and plaintext completion codes are absent from committed evidence. No new API key was created or existing key rotated. Temporary login sessions were signed out locally without signing out the user's other devices.

The older minimal PostgreSQL fixture lacked the existing provider-verification evidence columns. The network fixture now replays the relevant existing migration statements in disposable PostgreSQL before exercising the actual document service. No production schema change was needed or attempted.

Final opt-in run: **4 passed, 86 other cases skipped**. Backend TypeScript and the 17 completion-evidence unit cases also passed. The full local marketplace regression passed 81 cases with nine opt-in network cases skipped. CI results are recorded in the PR.

## Acceptance boundary

Real external storage and real provider/customer authentication are now verified at the local HTTP integration layer. Pricing, availability, eligibility, routing, booking identities and the PAID state remain synthetic fixtures. There is no real vehicle handover, verified road journey, bank payout or commercial acceptance.

The actual browser/native upload-to-completion journey, real staff-account sign-in, physical devices and the combined policy-1 Stripe Checkout/webhook-to-completion/settlement journey remain outstanding. Previous hosted Stripe happy paths used policy 0; they are not retroactively evidence for policy 1.

**#1052 remains 4/7; weighted component acceptance remains 47.95%, with 52.05% remaining.** No partial credit is added to a compound gate. #1053 remains open and uncredited. Shared identity, core KYC and the one overall account rating are preserved.

## Final fixture review

Independent media validation found an incorrect IDAT checksum in the original tiny PNG fixture. The initial upload/download tests correctly checked storage bytes but did not establish image validity. The photo fixture was replaced with a valid 2×2 PNG; every chunk CRC and Pillow decoding/verification passed. The PDF independently passed a strict one-page parser and text extraction. All four real authenticated storage cases were rerun with the validated files; current per-category evidence and manifest supersede the original fixture results. This correction changes the test fixture, not application upload behavior.

PNG SHA-256: 59c2170bcd3fd35b6493598c0db328e289c3234e8da4635f38a834800e3653e3. PDF SHA-256: 09487d772f17c87b3e4b0b2f770a8eb372a163f4d5dde00c6cb08896e9201d63. No plaintext credentials, codes or signed URLs are recorded.

## Authenticated policy-1 continuation — 3 December

Later verification now covers four actual authenticated browser policy-1 Checkout/private-evidence/code/customer-confirmation/settlement journeys, plus a fifth mixed browser/Android journey with real native provider uploads/completion and native customer confirmation. These supersede the earlier narrower pending statements above only within their documented scope. Ten owned private objects were removed and exact absence verified. [Current evidence, synthetic setup, test counts and remaining native/staff/physical/commercial limits](POLICY1_AUTHENTICATED_JOURNEYS.md). No production release or additional compound-gate credit.
