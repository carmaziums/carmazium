# Director routing review - 23 December 2026, 08:00 UK

Reviewed bounded delta from f32c73ac to specialist 5e2fe16c, including 9af942f3 geometry consistency. Three exact-path files only. Same verified place ID must retain identical postcode and coordinates. Identical directed routes share one request-local promise, including failures; different request scopes do not share data. 32-route cap and disposal remain enforced.

Independent review-branch Jest run: 110/110 passed across marketplace-road-routing and marketplace-current-routes, no skips. Existing dependencies read-only; no network, no database, no real Google bill, no live payment. ts-jest isolatedModules deprecation warning. Diff check passed. This is not a contract-specific routing rights decision or full comparison/booking acceptance.

Original issue weights recomputed: 34/48, 64.88095238%, 35.11904762 points remaining. No new complete criterion. PR remains draft. Next: dedicated PostgreSQL comparison-to-booking exercise, routing retention rights and complete pending knowledge-source semantic review.
