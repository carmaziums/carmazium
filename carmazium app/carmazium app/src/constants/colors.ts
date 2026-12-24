// Carmazium – Brand Color System
// Visual source of truth: the active website's tokens in src/app/globals.css —
// `.dark` for darkPalette, `:root` for lightPalette (bottom of this file).
// Light is the default, as on the website; see lib/themePreference.ts.
// Native screens can retain platform-specific controls,
// but should share the site's navy surfaces, legible type contrast and red.
//
// -----------------------------------------------------------------------------
// READ THIS BEFORE ADDING A COLOR
// -----------------------------------------------------------------------------
// This file used to hold ~150 tokens because a 2026-07-11 codemod lifted every
// raw hex literal in the codebase into a named token WITHOUT collapsing them —
// sixteen near-identical dark blues (`deepBlue_1c1c22`, `deepBlue_1c1c24`,
// `deepBlue_1c1d26`, …), each used two or three times. That is a hex dump with
// names, not a palette, and it is the mechanical reason the app read as
// "generic slop": every surface was a slightly different shade of nearly the
// same colour.
//
// The canonical palette below is small on purpose. The legacy names are still
// exported at the bottom, but they are DEPRECATED ALIASES that now resolve to
// canonical values — that is what collapses the palette without touching 60
// screens in one commit. Do not add a new one-off hex. If you genuinely need a
// shade that isn't here, add it to the canonical block with a semantic name.
// -----------------------------------------------------------------------------

// ── Ground ────────────────────────────────────────────────────────────────────
// These surface tiers follow the live site's .dark palette (2026-10-09).
const bgBody = '#1B2538';
const bgElevated = '#1E293B';
const bgCardSolid = '#334155';
const bgSurface = '#334155';
const bgSurfaceHi = '#3E5066';

// ── Brand ─────────────────────────────────────────────────────────────────────
// Match the website's active primary red rather than the former mobile-only pink.
const accent = '#ED1C24';
const accentDeep = '#CC1820';
const accentHot = '#F0525A';
const accentDark = '#9A161D';

// ── Support ───────────────────────────────────────────────────────────────────
const brandSlate = '#2D3C63'; // the "Dark Blue" of the 5-stop brand palette
const brandSilver = '#C0C0C0';

// ── Semantic ──────────────────────────────────────────────────────────────────
const success = '#10B981';
const successLight = '#34D399';
const warning = '#F59E0B';
const warningLight = '#FBBF24';
const info = '#3B82F6';
const infoLight = '#60A5FA';
const error = '#EF4444';
const errorLight = '#F87171';

