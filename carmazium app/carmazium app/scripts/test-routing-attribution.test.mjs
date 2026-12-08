import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const text = node => typeof node === 'string' || typeof node === 'number' ? String(node) : node?.children?.map(text).join('') || '';
function load(path, modules, extra = {}, suffix = '') {
    const exports = {};
    const code = ts.transpileModule(read(path) + suffix, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true, target: ts.ScriptTarget.ES2022 } }).outputText;
    runInNewContext(code, { exports, React, Date, URLSearchParams, setInterval: () => 1, clearInterval() {}, ...extra,
        require: name => { assert.ok(Object.hasOwn(modules, name), name); return modules[name]; } });
    return exports;
}
const webPath = '../../../src/components/tradexchange/marketplace/';
const web = load(webPath + 'RoutingAttribution.tsx', { react: React }).RoutingAttribution;
const fields = { marketStyles: { body: { fontSize: 16, lineHeight: 24 }, card: {}, total: {}, title: {} },
    MarketButton: props => React.createElement('Button', props), MarketField: () => null, MarketChoice: () => null, MarketError: () => null,
    useMarketRequest: () => ({ busy: false, error: '', scope: { current: { active: true, pending: false } }, invalidate() {}, run: async (work, accept) => accept(await work()) }),
    liveUntil: expiry => Date.parse(expiry) > Date.now(), safeId: () => true, verifiedQuote: quote => quote };
const nativeModule = themeMode => load('../src/components/marketplace/NativeRoutingAttribution.tsx', { react: React,
    'react-native': { Text: 'Text', View: 'View' }, '../../constants/colors': { themeMode }, './MarketplaceFields': fields });
const native = nativeModule('light').NativeRoutingAttribution;
async function render(t, Component, props) { let tree; await act(async () => { tree = create(React.createElement(Component, props)); }); t.after(async () => act(async () => tree.unmount())); return tree; }
for (const [name, Component] of [['web', web], ['native', native]]) {
    test(name + ' preserves distance and displays Google Maps once', async t => {
        const tree = await render(t, Component, { routeMiles: 12.34, attribution: 'Google Maps' });
        assert.match(text(tree.toJSON()), /Road distance: 12.3 miles\./);
        assert.equal(text(tree.toJSON()).split('Google Maps').length - 1, 1);
    });
    test(name + ' displays inspection address attribution without road mileage', async t => {
        const tree = await render(t, Component, { routeMiles: null, attribution: 'Address verification by Google Maps' });
        assert.equal(text(tree.toJSON()), 'Address verification by Google Maps');
    });
    test(name + ' preserves unknown attribution as plain text', async t => {
        const value = 'Synthetic source <script>not executable</script> & Example data';
        const tree = await render(t, Component, { routeMiles: null, attribution: value });
        assert.equal(text(tree.toJSON()), value); assert.equal(tree.root.findAllByType('a').length, 0);
        assert.equal(tree.root.findAll(node => node.props.dangerouslySetInnerHTML).length, 0);
    });
    test(name + ' omits empty attribution but retains zero-mile data', async t => {
        const empty = await render(t, Component, { routeMiles: null, attribution: '' }); assert.equal(empty.toJSON(), null);
        const zero = await render(t, Component, { routeMiles: 0, attribution: '' }); assert.equal(text(zero.toJSON()), 'Road distance: 0.0 miles.');
    });
}
test('web Google Maps text is unbroken and excluded from browser translation', async t => {
    const tree = await render(t, web, { attribution: 'Address verification by Google Maps' });
    const mark = tree.root.findByType('span'); assert.equal(mark.props.children, 'Google Maps'); assert.equal(mark.props.translate, 'no');
    assert.match(mark.props.className, /notranslate/); assert.match(mark.props.className, /dark:text-white/);
    assert.equal(mark.props.style.whiteSpace, 'nowrap'); assert.equal(mark.props.style.fontWeight, 400); assert.equal(mark.props.style.fontSize, 16);
});
for (const theme of ['light', 'dark']) test('native attribution has one accessible phrase and scalable unbroken name in ' + theme, async t => {
    const tree = await render(t, nativeModule(theme).NativeRoutingAttribution, { routeMiles: 12.34, attribution: 'Google Maps' });
    const outer = tree.root.findAllByType('View').find(node => node.props.accessible);
    assert.equal(outer.props.accessibilityLabel, 'Road distance: 12.3 miles. Google Maps');
    const inner = tree.root.findAllByType('View').find(node => node.props.accessibilityElementsHidden);
    assert.equal(inner.props.importantForAccessibility, 'no-hide-descendants');
    const mark = tree.root.findAllByType('Text').find(node => node.props.children === 'Google Maps');
    assert.equal(mark.props.style[1].flexShrink, 0); assert.equal(mark.props.style[1].fontSize, 16);
    assert.equal(mark.props.style[1].color, theme === 'dark' ? '#FFFFFF' : '#1F1F1F');
    assert.notEqual(mark.props.allowFontScaling, false); assert.equal(mark.props.numberOfLines, undefined);
});
const quote = inspection => ({ id: 'quote', expiresAt: new Date(Date.now() + 600000).toISOString(), precision: 'ADDRESS_ESTIMATE', routeMiles: inspection ? null : 12.34,
    attribution: inspection ? 'Address verification by Google Maps' : 'Google Maps', price: { grossPence: 5000 }, message: 'Synthetic quotation', reservationAvailable: false });
