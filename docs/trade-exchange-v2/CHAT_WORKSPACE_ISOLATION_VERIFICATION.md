# Chat workspace isolation — 4 December 2026

Continues draft PR #1061 from `6e1d86c4d`. This checkpoint prepares the chat transport for delegated customer access. Staff customer chat access is not enabled by it.

## Implemented

- Web and native chat bind connection authentication to the actual signed-in token subject and selected Personal/business workspace. A scoped connection first requires the new authenticated HTTP capability response and then the matching socket acknowledgement. Unscoped legacy accounts retain compatibility.
- Explicit bearer tokens take precedence over browser session cookies. An invalid explicit token cannot fall back to a different cookie account.
- Each socket action runs in a new account-bound workspace context. Broadcasts do not inherit the REST sender's context.
- Joining, message delivery, read receipts, typing/presence and personalised room updates recheck each recipient's current room access, including remote sockets obtained through the distributed adapter. Denied recipients leave the room. A prior subscription alone does not authorise later content.
- Canonical service-job customers/providers no longer bypass an explicitly selected workspace when reading a room. Existing provider grants remain separate from customer permissions.
- Actual web/native providers discard old token completions, room fetches, socket events and send acknowledgements after account/workspace changes. They clear chat state and stop sends before a new scope is confirmed.

## Verification and limits

Gateway tests exercise distinct recipient contexts, revocation while subscribed, blocked/unavailable rooms, authorised joins, per-recipient room views, actual sender identity, idempotent retries, structured denials and bearer/cookie mismatch. Service tests check canonical participants and capability identity. Actual web/native React providers exercise the handshake, unsupported API, wrong scope, stale event/ack/token/fetch and sign-out paths. These use in-memory sockets and synthetic API responses, not a live Redis cluster or authenticated emulator journey.

Authorization is rechecked immediately before each delivery; this does not retract bytes already delivered or make revocation and network delivery a distributed atomic transaction. Backend instances must support the protocol before scoped client rollout. Existing connections with no explicit workspace retain legacy scope. Runtime staff purchases remain default off; owner permission controls still advertise preparation only.

## Remaining integration

Customer delegation in HTTP room creation/list/read/send/attachment/read-receipt paths, correct customer/provider counterpart and unread semantics, transactional owner-grant rechecks/auditing, and full authenticated web/native staff journeys remain open. Do not activate staff execution based only on this transport checkpoint. Canonical room participants and historical message authors must be preserved.

No production migration/deployment, main merge, store release or live marketplace/payment activation. Exact CI head/results are recorded in PR #1061 and issue #1054. Programme acceptance remains 55.21% verified / 44.79% remaining; #1054 stays 1/4 with no partial compound credit.
