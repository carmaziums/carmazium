# Trustpilot website and completed-sale invitations

## Behavior

The website links to CarMazium's public Trustpilot profile without claiming a rating. Invitation automation uses fixed backend rules and a fixed neutral account template. It does not call an AI model to choose recipients or write an invitation. It sends a separate minimal Automatic Feedback Service (AFS) trigger; customer correspondence, attachments, verification messages, vehicle details and payment details are not forwarded.

| Event | Recipients | Authoritative identity |
| --- | --- | --- |
| New completed retail sale: seller Mark Sold or accepted buyer Complete purchase | Eligible seller and known buyer | Sale.sellerId and Sale.buyerId; otherwise the explicit guest Sale.buyerEmail |
| Auction buyer confirms physical collection | Eligible seller and winner | Sale parties; recorded buyer must match the auction winner |
| Admin approves completed auction handover | Same eligible parties, only if collection was not already completed | Same Sale; independent of bonus payout success |
| Admin marks an advert sold externally or by an unknown route | Eligible seller only | Selected listing owner and administrative closure audit; no fabricated Sale or buyer |
| Listing publication, approval, relisting, auction win or payment alone | No invitation | These are not physical/sale completion events |

All capture is in the transaction that commits the new completion. Sale-backed deduplication uses completionKey = sale:<saleId> with party SELLER or BUYER. Collection and handover approval take the same Sale advisory lock and check prior completion, including the retained purchase stage. Repeated actions do not create extra invitations. A first completion while disabled remains ineligible for a later alternate completion route after enabling. Retail collection does not backfill retail sales completed before activation.

Administrative external closure takes existing listing locks, returns early for already-sold adverts, and uses admin-sold:<auditId>:<listingId>. Only the selected advert's seller is captured; a reciprocally linked copy does not generate a second experience. The old publication outbox remains untouched and is never consumed by the completion worker.

## Buyer contact and communication eligibility

Accepted retail offers determine their buyer and price. Contradictory manual details cannot override that identity. Auction invitations use the recorded winner, not an acting dealership staff member or administrator.

For manual retail sales, buyer contact remains optional. The responsive website dealer Inventory Mark Sold form adds optional buyer name/email, validates email, and clears contact state on open, cancel and successful save. Accepted-offer sales show their recorded-buyer notice instead. Separate native manual-sale forms are unchanged; shared backend completion rules cover all clients, and accepted-offer/auction flows already record the buyer. A missing buyer contact produces no speculative buyer invitation. No chat participant, enquiry or CRM lead is substituted.

Registered recipients must be verified, active and allow email notifications. Internal/admin accounts, CarMazium/Pulse Cars domains, configured owner addresses, synthetic domains and explicit fixture exclusions are suppressed. Guest contact comes only from the completed Sale and passes the same email exclusions and delivery-suppression checks. Each party is evaluated independently; the same normalized email is invited at most once for that sale.

Email-matching accounts do not become the buyer. Their IDs are captured separately as guest preference references so later deletion, anonymisation, email change or opt-out cannot bypass the check. The worker requires every captured account reference to remain present, eligible and matched to the captured normalized-email fingerprint. It also checks current matching accounts for newer opt-outs. The guest's userId remains null.

The worker rechecks the current Sale, matching seller/buyer, sold/nondeleted listing, guest email fingerprint, cancellation/refusal, email preferences and suppression before sharing data. Missing/deleted/replaced Sales are skipped. A genuinely new Sale after cancellation has its own key. Any pending cancellation still blocks. Approved cancellation of the current Sale blocks; an explicitly different Sale's approved cancellation does not. Legacy null-sale approvals block unless their recorded resolution is strictly before the new Sale. The same conservative scope applies to buyer collection and handover eligibility.

Eligibility never depends on review rating, satisfaction or the £100 bonus payment.

## Trigger and account settings

The private AFS trigger contains only recipientEmail, recipientName and referenceId in an application/json+trustpilot script. JSON serialization escapes script terminators.

- Sale reference: carmazium-sale-<saleId>-seller or carmazium-sale-<saleId>-buyer.
- External closure reference: carmazium-external-sale-<auditId>-<listingId>-seller.
- Subject: CarMazium experience.

Trustpilot's account settings control the review email and its timing. Preserve the configured neutral template, seven-day invitation delay and thirty-day recipient frequency. A backend provider receipt only proves submission acceptance, not that Trustpilot parsed, scheduled or delivered an invitation.

## Runtime configuration

| Variable | Meaning |
| --- | --- |
| TRUSTPILOT_AFS_ENABLED | Must be exactly true; all other values disable capture and processing. |
| TRUSTPILOT_AFS_EMAIL | Private account AFS address at the official invite.trustpilot.com domain. Store through runtime secret management; never commit or print it. |
| TRUSTPILOT_EXCLUDED_EMAILS | Optional comma-separated exact internal/fixture emails, ignoring case and surrounding whitespace. |
| TRUSTPILOT_EXCLUDED_USER_IDS | Optional comma-separated exact internal/fixture account IDs. |

Existing EMAIL_PROVIDER, sender and transport credentials remain authoritative. Private route and transport error details are redacted from failure logs. Configuration changes alone create no invitations.

## Forward migration and release order

