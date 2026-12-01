# AI telephone pilot — issue #1042

Status: implementation branch, default OFF. No telephone subscription, number, routing, gateway, production secrets or production data were changed. Do not describe this as a completed live integration.

## Implemented

- Existing Nest/Fly backend hosts the SIP webhook and persistent Realtime sideband; no extra hosting service is introduced. OpenAI model is pinned to `gpt-realtime-2.1-mini`.
- Signed raw-body webhooks, five-minute signature age tolerance, durable call and webhook deduplication, PostgreSQL-serialized admission, independent runtime readiness checks, server-only credentials.
- No anonymous customer lookups. Call pairing requires a signed-in, email-verified active account and a short-lived 64-bit code issued to that call. Only a hash is stored. Pairing is single use; private tools recheck account state. Caller ID is never used as proof of identity.
- Public retail search excludes auctions/drafts/archived listings and selects only vehicle facts. Verified dealer search additionally requires current dealership verification and VIEW_TRADE permission. Private tools reuse the existing owner/dealership permission checks. No bidding, payments, refunds, bonus release, listing edits, KYC or account mutations.
- Current reviewed platform knowledge supports fees, seller bonus rules, dealer onboarding and technical support. The model is told to follow the caller's language; multilingual/accent quality is NOT yet verified on real audio.
- Consent-based support tickets/callbacks are idempotent. Callback contact comes from a verified saved account phone, never a model-supplied destination. Admin contact reads are audited. Call summaries are structured categories/outcomes, not transcripts.
- Transfer destination is fixed server-side and must differ from the inbound number. REFER is recorded as requested, never as proof a human answered. A failed attempt cannot loop.
- Admin page `/dashboard/admin/telephone`: readiness checks, history, upper AI cost estimates, conservative budget reservations, duration/concurrency limits, tickets, callback contacts, resolution and emergency shutdown. Existing ADMIN authorization and fresh-token mutation controls apply.
- Customer pairing page `/dashboard/telephone`; explicit warning and permission, plus revoke control.
- Audio recording and transcript persistence are absent. Calls and associated tickets expire after seven days; audit retention is 90 days. Non-personal daily reservation totals have separate storage. Table RLS denies browser anon/authenticated roles. Deleted account associations are scrubbed by the watchdog.

## Cost controls and limitations

All amounts in the pilot are **USD microdollars** (1 USD = 1,000,000). Default daily and monthly budgets are zero. One call reserves $18 for AI plus an explicitly configured carrier maximum. This is NOT an estimated per-call bill. It is a deliberately conservative admission bound for at most 12 responses, 128k input tokens per response, 512 output tokens per response, all input charged at the higher audio rate, plus 10% regional uplift. The computed worst-case AI amount is $17.031168; reservation rounds up to $18. Reservations persist after call end and are not automatically refunded. Budget periods are UTC admission days/months, not an invoice reconciliation.

Session automatic responses are disabled; the server bounds response count. Duration is 30–300 seconds, concurrency 1–5. Each response's usage is recorded as an upper AI estimate; cached/text discounts are not applied. Carrier fees, subscription, taxes and FX are not claimed as measured actual costs. Provider invoices must be reconciled before changing this conservative scheme.

A carrier-enforced maximum duration and spend/fallback policy are mandatory: an application cannot guarantee disconnection during a total network/provider failure, or bound the human-transfer leg using an AI hangup alone. A $0 carrier bound is valid only when a verified plan really includes every leg. Runtime activation requires explicit confirmation of that bound, routing/fallback tests, privacy review and E2E evidence. No paid call has been made by these tests.

## Verified public rates, 1 December 2026

| Component | Published rate | Account-specific caveat |
| --- | --- | --- |
| Google Voice Standard | $20/user/month public Workspace rate | Actual UK currency, seats, tax and upgrade proration remain unverified behind Google Admin reauthentication. No upgrade performed. |
| Realtime 2.1 mini audio | $10 input / $20 output per million tokens; cached input $0.30 | Actual audio use is token-based, not a promised fixed per-minute price. |
| Realtime 2.1 mini text | $0.60 input / $2.40 output per million tokens; cached input $0.06 | Regional processing can have an uplift; project eligibility needs confirmation. |
| Twilio UK Programmable Voice (candidate, not purchased) | Local inbound $0.0100/min; local number $3.50/month; SIP interface $0.0040/min; REFER $0.1000 | Taxes, Google forwarding, onward transfer legs and account-specific pricing are additional or unverified. This is not a configured gateway quotation. |

