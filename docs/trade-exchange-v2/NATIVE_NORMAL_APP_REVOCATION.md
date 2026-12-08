# Normal native app owner revocation verification

Date: 5 December 2026, Europe/London. This extends the incomplete normal Expo Go journey in [NATIVE_NORMAL_APP_ACCEPTANCE.md](NATIVE_NORMAL_APP_ACCEPTANCE.md); it is not signed-binary, payment or service-completion acceptance.

The same full App/navigation tree and isolated database were used. Fast Refresh remained off. The API was the same compiled implementation, renewed at 05:25:56 with payments disabled. Original installed CarMazium app and original database remained untouched.

| Time | Visible normal action | Observed result |
| --- | --- | --- |
| 05:28 | Owner Dashboard > two scrolls > Team > two scrolls > Manage service bookings off > Save purchase permissions > Refresh purchase permissions | Booking off persisted. Payment was automatically off and disabled. Read-only audit confirmed revision 3, both permissions false, with the owner as actor. |
| 05:29 | Local owner sign-out > ordinary staff sign-in > explicit Work selection > dashboard > two scrolls > My Service Requests | Business list refused access: "The owner has not granted this service purchase permission." No business booking details were displayed. |
| 05:30-05:31 | Go back > Account menu > Personal > Account menu > Dashboard > two scrolls > My Service Requests | Exactly one Personal collection request remained visible. The business delivery was absent. |
| 05:31 | Open Personal collection request | Fresh detail showed Provider confirmed - awaiting payment, GBP62.50, and checkout inactive. Revoking business access did not remove the individual's Personal request. |

Both bookings and holds were preserved. Read-only counts remained 4 QA users / 2 jobs / 2 holds. The original database remained at 5,443 users / 1,805 service jobs. No payments were created, no team membership was removed, and no global sign-out was performed. This runtime check used a fresh staff login after revocation; it does not by itself prove an already-open screen or concurrent stale-token mutation race, which is covered separately by integration tests.

Evidence: [owner revocation audit](evidence/native-normal-app-revocation-audit-20261205.json), [staff Work denial](evidence/native-normal-app-revoked-work-20261205.png), and [Personal request retained](evidence/native-normal-app-revoked-personal-retained-20261205.png). Audit data contains permission booleans, revision/actor comparisons and counts, without identity identifiers or secrets.
