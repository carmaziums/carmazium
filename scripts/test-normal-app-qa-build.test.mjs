import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { buildNormalAppQa, buildNormalQaEntry, validateNormalQaDispatch, validateNormalQaSourceFiles, NORMAL_QA_REF, NORMAL_QA_API, NORMAL_QA_SUPABASE, NORMAL_QA_PLUGIN } from './prepare-normal-app-qa.mjs';
import { verifyNormalQaApkEvidence, resolveNormalQaNetworkPolicy, normalQaFailureDiagnostics } from './verify-normal-app-qa-apk.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const native = path.join(root, 'carmazium app/carmazium app');
const sourceSha = 'a'.repeat(40), certificate = 'b'.repeat(64);
const dispatch = () => ({ mode: 'normal-loopback', eventName: 'workflow_dispatch', ref: NORMAL_QA_REF, sourceSha, expectedSha: sourceSha, runNumber: '123' });
const token = claims => Buffer.from('{}').toString('base64url') + '.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.syntheticSignature';
const fixtures = () => ({
    ...dispatch(),
    app: { expo: { name: 'Original', owner: 'original', scheme: 'carmazium', android: { package: 'uk.carmazium.app', googleServicesFile: './production-google-services.json', intentFilters: [{ autoVerify: true }] }, ios: { googleServicesFile: './production.plist' }, updates: { enabled: true, url: 'https://u.expo.dev/production' }, extra: { eas: { projectId: 'production' }, retained: 'value' }, plugins: ['./plugins/withAndroidReleaseSigning', 'expo-dev-client', ['expo-build-properties', { android: { enableProguardInReleaseBuilds: true } }], ['@stripe/stripe-react-native', { enableGooglePay: true }]] } },
    eas: { build: { development: { env: { EXPO_PUBLIC_SUPABASE_URL: NORMAL_QA_SUPABASE, EXPO_PUBLIC_SUPABASE_ANON_KEY: token({ role: 'anon', ref: 'bwtnzmevjlowwronylxm' }), EXPO_PUBLIC_API_URL: 'https://production.invalid', IGNORED_SECRET: 'do-not-copy' } } } },
});