Sources: [Google Voice](https://workspace.google.com/products/voice/), [OpenAI pricing](https://developers.openai.com/api/docs/pricing), [Twilio UK pricing](https://www.twilio.com/en-us/voice/pricing/gb).

## Carrier compatibility and safe cutover

Google Standard auto attendants can transfer to another telephone number. Google's SIP Link connects a carrier through a **certified SBC**; do not assume the OpenAI SIP URI can simply be entered into Google Admin as that SBC. Two possible routes remain to be validated against the actual account: an existing certified SBC/carrier arrangement, or external-number routing to a PSTN/SIP provider that then connects to OpenAI. The latter preserves the Google public number but may need a separate paid receiving number. Neither is established yet.

Record the existing public number, assignment, current routing, voicemail/hours, subscription and fallback before changes. Upgrade Starter in place; never cancel, port or release the number. Build an unassigned/draft attendant and private test route first. A return transfer must use a separate human destination that cannot forward back to AI. Test no-answer, busy, carrier outage, AI timeout, budget exhaustion and shutdown before assigning any public route. Do not apply invented business hours or telephone numbers.

References: [Google SIP Link requirements](https://knowledge.workspace.google.com/admin/voice/sip-link-requirements), [Google auto attendants](https://knowledge.workspace.google.com/admin/voice/set-up-a-voice-automated-attendant-for-your-organization), [OpenAI SIP](https://developers.openai.com/api/docs/guides/voice-sip?voice-api=realtime).

## Deployment and remaining gates

1. Apply `backend/prisma/manual-migrations/20261201_telephone_pilot.sql` using the existing controlled migration path. It is additive/replayable. Never run `prisma db push` against production. Verify backend-role access and browser-role denial first.
2. Keep `TELEPHONE_STORAGE_ENABLED=false` until that verification. Missing pilot tables do not affect normal backend startup. Keep `TELEPHONE_LIVE_ENABLED=false` and database `enabled=false` throughout deployment.
3. Configure a dedicated project key as `TELEPHONE_OPENAI_API_KEY`, project webhook secret as `TELEPHONE_WEBHOOK_SECRET`; subscribe `/telephone/webhook` to `realtime.call.incoming`. No keys are committed or displayed. Validate the exact model/session parameters using that project before a real call.
4. Provide verified `TELEPHONE_PUBLIC_NUMBER`, `TELEPHONE_HUMAN_NUMBER`, and `TELEPHONE_GATEWAY_MAX_CALL_MICROS`. Gateway must impose the corresponding maximum for all legs. Review OpenAI regional processing requirements, processor terms, privacy wording and retention. The current implementation uses the global API/sideband endpoint and makes **no EU-residency claim**.
5. The remaining positive evidence gates are `TELEPHONE_GATEWAY_TESTED`, `TELEPHONE_COSTS_APPROVED`, `TELEPHONE_PRIVACY_REVIEWED`, `TELEPHONE_E2E_PASSED`. Do not set these based on unit tests. Carrier-backed testing needs a private/test route and approved small test allowance before any public cutover; the production flags are not a substitute for a separate test deployment/configuration.
6. Test microphone/audio, interrupting speech, UK accents, registration spelling, selected languages, secure pairing, real tool reads, transfer outcome, ticket/callback resolution, dropouts, server restart and outages. Verify provider usage against reservations. Real-call E2E, UI acceptance, carrier setup and production deployment remain outstanding.

## Reproducible tests

- `cd backend && npm run typecheck && npm test -- --runInBand telephone && npm run build`
- Frontend: `npx tsc --noEmit --pretty false` from repository root.
- `backend/test/telephone-postgres.cjs`: real isolated PostgreSQL tests for additive migration replay, anonymous role denial, cross-worker concurrency, durable replay deduplication, budget persistence, concurrent ticket deduplication and shutdown. Requires a **localhost** database named `telephone_test` through `TEST_TELEPHONE_DATABASE_URL`; refuses other database names/hosts. All provider operations are simulated. No production database or carrier is used.
- Dedicated CI workflow runs this suite against PostgreSQL 17. Local test uses an isolated embedded PostgreSQL, not production.

The broader backend test run initially had one expected knowledge-fingerprint failure caused by the new schema/admin navigation. Reviewed the knowledge catalogue, added explicit pilot-not-live guidance and refreshed fingerprints. No unrelated tests were changed.
