/** The fixture is a separately installed, explicitly requested Android build.
 * A bad requested configuration must never start the normal authenticated app. */
export function nativeDamageQaMode(input: {
  fixtureFlag: unknown;
  readOnlyFlag: unknown;
  platform: unknown;
  packageName: unknown;
}): 'baseline' | 'fixture' | 'blocked' {
  if (input.fixtureFlag === undefined || input.fixtureFlag === '' || input.fixtureFlag === '0') return 'baseline';
  return input.fixtureFlag === '1' && input.readOnlyFlag === '1'
    && input.platform === 'android' && input.packageName === 'uk.carmazium.qa'
    ? 'fixture' : 'blocked';
}
