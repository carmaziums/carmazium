# External supplier receipts, 5 December 2026

In the private administrator job view, check the supplier balance before recording a cleared external bank receipt. Verify the bank record independently. Never enter a Stripe reversal, an expected payment, bank details or a receipt covering multiple jobs. The application cannot independently match a bank statement or detect a duplicate entered under unrelated references.

The remaining balance is the supplier allocation less verified transfers, plus verified reversals and net recorded external receipts. Negative means possible supplier debt. Positive means a possible amount due to the supplier. Neither sign authorises a payment.

Only current-policy payments with complete evidence and a negative balance accept new records. The server re-reads Stripe, compares the displayed review fingerprint, locks the booking and payment in settlement order and checks the local snapshot again. Stripe can change after any read. Refresh before action. The immutable payment policy binds the mode. Private records keep server time and administrator identity. Normalised references are unique across payments. An exact active retry returns the existing record.

Use View receipts only during an outage. Correct mistaken receipt appends one equal opposite entry and preserves the original. This cannot refund money. Cancelled references remain reserved. Escalate ambiguous replacements or split receipts for manual reconciliation. Do not create another reference to bypass a duplicate warning.

Local evidence includes real PostgreSQL concurrent submissions, amount limits, stale reviews, retry, correction without Stripe, mode separation and tamper rejection. Rendered administrator tests cover pence conversion, confirmation, refresh and correction. Stripe and bank activity were synthetic. The release rehearsal restored the private records and rejected deletion.

No collection, automatic offset, invoice, settlement execution, production migration or activation. Account-specific costs, live supplier eligibility, full authenticated journeys and release acceptance remain open.

The review shows original commission, cumulative reversal and remaining commission separately. The reversal is the difference between rounded original and remaining commission. It is never an instruction to issue that cumulative credit again. Pending refund or dispute movements and inconsistent dispute direction withhold the balance. Formal invoicing still needs immutable numbering, issue details, existing-credit reconciliation and authenticated delivery.
