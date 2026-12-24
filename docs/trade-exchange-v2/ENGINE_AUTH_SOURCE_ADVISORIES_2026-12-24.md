# Replacement Auth source dependency security checkpoint - 24 December 2026

Director candidate 05277f0affbe46b4e2edbeb69a859603e014ef57; Director assignment 8044869156; specialist parent 03725b5810864e6dd84e17f3bbc0d3e2fd7cfc36. Scope: public-source read-only verification, no containers or service credentials.

## Actual advisory query

Retrieved https://raw.githubusercontent.com/supabase/auth/v2.200.0/go.mod (SHA256 9c114e38d0d954ce0e4f4f132ff4d70313aa5d9461054b5ee126d2e78f87eb26), extracted 183 versioned Go module declarations and sent only these public module names and versions to https://api.osv.dev/v1/querybatch. Response count matched 183/183; four affected declared modules, five distinct Go advisories (GHSA aliases not additional vulnerabilities). Go directive 1.27.5; one local godotenv replacement means this is not a fully resolved build dependency scan.

| Module | Declared version | Advisory | Resolution indicated by OSV |
| --- | --- | --- | --- |
| github.com/jackc/pgproto3/v2 | v2.3.3 | [GO-2026-4518](https://pkg.go.dev/vuln/GO-2026-4518) | no fixed v2 release in returned range |
| github.com/jackc/pgx/v4 | v4.18.2 | [GO-2026-5004](https://pkg.go.dev/vuln/GO-2026-5004) | no fixed v4 release in returned range |
| github.com/crewjam/saml | v0.4.14 | [GO-2026-6909](https://pkg.go.dev/vuln/GO-2026-6909) | 0.5.2 |
| github.com/go-chi/chi/v5 | v5.3.2 | [GO-2026-6823](https://pkg.go.dev/vuln/GO-2026-6823) | 5.4.0 |
| github.com/go-chi/chi/v5 | v5.3.2 | [GO-2026-6824](https://pkg.go.dev/vuln/GO-2026-6824) | 5.5.0 |

The OSV detail lookups returned all five identifiers. These are source-version matches only: no proof of affected symbols reachable in compiled binary, no image SBOM, no OS package inventory, no signature validation or production exposure claim. The two direct vendor Auth advisories remain addressed by the candidate version per earlier evidence; that is not blanket dependency clearance.

Official release page https://github.com/supabase/auth/releases still marks v2.200.0 stable/latest and 2.200.1-rc.1 pre-release. An initial RC raw lookup by display title returned 404; corrected to official tag rc2.200.1-rc.1. Its go.mod no longer lists the two v4-era dependencies above, but still declares crewjam/saml v0.4.14 and chi/v5 v5.3.2. Do not switch to an RC or infer a fix from disappearance in manifest.

## Initialization review

Fresh exact vendor Compose https://raw.githubusercontent.com/supabase/supabase/self-hosted/v0.8.7/docker/docker-compose.yml confirms Auth v2.200.0, Envoy v1.39.6, DB 17.6.1.136 (not proposed 17.12.0.013), Auth connects as supabase_auth_admin, explicit issuer configuration, eight vendor SQL bind mounts (including role/password, JWT database settings, privileges) and unqualified gateway port publishing by default. Do not run unmodified vendor stack or silently replace DB tag; fresh isolated role/schema/password initialization and loopback-only gateway route configuration must be verified. No initialization executed.

## Decision / handover

Maintain quarantine and do not start replacement image on the laptop or dispatch existing shared workflow. Exact Auth image digest previously verified: sha256:b782026e322b3a6926c36cf2037b3d68e2a821f76e0c3fc5548d9cef47f395dd. Need exact-image inventory plus verified affected-symbol/reachability assessment, official fixes or explicit reviewed non-exploitability evidence for each match, and separate Postgres/Envoy image scan/init compatibility. No installed Docker or scanner found; use a Director-approved exclusive no-cost runner only, no paid service or release workflow. Consider stable supported upstream replacement, not an unreviewed pre-release. No runtime authentication, real routing or eligibility proof; no proposed full criterion acceptance. #1049 4/6, #1050 4/5, #1052 4/7; 34/48, 64.88% unchanged. No production or payments changes, no push or expenditure.