test('default read-only retains existing behavior without normal branch requirements', () => {
    assert.equal(validateNormalQaDispatch({ mode: 'read-only' }), false);
    assert.throws(() => buildNormalAppQa({ ...fixtures(), mode: 'read-only' }), /cannot prepare read-only/);
});
test('normal mode requires manual approved branch and equal full lowercase commit SHAs', () => {
    assert.equal(validateNormalQaDispatch(dispatch()), true);
    for (const patch of [{ mode: undefined }, { mode: 'NORMAL' }, { eventName: 'push' }, { ref: 'refs/heads/main' }, { ref: 'feat/tradexchange-direct-bookings' }, { sourceSha: 'a'.repeat(39) }, { expectedSha: 'a'.repeat(41) }, { expectedSha: 'b'.repeat(40) }, { sourceSha: 'A'.repeat(40) }, { expectedSha: sourceSha + '\n' }, { runNumber: '0' }, { runNumber: '1e3' }, { runNumber: '999999999' }, { runNumber: 1 }]) {
        assert.throws(() => validateNormalQaDispatch({ ...dispatch(), ...patch }), undefined, JSON.stringify(patch));
    }
    const coerced = { toString: () => sourceSha };
    assert.throws(() => validateNormalQaDispatch({ ...dispatch(), sourceSha: coerced, expectedSha: coerced }));
});
test('normal configuration is cloned, isolated and uses only fixed public environment', () => {
    const input = fixtures(), before = structuredClone(input), result = buildNormalAppQa(input), expo = result.manifest.expo;
    assert.deepEqual(input, before);
    assert.equal(expo.android.package, 'uk.carmazium.qa'); assert.equal(expo.scheme, 'carmazium-qa');
    assert.equal(expo.android.versionCode, 100123); assert.deepEqual(expo.android.intentFilters, []);
    assert.deepEqual(expo.updates, { enabled: false, checkAutomatically: 'NEVER', fallbackToCacheTimeout: 0 });
    assert.equal(expo.android.googleServicesFile, undefined); assert.equal(expo.ios.googleServicesFile, undefined);
    assert.equal(expo.owner, undefined); assert.equal(expo.extra.eas, undefined); assert.equal(expo.extra.retained, 'value');
    assert.equal(expo.plugins.some(p => p === './plugins/withAndroidReleaseSigning' || p === 'expo-dev-client'), false);
    assert.equal(expo.plugins.filter(p => p === NORMAL_QA_PLUGIN).length, 1);
    assert.deepEqual(expo.plugins.filter(p => Array.isArray(p) && p[0] === 'expo-dev-client'), [['expo-dev-client', { addGeneratedScheme: false }]]);
    const build = expo.plugins.find(p => p[0] === 'expo-build-properties')[1].android;
    assert.equal(build.usesCleartextTraffic, false); assert.equal(build.enableProguardInReleaseBuilds, false); assert.equal(build.enableShrinkResourcesInReleaseBuilds, false);
    const stripe = expo.plugins.find(p => p[0] === '@stripe/stripe-react-native')[1];
    assert.equal(stripe.enableGooglePay, false); assert.equal(stripe.merchantIdentifier, 'merchant.uk.carmazium.qa');
    assert.equal(result.environment.EXPO_PUBLIC_TRADEXCHANGE_DISCOVERY_GEOGRAPHY_ENABLED, 'true');
    assert.equal(result.evidence.providerLocationFilters, true);
    assert.equal(result.environment.EXPO_PUBLIC_API_URL, NORMAL_QA_API); assert.equal(result.environment.EXPO_PUBLIC_QA_READ_ONLY, '0');
    assert.equal(result.environment.EXPO_PUBLIC_NORMAL_APP_QA_DISABLE_PUSH, '1'); assert.equal(result.environment.EXPO_NO_DOTENV, '1');
    assert.equal(result.environment.EXPO_PUBLIC_QA_COMMIT_SHA, sourceSha); assert.equal(result.environment.IGNORED_SECRET, undefined);
    assert.equal(result.evidence.nativeStripePaymentsEnabled, false);
    assert.match(result.evidence.hostedCheckoutAuthority, /isolated server/);
    assert.equal(JSON.stringify(result.evidence).includes(input.eas.build.development.env.EXPO_PUBLIC_SUPABASE_ANON_KEY), false);
});
test('QA explicitly disables the installed automatic dev-client scheme regardless of inherited options', () => {
    for (const inherited of ['expo-dev-client', ['expo-dev-client', { addGeneratedScheme: true, launchMode: 'most-recent' }]]) {
        const input = fixtures(); input.app.expo.plugins.push(inherited);
        const plugins = buildNormalAppQa(input).manifest.expo.plugins;
        assert.deepEqual(plugins.filter(p => (Array.isArray(p) ? p[0] : p) === 'expo-dev-client'), [['expo-dev-client', { addGeneratedScheme: false }]]);
    }
});
test('public auth project and anon role are strictly allowlisted', () => {
    for (const claims of [{ role: 'service_role', ref: 'bwtnzmevjlowwronylxm' }, { role: 'anon', ref: 'other' }, {}, null]) {
        const input = fixtures(); input.eas.build.development.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = token(claims);
        assert.throws(() => buildNormalAppQa(input), /allowlisted/);
    }
    for (const key of ['', 'secret', 'a.b.c', 'a.b.c\n']) {
        const input = fixtures(); input.eas.build.development.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = key;
        assert.throws(() => buildNormalAppQa(input));
    }
    const input = fixtures(); input.eas.build.development.env.EXPO_PUBLIC_SUPABASE_URL += '/';
    assert.throws(() => buildNormalAppQa(input), /Unexpected public/);
});
test('unknown plugins, malformed build properties and dynamic config fail before generation', () => {
    for (const mutate of [
        x => { x.app.expo.android = []; },
        x => { x.app.expo.plugins.push('./plugins/unreviewedSigning'); },
        x => { x.app.expo.plugins.push(['expo-location', null]); },
        x => { x.app.expo.plugins = []; },
        x => { x.app.expo.plugins.push(['expo-build-properties', { android: {} }]); },
        x => { x.app.expo.plugins[2][1].android = []; },
    ]) { const input = fixtures(); mutate(input); assert.throws(() => buildNormalAppQa(input)); }
    assert.doesNotThrow(() => validateNormalQaSourceFiles(['app.json', 'package.json']));
    for (const name of ['app.config.js', 'app.config.ts', 'APP.CONFIG.CJS']) assert.throws(() => validateNormalQaSourceFiles(['app.json', name]));
});
test('actual checked-in manifest and public project build through the pure helper without writing', () => {
    validateNormalQaSourceFiles(fs.readdirSync(native));
    const appText = fs.readFileSync(path.join(native, 'app.json'), 'utf8'), easText = fs.readFileSync(path.join(native, 'eas.json'), 'utf8');
    const prepared = buildNormalAppQa({ ...dispatch(), app: JSON.parse(appText), eas: JSON.parse(easText) });
    assert.equal(prepared.manifest.expo.android.package, 'uk.carmazium.qa');
    assert.equal(prepared.manifest.expo.plugins[0], './plugins/withAndroidPlayStoreUpdates');
    assert.ok(prepared.manifest.expo.android.blockedPermissions.includes('android.permission.REQUEST_INSTALL_PACKAGES'));
    assert.equal(fs.readFileSync(path.join(native, 'app.json'), 'utf8'), appText);
    assert.equal(fs.readFileSync(path.join(native, 'eas.json'), 'utf8'), easText);
});
test('QA entry adds only immutable public identity then imports the exact normal entry', () => {
    const original = JSON.parse(fs.readFileSync(path.join(native, 'package.json'), 'utf8'));
    const before = structuredClone(original), entry = buildNormalQaEntry(original, sourceSha), imports = [];
    const scope = { require: name => { imports.push(name); return {}; } };
    vm.runInNewContext(entry.source, scope);
    assert.equal(scope.__CARMAZIUM_NORMAL_QA_BUILD__.sourceSha, sourceSha);
    assert.equal(scope.__CARMAZIUM_NORMAL_QA_BUILD__.apiOrigin, NORMAL_QA_API);
    assert.ok(Object.isFrozen(scope.__CARMAZIUM_NORMAL_QA_BUILD__));
    assert.equal(Object.getOwnPropertyDescriptor(scope, '__CARMAZIUM_NORMAL_QA_BUILD__').writable, false);
    assert.deepEqual(imports, ['./index.js']);
    assert.deepEqual(original, before);
    assert.equal(entry.packageJson.main, 'normal-qa-entry.js'); assert.match(entry.sha256, /^[a-f0-9]{64}$/);
    assert.equal(buildNormalQaEntry(original, sourceSha).sha256, entry.sha256);
    assert.notEqual(buildNormalQaEntry(original, 'c'.repeat(40)).sha256, entry.sha256);
});
test('QA entry rejects missing, alternate or injected source entry and malformed SHA', () => {
    for (const main of [undefined, './index.js', '../index.js', 'expo/AppEntry.js', 'index.js";fetch("https://bad")']) assert.throws(() => buildNormalQaEntry({ main }, sourceSha));
    for (const sha of [undefined, 'a'.repeat(39), sourceSha + '\n', { toString: () => sourceSha }]) assert.throws(() => buildNormalQaEntry({ main: 'index.js' }, sha));
});
test('CLI refuses local preparation and malformed branch without changing app.json', () => {
    const before = fs.readFileSync(path.join(native, 'app.json'), 'utf8');
    const env = { ...process.env, GITHUB_ACTIONS: '', GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF: NORMAL_QA_REF, GITHUB_SHA: sourceSha, NORMAL_APP_QA_EXPECTED_SHA: sourceSha, NORMAL_APP_QA_MODE: 'normal-loopback', GITHUB_RUN_NUMBER: '123' };
    const command = path.join(root, 'scripts/prepare-normal-app-qa.mjs');
    assert.notEqual(spawnSync(process.execPath, [command], { env, encoding: 'utf8' }).status, 0);
    assert.notEqual(spawnSync(process.execPath, [command, '--validate-only'], { env: { ...env, GITHUB_REF: 'refs/heads/main' }, encoding: 'utf8' }).status, 0);
    for (const args of [[command, '--validate-only'], [command]]) {
        const blocked = spawnSync(process.execPath, args, { env: { ...env, GITHUB_ACTIONS: 'true' }, encoding: 'utf8' });
        assert.notEqual(blocked.status, 0);
        assert.match(blocked.stderr, /Normal QA dispatch suspended: verified isolated Auth issuer required/);
    }
    assert.equal(spawnSync(process.execPath, [command, '--validate-only'], { env: { ...env, NORMAL_APP_QA_MODE: 'read-only' }, encoding: 'utf8' }).status, 0);
    assert.equal(fs.readFileSync(path.join(native, 'app.json'), 'utf8'), before);
});

