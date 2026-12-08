# First-address quotation and native routing deadline verification

Verified 5 December 2026. These are local rendered/API regression checks with synthetic responses; they do not claim normal-app, actual road, payment or release acceptance.

Providers whose radius or configured provider legs require full addresses can now receive them in the first saved quotation request. Web adds mandatory collection/destination address fields for these transport offers and one vehicle-location address for inspection; ordinary services retain postcode preview followed by address repricing. Native exposes address entry before the first calculation, using full addresses when required or entered and preserving supported postcode-only estimates otherwise.

Addresses are submitted only in the authenticated POST body, never navigation URLs or storage. Partial required addresses do not dispatch. Required-address responses must have ADDRESS_ESTIMATE precision before capacity is exposed. Account/context changes, edits and obsolete responses invalidate previous quotations and capacity controls. Inspection sends no destination or vehicle-condition field. Web avoids a second empty address form after a valid first address quotation.

Native comparison and quotation creation opt into 30 seconds, allowing the backend's bounded 25-second routing context to finish or fail clearly. The shared client remains at its existing 10-second default for other operations, with authentication/workspace and cancellation behavior unchanged. The generated native contract adaptation is explicit and verified by the sync checker.

Validation:

- Native routing deadline, first-address, journey and comparison suites: 55 passed, including nine focused new cases; native TypeScript and generated contract checks passed.
- Web quotation lifecycle suite: 40 passed, including eleven new first-address/precision/privacy/context cases and 29 existing lifecycle regressions. A reproduced retained-handler bug was fixed: callbacks retained before account/provider changes, unmount or input edits cannot send previous private addresses through a newer session. The valid-price fixture now includes its complete display breakdown.
- The earlier missing route-attribution test dependency was corrected by loading the actual component. No lifecycle assertion was removed.

Production radius/base-leg and marketplace payment flags remain off. Current normal-app work uses its separately recorded frozen bundle and QA host; it must reload and identify the new code before runtime evidence applies to this change.
