# Personal saved providers: backend verification

Verified 5 December 2026. This implements the saved-provider backend portion of #1054.

## Contract and authority

Bookmarks use the canonical `ProviderOffering.businessId` / `DealerProfile.id`. They belong to the authenticated person's account, including when that person is viewing an employer workspace. Employer ownership, staff roles and purchase permissions never substitute for the actor. The existing marketplace availability flag still applies.

All responses use the ordinary `StandardResponse.data` envelope and `Cache-Control: private, no-store`.

| Method and path under /services/marketplace | Request | Data |
| --- | --- | --- |
| GET /saved-providers | No query fields | `{businessIds: string[]}`, at most 500 canonical own IDs |
| PUT /saved-providers/:businessId | Exactly `{expectedActorId: UUID}` | `{businessId, saved: true}` |
| DELETE /saved-providers/:businessId | Exactly `{expectedActorId: UUID}` | `{businessId, saved: false}` |
| GET /saved-providers/providers | Existing public provider filters | Existing catalogue response |
| POST /saved-providers/comparison | Existing comparison body | Existing comparison response |

Every mutation checks a canonical lowercase UUID actor precondition against the authenticated actor before an idempotent result. Mismatch returns 409; malformed or injected fields return 400. New saves require a currently public, undeleted, published and eligible business; unavailable targets return 404. Existing saved membership remains idempotent after withdrawal, and removal does not require provider eligibility.

## Persistence and concurrency

Migration `20261205060000_saved_marketplace_providers` adds only `saved_marketplace_providers(userId,businessId,createdAt)`, with composite primary key, indexed business foreign key, cascading hard-delete references, enabled RLS, no policies, and revoked PUBLIC/anon/authenticated privileges. It stores no provider content or eligibility snapshots.

Mutations lock the actor row to serialize the 500-business limit and opposing add/remove operations. New-save admission reuses the catalogue's canonical KYC/capability/provider/user/business locks and fresh eligibility read. Those target locks use NOWAIT, returning a controlled 409 during conflicting edits or mutual-provider saves instead of waiting in a lock cycle.

Private saved catalogue queries apply a parameterized membership EXISTS predicate before the 501-candidate safety cap, geographical filtering and pagination. Comparison repeats that scope after routing, then orders all remaining prices globally. HTTP input never supplies the internal actor filter. Hidden, deleted, paused or ineligible businesses expose no provider content through saved catalogue results; only the person's private existing IDs remain retrievable for removal.

## Evidence

- 207 unit tests passed across saved providers, catalogue, comparison, profile visibility, base pricing and base radius suites.
- 17 actual PostgreSQL / guarded Nest HTTP cases passed on a freshly recreated exact disposable clone, including 499 + two competing saves, duplicate saves, ordered save/remove, mutual-provider conflicts, hidden/deleted/KYC/publication withdrawal, withdrawal before canonical admission locks, 501 unrelated candidates before saved pagination, global price ranking, removal during routing, FK cleanup and actor/employer isolation.
- Existing quotation/job records and idempotent booking recovery remain identical after bookmark add/remove; no payment is created.
- HTTP cases use the real SessionAuthGuard, controller, throttling and workspace middleware with a synthetic credential verifier and real isolated database.
- RLS verification checks enabled state, absence of policies, foreign keys/index and revoked client-role grants; it does not perform SET ROLE execution.
- Backend TypeScript and Prisma schema validation passed; no shared generated Prisma client or active compiled archive was changed.
- Independent read-only backend review found no blocker.
- Owned clone `carmazium_damage_qa_saved_providers_20261205` was dropped after verification, with no remaining sessions.

Apply the additive migration before deploying the new backend. No production database, runtime flags, app host, Google routing, Stripe or storage service was changed by this slice. Web/native interaction verification is documented separately; backend tests alone do not prove signed-device acceptance.