function pluginHarness() {
    const callbacks = {}, module = { exports: {} };
    const require = id => id === '@expo/config-plugins' ? {
        withAndroidManifest: (config, callback) => { callbacks.manifest = callback; return config; },
        withDangerousMod: (config, [platform, callback]) => { assert.equal(platform, 'android'); callbacks.dangerous = callback; return config; },
        AndroidConfig: { Manifest: { getMainApplicationOrThrow: manifest => manifest.manifest.application[0] } },
    } : id === 'node:fs' ? fs : id === 'node:path' ? path : assert.fail('Unexpected plugin import');
    vm.runInNewContext(fs.readFileSync(path.join(native, 'plugins/withAndroidNormalAppQa.js'), 'utf8'), { module, require });
    return { plugin: module.exports, callbacks };
}
test('network plugin writes exactly one loopback exception and keeps the app cleartext default denied', () => {
    const { plugin, callbacks } = pluginHarness(), config = buildNormalAppQa(fixtures()).manifest.expo;
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'normal-qa-plugin-test-'));
    try {
        plugin(config);
        const result = callbacks.manifest({ ...config, modResults: { manifest: { application: [{ $: {} }] } } });
        assert.equal(result.modResults.manifest.application[0].$['android:usesCleartextTraffic'], 'false');
        assert.equal(result.modResults.manifest.application[0].$['android:networkSecurityConfig'], '@xml/normal_qa_network_security');
        callbacks.dangerous({ ...config, modRequest: { platformProjectRoot: temp } });
        const policy = fs.readFileSync(path.join(temp, 'app/src/main/res/xml/normal_qa_network_security.xml'), 'utf8');
        assert.equal(policy, plugin.NETWORK_XML);
        assert.match(policy, /base-config cleartextTrafficPermitted="false"/);
        assert.match(policy, /domain includeSubdomains="false">127\.0\.0\.1<\/domain>/);
        assert.equal((policy.match(/<domain /g) || []).length, 1);
        assert.doesNotMatch(policy, /10\.0\.2\.2|localhost|carmazium\.com|src="user"/);
    } finally { fs.rmSync(temp, { recursive: true, force: true }); }
});
test('QA manifest removes only disabled Stripe redirect activities and preserves the normal entry', () => {
    const { plugin, callbacks } = pluginHarness(), config = buildNormalAppQa(fixtures()).manifest.expo;
    plugin(config);
    const main = { $: { 'android:name': '.MainActivity' }, 'intent-filter': [{ data: [{ $: { 'android:scheme': 'carmazium-qa' } }] }] };
    const unrelated = { $: { 'android:name': 'example.OtherActivity' } };
    const app = { $: {}, activity: [main, unrelated, { $: { 'android:name': plugin.STRIPE_REDIRECT_ACTIVITIES[0], 'android:exported': 'true' } }] };
    const input = { ...config, modResults: { manifest: { application: [app] } } };
    callbacks.manifest(input); callbacks.manifest(input);
    assert.equal(input.modResults.manifest.$['xmlns:tools'], 'http://schemas.android.com/tools');
    assert.equal(app.activity.length, 6);
    assert.equal(app.activity[0], main); assert.equal(app.activity[1], unrelated);
    for (const name of plugin.STRIPE_REDIRECT_ACTIVITIES) {
        const entries = app.activity.filter(a => a.$['android:name'] === name);
        assert.equal(entries.length, 1);
        assert.equal(JSON.stringify(entries[0]), JSON.stringify({ $: { 'android:name': name, 'tools:node': 'remove' } }));
    }
});
test('network plugin rejects non-QA identity, OTA, links and server mismatch both before and during mods', () => {
    for (const mutate of [c => c.android.package = 'uk.carmazium.app', c => c.scheme = 'carmazium', c => c.updates.enabled = true, c => c.updates.url = 'https://u.expo.dev/test', c => c.android.intentFilters = [{}], c => c.extra.normalAppQa.apiOrigin = 'https://production.invalid', c => c.extra.normalAppQa.nativeStripePaymentsEnabled = true]) {
        const { plugin, callbacks } = pluginHarness(), valid = buildNormalAppQa(fixtures()).manifest.expo;
        plugin(valid); const invalid = structuredClone(valid); mutate(invalid);
        assert.throws(() => plugin(invalid)); assert.throws(() => callbacks.manifest(invalid)); assert.throws(() => callbacks.dangerous(invalid));
    }
});

