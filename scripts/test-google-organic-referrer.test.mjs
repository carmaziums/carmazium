import { readFileSync } from 'node:fs';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import vm from 'node:vm';
const source = readFileSync(new URL('../src/hooks/useAnalytics.ts', import.meta.url), 'utf8');
const start = source.indexOf('function getFirstTouchAttribution()');
const end = source.indexOf('\nfunction compact(', start);
assert.ok(start >= 0 && end > start);
const fn = source.slice(start, end).replace(': FirstTouchAttribution | null', '').replace(': FirstTouchAttribution', '').replace(' as FirstTouchAttribution', '');
function run(host, { search = '', consent = true, saved, paidCookie = false } = {}) {
    const storage = new Map(saved ? [['cm_marketing_attribution_v1', JSON.stringify(saved)]] : []);
    const context = {
        URLSearchParams, hasTrackingConsent: () => consent,
        referrerHost: () => host, hasCookie: () => paidCookie,
        MARKETING_ATTRIBUTION_KEY: 'cm_marketing_attribution_v1',
        window: { location: { search, pathname: '/sell' }, sessionStorage: {
            getItem: k => storage.get(k), setItem: (k, v) => storage.set(k, v),
        }},
    };
    vm.createContext(context);
    return vm.runInContext(fn + '\ngetFirstTouchAttribution()', context);
}
for (const host of ['www.google.com', 'google.com', 'www.google.co.uk', 'www.google.co.jp', 'www.google.com.au', 'www.google.de', 'com.google.android.googlequicksearchbox']) {
    test('recognises search origin ' + host, () => assert.equal(run(host).first_touch_source, 'google_organic'));
}
for (const host of ['com.google.android.gm', 'mail.google.com', 'accounts.google.com', 'notgoogle.com', 'www.google.com.evil.example', 'google.example.com']) {
    test('does not label other origin organic: ' + host, () => {
        assert.equal(run(host).first_touch_source, host);
        assert.equal(run(host).first_touch_medium, 'referral');
    });
}
test('UTM source retains precedence', () => assert.equal(run('www.google.com', { search: '?utm_source=newsletter&utm_medium=email' }).first_touch_source, 'newsletter'));
test('paid click retains precedence', () => assert.equal(run('www.google.com', { search: '?gclid=test' }).first_touch_source, 'google_ads'));
test('paid cookie retains precedence', () => assert.equal(run('www.google.com', { paidCookie: true }).first_touch_source, 'google_ads'));
test('consent denial returns no stored attribution', () => assert.equal(run('www.google.com', { consent: false }), null));
test('existing tab attribution is preserved', () => assert.equal(run('www.google.com', { saved: { first_touch_source: 'newsletter', first_touch_medium: 'email' } }).first_touch_source, 'newsletter'));
test('blank referrer stays direct', () => assert.equal(run('').first_touch_source, 'direct'));