1. Keep TRUSTPILOT_AFS_ENABLED=false.
2. Preserve the previously applied 20261231_trustpilot_listing_invitations.sql and its table. Do not rewrite or reuse the publication migration.
3. Review and apply the exact new backend/prisma/manual-migrations/20270101_trustpilot_sale_invitations.sql through the approved administration connection with stop-on-error. It is one additive transaction, with a five-second lock timeout and thirty-second statement timeout, and inserts no customer/event rows.
4. Verify the actual runtime connection has the required table privileges and RLS authorization. The table enables RLS and revokes PUBLIC, anon, authenticated and service_role privileges. The existing backend runs through its authorized owner/runtime role. Do not enable frontend access or disable RLS to resolve privileges.
5. Complete the unchanged release checks, including any separately authorized model evaluation required by the backend release policy. There are no gate exemptions for this feature; invitation runtime itself does not use AI.
6. Deploy the reviewed candidate through the approved process. Verify the private route, exclusions and account delay/template/frequency, then enable future completion capture.
7. Observe the first genuine eligible completion and check both party references in Trustpilot status. Do not create a fake production listing, mark a real vehicle sold for QA, or send test invitations to customers.

Do not run prisma db push against production. Manual backend-only tables require the reviewed forward SQL. Migration and permissions must precede activation; enabled capture fails the completion transaction if its durable outbox is unavailable.

Read-only preflight, using the actual runtime connection:

    SELECT current_user, rolsuper, rolbypassrls
    FROM pg_roles WHERE rolname = current_user;
    SELECT c.relowner::regrole AS owner, c.relrowsecurity
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'trustpilot_sale_invitations';
    SELECT has_table_privilege(current_user, 'public.trustpilot_sale_invitations', 'SELECT') AS can_read,
           has_table_privilege(current_user, 'public.trustpilot_sale_invitations', 'INSERT') AS can_capture,
           has_table_privilege(current_user, 'public.trustpilot_sale_invitations', 'UPDATE') AS can_claim;

Source user/listing IDs are text. Listing and registered-user deletion cascades outbox rows. Sale and audit references deliberately have no foreign keys: cancellation can delete a Sale while its old completion identity remains auditable; the worker skips that missing Sale. Guest email is not copied to the outbox, which stores its normalized-email hash and suppression-account IDs. Those IDs remain backend-only and are not logged or exported.

## Delivery and reconciliation

The minute worker claims up to ten PENDING rows using composite keys and FOR UPDATE SKIP LOCKED, committing the claim before SMTP. Claimed or uncertain submissions are never automatically replayed. This trades potential missed delivery after a process crash for protection against duplicate invitations.

| State | Meaning |
| --- | --- |
| PENDING | An eligible new completion was captured while enabled. |
| CLAIMED | Claim committed before SMTP; automatic replay is forbidden. |
| SUBMITTED | Provider returned a nonempty message ID; Trustpilot scheduling needs separate verification. |
| SKIPPED | Completion, party identity, preference or suppression recheck prevented export. |
| UNCONFIRMED | Acceptance or receipt persistence is uncertain; reconcile manually. |

The existing sensitive-recipient transport policy remains intact: no provider fallback after timeout, connection reset/closure, unknown errors or missing receipts. Only a definitively unconfigured transport or authentication rejection permits fallback. Receipt-write failure does not resend an accepted message.

Monitor counts without exposing addresses or private routes:

    SELECT state, count(*) AS events, min("createdAt") AS oldest
    FROM public.trustpilot_sale_invitations GROUP BY state ORDER BY state;
    SELECT "completionKey", party, "claimedAt", reason, "submissionId"
    FROM public.trustpilot_sale_invitations
    WHERE state = 'UNCONFIRMED'
       OR (state = 'CLAIMED' AND "claimedAt" < now() - interval '15 minutes')
    ORDER BY "claimedAt" LIMIT 50;

Reconcile uncertain rows against the stable Trustpilot reference and provider receipt before any manual corrective action. Never reset all claimed/uncertain rows to pending.

To pause, set TRUSTPILOT_AFS_ENABLED=false and retain both tables. New completions while disabled are not captured or backfilled. Previously captured pending rows can resume when re-enabled; cancelling those requires explicit review.

## Verification

Unit tests mock providers and make no paid AI calls or live sends. Tests cover party identity, guest preference/deletion binding, exclusions, recipient changes, capture boundaries, alternate completion paths, no-backfill and ambiguous SMTP handling.

The guarded email-delivery.integration.spec.ts suite exercises actual PostgreSQL transaction rollback, concurrent capture, independent-worker claims, RLS/ACLs, malformed guest rejection, deleted/replacement Sales, guest-account deletion, current/legacy cancellation scope, and real collection/handover endpoint locking. It remains in the existing backend CI disposable PostgreSQL job. It runs only with TRADE_POSTGRES_TEST=1 and refuses any database other than 127.0.0.1:5432/carmazium_damage_qa. Providers remain mocked. Skipped database tests are not concurrency evidence.

The focused web test scripts/test-trustpilot-sold-contact.test.mjs exercises the actual page handlers and controls with fixture data: cancel/reopen, successful save, accepted-offer isolation, invalid email and visible API failure. Existing public website checks remain in scripts/test-seo-trust-reviews.test.mjs.

Local implementation validation does not migrate production, activate invitations, run a paid release evaluation or deploy. The first genuine eligible event after approved activation is the end-to-end invitation check.
