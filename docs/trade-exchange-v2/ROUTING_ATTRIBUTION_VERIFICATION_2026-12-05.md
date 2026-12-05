# Routing and address-verification attribution

Verified on 5 December 2026 in the existing laptop checkout.

The web and native quotation and comparison views now use paired attribution components. Attribution is displayed when supplied even when road mileage is null, fixing the missing inspection address-verification credit. Road distance keeps its one-decimal-mile display. Unknown attribution is preserved as plain text, with no HTML injection or automatic links.

The compact quotation/comparison layout uses the Google Maps text attribution permitted for limited space. The exact name is kept together; the web token uses `translate="no"`, normal 400 weight, 16px sans-serif text and light/dark contrast. Native uses a nonshrinking token at 16sp base with normal font scaling, black/white theme contrast and one complete accessibility label; visual children do not duplicate that label.

Verification: 15 new rendered checks and the related comparison, native journey, web vehicle, radius disclosure and native operating-base suites passed 107/107. Tests render the actual web and native inspection/transport quotation paths, verify attribution once, preserve the distance, retain markup-like input as inert text, and check text/accessibility properties. Full web and native TypeScript checks passed. Existing comparison and radius test harnesses load or stub the new component without changing their assertions. The offline marketplace fixture includes the new native component. Mobile CI runs the new attribution tests and the native operating-base suite.

This is a display correction. It does not establish an agreement permitting route-data retention, authorize feature activation, or satisfy the separate commercial and release gates. These checks are component renders, not fresh physical-device evidence.

Official requirements consulted on 5 December 2026:

- https://developers.google.com/maps/documentation/routes/policies
- https://developers.google.com/maps/documentation/geocoding/policies
