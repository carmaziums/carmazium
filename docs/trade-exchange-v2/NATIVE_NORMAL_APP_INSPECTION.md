# Normal native app Personal inspection verification

Date: 5 December 2026, Europe/London. Same ordinary Expo Go full application, frozen native bundle and isolated API implementation as [the earlier normal-app record](NATIVE_NORMAL_APP_ACCEPTANCE.md). This is partial runtime verification, not payment, completion or signed-binary acceptance.

| Time | Normal visible path | Result |
| --- | --- | --- |
| 05:33 | Personal My Service Requests > Request inspection | One tap opened the inspection marketplace, with Vehicle inspection selected. No legacy request draft was shown. |
| 05:33 | Enter provider name filter, B1 1AA, car and 9 December > Compare journey prices | One matching synthetic 60-minute package, including a synthetic brake check, displayed at GBP150.00. |
| 05:34 | View provider and get quote > Calculate price > full vehicle location address > Recalculate | Address-specific total remained GBP150.00, with the unchanged-price notice. The location was explicitly synthetic QA data. |
| 05:34-05:35 | Check availability > 09:00-17:00 > Accept quoted price > Hold capacity temporarily > identifying vehicle details > Create direct booking | Personal inspection booking created; detail showed Waiting for provider confirmation and no payment. |
| 05:36-05:37 | Local customer sign-out > ordinary provider-owner sign-in > Home > Provider Dashboard > My work > inspection > Confirm booking > CONFIRM BOOKING | Provider confirmed the inspection at GBP150.00. Detail disclosed GBP136.50 provider allocation and GBP13.50 commission, with checkout inactive and no settlement claim. |

Read-only audit confirms the individual customer and intended provider remain distinct. REQUESTED actor is the Personal customer; CONFIRMED actor is the provider. No delegated-business action events were added while the staff business permissions remained revoked at revision 3. QA counts are 4 users / 3 jobs / 3 holds. The original database remains 5,443 users / 1,805 service jobs, and the QA payment count remains zero. Earlier delivery and collection bookings are preserved.

Evidence: [requested inspection](evidence/native-normal-app-inspection-requested-20261205.png), [requested audit](evidence/native-normal-app-inspection-requested-20261205.json), [provider confirmation](evidence/native-normal-app-inspection-confirmed-20261205.png), and [confirmed audit](evidence/native-normal-app-inspection-confirmed-20261205.json). Reports use booking aliases and identity-equality booleans, without account or booking UUIDs.

At 05:39:56, a fresh ordinary customer sign-in followed by Personal Dashboard > My Service Requests showed exactly the two Personal jobs (collection and inspection), without the business delivery. Opening inspection showed Provider confirmed - awaiting payment, GBP150.00 and checkout inactive. Recovery awaits the coordinated condition-control update. All payment, completion proof and release gates remain separately unverified by this journey.
