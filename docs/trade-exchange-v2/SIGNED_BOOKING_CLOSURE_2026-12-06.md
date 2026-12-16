# Signed Android cancellation and expiry checks

On 6 December the signed QA owner used the app built from 32d9dd115 with the backend compiled from 8c3f916c3. The isolated host used an exact local clone of the earlier four synthetic bookings. Its database guard was pinned to that clone. All five additional fee and accounting migrations ran there. The original database was preserved. Payment clients, outgoing messages and live routing were disabled.

The owner opened the provider overview, transportation prices and assigned work. Declining the unpaid recovery booking required confirmation. Its detail and list changed to cancelled. The database retained REQUESTED, CONFIRMED and one DECLINED event.

The other three bookings were overdue. This isolated host has no scheduler, so we invoked the actual expireUnpaid method against the clone. It expired inspection, delivery and collection. A second invocation changed zero jobs. Each history gained one EXPIRED event. None of the four bookings had a payment. Refreshing the open inspection showed the expiry and removed the decline action.

The first device pass exposed misleading completion controls and allocations on closed unpaid jobs. The subsequent client changes distinguish original prices, refresh the parent job on manual status refresh and hide unused proof controls for unstarted, unfunded direct bookings. Previously funded history stays accessible. Rendered tests cover both roles on both clients.

This evidence covers unpaid closure only. Paid cancellations, live supplier eligibility, real route rights, signed payment and dispute journeys, accessibility and release checks remain separate. No production activation or additional weighted credit.