const darkPalette = {
  // ═══ Ground ════════════════════════════════════════════════════════════════
  bgBody,
  bgElevated,
  bgCardSolid,
  bgSurface,
  bgSurfaceHi,

  /** Translucent card surface — pair with a blur for the glass treatment. */
  // Solid, not translucent: Android draws no elevation shadow under a
  // translucent background, which left every card flat ("paper") on Android.
  bgCard: '#243047',
  bgCardHi: '#2B3A55',

  // Legacy ground names, kept because they're used everywhere. Same three tiers.
  bgPrimary: bgBody,
  bgSecondary: bgElevated,
  bgTertiary: bgSurface,

  // ═══ Brand ═════════════════════════════════════════════════════════════════
  accent,
  // Foreground links on the page and solid fills beneath white text need different reds.
  accentText: '#FFA3AA',
  actionFill: accentDeep,
  actionDisabled: '#475569',
  accentDeep,
  accentGlow: accentHot,
  accentDark,
  accentSubtle: 'rgba(237, 28, 36, 0.15)',
  brandSlate,
  brandSilver,

  // ═══ Text ══════════════════════════════════════════════════════════════════
  textPrimary: '#FFFFFF',
  /** Body copy on dark. */
  textSecondary: '#E2E8F0',
  /** Meta, captions, inactive. Clears WCAG AA on every ground tier above. */
  textMuted: '#A3B1C4',
  /**
   * Deprecated alias of `textMuted`, NOT the design system's `fg4`.
   *
   * The palette rebuild first pointed this at fg4 (#4B556B), which was a
   * mistake: `textFaint` was #8A8A93 before and all 33 of its call sites use it
   * for real readable content — spec-table labels on VehicleDetail, the
   * monthly-payment figure, listing locations. Repointing it at fg4 quietly
   * darkened every one of them below the AA floor, undoing the contrast fix
   * that mobile-ui-ux-audit.md had specifically called for on textMuted.
   *
   * It now resolves to textMuted, which is where #8A8A93 actually belonged.
   * Use `textDisabled` if you want genuinely de-emphasised, non-content text.
   */
  textFaint: '#A3B1C4',
  /** Non-content only — placeholders, disabled controls, decorative rules. */
  // Was #4B556B (1.8:1 on the dark grounds): disabled labels vanished.
  textDisabled: '#6E7A8F',

  // ═══ Borders ═══════════════════════════════════════════════════════════════
  border: 'rgba(255, 255, 255, 0.14)',
  borderHi: 'rgba(255, 255, 255, 0.24)',
  borderStrong: 'rgba(255, 255, 255, 0.30)',
  borderAccent: 'rgba(237, 28, 36, 0.30)',
  // Legacy names for the same two steps.
  borderSubtle: 'rgba(255, 255, 255, 0.14)',
  borderMuted: 'rgba(255, 255, 255, 0.24)',
  glassBg: 'rgba(255, 255, 255, 0.06)',
  glassBorder: 'rgba(255, 255, 255, 0.14)',
  glassBorderStrong: 'rgba(255, 255, 255, 0.24)',

  // ═══ Semantic ══════════════════════════════════════════════════════════════
  success,
  successLight,
  warning,
  warningLight,
  info,
  infoLight,
  error,
  errorLight,
  // Legacy semantic aliases.
  accentGreen: success,
  infoBlue: info,
  infoBlueLight: infoLight,

  // ═══ Utility ═══════════════════════════════════════════════════════════════
  /**
   * THEME-FOLLOWING. Historically "white" meant "text on the dark ground", and
   * ~900 of its call sites still mean exactly that, so in the light palette it
   * resolves to text-primary navy. For a label/icon/dot sitting on a red,
   * semantic, scrim or photo fill — anywhere it must stay white in both themes
   * — use `onAccent`.
   */
  white: '#FFFFFF',
  /** Fixed white: text/icons on accent, semantic, scrim or photo fills. */
  onAccent: '#FFFFFF',
  /** Fixed: secondary text/meta on accent, scrim or photo fills. */
  onAccentMuted: 'rgba(255, 255, 255, 0.72)',
  /** Top-edge highlight on raised red buttons; white in both themes. */
  onAccentHighlight: 'rgba(255, 255, 255, 0.35)',
  /** Fixed black: text on yellow/amber fills, and shadow colour. */
  black: '#000000',
  iconMuted: '#A3B1C4',
  /** Website --bg-dropdown: menus, the drawer and the bottom tab bar. */
  bgDropdown: '#243047',
  /** Website --color-secondary navy. Fixed in both themes (avatar gradients). */
  brandNavy: '#1E293B',
  // Exact fixed colours used by the website's dashboardCards.json sections.
  // Keep these identical in both native themes for website/app tile parity.
  dashboardSell: '#9d174d',
  dashboardBuy: '#1e40af',
  dashboardBusiness: '#6b21a8',
  dashboardServices: '#0f766e',
  dashboardAccount: '#6b21a8',
  dashboardShadowBorder: '#00000030',
  dashboardWhite15: '#ffffff26',
  dashboardWhite25: '#ffffff40',
  /** UK number-plate / featured-badge yellow. Fixed in both themes. */
  plateYellow: '#FBBF24',
  vehicleImportYellow: '#FACC15',
  vehicleImportBorder: '#FDE68A',
  vehicleImportInk: '#111827',
  vehicleElectricalBg: 'rgba(59, 130, 246, 0.07)',
  /** bgBody at alpha 0 — gradient stop that fades into the page ground. */
  groundClear: 'rgba(27, 37, 56, 0)',

  // Stripe's native Payment Sheet `appearance.colors.*` requires hex
  // (#RRGGBB/#RRGGBBAA), not rgba() strings — passing an rgba token there throws
  // "Expected hex string of length 6 or 8" at runtime, and TS's `string` typing
  // on those fields doesn't catch it. Same visual value, hex-encoded.
  whiteAlpha08Hex: '#FFFFFF14',
  whiteAlpha06Hex: '#FFFFFF0F',

  // ═══ Overlays ══════════════════════════════════════════════════════════════
  overlay40: 'rgba(0, 0, 0, 0.40)',
  overlay60: 'rgba(0, 0, 0, 0.60)',
  overlay80: 'rgba(0, 0, 0, 0.80)',

  // ═══ Tab bar ═══════════════════════════════════════════════════════════════
  // The design system's tab bar floats: inset, radius 22, heavy blur, red
  // active dot. This is the translucent ground it sits on.
  tabBarBg: 'rgba(30, 41, 59, 0.92)',
  tabBarBorder: 'rgba(255, 255, 255, 0.14)',
  // Small navigation labels need text contrast, not the decorative brand red.
  tabActive: errorLight,
  tabInactive: '#A3B1C4',

  // ═══ Input ═════════════════════════════════════════════════════════════════
  inputBg: 'rgba(51, 65, 85, 0.38)',
  inputBorder: 'rgba(255, 255, 255, 0.14)',
  inputBorderFocused: accent,
  // Was #4B556B (1.8:1): every placeholder in dark mode was near-invisible,
  // so search boxes and form fields looked empty / missing.
  inputPlaceholder: '#8A99AE',

  // ═══ Alpha scales ══════════════════════════════════════════════════════════
  whiteAlpha02: 'rgba(255, 255, 255, 0.02)',
  whiteAlpha03: 'rgba(255, 255, 255, 0.03)',
  whiteAlpha04: 'rgba(255, 255, 255, 0.04)',
  whiteAlpha05: 'rgba(255, 255, 255, 0.05)',
  whiteAlpha06: 'rgba(255, 255, 255, 0.06)',
  whiteAlpha07: 'rgba(255, 255, 255, 0.07)',
  whiteAlpha08: 'rgba(255, 255, 255, 0.08)',
  whiteAlpha09: 'rgba(255, 255, 255, 0.09)',
  whiteAlpha10: 'rgba(255, 255, 255, 0.10)',
  whiteAlpha12: 'rgba(255, 255, 255, 0.12)',
  whiteAlpha15: 'rgba(255, 255, 255, 0.15)',
  whiteAlpha20: 'rgba(255, 255, 255, 0.20)',
  whiteAlpha50: 'rgba(255, 255, 255, 0.50)',

  // Accent alphas follow the live website's #ED1C24 red.
  accentAlpha03: 'rgba(237, 28, 36, 0.03)',
  accentAlpha04: 'rgba(237, 28, 36, 0.04)',
  accentAlpha05: 'rgba(237, 28, 36, 0.05)',
  accentAlpha06: 'rgba(237, 28, 36, 0.06)',
  accentAlpha08: 'rgba(237, 28, 36, 0.08)',
  accentAlpha10: 'rgba(237, 28, 36, 0.10)',
  accentAlpha12: 'rgba(237, 28, 36, 0.12)',
  accentAlpha14: 'rgba(237, 28, 36, 0.14)',
  accentAlpha15: 'rgba(237, 28, 36, 0.15)',
  accentAlpha20: 'rgba(237, 28, 36, 0.20)',
  accentAlpha22: 'rgba(237, 28, 36, 0.22)',
  accentAlpha25: 'rgba(237, 28, 36, 0.25)',
  accentAlpha30: 'rgba(237, 28, 36, 0.30)',
  accentAlpha40: 'rgba(237, 28, 36, 0.40)',

  warningAlpha05: 'rgba(245, 158, 11, 0.05)',
  warningAlpha06: 'rgba(245, 158, 11, 0.06)',
  warningAlpha08: 'rgba(245, 158, 11, 0.08)',
  warningAlpha10: 'rgba(245, 158, 11, 0.10)',
  warningAlpha12: 'rgba(245, 158, 11, 0.12)',
  warningAlpha14: 'rgba(245, 158, 11, 0.14)',
  warningAlpha15: 'rgba(245, 158, 11, 0.15)',
  warningAlpha20: 'rgba(245, 158, 11, 0.20)',
  warningAlpha25: 'rgba(245, 158, 11, 0.25)',
  warningAlpha30: 'rgba(245, 158, 11, 0.30)',

  infoBlueAlpha03: 'rgba(59, 130, 246, 0.03)',
  infoBlueAlpha04: 'rgba(59, 130, 246, 0.04)',
  infoBlueAlpha06: 'rgba(59, 130, 246, 0.06)',
  infoBlueAlpha08: 'rgba(59, 130, 246, 0.08)',
  infoBlueAlpha10: 'rgba(59, 130, 246, 0.10)',
  infoBlueAlpha12: 'rgba(59, 130, 246, 0.12)',
  infoBlueAlpha14: 'rgba(59, 130, 246, 0.14)',
  infoBlueAlpha15: 'rgba(59, 130, 246, 0.15)',
  infoBlueAlpha20: 'rgba(59, 130, 246, 0.20)',
  infoBlueAlpha25: 'rgba(59, 130, 246, 0.25)',
  infoBlueAlpha28: 'rgba(59, 130, 246, 0.28)',
  infoBlueAlpha30: 'rgba(59, 130, 246, 0.30)',

  successAlpha06: 'rgba(16, 185, 129, 0.06)',
  successAlpha08: 'rgba(16, 185, 129, 0.08)',
  successAlpha10: 'rgba(16, 185, 129, 0.10)',
  successAlpha12: 'rgba(16, 185, 129, 0.12)',
  successAlpha14: 'rgba(16, 185, 129, 0.14)',
  successAlpha15: 'rgba(16, 185, 129, 0.15)',
  successAlpha20: 'rgba(16, 185, 129, 0.20)',
  successAlpha25: 'rgba(16, 185, 129, 0.25)',
  accentGreenAlpha05: 'rgba(16, 185, 129, 0.05)',
  accentGreenAlpha06: 'rgba(16, 185, 129, 0.06)',
  accentGreenAlpha08: 'rgba(16, 185, 129, 0.08)',
  accentGreenAlpha12: 'rgba(16, 185, 129, 0.12)',
  accentGreenAlpha15: 'rgba(16, 185, 129, 0.15)',
  accentGreenAlpha20: 'rgba(16, 185, 129, 0.20)',
  accentGreenAlpha30: 'rgba(16, 185, 129, 0.30)',

  errorAlpha08: 'rgba(239, 68, 68, 0.08)',
  errorAlpha10: 'rgba(239, 68, 68, 0.10)',
  errorAlpha14: 'rgba(239, 68, 68, 0.14)',
  errorAlpha20: 'rgba(239, 68, 68, 0.20)',
  errorAlpha25: 'rgba(239, 68, 68, 0.25)',
  errorAlpha30: 'rgba(239, 68, 68, 0.30)',

  blackAlpha45: 'rgba(0, 0, 0, 0.45)',
  blackAlpha50: 'rgba(0, 0, 0, 0.50)',
  blackAlpha55: 'rgba(0, 0, 0, 0.55)',
  blackAlpha75: 'rgba(0, 0, 0, 0.75)',

  textSecondaryAlpha20: 'rgba(226, 232, 240, 0.20)',

  // ═══════════════════════════════════════════════════════════════════════════
  // DEPRECATED ALIASES — do not use in new code, do not add to this block.
  // ═══════════════════════════════════════════════════════════════════════════
  // Every name below came out of the 2026-07-11 hex-lifting codemod. They now
  // resolve to canonical values above, which is what actually collapses the
  // palette: ~150 arbitrary shades become the handful of tiers the design
  // system defines, without editing 60 screens in a single commit. Call sites
  // get migrated to canonical names screen-by-screen during the Phase 2 sweep;
  // this block is deleted once the last one is gone.

  // Dark blues / near-blacks → the ground ramp.
  deepBlue_050507: bgBody,
  deepBlue_0d0d11: bgBody,
  deepBlue_0d0d12: bgBody,
  deepBlue_0f0f14: bgBody,
  deepBlue_11131e: bgBody,
  deepBlue_13131a: bgBody,
  deepBlue_15151b: bgBody,
  deepBlue_15192a: bgCardSolid,
  deepBlue_16161c: bgBody,
  deepNearBlack: bgBody,
  deepBlue_18181f: bgElevated,
  deepBlue_1a1a22: bgElevated,
  deepBlue_1a1a24: bgElevated,
  deepBlue_1b1d26: bgElevated,
  deepBlue_1c1c22: bgElevated,
  deepBlue_1c1c24: bgElevated,
  deepBlue_1c1d26: bgElevated,
  deepBlue_1e1e24: bgElevated,
  deepBlue_1e1e26: bgElevated,
  deepBlue_1e1e28: bgElevated,
  darkBlue_1a2238: bgElevated,
  darkBlue_1c2033: bgElevated,
  darkBlue_1d2030: bgElevated,
  darkBlue_1e293b: bgElevated,
  darkBlue_222636: bgElevated,
  darkBlue_26262e: bgSurface,
  darkBlue_2a2a35: bgSurface,
  darkBlue_2a2a36: bgSurface,
  darkBlue_2a2e3d: bgSurface,
  darkBlue_2a3047: bgSurfaceHi,
  darkBlue_2b3252: bgSurfaceHi,
  darkBlue_2d3c63: brandSlate,
  bgSecondaryAlt: bgElevated,
  darkGrey: bgSurface,
  deepPurple: bgElevated,
  darkPurple: bgSurface,

  // Tinted opaque darks → semantic-tinted surfaces. These were badge/callout
  // backgrounds; they keep their semantic hue but now derive from the one
  // semantic colour rather than a bespoke hex each.
  deepGreen: 'rgba(16, 185, 129, 0.10)',
  darkGreen: 'rgba(16, 185, 129, 0.18)',
  darkTeal: 'rgba(16, 185, 129, 0.16)',
  darkRed_3b2424: 'rgba(237, 28, 36, 0.14)',
  darkRed_5c1d24: 'rgba(237, 28, 36, 0.22)',
  darkPink_3b1e2b: 'rgba(237, 28, 36, 0.14)',
  darkPink_521626: 'rgba(237, 28, 36, 0.22)',
  deepPink_221217: 'rgba(237, 28, 36, 0.08)',
  deepPink_33111c: 'rgba(237, 28, 36, 0.12)',
  deepYellow: 'rgba(245, 158, 11, 0.08)',
  darkYellow: 'rgba(245, 158, 11, 0.28)',

  // Mid/light greys → the text ramp.
  midBlue_505060: '#4B556B',
  midBlue_6b7280: '#8A93A8',
  lightBlue_9ca3af: '#8A93A8',
  lightBlue_a0a0b0: '#8A93A8',
  lightGrey: '#D6DBE7',
  paleBlue_c0c0cb: '#D6DBE7',
  paleBlue_d0d0da: '#D6DBE7',
  paleBlue_e2e2ea: '#D6DBE7',
  paleGrey_c0c0c8: '#D6DBE7',
  paleGrey_cccccc: '#D6DBE7',
  paleNearWhite_e0e0e0: '#FFFFFF',
  paleNearWhite_e4e4e7: '#FFFFFF',

  // Semantic tints → the semantic ramp.
  lightGreen_34d399: successLight,
  lightGreen_4ade80: successLight,
  lightGreen_6ee7b7: successLight,
  midGreen_00d28e: success,
  midGreen_34a853: success,
  midTeal_06b6d4: info,
  midTeal_14b8a6: success,
  lightTeal_22d3ee: infoLight,
  lightTeal_38bdf8: infoLight,
  lightOrange_f97316: warning,
  lightOrange_fb923c: warningLight,
  lightOrange_fbbc05: warningLight,
  lightOrange_fbbf24: warningLight,
  lightYellow: warningLight,
  midOrange_706050: warning,
  midOrange_a0783a: warning,
  midOrange_a0803a: warning,
  midOrange_b8860b: warning,
  midOrange_d4a017: warningLight,
  paleRed_f87171: errorLight,
  paleRed_fca5a5: errorLight,
  lightRed_ea4335: error,
  lightRed_ff4444: error,

  // Blues/purples/pinks → info, or the brand slate. These were mostly
  // third-party brand colours (Google blue, Messenger blue) and decorative
  // gradients; nothing in the brand palette is purple or pink.
  lightBlue_0084ff: info,
  lightBlue_4285f4: info,
  lightBlue_4fa8ff: infoLight,
  lightBlue_6366f1: info,
  midBlue_1d4ed8: info,
  midBlue_1e40af: brandSlate,
  paleBlue_818cf8: infoLight,
  paleBlue_93c5fd: infoLight,
  palePurple_a78bfa: infoLight,
  palePurple_c084fc: infoLight,
  lightPurple: info,
  lightPink: accent,
  midPink: accentDark,
} as const;

