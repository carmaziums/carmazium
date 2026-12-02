# Independent CarMazium checks — 29 November 2026

This record supplements #564 and PR #993. It is not production activation, an attestation of image ownership, a customer acceptance, or a production disaster-recovery certificate.

## Reproducible checks added

- Eight rendered React Native component/routing tests exercise signed-out access, the unchecked box, exact document review, Android/iOS channel binding, failed-request retry, late status after an account switch, late acceptance after an account switch, and the delivered notification's Terms destination. Both the API and identity store are synthetic; no person's Terms are accepted by testing. These tests do not replace an installed-binary or store-release check.
- `scripts/verification/simpledms-local-recovery.cjs` starts isolated PostgreSQL 17, applies the real Prisma schema, and exercises the actual partner and Terms services. It copies a **stopped synthetic database** into an independent directory, restores it on another loopback port with the original database unavailable, then replays an external synthetic suppression/correction journal before checking eligibility. An old snapshot deliberately resurrects five eligible rows before replay; replay leaves only one current row with zero images. Opt-out, deletion, withdrawal and expiry stay excluded. Original expiry and Terms receipt timestamps survive. Corrupted backup content is detected before another restore is attempted.
- The replay journal in that rehearsal is **test scaffolding**, not a deployed production journal or a real customer backup. No partner HTTP listener, production credential or external provider request is created.
- Existing partner/Terms unit tests and 83-section document parity are included in the dedicated workflow.

## No-extra-cost execution

The dedicated workflow uses the existing public repository's standard `ubuntu-latest` runner. It uses no GitHub larger runner, EAS build, new server, paid storage, model evaluation or deployment. Dependency installations are ordinary open-source test dependencies. The workflow has read-only repository permission and no secrets.

Local reproduction after locked backend/native package installation:

```sh
npm install --prefix /tmp/simpledms-pg embedded-postgres@17.12.0-beta.19 --no-audit --no-fund
CARMAZIUM_TEST_PG_PACKAGE=/tmp/simpledms-pg/node_modules/embedded-postgres/dist/index.js node scripts/verification/simpledms-local-recovery.cjs
cd 'carmazium app/carmazium app'
node node_modules/jest/bin/jest.js --runInBand src/components/__tests__/TermsAccountAcceptance.test.tsx
```

The source and restore clusters, physical copies and synthetic journal are erased after the rehearsal. Nothing connects to the real Supabase project.

## Scope and remaining release evidence

The negotiated Revision 8 phase matrix separates the deferred platform-wide independent Storage/restore programme (#364/#356) from the initial pilot's mandatory integration safeguards. The no-extra-spending instruction does not transform synthetic recovery evidence into real production recovery. Completed managed database backups were separately inspected on 29 November; they exclude Storage object bytes and PITR is not enabled.

Before a full readiness declaration, record the exact installed/native build presentation, the chosen real sample's photo-authority evidence, and delivery of the relevant indirect owner/keeper privacy information. Provider-side safeguards, scoped key handover, joint live/historical acceptance and written production activation remain separate. Do not infer these from source tests, a successful signed build, or signatures on the agreement. Apple submission and all application/signing identities must remain unchanged unless their release is separately within the owner's instructions.


## Versioned listing disclosure follow-up

The disclosure manifest `2026-11-29.1` binds the exact visible acknowledgement, immutable Terms hash and the archived web/native privacy source hashes. The authenticated listing write records version/hash/channel only alongside the explicit checkbox and an exact current match. Old clients and old draft acknowledgements are never relabelled as current. The additive migration leaves every existing row NULL; the partner list/count/detail predicates exclude those rows. General Terms acceptance cannot fill these fields. Replacing photos without a fresh declaration clears distribution evidence.

Linked Terms and Privacy Policy are accessible beside the web/native declaration. The native source change is ready for a later Apple release; this work does not update the pending Apple submission. The new database columns remain under existing listing RLS, with anon/authenticated roles having SELECT only and no direct write grant.

The paid model evaluation is skipped only for the narrow, checked disclosure changes. Unrecognised backend, AI, dependency or shared-schema modifications retain the evaluation gate. Backend unit/type/build and PostgreSQL authorization checks remain mandatory. This avoids purchasing unnecessary model calls for a non-AI change.
