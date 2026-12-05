# Website loading continuation — 5 December 2026

The exact committed frontend `4520d2ebb9964e754b3ea81eb514d2929a268d2f` was built and exercised with marketplace enabled in an isolated local production-build lab. This is supporting release evidence, not production speed, full accessibility or activation acceptance. Component completion stays 63.21%.

[Raw evidence](evidence/release-web-4520d2e-signed-continuation/release-web-lab.json) and [the exact executed runner](evidence/release-web-4520d2e-signed-continuation/executed-runner.cjs) retain source, archive, dependency and runner hashes. The run started 11:56:24 UTC and completed 12:01:02 UTC.

- 53/53 HTTP assertions passed over 16 route responses, including the configured canonical/indexing/legacy-route checks.
- 24/24 observations contained complete visible paint measurements. No sample recorded a runtime error or a layout-shift entry without recent input; the observed shift sum was zero.
- Routes were /auctions, /services/delivery and /services/inspection, at 390 and 1440 pixels, with cache disabled and enabled. Mobile used three observations per cache mode; desktop used one. Service pages rendered 20 synthetic provider cards.
- This confirms the previously recorded footer/sidebar loading reservations at this source under these lab conditions. Earlier nonzero and incomplete measurements remain historical evidence; do not overwrite them.
- Owned preview, synthetic adapter and browser context were closed, and the disposable source snapshot removed. Independent listener inspection found ports 8139/8141 free after completion. Existing normal-app API3110 and Metro8096 remained outside the runner.

The runner now records visibility transitions and refuses to classify missing/hidden paint observations as complete. Its five cleanup/measurement tests passed. An explicit bounded run label permits a separate retry folder while preserving existing evidence.

Limits: local unthrottled CPU/network, read-only synthetic inventory/API, external fonts/analytics/maps blocked, no authenticated/private journey, real provider images, field INP, Lighthouse score, production API or candidate deployment. Zero observed layout shift in these samples is not a universal zero-shift claim. Both-mode baseline evidence exists separately; this continuation ran marketplace-on only. No numerical performance budget was invented and no weighted acceptance gate was promoted.