export type ColorKey = keyof typeof darkPalette;
export type Palette = { [K in ColorKey]: string };

// ═════════════════════════════════════════════════════════════════════════════
// LIGHT PALETTE — website :root tokens (src/app/globals.css).
// ═════════════════════════════════════════════════════════════════════════════
// Same keys as darkPalette (the Palette type enforces it). Mapping rules:
//   grounds → light surfaces (body #EEF5FB, cards #FFFFFF, input #E5EEF7)
//   text ramp → navy/slate (#0F172A / #334155 / muted)
//   white-alpha borders & fills → navy-alpha (rgba(15, 23, 42, a))
//   brand red, semantic bases, overlays/scrims, accent/semantic alphas → same
//   *Light semantic variants (used as text on dark) → darker text-safe shades
//   `white` → text-primary navy (see the note on darkPalette.white)
const lBody = '#EEF5FB';
const lCard = '#FFFFFF';
const lCardHover = '#F7FBFF';
const lInput = '#E5EEF7';
const lSurfaceHi = '#D5E1EC';
const lText = '#0F172A';
const lText2 = '#334155';
const lMuted = '#526078';
const lDisabled = '#94A3B8';
const lBorder = '#D5E1EC';
const lBorderHi = '#B8CADD';
const lBorderStrong = '#8FA6BD';
const lSuccessText = '#046C4E';
const lWarningText = '#A14A06';
const lInfoText = '#1D4ED8';
const lErrorText = '#B91C1C';
const navyA = (a: string) => `rgba(15, 23, 42, ${a})`;

