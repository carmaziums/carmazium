# Normal native app acceptance - in progress

Date: 5 December 2026 (Europe/London). This is an incomplete runtime record, not a release or completion claim.

## Environment and limits

The ordinary Expo Go application runs the real index/App/navigation tree on the Android emulator. Fast Refresh is disabled. The original installed CarMazium app and its session remain untouched. Three pre-existing, allowlisted Supabase identities have each used the normal visible sign-in form. Their local business roles, eligibility, coverage, prices and route responses are explicitly synthetic QA fixtures.

The exact disposable database is `carmazium_native_normal_app_qa_20261205`. Read-only checks of the original `carmazium_damage_qa` database at 05:06 still show 5,443 users and 1,805 service jobs. No production account/profile writes, global sign-outs or other-device revocations were performed. Payments remain disabled. This is not signed-binary, physical-device, genuine eligibility, live-payment or real Google routing acceptance.

API compiled provenance and the network-availability correction are recorded in [NATIVE_AUTH_RECOVERY_VERIFICATION.md](NATIVE_AUTH_RECOVERY_VERIFICATION.md). Response diagnostics contain only event, timestamp and status. API process 13224 ran from 04:43:51 until the controlled renewal. The same compiled implementation restarted as process 5604 at 05:25:56; its 45-minute lease expires at approximately 06:10:56. A first renewal attempt was stopped by the shell treating an expected disabled-KYC-storage stderr warning as fatal; no listener remained before the corrected launch. Health confirmed payments disabled. Both bookings, both holds and grant revision 2 were preserved; original database counts were unchanged.

## Observed normal journeys

| Time | Actor and normal path | Observed result |
| --- | --- | --- |
| 04:12-04:19 | Staff sign-in > Account menu > Work > legal-status retry | Staff remained signed in after the retry and reached the Work dashboard. The request initially timed out. |
| 04:32 | Work dashboard > navigation menu > TradeXchange > Vehicle Transport | Marketplace reached in three taps. |
| 04:33 | Postcode entry followed by two Android Back actions | The emulator uses a hardware keyboard, so Back left the experience; a stale Expo error screen appeared. Reopening the same experience restored signed-in Home. This is not attributed to a product crash. |
| 04:35 | Marketplace form | A network-failure banner and sign-in prompt appeared. The host logged a Supabase DNS failure; remote verification classification was subsequently corrected and regression tested. Exact causal request was not captured. |
| 04:45-04:47 | Ordinary staff sign-in > Account menu > Work | Personal was initially selected; explicit Work selection reached the Work dashboard while remaining signed in. |
| 04:48-04:49 | Work dashboard > menu > TradeXchange > Vehicle Transport > compare > supplier > Calculate price | Published synthetic GBP50 delivery estimate displayed; requesting a quotation was denied with "The owner has not granted this service purchase permission." No grant, hold or booking existed. |
| 04:52-04:53 | Local staff sign-out > ordinary owner sign-in > dashboard > two scrolls > Team > two scrolls | Reached the owner-only Staff service purchases panel. Booking was off; payment was off and disabled. |
| 04:54-04:55 | Owner booking switch > Save > Refresh; then payment switch > Save > Refresh | Both changes persisted separately. Read-only audit queries confirmed the business owner performed both writes. |
| 04:57-04:58 | Local owner sign-out > ordinary staff sign-in | Old owner Team route showed Choose a business and Personal selected, not owner controls. Explicit Work selection reached the staff dashboard. |
| 05:00-05:01 | Staff Work > marketplace > delivery comparison > supplier > Calculate price > full addresses > Recalculate | Postcode quotation and address-specific quotation both returned GBP50. Synthetic mileage changed from 48 to 50 miles; the minimum charge kept the total unchanged. |
| 05:02-05:04 | Check availability > select 09:00-17:00 > accept price > Hold capacity > vehicle details > Create direct booking | A ten-minute hold was created and converted into exactly one delivery booking. Detail showed Waiting for provider confirmation, GBP50 and no payment taken. |
| 05:06 | Booking detail > Go back > Recover direct booking | Returned form displayed enabled Recover direct booking and Release hold controls. Recover did nothing: both handlers refuse when the successful-booking flag is set. Reported for correction; recovery is not counted as passing. No duplicate job was created. |

The delivery request used synthetic local routing from B1 1AA to M1 1AE, a car in running condition, and 7 December 2026. Full addresses and vehicle text explicitly identify synthetic QA data. Route attribution stated that the response was synthetic isolated QA routing.

| Saved revision | Manage bookings | Make payments | Audit actor |
| --- | --- | --- | --- |
| 1 | On | Off | Business owner |
| 2 | On | On | Business owner |

Read-only verification at 05:05 confirmed one booking with the business owner as canonical customer, staff as the actual quotation/hold/booking actor, grant revision 2, and the separate supplier as provider. The marketplace event was REQUESTED. There were zero payment rows. The legacy job status ACCEPTED alone is not treated as provider confirmation.

