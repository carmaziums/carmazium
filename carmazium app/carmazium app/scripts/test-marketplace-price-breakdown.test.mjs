import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const money = p => '£' + (p / 100).toFixed(2);
const text = node => typeof node === 'string' || typeof node === 'number' ? String(node) : node?.children?.map(text).join('') || '';
function load(platform) {
    const file = platform === 'web' ? '../../../src/components/tradexchange/marketplace/QuotationPriceBreakdown.tsx' : '../src/components/marketplace/NativePriceBreakdown.tsx';
    const modules = { react: React, 'react-native': { Text: 'Text', View: 'View' },
        '@/lib/tradeMarketplace': { money }, '../../lib/tradeMarketplace': { money }, './MarketplaceFields': { marketStyles: { body: { fontSize: 16, lineHeight: 24, color: '#111827' } } } };
    const exports = {};
    runInNewContext(ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true, target: ts.ScriptTarget.ES2022 } }).outputText,
        { exports, React, require: name => { assert.ok(name in modules, name); return modules[name]; } });
    return exports[platform === 'web' ? 'QuotationPriceBreakdown' : 'NativePriceBreakdown'];
}
function price(timing = 'BEFORE_MINIMUM') {
    const before = timing === 'BEFORE_MINIMUM';
    return { currency: 'GBP', pricingVersion: 'v1', servicePence: 1000, basePence: 500, minimumPence: 2000,
        charges: [{ id: 'size', label: 'Large vehicle', amountPence: 300, minimumIncludes: true }, { id: 'toll', label: 'Toll', amountPence: 200, minimumIncludes: false }],
        discounts: [{ id: 'loyalty', label: 'Loyalty', amountPence: 250 }], discountPence: 250, discountTiming: timing,
        minimumAdjustmentPence: before ? 450 : 200, subtotalPence: before ? 2200 : 1950, tax: { mode: 'EXCLUSIVE', basisPoints: 2000 },
        taxPence: before ? 440 : 390, grossPence: before ? 2640 : 2340 };
}
async function render(t, platform, value, extra = {}) {
    let renderer;
    await act(async () => { renderer = create(React.createElement(load(platform), { price: value, ...extra })); });
    t.after(async () => act(async () => renderer.unmount()));
    const rows = platform === 'web' ? renderer.root.findAllByType('dt').map(dt => ({ label: text(dt), amount: text(dt.parent.findByType('dd')) }))
        : renderer.root.findAllByType('Text').map(node => { const value = text(node), at = value.lastIndexOf(': '); return { label: value.slice(0, at), amount: value.slice(at + 2) }; }).filter(row => !row.label.startsWith('Minimum booking charge (price floor)'));
    return { renderer, rows, all: text(renderer.toJSON()) };
}

