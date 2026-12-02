# Dealer pricing release verification — 2 December 2026

The director approved the design and authorised pricing PR #1059 to merge before Trade Exchange PR #1057, subject to technical verification.

## Verified release scope
- Runtime candidate: e98be20381b8f45714abc3d0d02251313e1e5d8d. The only change after the approved design was a stale source-inspection test corrected to inspect the shared promotion component.
- Release Certification run: https://github.com/carmaziums/carmazium/actions/runs/46946354300 — web typecheck, backend typecheck/tests/build, native configuration/typecheck/tests, product/release contracts and read-only production smoke all passed. Store release gate deliberately excluded; no native store submission is authorised by this web release.
- Website audit regression suite: 12 passed.
- Real authenticated browser checks used the director's two authorised accounts with genuine Supabase authentication and the same account/business identifiers in a loopback isolated PostgreSQL/Nest/Next environment. No payment, email or AI service credentials were provided to the isolated backend.
- Existing verified dealer dashboard and provider dashboard loaded with successful backend responses. Shared business and existing capability statuses were reused. Retail search and its filters/listings endpoints returned HTTP 200 with the isolated database's empty inventory.
- The second authorised account is currently a DEALER with a staff membership, rather than a plain customer. Its existing dealer verification gate remained enforced. This is not evidence of a completed plain-customer purchase.
- Calculator interaction: initial £450 × 20 example = £6,500/month and £78,000/year difference; edited £500 × 10 = £3,750/month and £45,000/year; £100 × 10 correctly identifies the CarMazium fee as £250/month higher.
- Actual 1440px and 390px signed-in pricing screenshots captured and inspected, without horizontal overflow. Direct dashboard and auction links retained.
- Hosted Vercel preview authentication succeeded but live API CORS blocked dashboard agreement checks. That attempt is recorded as blocked, not passed. Production security settings were not relaxed.

## Data, payments and rollback
This PR contains no database migration or fee/payment infrastructure change. Existing standard fees, account-specific grants and verification requirements remain authoritative. The named Motorway comparison remains development-only pending equivalent VAT/invoice treatment verification. No savings guarantee or permanent price freeze was introduced.

Rollback is a revert of the pricing merge with normal deployment verification. No data rollback or destructive database operation is required. All unfinished Trade Exchange booking/payment functionality stays disabled.

The staging database was cloned from an isolated restore, not from a production database backup. It contains test identities, not a production customer-data replica. No production account profile was edited. Provider reverification was not bypassed. Native compatibility checks do not constitute physical-device or app-store release acceptance.

## Evidence
- [Signed-in desktop pricing](evidence/staging-pricing-desktop.png)
- [Signed-in mobile pricing](evidence/staging-pricing-mobile.png)
- [Existing dealer dashboard](evidence/staging-dealer-desktop.png)
- [Existing provider dashboard](evidence/staging-provider-desktop.png)
- [Retail mobile](evidence/staging-retail-mobile.png)
- [Calculator interaction results](evidence/staging-calculator-interactions.json)

Additional expenditure incurred: £0. Production deployment and post-merge inspection must be recorded after the merge; they are not claimed by this pre-merge record.
