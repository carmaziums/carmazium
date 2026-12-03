# Hosted checkout and completion verification

3 December 2026. PR #1061 development branch; isolated local application and existing Stripe sandbox.

## Observed journey

The normal authorised customer account opened the existing shared business profile, calculated a delivery estimate, supplied full test addresses, accepted the recalculated price, reserved capacity and created a direct booking. The existing provider account confirmed it. The customer then used the application's sandbox checkout button and completed Stripe-hosted Checkout with Stripe's test card.

The provider started and completed the simulated service through its existing dashboard. The customer confirmed completion through the existing customer page. The application created a source-linked sandbox transfer and recorded RELEASED.

No production accounts, eligibility, bookings or financial records were changed. Local business eligibility, availability, prices, addresses, reviews and road distances were explicit synthetic test fixtures. This verifies an integrated payment happy path with real authentication and Stripe sandbox; it does not establish real-road routing, real service completion evidence or production readiness.

## Recorded financial result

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

The real Stripe sign-in blocker is resolved for this run. Still outstanding: all-category hosted payment acceptance, failed/delayed payments, uncertain checkout recovery, collection/delivery codes and evidence, complete refund/chargeback/dispute workflows, bank payout verification, actual routing/geographical eligibility, public-address privacy, native runtime acceptance and approved commercial/tax terms.

No production deployment, production migration, live payment activation or store release occurred. The weighted acceptance tracker remains 43.67% credited / 56.33% remaining because its compound completion/payment criteria have not all passed.
