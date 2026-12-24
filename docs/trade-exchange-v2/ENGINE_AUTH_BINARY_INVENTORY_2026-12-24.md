# Exact replacement Auth binary inventory - 24 December 2026, 21:30 UK

Director candidate cff7fb294885273f56314e631f561e8c443b3a06; assignment PR #1061 comment 8046255082. Specialist parent d4b6956a2d0386a6d83814060ed99a413d4c7122. 0.5 planned-point security checkpoint, no formal credit. Original issues #1047-1056, Library master/19 Dec brief/22 Dec checkpoint and exact dashboard reviewed. Clean specialist branch; active sessions/processes checked. No service startup, credentials, live data, image execution, Docker installation or shared resources.

## Actual immutable image inventory
Downloaded all six public registry compressed layers of supabase/gotrue v2.200.0 linux/amd64 child sha256:b782026e322b3a6926c36cf2037b3d68e2a821f76e0c3fc5548d9cef47f395dd into an owned private scratch directory. Each matched descriptor length and SHA256 (6/6, exit 0). Read tar member usr/local/bin/auth from layer 4 (sha256:0a0d730ca4149c1b2f4a45722a8f188f1eb498b6ee785aa6f61ce2c557aa021d) as bytes only; later layers contained migrations and gotrue alias, not replacement auth. No extraction of executable to PATH or execution. ELF binary 55,486,661 bytes; SHA256 6f4e67d594bc8a6530b64b10a1131715a8afac0daca5e6b43cae79073cf42b8e. Parsed embedded Go build info (inline varint encoding), Go 1.27.5, 155 module version records; no embedded VCS build settings found by parser. Alpine installed DB from layer 3 lists 17 packages, alpine-release 3.25.1-r0; libssl3/libcrypto3 3.5.10-r0, musl 1.2.6-r7, busybox 1.38.0-r9. This inventory is not a full SBOM or OS vulnerability scan.

Public OSV batch of 155 compiled module versions returned 155 results. All four previously identified source modules occur in compiled metadata; same five Go advisories, GHSA aliases not extra unique Go advisories. Retrieved five official OSV detail records and searched raw binary for their fully qualified affected function names (not a call graph or proof of exploitability):

| Advisory | Exact compiled module | Raw qualified-name matches |
| --- | --- | --- |
| GO-2026-4518 | pgproto3/v2 v2.3.3 | 2/2 (DataRow.Decode, Frontend.Receive) |
| GO-2026-5004 | pgx/v4 v4.18.2 | 2/2 (Query.Sanitize, SanitizeSQL) |
| GO-2026-6909 | crewjam/saml v0.4.14 | 4/4 (ParseResponse, ParseXMLArtifactResponse, ParseXMLResponse, validateAssertion) |
| GO-2026-6823 | chi/v5 v5.3.2 | 0/3 |
| GO-2026-6824 | chi/v5 v5.3.2 | 0/1 |

The first three matches are materially stronger evidence than source declarations, but raw names do not establish entry-point reachability; absence is not clearance (inlining/encoding etc). Inventory JSON SHA256 3164f06fe72b65e12fa8311ef31d9de89bc5a404af818e74653502c98e1d3fe7; OSV batch report SHA256 5a2cded639c5eef081a262836f9b73f507e0d7853bab640fb674a745ad73eedf. Scratch artifacts retained outside tracked tree under C:/Users/Dell/CarMazium-Engine-Auth-Inventory-20261224 (owned; no user data).

Official advisories https://pkg.go.dev/vuln/GO-2026-4518 https://pkg.go.dev/vuln/GO-2026-5004 https://pkg.go.dev/vuln/GO-2026-6909 https://pkg.go.dev/vuln/GO-2026-6823 https://pkg.go.dev/vuln/GO-2026-6824; current vendor release https://github.com/supabase/auth/releases still v2.200.0. Do not start candidate, infer production exposure, or use RC without approval. Next: Director review upstream supported fixes for compiled DB/SAML dependencies (v4/v2 no fixed release in returned range; SAML 0.5.2), review possible verified no-SAML/no-remote-DB containment only with explicit security acceptance, OS package and Envoy/Postgres inventory/init compatibility. No bypass, live payments, paid services, release or deployment. No full criterion newly accepted; #1049 4/6, #1050 4/5, #1052 4/7; 34/48, 64.88% last Director baseline.
