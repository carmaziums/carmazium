import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
function compile(path, modules = {}) {
  const exports = {};
  const code = ts.transpileModule(read(path), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true },
  }).outputText;
  runInNewContext(code, { exports, Intl, require(name) {
    assert.ok(name in modules, `Unexpected module: ${name}`);
    return modules[name];
  } });
  return exports;
}
const plain = value => JSON.parse(JSON.stringify(value));
const fee = compile('../src/lib/dealerFeeComparison.ts');
const webFee = compile('../../../src/lib/dealerFeeComparison.ts');
const breakEven = compile('../src/lib/dealerBreakEven.ts');
const webBreakEven = compile('../../../src/lib/dealerBreakEven.ts');
const pricing = compile('../src/constants/pricing.ts');
const rn = {
  View: 'View', Text: 'Text', TextInput: 'TextInput', ScrollView: 'ScrollView', TouchableOpacity: 'TouchableOpacity',
  ActivityIndicator: 'ActivityIndicator', Linking: { openURL() { throw Error('Calculator must not open a website'); } },
  StyleSheet: { create: value => value },
};
const nativePage = compile('../src/components/NativePage.tsx', {
  react: React, 'react-native': rn,
  './WebsiteTopBar': { WebsiteTopBar: 'WebsiteTopBar' },
  'react-native-safe-area-context': { useSafeAreaInsets: () => ({ bottom: 0 }) },
  '../constants/colors': { Colors: {} }, '../constants/typography': { FontFamily: {} },
});
const calculators = compile('../src/components/DealerCalculators.tsx', {
  react: React, 'react-native': rn, './Button': { Button: 'Button' }, './NativePage': nativePage,
  '../constants/colors': { Colors: {} }, '../constants/pricing': pricing,
  '../constants/spacing': { Radius: {}, Spacing: {} },
  '../constants/typography': { FontFamily: {}, Type: {}, TextPresets: {} },
  '../lib/dealerFeeComparison': fee, '../lib/dealerBreakEven': breakEven,
});
const text = tree => tree.root.findAllByType('Text').map(node => node.children.filter(child => typeof child === 'string').join('')).join('\n');
const input = (tree, label) => tree.root.findAllByType('TextInput').find(node => node.props.accessibilityLabel === label);
const result = (tree, label) => tree.root.findAllByType('View').find(node => node.props.accessibilityLabel?.startsWith(label + ':'))?.props.accessibilityLabel;
const change = (tree, label, value) => act(async () => input(tree, label).props.onChangeText(value));

test('native calculation helpers remain exact copies of current web helpers', () => {
  for (const name of ['dealerFeeComparison', 'dealerBreakEven']) {
    assert.equal(read(`../src/lib/${name}.ts`), read(`../../../src/lib/${name}.ts`));
  }
  const webPricing = compile('../../../src/lib/pricingConfig.ts');
  assert.equal(pricing.PRICING.marketplace.auction.buyerFee, webPricing.PRICING.marketplace.auction.buyerFee);
});

test('fee parsing and comparison match web at blank, decimal, zero and upper boundaries', () => {
  for (const value of ['', '0', '0.01', '125', '125.00', '450.55', '100000', '100000.01', '-1', '.5', '1.001', '1e3', '1,000', ' 20.1 ', 'Infinity']) {
    assert.equal(fee.parseFeePence(value), webFee.parseFeePence(value), value);
  }
  for (const value of ['', '0', '1', '10000', '10001', '1.5', '-1', '1e3', ' 20 ']) {
    assert.equal(fee.parsePurchaseCount(value), webFee.parsePurchaseCount(value), value);
  }
  for (const [other, count, ours] of [[45000, 20, 12500], [10000, 20, 12500], [12500, 20, 12500], [0, 0, 12500], [10_000_000, 10000, 12500], [10_000_001, 1, 12500], [1, NaN, 12500]]) {
    assert.deepEqual(plain(fee.compareDealerFees(other, count, ours)), plain(webFee.compareDealerFees(other, count, ours)));
  }
});

test('dealer savings updates locally and does not advertise savings when the other fee is lower', async () => {
  let tree;
  await act(async () => { tree = create(React.createElement(calculators.DealerSavingsCalculator)); });
  assert.equal(result(tree, 'Monthly potential savings'), 'Monthly potential savings: £6,500');
  assert.equal(result(tree, 'Annual potential savings'), 'Annual potential savings: £78,000');
  assert.ok(text(tree).includes('Not Motorway rates.'));
  await change(tree, 'Your total buyer fee (£)', '100');
  assert.equal(result(tree, 'Monthly additional cost'), 'Monthly additional cost: £500');
  assert.equal(result(tree, 'Monthly potential savings'), undefined);
  assert.ok(text(tree).includes('Your entered fee is lower. CarMazium would cost more'));
  await change(tree, 'Your total buyer fee (£)', '125');
  assert.ok(text(tree).includes('No fee difference for these inputs.'));
  await change(tree, 'Vehicles purchased per month', '0');
  assert.equal(result(tree, 'CarMazium × monthly purchases'), 'CarMazium × monthly purchases: £0');
  await change(tree, 'Your total buyer fee (£)', '');
  assert.equal(result(tree, 'Monthly potential savings'), undefined);
  assert.ok(text(tree).includes('Enter a valid fee and whole monthly purchase volume'));
  await change(tree, 'Your total buyer fee (£)', '100000.01');
  assert.ok(text(tree).includes('Enter £0 to £100,000'));
  assert.ok(input(tree, 'Your total buyer fee (£)').props.accessibilityHint.includes('£100,000'));
  await change(tree, 'Vehicles purchased per month', '1.5');
  assert.ok(input(tree, 'Vehicles purchased per month').props.accessibilityHint.includes('whole number'));
  for (const caveat of ['exclude optional delivery', 'No guarantee of stock', 'Account-specific grants are not modelled', 'Check invoice VAT treatment']) assert.ok(text(tree).includes(caveat));
  await act(async () => tree.unmount());
});

