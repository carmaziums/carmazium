import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const NORMAL_QA_REF = 'refs/heads/feat/tradexchange-direct-bookings';
export const NORMAL_QA_API = 'http://127.0.0.1:3110';
export const NORMAL_QA_SUPABASE = 'https://bwtnzmevjlowwronylxm.supabase.co';
export const NORMAL_QA_PACKAGE = 'uk.carmazium.qa';
export const NORMAL_QA_PLUGIN = './plugins/withAndroidNormalAppQa';
const nativePath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../carmazium app/carmazium app');
const pluginName = plugin => Array.isArray(plugin) ? plugin[0] : plugin;
const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value);
const knownPlugins = new Set(['./plugins/withAndroidProguardRules', './plugins/withAndroidReleaseSigning', './plugins/withAndroidGradleMemory', 'expo-font', 'expo-secure-store', 'expo-image-picker', 'expo-updates', 'expo-notifications', '@stripe/stripe-react-native', 'expo-build-properties', '@react-native-community/datetimepicker', 'expo-web-browser', 'expo-dev-client', 'expo-location', 'expo-audio', './plugins/withAndroidPlayStoreUpdates', NORMAL_QA_PLUGIN]);

export function validateNormalQaSourceFiles(names) {
    if (!Array.isArray(names) || names.some(name => /^app\.config\./i.test(name))) throw Error('Normal QA requires app.json without dynamic app.config overrides.');
}

/** CI-only wrapper preserves the normal synchronous entry and adds public build identity. */
export function buildNormalQaEntry(packageJson, sourceSha) {
    if (!isRecord(packageJson) || packageJson.main !== 'index.js' || typeof sourceSha !== 'string' || !/^[a-f0-9]{40}$/.test(sourceSha)) throw Error('Expected the reviewed normal index.js entry and exact source SHA.');
    const source = 'Object.defineProperty(globalThis, "__CARMAZIUM_NORMAL_QA_BUILD__", { value: Object.freeze(' +
        JSON.stringify({ sourceSha, apiOrigin: NORMAL_QA_API }) + '), writable: false, configurable: false });\n' +
        'require("./index.js");\n';
    return { filename: 'normal-qa-entry.js', source, packageJson: { ...structuredClone(packageJson), main: 'normal-qa-entry.js' },
        sha256: crypto.createHash('sha256').update(source).digest('hex') };
}

/** Validate dispatch independently, before SDK installation or any configuration write. */
export function validateNormalQaDispatch({ mode, eventName, ref, sourceSha, expectedSha, runNumber }) {
    if (mode === 'read-only') return false;
    if (mode !== 'normal-loopback') throw Error('Unknown QA mode.');
    if (eventName !== 'workflow_dispatch' || ref !== NORMAL_QA_REF) throw Error('Normal QA requires manual dispatch of the approved branch.');
    if (typeof sourceSha !== 'string' || typeof expectedSha !== 'string' || !/^[a-f0-9]{40}$/.test(sourceSha) || !/^[a-f0-9]{40}$/.test(expectedSha) || sourceSha !== expectedSha) throw Error('Normal QA requires the exact full source SHA.');
    if (typeof runNumber !== 'string' || !/^[1-9][0-9]{0,7}$/.test(runNumber)) throw Error('Normal QA requires a valid workflow run number.');
    return true;
}

