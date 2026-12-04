# SimpleDMS controlled-test access deadline

The read-only feed guard supports a separately authorised test window. This change
does not activate a feed, configure a credential or approve a pilot launch.

Set both server-side variables together using canonical UTC timestamps:
- `PARTNER_API_SIMPLEDMS_ACCESS_NOT_BEFORE`
- `PARTNER_API_SIMPLEDMS_ACCESS_EXPIRES_AT`

The start is inclusive and expiry is exclusive. For example, an authorised
14:00–15:30 UK test in December uses `2026-12-04T14:00:00.000Z` and
`2026-12-04T15:30:00.000Z`. This is an example, not an activation instruction.

A missing bound, empty, malformed, non-UTC, non-canonical or reversed bound
denies access with 404. Both variables absent preserve the existing guard
behavior. All three activation flags, the key digest, exact listing whitelist,
seller eligibility and permitted-field configuration remain independently required.
Time is checked on every feed list/detail request; a laptop or timer is unnecessary.
Already completed requests or partner-cached data cannot be recalled by this guard.

Before issuance: obtain the specific director authorisation, provider slot
confirmation and successful recipient-restricted dummy handover; recheck the
single approved vehicle, photos, scope and auction lifetime. Deploy and verify
this guard with all feed flags OFF before configuring the authorised test.

At the deadline, also disable the flags, remove the key digest and listing
whitelist, revoke the vault share, verify denied access and obtain partner
test-data cleanup confirmation. Automatic request denial does not delete a
credential or remote copies. Referrals remain OFF for the controlled test;
this guard does not change the separately gated referral service.

No expansion to other vehicles, optional fields or pilot operation is implied.