const lightPalette: Palette = {
  ...darkPalette,
  // Ground
  bgBody: lBody,
  bgElevated: lCard,
  bgCardSolid: lCard,
  bgSurface: lInput,
  bgSurfaceHi: lSurfaceHi,
  bgCard: lCard,
  bgCardHi: lCardHover,
  bgPrimary: lBody,
  bgSecondary: lCard,
  bgTertiary: lInput,
  // Brand: match the website's deeper light-mode UI red; logo assets stay unchanged.
  accent: '#C91620',
  accentText: accentDark,
  actionFill: '#C91620',
  // Text
  textPrimary: lText,
  textSecondary: lText2,
  textMuted: lMuted,
  textFaint: lMuted,
  // Borders
  border: lBorder,
  borderHi: lBorderHi,
  borderStrong: lBorderStrong,
  borderSubtle: lBorder,
  borderMuted: lBorderHi,
  glassBg: navyA('0.04'),
  glassBorder: lBorder,
  glassBorderStrong: lBorderHi,
  // Semantic: bases unchanged; the "Light" variants exist to read on navy, so
  // on a light ground they become the darker, text-safe shade of the same hue.
  successLight: lSuccessText,
  warningLight: lWarningText,
  infoLight: lInfoText,
  errorLight: lErrorText,
  infoBlueLight: lInfoText,
  // Base success/warning are also used as text ("Valid", "None", "Grade 1")
  // and at #10B981/#F59E0B they read ~2:1 on white. On a light ground use
  // the deeper shade of the same hue; white-on-fill badges get more contrast
  // too. Their *Alpha tint scales are unchanged.
  // Text-safe light-mode shades for colours that are also used as text
  // (links, statuses, captions). Contrast audit: each >= 4.5:1 on body/card.
  infoBlue: lInfoText,
  lightPurple: lInfoText,
  lightBlue_0084ff: lInfoText,
  lightBlue_6366f1: lInfoText,
  error: lErrorText,
  accentGlow: accentDeep,
  inputPlaceholder: '#64748B',
  textDisabled: '#7A8799',
  midBlue_505060: '#64748B',
  midTeal_14b8a6: lSuccessText,
  midOrange_a0783a: lWarningText,
  success: '#047857',
  accentGreen: '#047857',
  midGreen_00d28e: '#047857',
  warning: '#B45309',
  // Utility
  white: lText,
  onAccent: '#FFFFFF',
  onAccentMuted: 'rgba(255, 255, 255, 0.72)',
  black: '#000000',
  iconMuted: lMuted,
  bgDropdown: lCard,
  brandNavy: '#1E293B',
  // Exact fixed colours used by the website's dashboardCards.json sections.
  // Keep these identical in both native themes for website/app tile parity.
  dashboardSell: '#9d174d',
  dashboardBuy: '#1e40af',
  dashboardBusiness: '#6b21a8',
  dashboardServices: '#0f766e',
  dashboardAccount: '#6b21a8',
  dashboardShadowBorder: '#00000030',
  dashboardWhite15: '#ffffff26',
  dashboardWhite25: '#ffffff40',
  plateYellow: '#FBBF24',
  vehicleImportYellow: '#FACC15',
  vehicleImportBorder: '#FDE68A',
  vehicleImportInk: '#111827',
  vehicleElectricalBg: 'rgba(59, 130, 246, 0.07)',
  groundClear: 'rgba(238, 245, 251, 0)',
  whiteAlpha08Hex: '#0F172A14',
  whiteAlpha06Hex: '#0F172A0F',
  // Tab bar / input
  tabBarBg: 'rgba(255, 255, 255, 0.94)',
  tabBarBorder: lBorder,
  tabActive: accentDeep,
  tabInactive: lMuted,
  inputBg: lInput,
  inputBorder: lBorder,
  // White-alpha scale → navy-alpha scale
  whiteAlpha02: navyA('0.02'),
  whiteAlpha03: navyA('0.03'),
  whiteAlpha04: navyA('0.04'),
  whiteAlpha05: navyA('0.05'),
  whiteAlpha06: navyA('0.06'),
  whiteAlpha07: navyA('0.07'),
  whiteAlpha08: navyA('0.08'),
  whiteAlpha09: navyA('0.09'),
  whiteAlpha10: navyA('0.10'),
  whiteAlpha12: navyA('0.12'),
  whiteAlpha15: navyA('0.15'),
  whiteAlpha20: navyA('0.20'),
  whiteAlpha50: navyA('0.50'),
  textSecondaryAlpha20: 'rgba(51, 65, 85, 0.20)',

  // Deprecated aliases — ground ramp
  deepBlue_050507: lBody,
  deepBlue_0d0d11: lBody,
  deepBlue_0d0d12: lBody,
  deepBlue_0f0f14: lBody,
  deepBlue_11131e: lBody,
  deepBlue_13131a: lBody,
  deepBlue_15151b: lBody,
  deepBlue_15192a: lCard,
  deepBlue_16161c: lBody,
  deepNearBlack: lBody,
  deepBlue_18181f: lCard,
  deepBlue_1a1a22: lCard,
  deepBlue_1a1a24: lCard,
  deepBlue_1b1d26: lCard,
  deepBlue_1c1c22: lCard,
  deepBlue_1c1c24: lCard,
  deepBlue_1c1d26: lCard,
  deepBlue_1e1e24: lCard,
  deepBlue_1e1e26: lCard,
  deepBlue_1e1e28: lCard,
  darkBlue_1a2238: lCard,
  darkBlue_1c2033: lCard,
  darkBlue_1d2030: lCard,
  darkBlue_1e293b: lCard,
  darkBlue_222636: lCard,
  darkBlue_26262e: lInput,
  darkBlue_2a2a35: lInput,
  darkBlue_2a2a36: lInput,
  darkBlue_2a2e3d: lInput,
  darkBlue_2a3047: lSurfaceHi,
  darkBlue_2b3252: lSurfaceHi,
  bgSecondaryAlt: lCard,
  darkGrey: lInput,
  deepPurple: lCard,
  darkPurple: lInput,
  // Deprecated aliases — text ramp
  midBlue_6b7280: lMuted,
  lightBlue_9ca3af: lMuted,
  lightBlue_a0a0b0: lMuted,
  lightGrey: lText2,
  paleBlue_c0c0cb: lText2,
  paleBlue_d0d0da: lText2,
  paleBlue_e2e2ea: lText2,
  paleGrey_c0c0c8: lText2,
  paleGrey_cccccc: lText2,
  paleNearWhite_e0e0e0: lText,
  paleNearWhite_e4e4e7: lText,
  brandSilver: lMuted,
  // Deprecated aliases — light semantic tints are text on dark; darken them.
  lightGreen_34d399: lSuccessText,
  lightGreen_4ade80: lSuccessText,
  lightGreen_6ee7b7: lSuccessText,
  lightTeal_22d3ee: lInfoText,
  lightTeal_38bdf8: lInfoText,
  lightOrange_fb923c: lWarningText,
  lightOrange_fbbc05: lWarningText,
  lightOrange_fbbf24: lWarningText,
  lightYellow: lWarningText,
  midOrange_d4a017: lWarningText,
  paleRed_f87171: lErrorText,
  paleRed_fca5a5: lErrorText,
  lightBlue_4fa8ff: lInfoText,
  paleBlue_818cf8: lInfoText,
  paleBlue_93c5fd: lInfoText,
  palePurple_a78bfa: lInfoText,
  palePurple_c084fc: lInfoText,
};

export type ThemeMode = 'light' | 'dark';

/**
 * The live palette. A single mutable object, populated by applyThemePalette()
 * from index.js BEFORE App (and therefore any screen module) is required, so
 * every module-level StyleSheet.create() captures the chosen theme. Switching
 * theme persists the preference and reloads the JS bundle — styles are never
 * swapped under a mounted tree.
 */
export const Colors: Palette = { ...lightPalette };

/** The resolved theme the palette was populated from. Light by default (web parity). */
export let themeMode: ThemeMode = 'light';
/** StatusBar `barStyle` that reads on the current ground. */
export let themeStatusBarStyle: 'light-content' | 'dark-content' = 'dark-content';
/** expo-status-bar `style` for the current ground. */
export let themeStatusBarExpoStyle: 'light' | 'dark' = 'dark';

export function applyThemePalette(mode: ThemeMode): void {
  Object.assign(Colors, mode === 'dark' ? darkPalette : lightPalette);
  themeMode = mode;
  themeStatusBarStyle = mode === 'dark' ? 'light-content' : 'dark-content';
  themeStatusBarExpoStyle = mode === 'dark' ? 'light' : 'dark';
}

export const palettes: Record<ThemeMode, Palette> = { dark: darkPalette, light: lightPalette };