test('break-even calculations match web for fractional pennies, ceilings and invalid inputs', () => {
  const cases = [
    ['6000', '750', '3000'], ['0.07', '0.01', '0'], ['100', '33.33', '0'], ['0', '1', '0'],
    ['100', '0', '0'], ['100', '-1', '0'], ['-1', '100', '0'], ['100', '100', '-1'],
    ['', '100', '0'], ['100.001', '1', '0'], ['1e3', '1', '0'], ['90071992547409.91', '.01', '.01'],
  ];
  for (const [monthlyFixedCosts, contributionPerSale, targetMonthlySurplus] of cases) {
    const values = { monthlyFixedCosts, contributionPerSale, targetMonthlySurplus };
    assert.deepEqual(plain(breakEven.calculateDealerBreakEven(values)), plain(webBreakEven.calculateDealerBreakEven(values)));
  }
  assert.equal(breakEven.calculateDealerBreakEven({ monthlyFixedCosts: '0.07', contributionPerSale: '0.01', targetMonthlySurplus: '0' }).breakEvenSales, 7);
});

test('the native article calculator shows errors, retains entered values and resets its example', async () => {
  let tree;
  await act(async () => { tree = create(React.createElement(calculators.DealerBreakEvenCalculator)); });
  assert.ok(result(tree, 'Break-even sales per month').startsWith('Break-even sales per month: 8 cars'));
  assert.ok(result(tree, 'Sales to reach your surplus target').startsWith('Sales to reach your surplus target: 12 cars'));
  await change(tree, 'Monthly fixed costs (£)', '0.07');
  await change(tree, 'Contribution per completed sale (£)', '0.01');
  await change(tree, 'Target monthly surplus (£)', '0');
  assert.ok(result(tree, 'Break-even sales per month').startsWith('Break-even sales per month: 7 cars'));
  await change(tree, 'Contribution per completed sale (£)', '0');
  assert.equal(result(tree, 'Break-even sales per month'), undefined);
  assert.ok(text(tree).includes('Contribution must be above £0.'));
  assert.ok(input(tree, 'Contribution per completed sale (£)').props.accessibilityHint.includes('Contribution must be above £0.'));
  assert.equal(input(tree, 'Monthly fixed costs (£)').props.value, '0.07');
  await act(async () => tree.root.findByType('Button').props.onPress());
  assert.equal(input(tree, 'Monthly fixed costs (£)').props.value, '6000');
  assert.ok(result(tree, 'Sales to reach your surplus target').startsWith('Sales to reach your surplus target: 12 cars'));
  for (const caveat of ['Count each expense once', 'planning targets, not a sales forecast or take-home profit', 'stock capacity, demand and cash flow']) assert.ok(text(tree).includes(caveat));
  await act(async () => tree.unmount());
});

test('only the matching published article displays the native break-even calculator', async () => {
  const slug = 'used-car-dealer-break-even-calculator-uk-monthly-sales-target';
  const requests = [];
  const information = compile('../src/screens/main/NativeInformationScreens.tsx', {
    react: React, 'react-native': rn, 'expo-image': { Image: 'Image' },
    '../../components/NativePage': nativePage, '../../components/NativeRichContent': { NativeRichContent: 'RichContent' },
    '../../components/Button': { Button: 'Button' }, '../../data/nativeDocuments': { nativeDocuments: {}, nativePartners: [] },
    '../../components/DealerCalculators': calculators,
    '../../lib/apiClient': { apiClient: async path => { requests.push(path); const id = decodeURIComponent(path.slice('/blog/'.length)); return { data: { id, slug: id, title: 'Synthetic article', content: 'Article body' } }; } },
    './BlogScreen': { BlogScreen: 'BlogScreen' }, './CarBodyGuideScreen': { CarBodyGuideScreen: 'CarBodyGuideScreen' },
  });
  let tree;
  await act(async () => { tree = create(React.createElement(information.BlogArticleScreen, { route: { params: { slug } } })); });
  assert.equal(tree.root.findAllByType(calculators.DealerBreakEvenCalculator).length, 1);
  assert.equal(tree.root.findByType('RichContent').props.html, 'Article body');
  await act(async () => tree.update(React.createElement(information.BlogArticleScreen, { route: { params: { slug: 'other-guide' } } })));
  assert.equal(tree.root.findAllByType(calculators.DealerBreakEvenCalculator).length, 0);
  assert.deepEqual(requests, [`/blog/${slug}`, '/blog/other-guide']);
  await act(async () => tree.unmount());
});
