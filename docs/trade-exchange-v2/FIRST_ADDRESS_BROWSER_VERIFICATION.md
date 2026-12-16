# First-address browser verification

Verified on 5 December 2026 using an offline synthetic component fixture in laptop Chrome. The fixture renders the actual `QuotationCalculator`, `AddressQuotationForm`, `QuotationAvailability`, price breakdown and shared helpers with the project's compiled `globals.css`. Auth, navigation and the API boundary are synthetic; no account, provider, Google, hold, booking or payment service is contacted.

The companion [first-address quotation verification](FIRST_ADDRESS_QUOTATION_VERIFICATION.md) records the web/native unit and lifecycle scope. This followup adds actual Chrome component/layout evidence and the narrow date-field correction.

## Behavior verified

- Required radius addresses appear before any request. Chrome blocks a partial-address submission.
- The first valid transport request sends both full addresses only in its POST body. The synthetic `ADDRESS_ESTIMATE` displays the quotation and availability without a second address form.
- Addresses are absent from the URL and browser storage. Editing an address removes availability.
- Ordinary services still provide the postcode estimate followed by full-address repricing.
- Nationwide transport with provider base legs can submit full addresses in its first request.
- All 40 quotation lifecycle regressions passed after the layout correction.

## Layout correction and evidence

The availability date label now uses `flex: 1 1 12rem` with `min-width: 0`. This lets the button wrap instead of squeezing the browser's date field. At 390px, the date input grew from 115.82px (clipped year) to 286.67px. At 320px with 130% text it remains 195.08px and fits the available column.

Actual Chrome captures cover 390px light, 320px dark with 130% text, and 1440px light, before the first quotation and after it. Additional narrow-screen capacity captures verify the full date field. The runner asserts no horizontal overflow, controls at least 44px high, readable control font size and a date width of at least 12rem or its available parent width. Screenshots were inspected after the project's theme transition completed.

- [Machine-readable results](evidence/first-address-browser.json)
- [390px first-address form](evidence/first-address-390-light.png)
- [320px dark, 130% first-address form](evidence/first-address-320-dark-130.png)
- [1440px first-address form](evidence/first-address-1440-light.png)
- [390px quotation](evidence/first-address-result-390-light.png)
- [320px dark, 130% quotation](evidence/first-address-result-320-dark-130.png)
- [1440px quotation](evidence/first-address-result-1440-light.png)
- [390px capacity/date field](evidence/first-address-capacity-390-light.png)
- [320px dark, 130% capacity/date field](evidence/first-address-capacity-320-dark-130.png)

## Reproduction and limits

From the repository root, with dependencies installed and a local Chrome CDP endpoint available:

```sh
node scripts/verify-first-address-browser.cjs
```

The runner defaults to a separate loopback fixture on port8140 and Chrome CDP9223. Optional `QUOTATION_FIXTURE_PORT` and `QUOTATION_FIXTURE_CDP_PORT` configure these. It creates and closes only its own browser tab, server and temporary bundle directory; other Chrome tabs and application hosts are preserved. Non-fixture browser traffic is blocked. The final run recorded zero browser errors or non-fixture request attempts, and cleanup completed.

This is rendered-component and browser-layout evidence with synthetic quotations. It does not establish live provider eligibility, routing results, production activation, commercial readiness or full application acceptance. No production flag, deployment or acceptance percentage changed.
