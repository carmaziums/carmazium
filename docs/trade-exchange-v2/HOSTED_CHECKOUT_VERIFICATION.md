# Hosted checkout and completion verification

3 December 2026. PR #1061 development branch; isolated local application and existing Stripe sandbox.

## Observed journey

The normal authorised customer account opened the existing shared business profile, calculated a delivery estimate, supplied full test addresses, accepted the recalculated price, reserved capacity and created a direct booking. The existing provider account confirmed it. The customer then used the application's sandbox checkout button and completed Stripe-hosted Checkout with Stripe's test card.

The provider started and completed the simulated service through its existing dashboard. The customer confirmed completion through the existing customer page. The application created a source-linked sandbox transfer and recorded RELEASED.

No production accounts, eligibility, bookings or financial records were changed. Local business eligibility, availability, prices, addresses, reviews and road distances were explicit synthetic test fixtures. This verifies an integrated payment happy path with real authentication and Stripe sandbox; it does not establish real-road routing, real service completion evidence or production readiness.

## Recorded delivery financial result

| Item | Minor GBP units | Display |
|---|---:|---:|
| Initial postcode estimate | 5000 | £50.00 |
| Accepted address-specific total | 6250 | £62.50 |
| CarMazium commission | 563 | £5.63 |
| Provider allocation and transfer | 5687 | £56.87 |

The existing engine rounds commission deterministically and assigns the remainder to the provider, so the two allocations sum exactly to gross. Sandbox Stripe processing fee was 217p and the simulated platform balance contribution was 346p. These are test results, not a verified live fee tariff, VAT determination or profitability approval.

- Sandbox: acct_1RbThB2ffgrHICc5; API livemode=false checked before payment setup.
- Test booking: 66f32e26-5dc2-42cc-997b-4cf3c332c0b3.
- PaymentIntent: pi_3UiOo62ffgrHICc50IAASMAt.
- Transfer: tr_3UiOo62ffgrHICc508S5uaOh, linked to the original charge.
- A second authenticated confirmation returned 400, left the payment record unchanged and created no duplicate transfer. Exactly one transfer references this charge.
- This is a transfer to a connected sandbox balance, not a verified bank payout.

See [settlement evidence](evidence/hosted-checkout-settlement.json).

## Real webhook delivery

Stripe CLI 1.55.17 was downloaded from Stripe's official release and its archive SHA-256 verified. The existing sandbox key was supplied only through local process configuration. No production webhook configuration or public tunnel was created.

The CLI received checkout.session.completed from Stripe and forwarded its signed payload over HTTP to the local application's actual /payments/webhook handler:
- First delivery: HTTP 201; payment became PAID.
- Exact duplicate: HTTP 201; payment status/timestamps were unchanged.
- Altered raw body with the original signature: HTTP 400.
- Event: evt_1UiOo72ffgrHICc5avNbSet1.
- SDK calls used the existing 2026-02-25.clover API setting; the CLI event used the sandbox account default 2025-05-28.basil. This event was accepted by the existing receipt validation.

See [webhook evidence](evidence/hosted-checkout-webhook.json). No secret keys or signing secrets are in these evidence files.

## Browser findings corrected

1. The direct-booking summary did not reload when the surrounding provider page changed PAID to IN_PROGRESS. Both customer and provider pages now refresh it when the job or payment state changes.
2. An earlier preview guard hid the existing completion, dispute, chat and review controls from paid direct bookings. The existing lifecycle section is now available for paid and disputed direct bookings; unpaid direct bookings retain their separate confirmation/checkout controls.

The corrected UI showed IN PROGRESS, COMPLETED and RELEASED immediately after the respective application actions. No extra dashboard or independent payment/review system was added.

Frontend TypeScript passed. All seven existing service-lifecycle web/native regression checks passed. CI for the final commit is reported separately in the PR.

## Actual screenshots

- [Paid customer — mobile](evidence/hosted-checkout-paid-390.png)
- [Paid customer — desktop](evidence/hosted-checkout-paid-1440.png)
- [Released customer and existing lifecycle controls — desktop](evidence/hosted-checkout-released-1440.png)
- [Released customer — mobile](evidence/hosted-checkout-released-390.png)
- [Provider confirmation — desktop](evidence/hosted-checkout-delivery-provider-confirmed-1440.png)
- [Provider confirmation — mobile](evidence/hosted-checkout-delivery-provider-confirmed-390.png)

1440px and 390px viewport checks found no horizontal overflow. These are actual local application screenshots, not physical native-device acceptance. The sandbox notice remains visible. Existing synthetic rating figures must not be mistaken for production reviews.

## Remaining acceptance gates

The real Stripe sign-in blocker is resolved for this run. Still outstanding: failed/delayed payments, uncertain checkout recovery, collection/delivery codes and evidence, complete refund/chargeback/dispute workflows, bank payout verification, actual routing/geographical eligibility, public-address privacy, native runtime acceptance and approved commercial/tax terms.

No production deployment, production migration, live payment activation or store release occurred. The updated weighted acceptance tracker is 47.95% credited / 52.05% remaining. Three booking criteria now earn verified development-component credit: instant/provider-confirmed booking, transactional capacity and idempotency. Full address-routing acceptance, completion evidence and cancellations/disputes remain open. The two compound commercial/payment criteria remain uncredited.

## All four service categories

The same authenticated browser workflow also completed collection, recovery and inspection. Inspection used its provider-defined fixed package, one vehicle location, and a synthetic inspection outcome/summary before completion. Each case received a real Stripe network webhook, rejected tampering, tolerated duplicate delivery unchanged, and created one source-linked transfer. Duplicate customer confirmation created no second transfer.

| Category | Customer | Commission | Provider transfer | Result |
|---|---:|---:|---:|---|
| delivery | £62.50 | £5.63 | £56.87 | RELEASED, sandbox |
| collection | £62.50 | £5.63 | £56.87 | RELEASED, sandbox |
| recovery | £62.50 | £5.63 | £56.87 | RELEASED, sandbox |
| inspection | £200.00 | £18.00 | £182.00 | RELEASED, sandbox |

[All-category transaction references](evidence/hosted-checkout-all-categories.json). Collection/recovery/inspection each have separate settlement JSON and 1440px/390px released screenshots in the evidence directory. All six additional viewport checks passed without horizontal overflow.

The initial inspection automation reached Checkout before its payment iframe had loaded. The runner was corrected to wait for that frame and resumed the same session, without creating another booking or checkout. No application change was needed for this timing issue.

An additional display issue was observed: stored full transport addresses include the postcode, and the provider page appends it again. This duplication remains a presentation follow-up; it did not alter the immutable accepted price.

## Authenticated policy-1 continuation — 3 December

Later verification now covers four actual authenticated browser policy-1 Checkout/private-evidence/code/customer-confirmation/settlement journeys, plus a fifth mixed browser/Android journey with real native provider uploads/completion and native customer confirmation. These supersede the earlier narrower pending statements above only within their documented scope. Ten owned private objects were removed and exact absence verified. [Current evidence, synthetic setup, test counts and remaining native/staff/physical/commercial limits](POLICY1_AUTHENTICATED_JOURNEYS.md). No production release or additional compound-gate credit.