for (const platform of ['web', 'native']) {
    for (const timing of ['BEFORE_MINIMUM', 'AFTER_MINIMUM']) test(platform + ' reconciles server item amounts in ' + timing + ' order', async t => {
        const value = price(timing), original = JSON.stringify(value), before = timing === 'BEFORE_MINIMUM';
        const h = await render(t, platform, value);
        const lines = [
            { label: 'Mileage / service charge', amount: '£10.00' },
            { label: 'Base / call-out', amount: '£5.00' },
            { label: 'Large vehicle (counts towards minimum)', amount: '£3.00' },
            ...(before ? [{ label: 'Discount: Loyalty', amount: '−£2.50' }] : []),
            { label: 'Minimum charge adjustment', amount: before ? '£4.50' : '£2.00' },
            { label: 'Toll (added after minimum)', amount: '£2.00' },
            ...(!before ? [{ label: 'Discount: Loyalty', amount: '−£2.50' }] : []),
            { label: 'Subtotal before VAT', amount: before ? '£22.00' : '£19.50' },
            { label: 'VAT', amount: before ? '£4.40' : '£3.90' },
            { label: 'Total', amount: before ? '£26.40' : '£23.40' },
        ];
        assert.deepEqual(h.rows, lines);
        const additions = h.rows.filter(row => !['Subtotal before VAT', 'Total'].includes(row.label));
        const pennies = additions.reduce((sum, row) => sum + Math.round(Number(row.amount.replace('−', '-').replace('£', '')) * 100), 0);
        assert.equal(pennies, value.grossPence);
        assert.equal(JSON.stringify(value), original, 'display must not mutate the quotation');
    });
    test(platform + ' shows inclusive VAT as included without increasing the stored total', async t => {
        const value = { ...price(), tax: { mode: 'INCLUSIVE', basisPoints: 2000 }, taxPence: 367, grossPence: 2200 };
        const h = await render(t, platform, value);
        assert.deepEqual(h.rows.slice(-3), [{ label: 'Subtotal (VAT included)', amount: '£22.00' }, { label: 'VAT included in subtotal', amount: '£3.67' }, { label: 'Total', amount: '£22.00' }]);
    });
    test(platform + ' uses exact supplied totals rather than recalculating on the client', async t => {
        const h = await render(t, platform, { ...price(), subtotalPence: 23456, grossPence: 34567 });
        assert.equal(h.rows.find(row => row.label === 'Subtotal before VAT').amount, '£234.56');
        assert.equal(h.rows.find(row => row.label === 'Total').amount, '£345.67');
    });
    test(platform + ' itemises the customer charge once and includes it in the total', async t => {
        const h = await render(t, platform, { ...price(), customerChargePolicy:'CUSTOMER_SERVICE_3_V1',
            supplierPricePence:10000, customerServiceChargePence:300, grossPence:10300 });
        assert.match(h.all,/refund the same proportion/);
        assert.deepEqual(h.rows.slice(-3), [
            {label:'Service price including any VAT', amount:'£100.00'},
            {label:'Customer service charge (3%)', amount:'£3.00'},
            {label:'Total', amount:'£103.00'},
        ]);
    });
    test(platform + ' keeps older unadjusted quotations readable', async t => {
        const value = { servicePence: 2000, basePence: 500, minimumAdjustmentPence: 0, subtotalPence: 2500, tax: { mode: 'NONE' }, taxPence: 0, grossPence: 2500 };
        const h = await render(t, platform, value, { serviceLabel: 'Package price' });
        assert.equal(h.rows[0].label, 'Package price');
        assert.equal(h.rows.filter(row => row.label.startsWith('Discount')).length, 0);
        assert.doesNotMatch(h.all, /NaN|undefined/);
        assert.equal(h.rows.at(-1).amount, '£25.00');
    });
    test(platform + ' treats provider labels as text and preserves duplicate-looking items independently', async t => {
        const value = price(); value.charges[0].label = '<script>alert(1)</script>';
        value.charges[1].label = value.charges[0].label;
        const h = await render(t, platform, value);
        assert.equal(h.renderer.root.findAllByType('script').length, 0);
        assert.equal(h.rows.filter(row => row.label.startsWith('<script>')).length, 2);
        assert.match(h.all, /<script>alert\(1\)<\/script>/);
    });
    test(platform + ' displays an aggregate legacy discount only when no itemisation exists', async t => {
        const value = { ...price('AFTER_MINIMUM'), discounts: undefined };
        const h = await render(t, platform, value);
        assert.deepEqual(h.rows.filter(row => row.label.startsWith('Discount')), [{ label: 'Discount', amount: '−£2.50' }]);
    });
    test(platform + ' avoids duplicating the total inside comparison cards', async t => {
        const h = await render(t, platform, price(), { showTotal: false });
        assert.equal(h.rows.filter(row => row.label === 'Total').length, 0);
        assert.equal(h.rows.filter(row => row.label === 'VAT').length, 1);
        assert.equal(h.rows.filter(row => row.label === 'Base / call-out').length, 1);
    });
}