/** Returns a new manifest and a fixed public environment; does not mutate source files. */
export function buildNormalAppQa({ app, eas, ...dispatch }) {
    if (!validateNormalQaDispatch(dispatch)) throw Error('Normal configuration cannot prepare read-only mode.');
    const profile = eas?.build?.development?.env;
    if (profile?.EXPO_PUBLIC_SUPABASE_URL !== NORMAL_QA_SUPABASE) throw Error('Unexpected public Supabase project.');
    const anon = profile.EXPO_PUBLIC_SUPABASE_ANON_KEY;
    if (typeof anon !== 'string' || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(anon)) throw Error('Expected a public project anon key.');
    let claims;
    try { claims = JSON.parse(Buffer.from(anon.split('.')[1], 'base64url').toString('utf8')); } catch { throw Error('Malformed public project anon key.'); }
    if (claims?.role !== 'anon' || claims.ref !== 'bwtnzmevjlowwronylxm') throw Error('Expected the allowlisted public anon role and project.');
    const manifest = structuredClone(app);
    if (!isRecord(manifest?.expo) || !isRecord(manifest.expo.android) || !Array.isArray(manifest.expo.plugins)) throw Error('Expected managed Android configuration.');
    const expo = manifest.expo;
    if (expo.plugins.some(plugin => !(typeof plugin === 'string' || (Array.isArray(plugin) && plugin.length === 2 && typeof plugin[0] === 'string' && isRecord(plugin[1]))) || !knownPlugins.has(pluginName(plugin)))) throw Error('Unreviewed or malformed plugin in normal QA configuration.');
    const props = expo.plugins.filter(plugin => Array.isArray(plugin) && plugin[0] === 'expo-build-properties');
    if (props.length !== 1 || !isRecord(props[0][1]?.android)) throw Error('Expected one Android build-properties plugin.');
    expo.name = 'CarMazium Normal QA';
    expo.slug = 'carmazium-normal-qa';
    expo.scheme = 'carmazium-qa';
    expo.version = '1.0.2-qa';
    expo.android.package = NORMAL_QA_PACKAGE;
    expo.android.versionCode = 100000 + Number(dispatch.runNumber);
    expo.android.intentFilters = [];
    delete expo.android.googleServicesFile;
    if (isRecord(expo.ios)) delete expo.ios.googleServicesFile;
    expo.updates = { enabled: false, checkAutomatically: 'NEVER', fallbackToCacheTimeout: 0 };
    // Remove inherited signing/development options; explicitly suppress Expo's automatic dev-client scheme.
    expo.plugins = expo.plugins.filter(plugin => !/(?:^|\/)withAndroidReleaseSigning(?:\.js)?$/.test(pluginName(plugin)) && pluginName(plugin) !== 'expo-dev-client' && pluginName(plugin) !== NORMAL_QA_PLUGIN);
    const build = props[0][1].android;
    build.enableProguardInReleaseBuilds = false;
    build.enableShrinkResourcesInReleaseBuilds = false;
    build.usesCleartextTraffic = false;
    for (const plugin of expo.plugins) {
        if (Array.isArray(plugin) && plugin[0] === '@stripe/stripe-react-native') plugin[1] = { ...plugin[1], merchantIdentifier: 'merchant.uk.carmazium.qa', enableGooglePay: false };
    }
    // Installed expo-dev-client is also applied automatically by Expo prebuild. Removing its explicit
    // plugin entry alone restores addGeneratedScheme=true and adds exp+carmazium-normal-qa.
    expo.plugins.push(['expo-dev-client', { addGeneratedScheme: false }], NORMAL_QA_PLUGIN);
    if (expo.extra) delete expo.extra.eas;
    delete expo.owner;
    expo.extra = { ...expo.extra, normalAppQa: { sourceSha: dispatch.sourceSha, apiOrigin: NORMAL_QA_API, nativeStripePaymentsEnabled: false } };
    const environment = {
        APP_ENV: 'normal-qa',
        EXPO_NO_DOTENV: '1',
        EXPO_NO_TELEMETRY: '1',
        EXPO_PUBLIC_API_URL: NORMAL_QA_API,
        EXPO_PUBLIC_SUPABASE_URL: NORMAL_QA_SUPABASE,
        EXPO_PUBLIC_SUPABASE_ANON_KEY: anon,
        EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY: 'pk_test_synthetic_normal_app_qa_no_payments',
        EXPO_PUBLIC_QA_READ_ONLY: '0',
        EXPO_PUBLIC_NORMAL_APP_QA_DISABLE_PUSH: '1',
        EXPO_PUBLIC_TRADEXCHANGE_MARKETPLACE_ENABLED: 'true',
        EXPO_PUBLIC_TRADEXCHANGE_PROVIDER_DRAFTS_ENABLED: 'true',
        // The loopback host still requires its separate GB lookup opt-in.
        EXPO_PUBLIC_TRADEXCHANGE_DISCOVERY_GEOGRAPHY_ENABLED: 'true',
        EXPO_PUBLIC_QA_COMMIT_SHA: dispatch.sourceSha,
        SENTRY_DISABLE_AUTO_UPLOAD: 'true',
    };
    return { manifest, environment, evidence: {
        sourceSha: dispatch.sourceSha, ref: dispatch.ref, package: NORMAL_QA_PACKAGE, scheme: expo.scheme,
        apiOrigin: NORMAL_QA_API, supabaseProject: new URL(NORMAL_QA_SUPABASE).hostname,
        signing: 'Android debug certificate; no production signing credentials', bundledJavaScriptRequired: true,
        providerLocationFilters: true, otaEnabled: false, productionAppLinks: false, cleartext: ['127.0.0.1'], readOnlyGuard: false,
        pushRegistration: false, nativeStripePaymentsEnabled: false, hostedCheckoutAuthority: 'Controlled separately by the isolated server; not enabled by this build.', realUserCredentialsEmbedded: false,
        serverIdentityAllowlist: 'Enforced by the existing isolated API3110 host; no user IDs bundled.',
    }};
}

