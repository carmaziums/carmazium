# SimpleDMS Phase One implementation — 4 December 2026

Status: development and fictional acceptance only. No production deployment,
credential issuance, access activation or pilot launch is authorised by this document.

## Agreed scope

Stephen's authenticated 17:28 UK reply in the existing agreement thread accepted
current valid bid observations, separate observation/source times, opaque run and
observation IDs, cancellation/relisting separation and supported explicit outcomes.
Bid count remains pending. Every-bid history, confirmed prices, fees and VAT remain
outside this implementation. See issue #564.

## Default-off runtime

The existing three access gates, key authentication, approved listing IDs and
optional UTC access window apply to every route. Phase One additionally requires
both `PARTNER_API_SIMPLEDMS_PHASE_ONE_ENABLED=true` and the existing
`PARTNER_API_SIMPLEDMS_SHARE_CURRENT_BID=true`. Neither setting is changed by
the code or migration. With Phase One off, the existing feed shape is unchanged.

An eligible live list/detail read adds:
- `auctionRunId`: opaque UUID for this run;
- `auction.currentBidGbp`: highest valid current-run bid or null;
- `bidObservation.observationId`: durable opaque ID for the current bid state;
- `bidObservation.observedAt`: UTC time this response observation was produced;
- `bidObservation.currentBidUpdatedAt`: UTC time a tracked source change
  established that state, otherwise null.

The first permitted read creates internal state only. It does not backfill
seller acceptance, listing disclosure or historical bids. Initial source time is
null rather than an invented historical timestamp. Unchanged reads retain the ID.
Source changes that alter the highest amount, including hard deletion/cancellation
and a later return to an earlier amount, get a new ID. Mutations of a lower bid
that leave the highest unchanged do not create bid observations. Relisting changes
the run ID; archived/out-of-run/future bids are excluded.

Database triggers update only already tracked auctions. Client roles cannot read
or mutate the state or directly execute the tracking functions. Repeatable-read
transactions keep feed selection, permission and state in one consistent snapshot.
Concurrent serialization failures fail the request, not return a mixed snapshot;
consumers must preserve the last valid complete snapshot and obey staleness.

## Explicit status route

`GET /partners/v1/simpledms/auctions/:id/runs/:runId/outcome`

The guarded, no-store route accepts a previously observed run only and rechecks
current listing permission and the operator allowlist. It does not create state
for an ended/unobserved auction. Deleted records, revoked permission, missing or
mismatched/relisted runs are unavailable. A 404 or absence is not a result.

Response fields are limited to `version`, `auctionRunId`, `observedAt` and:
```json
{
  "auctionOutcome": {
    "outcomeId": "fictional-outcome-id",
    "status": "AWARDED",
    "sourceUpdatedAt": "2026-12-04T14:59:00.000Z",
    "evidenceBasis": "SOURCE_AWARD"
  }
}
```

- AWARDED: explicit ended auction with a valid different winner and current-run
  award time, without refusal or pending/approved cancellation.
- SALE_CONFIRMED: additionally requires the seller's actual funds attestation,
  subsequently submitted private handover proof and later administrator approval,
  no proof rejection, and a matching completed buyer-fee/authorised-waiver record.
  Legacy proof without funds attestation is not sufficient. This reports
  source-attested completion; it is not independent bank verification and does not
  export a price, fee, payment identifier or private evidence.
- WITHDRAWN: explicit source CANCELLED status. Source time is null because the
  generic updatedAt does not reliably establish when withdrawal occurred.
- UNKNOWN: insufficient/conflicting evidence, including a pending cancellation.
- UNSOLD remains a reserved vocabulary value, not emitted: ENDED/no winner alone
  does not establish a settled no-sale result while offers or corrections may exist.

Outcome IDs remain stable for unchanged observed evidence and change on observed
correction/transition. They are not ordered sequence numbers. Consumers must reject
older observedAt responses from overwriting later state. Confirmed source times
must remain distinct from observation/receipt times.

This route is separate from live inventory: it never returns ended vehicle
photos, registration or specification. Historical photographs/URLs remain excluded.
A privacy suppression is handled as removal, not a retained cancellation price.
The table holds one current state per auction, not a bid ledger.

## Consumer rules

Reconcile complete live snapshots every 2–5 minutes; failed/partial reads must
not replace a valid snapshot or refresh its age. Hide stale live inventory after
15 minutes. Deduplicate bids by run and observation ID. Keep original first-seen
and source times; another read is not another bid. Record receiver receipt time
separately. Do not reconstruct missed bids or interpret null as zero.

Original historical event and issued-report clocks, protected matching, raw-VRM
deletion, correction/suppression and backup replay remain unchanged. No report
reopening resets its expiry. Do not infer a sale from disappearance or an award.

## Verification

Run from backend:
```sh
npm run typecheck
npm test -- --runInBand --testPathPatterns=partner-api
SIMPLEDMS_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55434/simpledms_phase_one_test node scripts/test-simpledms-phase-one-postgres.cjs
```

The PostgreSQL script refuses other hosts, ports or database names and requires
an empty disposable database. It uses fictional data, the actual migration and
actual service outcome SQL. The ORM permission filter is separately checked in
Jest. CI provides an isolated PostgreSQL 17 service with no production secrets.
Fixtures cover repeat reads, cancellation, lower-bid changes, hard deletion,
rollback, relisting, concurrent writes, client-role denial, award/completion,
pending cancellation and legacy incomplete evidence.

## Release boundary

Apply/review the additive migration and run normal CI before any deployment.
Production access remains disabled. A future live test requires separately
approved vehicle scope, fields, credentials and time window; launch requires
both companies' written approval and a Pilot Launch Date.

Disable Phase One first for rollback. Do not casually delete/recreate tracking
state: IDs would change and consumers would need explicit reconciliation. A
database restore must preserve the state and reapply source corrections/deletions
before access, under the existing recovery procedure.

Review basis correction: the previous field-review note named a stale local
origin/main ref. This implementation starts from freshly fetched main commit
760825a253e3e456a627e5bf36224d520dffca90, including the account-notice pathway and
controlled-test expiry guard. No older implementation was substituted.

## Local verification checkpoint

4 December: backend typecheck passed; 74 partner tests passed; 28 disposable PostgreSQL checks passed. A PostgreSQL stop/start also preserved the full observation-state rows unchanged. Production configuration and the withdrawn Railway fixture were not used.
