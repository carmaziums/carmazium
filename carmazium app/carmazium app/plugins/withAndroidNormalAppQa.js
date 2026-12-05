const fs = require('node:fs');
const path = require('node:path');
const { withAndroidManifest, withDangerousMod, AndroidConfig } = require('@expo/config-plugins');

// Native Stripe payments are disabled in this isolated build. Library manifests are merged
// after Expo prebuild, so app-level scheme settings alone cannot remove their receivers.
const STRIPE_REDIRECT_ACTIVITIES = Object.freeze([
    'com.stripe.android.financialconnections.FinancialConnectionsSheetRedirectActivity',
    'com.stripe.android.link.LinkRedirectHandlerActivity',
    'com.stripe.android.payments.StripeBrowserProxyReturnActivity',
    'com.stripe.android.financialconnections.lite.FinancialConnectionsSheetLiteRedirectActivity',
]);

const NETWORK_XML = '<?xml version="1.0" encoding="utf-8"?>\n' +
    '<network-security-config>\n' +
    '  <base-config cleartextTrafficPermitted="false"><trust-anchors><certificates src="system" /></trust-anchors></base-config>\n' +
    '  <domain-config cleartextTrafficPermitted="true"><domain includeSubdomains="false">127.0.0.1</domain></domain-config>\n' +
    '</network-security-config>\n';

function assertQaConfig(config) {
    if (config.android?.package !== 'uk.carmazium.qa' || config.scheme !== 'carmazium-qa' ||
        config.updates?.enabled !== false || config.updates?.url ||
        !Array.isArray(config.android.intentFilters) || config.android.intentFilters.length ||
        config.extra?.normalAppQa?.apiOrigin !== 'http://127.0.0.1:3110' ||
        config.extra?.normalAppQa?.nativeStripePaymentsEnabled !== false) throw Error('Loopback network policy is restricted to the isolated normal QA app.');
}
module.exports = function withAndroidNormalAppQa(config) {
    assertQaConfig(config);
    config = withAndroidManifest(config, next => {
        assertQaConfig(next);
        const application = AndroidConfig.Manifest.getMainApplicationOrThrow(next.modResults);
        application.$['android:usesCleartextTraffic'] = 'false';
        application.$['android:networkSecurityConfig'] = '@xml/normal_qa_network_security';
        next.modResults.manifest.$ ??= {};
        next.modResults.manifest.$['xmlns:tools'] = 'http://schemas.android.com/tools';
        application.activity = (application.activity || []).filter(activity =>
            !STRIPE_REDIRECT_ACTIVITIES.includes(activity.$?.['android:name']));
        for (const name of STRIPE_REDIRECT_ACTIVITIES) {
            application.activity.push({ $: { 'android:name': name, 'tools:node': 'remove' } });
        }
        return next;
    });
    return withDangerousMod(config, ['android', next => {
        assertQaConfig(next);
        const directory = path.join(next.modRequest.platformProjectRoot, 'app', 'src', 'main', 'res', 'xml');
        fs.mkdirSync(directory, { recursive: true });
        fs.writeFileSync(path.join(directory, 'normal_qa_network_security.xml'), NETWORK_XML);
        return next;
    }]);
};
module.exports.NETWORK_XML = NETWORK_XML;
module.exports.assertQaConfig = assertQaConfig;
module.exports.STRIPE_REDIRECT_ACTIVITIES = STRIPE_REDIRECT_ACTIVITIES;