Evidence: [staff no-grant screenshot](evidence/native-normal-app-staff-no-grant-20261205.png), [sanitized grant audit](evidence/native-normal-app-owner-grants-20261205.json), [booking detail screenshot](evidence/native-normal-app-staff-booking-20261205.png) and [sanitized booking actor audit](evidence/native-normal-app-staff-booking-20261205.json). No credentials or session tokens are included.

## Remaining acceptance

Personal/Work list separation and provider confirmation for one business delivery and one Personal collection are observed below. Recovery and inspection journeys, fresh customer visibility of the collection confirmation, and the corrected booking/list UI runtime checks remain pending. Revocation, complete payment/return continuity, completion proof and signed-binary checks remain pending. No completion percentage is inferred from these partial observations.

The current frozen permission panel still says staff purchases are not active although this isolated host enables delegation. A separately tested correction exists but has not been built/reloaded into this runtime. Unrelated dashboard checks and chat preload endpoints are intentionally outside this host's scope; their development warnings are not claimed as successful module acceptance.

## Further runtime observations

| Time | Normal path | Result |
| --- | --- | --- |
| 05:12 | Staff Work dashboard > two scrolls > My Service Requests | Exactly one business booking listed. The card incorrectly said Awaiting payment / Continue to payment before provider confirmation; reported for correction. |
| 05:13-05:14 | Account menu > Personal > Dashboard > two scrolls > My Service Requests | Zero requests / No jobs yet. The business booking was absent. Personal/Work list separation passed. |
| 05:15 | Local staff sign-out > normal supplier sign-in > Skip tour > OK | Signed in as the separate pre-existing supplier identity with its synthetic local QA role. Tour-preference saving was blocked by the host scope; no production preference was written. |
| 05:15-05:16 | Supplier dashboard > Provider Dashboard > My work > job | Two taps to the assigned list, three to job detail. The provider list also incorrectly said Awaiting payment before confirmation; detail correctly said Waiting for provider confirmation. |
| 05:16 | Confirm booking > confirmation dialog > CONFIRM BOOKING | Detail changed to Provider confirmed - awaiting payment, with checkout inactive and do-not-start-work warning. No payment was attempted. |

Read-only verification at 05:16 recorded REQUESTED by the staff actor and CONFIRMED by the separate supplier actor for the same single business-owned booking. There were zero payment rows; original database counts were unchanged. This proves provider confirmation and workspace list separation for this delivery booking only, not payment or completion.

Evidence: [Work list](evidence/native-normal-app-work-booking-list-20261205.png), [Personal empty list](evidence/native-normal-app-personal-empty-list-20261205.png), [provider confirmation](evidence/native-normal-app-provider-confirmed-20261205.png), and [sanitized confirmation audit](evidence/native-normal-app-provider-confirmed-20261205.json). These observations cover the stated delivery and workspace checks only; the other stated gates remain open.

| Time | Personal collection journey | Result |
| --- | --- | --- |
| 05:18 | Staff customer signed back in, explicitly selected Work and opened delivery request | Fresh detail showed the separate supplier's confirmation and inactive checkout. |
| 05:19-05:21 | Account menu > Personal > menu > TradeXchange > Vehicle Transport > Vehicle collection; compare > owner business provider > Calculate price | Postcode estimate GBP60.00. Full synthetic addresses changed the total to GBP62.50, with an explicit GBP2.50 increase disclosure. |
| 05:21-05:22 | Check 8 December availability > 09:00-17:00 > accept GBP62.50 > hold > identifying vehicle details > Create direct booking | One Personal collection request created; no payment. |
| 05:23-05:24 | Local customer sign-out > normal owner sign-in > Home > Provider Dashboard > My work > collection job > Confirm booking > CONFIRM BOOKING | Owner acting as provider confirmed the Personal collection at GBP62.50. Provider allocation GBP56.87 and commission GBP5.63 were disclosed; no settlement was claimed. |

The read-only [two-booking audit](evidence/native-normal-app-two-confirmed-bookings-20261205.json) records different canonical customers: the business owner for delegated delivery, and the individual Yahoo test identity for Personal collection. Personal collection created no delegated-business action events. Both REQUESTED and CONFIRMED actors match the intended separate customer/provider identities. There were zero payment rows. The shared legacy serviceType is DELIVERY for both transport jobs; the offering, title and UI identify the second as collection.

Additional evidence: [Personal collection request](evidence/native-normal-app-personal-collection-20261205.png), [Personal collection audit before confirmation](evidence/native-normal-app-personal-collection-20261205.json), and [collection provider confirmation](evidence/native-normal-app-collection-confirmed-20261205.png). Checkpoint captured through 05:26, with QA counts 4 users / 2 jobs / 2 holds and the original database unchanged.