const provider = inspection => ({ id: 'revision', category: inspection ? 'inspection' : 'delivery', vehicleTypes: ['CAR'],
    inspectionPackages: inspection ? [{ id: 'package', name: 'Inspection', vehicleTypes: ['CAR'], includedChecks: [], durationMinutes: 60, pricing: { model: { kind: 'FIXED', pricePence: 5000 } } }] : [] });
for (const inspection of [true, false]) {
    test('actual web quotation renders attribution for ' + (inspection ? 'inspection' : 'transport'), async t => {
        const params = new URLSearchParams({ collectionPostcode: 'B1 1AA', destinationPostcode: 'B2 2AA', vehicleType: 'CAR', vehicleCondition: 'RUNNING', packageId: 'package' });
        const Component = load(webPath + 'BusinessServices.tsx', { react: React, '@/lib/marketplaceVehicle': {}, 'next/navigation': {}, '@/context/AuthContext': {},
            '@/components/ui/Button': { Button: props => React.createElement('button', props) }, '@/lib/apiClient': { apiClient: async () => ({ data: quote(inspection) }) },
            '@/lib/tradeMarketplace': { money: () => '£50.00', quotationErrorMessage: error => error.message }, './ProviderCard': {},
            './AddressQuotationForm': { AddressQuotationForm: () => null }, './QuotationAvailability': { QuotationAvailability: () => { throw new Error('Unavailable reservation must not render capacity'); } },
            './QuotationPriceBreakdown': { QuotationPriceBreakdown: () => null }, './RoutingAttribution': { RoutingAttribution: web } },
            { window: { location: { search: '?' + params.toString() } } }, '\nexport { CalculatorForm };').CalculatorForm;
        const tree = await render(t, Component, { provider: provider(inspection), selectedVehicle: {} });
        await act(async () => tree.root.findByType('form').props.onSubmit({ preventDefault() {} }));
        const value = text(tree.toJSON()); assert.equal(value.split('Google Maps').length - 1, 1);
        if (inspection) { assert.match(value, /Address verification by Google Maps/); assert.doesNotMatch(value, /Road distance/); }
        else assert.match(value, /Road distance: 12.3 miles\./);
    });
    test('actual native quotation renders attribution for ' + (inspection ? 'inspection' : 'transport'), async t => {
        const Component = load('../src/components/marketplace/NativeQuotation.tsx', { react: React, 'react-native': { Text: 'Text', View: 'View' },
            './NativePriceBreakdown': { NativePriceBreakdown: () => null }, './NativeRoutingAttribution': { NativeRoutingAttribution: native },
            '../../lib/apiClient': { apiClient: async () => ({ data: quote(inspection) }) }, '../../lib/tradeMarketplace': { money: () => '£50.00' }, './MarketplaceFields': fields }).NativeQuotation;
        const tree = await render(t, Component, { provider: provider(inspection), initial: { collectionPostcode: 'B1 1AA', destinationPostcode: 'B2 2AA', vehicleType: 'CAR', vehicleCondition: 'RUNNING', packageId: 'package' }, onBooked() {} });
        await act(async () => { tree.root.findAllByType('Button').find(node => node.props.label === 'Calculate price').props.onPress(); });
        const value = text(tree.toJSON()); assert.equal(value.split('Google Maps').length - 1, 1);
        if (inspection) { assert.match(value, /Address verification by Google Maps/); assert.doesNotMatch(value, /Road distance/); }
        else assert.match(value, /Road distance: 12.3 miles\./);
    });
}