const artifact = () => ({
    badging: "package: name='uk.carmazium.qa' versionCode='100123'",
    signerText: 'Signer #1 certificate DN: CN=Android Debug,O=Android,C=US\nSigner #1 certificate SHA-256 digest: ' + certificate,
    expectedCertificateSha256: certificate, sourceSha,
    networkEntry: 'res/xml/normal_qa_network_security.xml',
    resourceTable: 'Package Groups (1)\n  Package 0 id=0x7f name=uk.carmazium.qa\n    type 17 configCount=1 entryCount=2\n      spec resource 0x7f120001 uk.carmazium.qa:xml/normal_qa_network_security: flags=0x00000000\n      config (default):\n        resource 0x7f120001 uk.carmazium.qa:xml/normal_qa_network_security: t=0x03 d=0x00000100 (s=0x0008 r=0x00)\n          (string8) "res/xml/normal_qa_network_security.xml"\n',
    manifestXml: 'E: manifest (line=1)\n  E: queries\n    E: intent\n      E: data\n        A: android:scheme(0x01010027)="https"\n  E: application\n    A: android:networkSecurityConfig(0x01010527)=@0x7f120001\n    A: android:usesCleartextTraffic(0x010104ec)=(type 0x12)0x0\n    E: meta-data\n      A: android:name(0x01010003)="expo.modules.updates.ENABLED"\n      A: android:value(0x01010024)=(type 0x12)0x0\n    E: activity\n      E: intent-filter\n        E: data\n          A: android:scheme(0x01010027)="carmazium-qa"\n',
    networkXml: 'E: network-security-config\n  E: base-config\n    A: cleartextTrafficPermitted=(type 0x12)0x0\n    E: trust-anchors\n      E: certificates\n        A: src="system"\n  E: domain-config\n    A: cleartextTrafficPermitted=(type 0x12)0xffffffff\n    E: domain\n      A: includeSubdomains=(type 0x12)0x0\n      C: "127.0.0.1"\n',
    entries: ['assets/index.android.bundle', 'lib/x86_64/libreactnative.so', 'lib/arm64-v8a/libreactnative.so', 'res/xml/normal_qa_network_security.xml'],
    bundle: Buffer.from([sourceSha, NORMAL_QA_API, NORMAL_QA_SUPABASE, 'pk_test_synthetic_normal_app_qa_no_payments', 'synthetic '.repeat(200)].join('\0')),
});
test('compiled artifact validates exact debug certificate, source, bundled JS, network and disabled OTA', () => {
    const report = verifyNormalQaApkEvidence(artifact());
    assert.equal(report.signingCertificateSha256, certificate); assert.equal(report.otaEnabled, false);
    assert.deepEqual(report.cleartextHosts, ['127.0.0.1']);
});
test('manifest-level outbound queries do not count as incoming application links', () => {
    const input = artifact();
    input.manifestXml = input.manifestXml.replace('A: android:scheme(0x01010027)="https"', 'A: android:scheme(0x01010027)="https"\n        A: android:host="carmazium.com"');
    assert.doesNotThrow(() => verifyNormalQaApkEvidence(input));
    input.manifestXml = input.manifestXml.replace('"https"', '"carmazium-qa"').replace('          A: android:scheme(0x01010027)="carmazium-qa"', '');
    assert.throws(() => verifyNormalQaApkEvidence(input), /missing QA scheme/);
});
test('unexpected incoming generated scheme remains rejected under application intent filters', () => {
    const input = artifact(); input.manifestXml += '        E: data\n          A: android:scheme="exp+carmazium-normal-qa"\n';
    assert.throws(() => verifyNormalQaApkEvidence(input), /unexpected app links/);
});
test('compiled artifact still rejects every Stripe library callback scheme', () => {
    for (const scheme of ['stripe-auth', 'stripe', 'link-popup', 'stripesdk']) {
        const input = artifact(); input.manifestXml += '    E: activity\n      E: intent-filter\n        E: data\n          A: android:scheme="' + scheme + '"\n';
        assert.throws(() => verifyNormalQaApkEvidence(input), /unexpected app links/);
    }
});
test('sanitized failure diagnostics retain query ownership, incoming schemes and exact policy binding', () => {
    const input = artifact(), result = normalQaFailureDiagnostics(input);
    const manifest = result.compiledManifestStructure.children[0];
    const query = manifest.children.find(n => n.element === 'queries'), app = manifest.children.find(n => n.element === 'application');
    assert.equal(query.children[0].children[0].attributes['android:scheme'], 'https');
    assert.equal(app.children.find(n => n.element === 'activity').children[0].children[0].attributes['android:scheme'], 'carmazium-qa');
    assert.equal(result.networkEntry, input.networkEntry);
    assert.ok(result.policyResourceTable.some(line => line.includes('0x7f120001') && line.includes('normal_qa_network_security')));
    assert.ok(result.policyResourceTable.includes(input.networkEntry));
    assert.equal(result.badging.package, 'uk.carmazium.qa');
    assert.match(JSON.stringify(result.compiledNetworkPolicyStructure), /127\.0\.0\.1/);
});
test('failure diagnostics omit arbitrary manifest metadata, unrelated resource values and bundle bytes', () => {
    const input = artifact(), secret = 'sk_test_DIAGNOSTIC_MUST_NOT_LEAK';
    input.manifestXml += '    E: meta-data\n      A: android:name="private.metadata"\n      A: android:value="' + secret + '"\n';
    input.resourceTable += '        resource 0x7f120002 uk.carmazium.qa:string/private: t=0x03\n          (string8) "' + secret + '"\n';
    input.badging += "\napplication-label:'" + secret + "'";
    input.bundle = Buffer.from(secret);
    const text = JSON.stringify(normalQaFailureDiagnostics(input));
    assert.ok(!text.includes(secret)); assert.match(text, /omittedAttributes/);
});
test('aapt raw diagnostic suffix is accepted without overriding compiled values', () => {
    const input = artifact();
    input.manifestXml = input.manifestXml.replace('@0x7f120001', '@0x7f120001 (Raw: "@xml/normal_qa_network_security")')
        .replaceAll('(type 0x12)0x0', '(type 0x12)0x0 (Raw: "false")')
        .replace('"carmazium-qa"', '"carmazium-qa" (Raw: "carmazium-qa")');
    input.networkXml = input.networkXml.replaceAll('(type 0x12)0x0', '(type 0x12)0x0 (Raw: "false")')
        .replace('(type 0x12)0xffffffff', '(type 0x12)0xffffffff (Raw: "true")')
        .replace('src="system"', 'src="system" (Raw: "system")');
    assert.doesNotThrow(() => verifyNormalQaApkEvidence(input));
    input.manifestXml = input.manifestXml.replace('android:value(0x01010024)=(type 0x12)0x0', 'android:value(0x01010024)=(type 0x12)0xffffffff');
    assert.throws(() => verifyNormalQaApkEvidence(input), /OTA/);
});
test('aapt resource values resolve a shortened APK filename to the exact manifest policy ID', () => {
    for (const output of ['(default)', '(default) flags=0x01 [sparse]']) {
        const input = artifact();
        input.networkEntry = 'res/qX.xml';
        input.entries = input.entries.map(entry => entry === 'res/xml/normal_qa_network_security.xml' ? input.networkEntry : entry);
        input.resourceTable = input.resourceTable.replaceAll('res/xml/normal_qa_network_security.xml', input.networkEntry).replace('config (default):', 'config ' + output + ':');
        assert.deepEqual(resolveNormalQaNetworkPolicy(input), { resourceId: '0x7f120001', entry: 'res/qX.xml' });
        assert.equal(verifyNormalQaApkEvidence(input).networkSecurityEntry, input.networkEntry);
        input.networkEntry = 'res/xml/unrelated-safe-policy.xml';
        assert.throws(() => verifyNormalQaApkEvidence(input), /does not match/);
    }
});
for (const [name, mutate] of [
    ['alias', f => f.resourceTable = f.resourceTable.replace('t=0x03', 't=0x01')],
    ['missing values', f => f.resourceTable = f.resourceTable.replace(/\s*\(string8\) "[^"]+"/, '')],
    ['nondefault-only configuration', f => f.resourceTable = f.resourceTable.replace('config (default):', 'config v24:')],
    ['second default value', f => f.resourceTable += f.resourceTable.slice(f.resourceTable.indexOf('      config (default):'))],
    ['path traversal', f => f.resourceTable = f.resourceTable.replace('res/xml/normal_qa_network_security.xml', 'res/../private.xml')],
    ['outside APK resources', f => f.resourceTable = f.resourceTable.replace('res/xml/normal_qa_network_security.xml', 'assets/private.xml')],
    ['duplicate ZIP path', f => f.entries.push(f.networkEntry)],
    ['missing ZIP path', f => f.entries.pop()],
    ['sibling resource value substitution', f => f.resourceTable = f.resourceTable.replace('          (string8)', '        resource 0x7f120002 uk.carmazium.qa:xml/unrelated: t=0x03 d=0x00000101\n          (string8)')],
]) test('compiled network resolution rejects ' + name, () => {
    const input = artifact(); mutate(input); assert.throws(() => resolveNormalQaNetworkPolicy(input));
});
const artifactFailures = [
    ['production package', f => f.badging = f.badging.replace('uk.carmazium.qa', 'uk.carmazium.app')],
    ['production certificate', f => f.signerText = f.signerText.replace('Android Debug', 'Release')],
    ['debug name but wrong certificate', f => f.expectedCertificateSha256 = 'c'.repeat(64)],
    ['multiple signing certificates', f => f.signerText += '\ncertificate SHA-256 digest: ' + certificate],
    ['OTA enabled', f => f.manifestXml = f.manifestXml.replace('android:value(0x01010024)=(type 0x12)0x0', 'android:value(0x01010024)=(type 0x12)0xffffffff')],
    ['OTA sibling cannot provide false value', f => f.manifestXml = f.manifestXml.replace('A: android:value(0x01010024)=(type 0x12)0x0', 'E: meta-data\n        A: android:value(0x01010024)=(type 0x12)0x0')],
    ['OTA URL', f => f.manifestXml += '  E: meta-data\n    A: android:name="expo.modules.updates.EXPO_UPDATE_URL"\n'],
    ['production scheme', f => f.manifestXml = f.manifestXml.replace('"carmazium-qa"', '"carmazium"')],
    ['HTTPS app links', f => f.manifestXml += '        E: data\n          A: android:scheme="https"\n          A: android:host="carmazium.com"\n'],
    ['missing app network reference', f => f.manifestXml = f.manifestXml.replace('android:networkSecurityConfig', 'android:unused')],
    ['different network resource reference', f => f.manifestXml = f.manifestXml.replace('@0x7f120001', '@0x7f120002')],
    ['missing policy resource table mapping', f => f.resourceTable = ''],
    ['ambiguous policy resource mapping', f => f.resourceTable += '\nresource 0x7f120002 uk.carmazium.qa:xml/normal_qa_network_security: t=0x03'],
    ['qualified policy override', f => { f.resourceTable += '      config v24:\n        resource 0x7f120001 uk.carmazium.qa:xml/normal_qa_network_security: t=0x03 d=0x00000101 (s=0x0008 r=0x00)\n          (string8) "res/a1.xml"\n'; f.entries.push('res/a1.xml'); }],
    ['user-added trust anchors', f => f.networkXml = f.networkXml.replace('A: src="system"', 'A: src="user"')],
    ['additional trust certificate', f => f.networkXml = f.networkXml.replace('  E: domain-config', '      E: certificates\n        A: src="user"\n  E: domain-config')],
    ['trust override attribute', f => f.networkXml = f.networkXml.replace('A: src="system"', 'A: src="system"\n        A: overridePins=(type 0x12)0xffffffff')],
    ['global cleartext enabled', f => f.manifestXml = f.manifestXml.replace('android:usesCleartextTraffic(0x010104ec)=(type 0x12)0x0', 'android:usesCleartextTraffic(0x010104ec)=(type 0x12)0xffffffff')],
    ['base cleartext enabled', f => f.networkXml = f.networkXml.replace('cleartextTrafficPermitted=(type 0x12)0x0', 'cleartextTrafficPermitted=(type 0x12)0xffffffff')],
    ['nonloopback domain', f => f.networkXml = f.networkXml.replace('127.0.0.1', '10.0.2.2')],
    ['subdomains allowed', f => f.networkXml = f.networkXml.replace('includeSubdomains=(type 0x12)0x0', 'includeSubdomains=(type 0x12)0xffffffff')],
    ['extra domain', f => f.networkXml += '    E: domain\n      A: includeSubdomains=(type 0x12)0x0\n      C: "production.invalid"\n'],
    ['extra policy', f => f.networkXml += '  E: debug-overrides\n'],
    ['missing bundle', f => f.entries = f.entries.slice(1)],
    ['missing ARM architecture', f => f.entries.splice(2, 1)],
    ['missing x86 architecture', f => f.entries.splice(1, 1)],
    ['Metro loader instead of bundled JS', f => f.bundle = Buffer.from('http://localhost:8081')],
    ['wrong bundled API', f => f.bundle = Buffer.from(f.bundle.toString().replace(NORMAL_QA_API, 'https://production.invalid'))],
    ['wrong bundled commit', f => f.bundle = Buffer.from(f.bundle.toString().replace(sourceSha, 'c'.repeat(40)))],
];
for (const [name, mutate] of artifactFailures) test('artifact guard rejects ' + name, () => {
    const input = artifact(); mutate(input); assert.throws(() => verifyNormalQaApkEvidence(input));
});
test('workflow keeps read-only default and prevents normal-mode auto-install or credential access', () => {
    const require = createRequire(path.join(native, 'package.json'));
    const yaml = require('yaml');
    const text = fs.readFileSync(path.join(root, '.github/workflows/carmazium-android-offline-qa-apk.yml'), 'utf8');
    const workflow = yaml.parse(text), inputs = workflow.on.workflow_dispatch.inputs;
    assert.equal(inputs.qa_mode.default, 'read-only'); assert.deepEqual(inputs.qa_mode.options, ['read-only', 'normal-loopback']);
    assert.equal(workflow.permissions.contents, 'read');
    assert.equal(workflow.jobs['emulator-smoke'].if, "github.event.inputs.qa_mode != 'normal-loopback'");
    const steps = workflow.jobs['build-qa'].steps;
    const validate = steps.findIndex(s => s.run?.includes('--validate-only'));
    assert.ok(validate > 0 && validate < steps.findIndex(s => s.uses === 'actions/setup-java@v4'));
    assert.equal(steps.find(s => s.name === 'Prepare isolated normal-app loopback configuration').if, "env.NORMAL_APP_QA_MODE == 'normal-loopback'");
    assert.equal(steps.find(s => s.name === 'Prepare QA-only app manifest and known public preview environment').if, "env.NORMAL_APP_QA_MODE == 'read-only'");
    assert.ok(steps.some(s => s.run?.includes('verify-normal-app-qa-apk.mjs')));
    assert.doesNotMatch(text, /secrets\.|eas (?:build|update|submit)|adb install/);
    assert.ok(text.endsWith('\n'));
});