function main() {
    const dispatch = { mode: process.env.NORMAL_APP_QA_MODE || 'read-only', eventName: process.env.GITHUB_EVENT_NAME, ref: process.env.GITHUB_REF, sourceSha: process.env.GITHUB_SHA, expectedSha: process.env.NORMAL_APP_QA_EXPECTED_SHA, runNumber: process.env.GITHUB_RUN_NUMBER };
    const normal = validateNormalQaDispatch(dispatch);
    // Historical hosted-Auth mode is no longer safe for isolated QA.
    // Keep pure historical configuration tests, but refuse actual CLI invocations
    // before SDK setup or manifest writes until the local issuer is verified.
    if (normal) throw Error('Normal QA dispatch suspended: verified isolated Auth issuer required.');
    if (process.argv.includes('--validate-only')) { console.log(normal ? 'Approved branch and exact source SHA validated for normal-loopback QA.' : 'Existing read-only QA mode retained.'); return; }
    if (!normal || process.env.GITHUB_ACTIONS !== 'true' || !process.env.GITHUB_ENV || !process.env.RUNNER_TEMP) throw Error('Preparing a normal QA manifest requires its GitHub Actions dispatch.');
    validateNormalQaSourceFiles(fs.readdirSync(nativePath));
    const result = buildNormalAppQa({ app: JSON.parse(fs.readFileSync(path.join(nativePath, 'app.json'), 'utf8')), eas: JSON.parse(fs.readFileSync(path.join(nativePath, 'eas.json'), 'utf8')), ...dispatch });
    if (fs.existsSync(path.join(nativePath, 'android')) || fs.existsSync(path.join(nativePath, 'normal-qa-entry.js'))) throw Error('Normal QA requires clean generated Android and QA entry files.');
    const entry = buildNormalQaEntry(JSON.parse(fs.readFileSync(path.join(nativePath, 'package.json'), 'utf8')), dispatch.sourceSha);
    if (!fs.lstatSync(path.join(nativePath, 'index.js')).isFile()) throw Error('Expected the normal index.js source file.');
    result.evidence.generatedEntry = { filename: entry.filename, sha256: entry.sha256, originalMain: 'index.js',
        originalEntrySha256: crypto.createHash('sha256').update(fs.readFileSync(path.join(nativePath, 'index.js'))).digest('hex'),
        instrumentation: 'Frozen public source SHA/API marker, then the unchanged normal index.js entry.' };
    fs.writeFileSync(path.join(nativePath, entry.filename), entry.source);
    fs.writeFileSync(path.join(nativePath, 'package.json'), JSON.stringify(entry.packageJson, null, 2) + '\n');
    fs.writeFileSync(path.join(nativePath, 'app.json'), JSON.stringify(result.manifest, null, 2) + '\n');
    fs.appendFileSync(process.env.GITHUB_ENV, Object.entries(result.environment).map(([key, value]) => key + '=' + value).join('\n') + '\n');
    fs.writeFileSync(path.join(process.env.RUNNER_TEMP, 'normal-app-qa-config.json'), JSON.stringify(result.evidence, null, 2) + '\n');
    console.log('Separate normal QA identity, loopback API, public auth project and disabled OTA verified. No credentials printed.');
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();