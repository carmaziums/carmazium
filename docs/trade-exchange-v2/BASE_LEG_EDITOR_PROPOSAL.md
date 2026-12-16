# Provider base-leg editor proposal

Status: implemented after checkpoint 005cddc; see [verification and limits](BASE_LEG_EDITOR_VERIFICATION.md).
Date: 5 December 2026.

## Existing contract and gap

The backend accepts any nonempty, unique subset of `BASE_TO_COLLECTION`, `COLLECTION_TO_DESTINATION` and `DESTINATION_TO_BASE` for MILEAGE, TIERED_MILEAGE and BANDED_MILEAGE. The customer leg is not compulsory. FIXED requires an empty leg list. See [marketplace-pricing.ts](../../backend/src/services/marketplace-pricing.ts).

The pricing engine sums the selected verified distances once, then applies the configured mileage model to that total. It adds `basePence` before the existing minimum/adjustment calculation. There is no separate `mileageBasis` or `minimumIncludesBase` option in this schema. The editor must explain and preserve this contract, not invent either option.

Current UI gaps:

- [tradeMarketplaceApplicability.ts](../../src/lib/tradeMarketplaceApplicability.ts) marks every provider-leg rule read-only.
- Web and native model replacement overwrite every mileage leg set with customer-only mileage.
- New mileage creation inserts the customer leg without offering the owner a choice.
- Two web explanations state that all mileage is collection to destination only.
- Existing single-rate amount edits already preserve the rest of the rule through object spread.

The backend's base-leg feature flag, approved current operating base, supported transport categories, routing readiness and quotation checks remain authoritative. This slice neither enables them nor calls routing.

## Proposed shared API

Extend the existing shared `tradeMarketplaceMileageEditing.ts` and its generated native mirror, avoiding a new dependency cycle:

- `BillableLeg = PriceRule['billableLegs'][number]`.
- A fixed ordered list of the three leg values with the labels below.
- `supportsEditableBillableLegs(rule): boolean`: strict array, known values, uniqueness and model/empty-list relationship. Malformed and future shapes remain read-only.
- `parseBillableLegs(legs): BillableLeg[]`: require one to three known unique values; return an independent copy without silently removing duplicates or adding the customer leg.
- `setBillableLegs(rule, legs): PriceRule`: only supported mileage rules; clone and change the leg list, retaining every unrelated field.
- `replacePricingModel(rule, model, mileageLegs?): PriceRule`: validate the new supported model; preserve existing mileage legs when no explicit replacement list is supplied; require an explicit nonempty list for FIXED-to-mileage; clear the list only when FIXED is explicitly applied.

Keep unsupported model fields and future applicability predicates read-only. Replace the current customer-only check in `supportsAdjustmentEditing` with the shared strict leg validation, so the existing amount/condition controls become available for valid provider-leg rules.

## Controls and draft behavior

Use three independently labelled checkboxes, each with a minimum 44px row:

| Stored leg | Owner label |
| --- | --- |
| BASE_TO_COLLECTION | Operating base to collection |
| COLLECTION_TO_DESTINATION | Collection to destination |
| DESTINATION_TO_BASE | Destination to operating base |

At least one is required for mileage. Provider-only combinations are valid. Explain that the selected road distances are counted once and added together for the mileage rate or tiers/bands. Do not calculate provider routes in the editor. Where provider legs are selected, explain that quotations require an approved operating base and available route pricing; saving choices does not activate service publication.

Use the same choice component in three places:

1. **New mileage rule:** initially no selected leg; the owner explicitly chooses at least one before Set price. Switching through FIXED retains the local mileage selection but FIXED emits `[]`.
2. **Existing mileage leg edit:** use an isolated edit/apply/cancel draft, matching the adjustment editor pattern. Empty selections show a useful error and cannot apply. Pending edits block service save and competing pricing replacements. Cancel keeps the full original rule; Apply uses the latest parent rule so unrelated valid edits are retained.
3. **Model/rate replacement:** initialize from the current leg list and retain it when changing among mileage models. FIXED-to-mileage starts with no selection. Switching to FIXED and back before Apply retains the draft selection. Applying FIXED visibly states that distance legs will be removed.

Keep minimum, additional base charge, tax, charges, discounts, discount timing, IDs and existing applicability unchanged. Inspection stays fixed-only and has no leg controls. Unknown routes, duplicate legs, missing arrays and invalid model/leg combinations stay read-only rather than being normalized.

## Verification plan

- All seven nonempty leg combinations across the three supported mileage models; provider-only is included.
- Reject empty/duplicate/unknown/malformed leg input and unsupported model fields.
- Immutability and exact preservation of non-model/non-leg fields, including unmigrated applicability.
- Existing provider-leg rules open without an implicit write; rate and mileage-model edits preserve their exact leg set.
- New rules and FIXED-to-mileage cannot Apply/Set without an explicit choice.
- Empty draft, Apply/Cancel, method-switch draft retention, focus return and blocked service saves on both platforms.
- FIXED and inspection never retain billable legs.
- Existing applicability tests must replace their now-supported provider-leg rejection cases with genuinely unsupported/invalid leg cases.
- Authoritative backend calculation: sum selected legs once; progressive tier thresholds and whole-journey bands use the combined distance, not a separate schedule per leg.
- Shared mirror parity, web/native TypeScript, affected rendered editor suites, then actual isolated Chrome interactions at narrow/light/dark/enlarged-text widths.
- No live Google calls, quota changes, publication, booking or production activation.

## Ownership after checkpoint

Web/shared implementation belongs to matrix_budget. Native editor integration was assigned to radius_coverage after the checkpoint; acceptance_audit provided independent review. Root owns checkpointing and CI registration. The native mirror is generated by the shared helper owner, never edited independently.

This proposal supplies no acceptance percentage and does not close authenticated owner persistence, physical-device verification or activation gates.
