# Dashboard colours and completion UI verification — 3 December 2026

Continues existing draft PR #1061 from clean head `d72691d5409b30693c2f843f4f8e212d916752d1`. At resume, all ten workflows passed and the PR was mergeable against main `4e36256b09671dac7a89d13989d3d8b1b23f588f`. No new tracker or replacement implementation was created.

## Approved dashboard defaults

The director supplied a screenshot and requested the same solid category colours, preserving customer customisation and readability in light and dark modes. Existing native category tokens supply the exact palette; web and unified native cards now share those tokens instead of pale gradients.

| Category | Default | Hex |
| --- | --- | --- |
| Sell | Burgundy | `#9d174d` |
| Buy | Blue | `#1e40af` |
| Business / Account | Purple | `#6b21a8` |
| Services | Teal | `#0f766e` |

White card text and icons remain consistent in both modes. Existing emerald and amber custom choices also remain available. Saved per-card choices override defaults; no stored preference migration or reset was performed. Personal native cards now honour saved colour choices and expose the same six colour choices through accessible 48 dp controls. Existing account scoping, queued saves, permission filtering, compact layout, mandatory alerts and navigation remain.

Native unified dashboard editor text and surfaces now follow the active theme. Hidden-card previews retain readable labels rather than fading the entire card. Disabled native editor controls retain readable text, including selected options. Personal native editor text uses the solid card surface without a contrast-reducing translucent button fill.

## Completion request lifecycle corrections

Rendered acceptance checks exposed pending-request races in the existing web/native completion panels. Repeated taps could send duplicate code requests before React rendered the busy state; an older evidence load could overwrite a newer refresh; a late code response could reappear after a status change; a native file picker could upload after leaving the booking. Private input state also needed clearing when the booking changed.

Each mounted job/role/status now owns its request lifetime. A synchronous busy latch prevents duplicate actions, response sequence checks preserve the latest evidence, and inactive work cannot update the panel or start a native upload. Provider detail pages remount for account/job changes and clear on sign-out, including the parent completion payload. Existing customer detail identity boundaries remain. These client protections supplement the existing server authentication, permissions, code consumption and immutable-proof checks.

## Verification performed

- Final local dashboard/native-service/completion/navigation regression command: **84 passed, 0 failed, 0 skipped**. This includes 16 completion request-lifecycle tests, nine solid-colour checks, and native/web per-account colour persistence/reset tests. Do not add these subset totals to 84.
- The first 14 lifecycle regressions were run against the original HEAD components: all 14 failed, then all passed with the correction. Two additional provider account-switch/sign-out cases passed with the final implementation.
- Eight native rendered-component combinations cover light/dark, editor open/closed and busy/idle. Every rendered text label is checked at 4.5:1 or better against its surface. Editing cases include a hidden card; saved colour overrides and selected/disabled controls are exercised.
- Actual local Chrome rendering of the existing web card component: light/dark at 320, 390, 768 and 1440 CSS pixels, 48 card checks, no horizontal overflow. Minimum text contrast **5.47:1** and icon contrast **4.11:1**. The translucent icon-chip colour is composited with the actual browser canvas before contrast calculation, including modern CSS `oklab()` output. A local customer colour selection overrides the default.
- Light/dark mobile-width browser screenshots were visually inspected. These are isolated component fixtures with external requests blocked, not authenticated dashboard journeys. The Next development overlay and missing unused Supabase configuration belong to the local fixture; no upload or account request was attempted there.
- Current native completion component was displayed on the actual BlueStacks emulator and its provider screenshot visually checked. This was an isolated in-memory fixture at the original 1.0 font scale, not a signed-in storage journey. Additional attempted UI interactions were not credited because the foreground changed to Chrome.
- Web and native TypeScript passed; generated web/native/backend dashboard catalogues match. Dashboard/completion knowledge facts were reviewed and source fingerprints refreshed. Relevant regression tests run in the existing Mobile Listing CI workflow.

## Evidence

- [Browser measurements](evidence/dashboard-solid-browser.json)
- [Light, 390 px](evidence/dashboard-solid-light-390.png)
- [Dark, 390 px](evidence/dashboard-solid-dark-390.png)
- [Light, 1440 px](evidence/dashboard-solid-light-1440.png)
- [Dark, 1440 px](evidence/dashboard-solid-dark-1440.png)
- [Native completion provider](evidence/completion-request-safety-android-provider.png)

## Acceptance and release boundary

This continuation does not claim full authenticated browser/native upload-to-completion acceptance, actual staff-account sign-in, physical-device verification or a combined policy-1 Checkout/webhook/evidence/code/customer-confirmation/settlement journey. Prior private-storage HTTP evidence remains valid within its recorded limits and was not rerun here. No new Stripe traffic, production database/account/configuration mutations, marketplace activation, deployment or store release was performed.

Weighted acceptance remains **47.95% credited / 52.05% remaining**. #1052 remains 4/7, and #1053 remains open and uncredited. Actual road/address journeys, remaining financial/commercial gates, capability/comparison and migration/release gates remain outstanding.
