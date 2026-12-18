import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function compile(path, modules) {
  const exports = {};
  const code = ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true },
  }).outputText;
  runInNewContext(code, { exports, Intl, require(name) {
    assert.ok(name in modules, `Unexpected module: ${name}`);
    return modules[name];
  } });
  return exports;
}
const finance = compile('../src/lib/vehicleFinance.ts', { react: React });

test('finance keeps existing illustrative rates and formats pounds including pennies', () => {
  assert.equal(finance.FINANCE_MIN_APR, 9);
  assert.equal(finance.FINANCE_MAX_APR, 49);
  assert.equal(finance.FINANCE_DEFAULT_APR, 19);
  assert.equal(finance.formatFinanceMoney(1234.5), '£1,234.50');
  assert.equal(finance.formatFinanceMoney(0), '£0.00');
});

test('zero interest and fractional prices retain precision until display', () => {
  const result = finance.calculateVehicleFinance(1000.01, 10, 12, 0);
  assert.ok(result);
  assert.equal(result.deposit, 100.001);
  assert.ok(Math.abs(result.monthlyPayment - 75.00075) < 1e-10);
  assert.ok(Math.abs(result.totalPayable - 1000.01) < 1e-10);
  assert.equal(finance.formatFinanceMoney(result.deposit), '£100.00');
  assert.equal(finance.formatFinanceMoney(result.totalPayable), '£1,000.01');
});

test('finance rejects unusable prices/terms and clamps deposits like the website', () => {
  for (const price of [0, -1, NaN, Infinity, -Infinity]) {
    assert.equal(finance.calculateVehicleFinance(price, 10, 48, 19), null);
  }
  for (const term of [0, -1, 1.5, NaN, Infinity]) {
    assert.equal(finance.calculateVehicleFinance(10000, 10, term, 19), null);
  }
  for (const apr of [-1, NaN, Infinity]) {
    assert.equal(finance.calculateVehicleFinance(10000, 10, 48, apr), null);
  }
  assert.equal(finance.calculateVehicleFinance(10000, 75, 48, 19).deposit, 5000);
  assert.equal(finance.calculateVehicleFinance(10000, -10, 48, 19).deposit, 0);
  assert.equal(finance.calculateVehicleFinance(10000, NaN, 48, 19).deposit, 0);
});

test('listing or price changes reset the deposit while keeping chosen term and APR', async () => {
  let current;
  const Capture = ({ id, price }) => { current = finance.useVehicleFinance(id, price); return null; };
  let tree;
  await act(async () => { tree = create(React.createElement(Capture, { id: 'one', price: 10000 })); });
  await act(async () => { current.setDepositPct(40); current.setTermMonths(24); current.setAprPct(9); });
  assert.equal(current.estimate.deposit, 4000);
  await act(async () => { tree.update(React.createElement(Capture, { id: 'two', price: 10000 })); });
  assert.equal(current.depositPct, 10);
  assert.equal(current.estimate.deposit, 1000);
  assert.equal(current.termMonths, 24);
  assert.equal(current.aprPct, 9);
  await act(async () => current.setDepositPct(50));
  await act(async () => { tree.update(React.createElement(Capture, { id: 'two', price: 1234.56 })); });
  assert.equal(current.depositPct, 10);
  assert.equal(finance.formatFinanceMoney(current.estimate.deposit), '£123.46');
  await act(async () => tree.unmount());
});

const web = compile('../../../src/components/features/FinanceCalculator.tsx', {
  react: React,
  'next/link': 'a',
  'lucide-react': { Calculator: 'Icon', HelpCircle: 'Icon', Minus: 'Icon', Plus: 'Icon' },
  '@/lib/apiClient': { apiClient: async () => ({ data: { enabled: true } }) },
});
function textContent(node) {
  if (typeof node === 'string') return node;
  if (!node || typeof node !== 'object') return '';
  return Array.isArray(node) ? node.map(textContent).join('') : textContent(node.children);
}

for (const scenario of [
  { price: 10.2, deposit: 10, term: 48, apr: 19 },
  { price: 0.01, deposit: 0, term: 12, apr: 9 },
  { price: 12345.67, deposit: 50, term: 60, apr: 49 },
  { price: 999999.99, deposit: 20, term: 36, apr: 19 },
]) {
  test(`native results match the actual web calculator for ${JSON.stringify(scenario)}`, async () => {
    let tree;
    await act(async () => { tree = create(React.createElement(web.FinanceCalculator, { vehiclePrice: scenario.price, listingId: 'synthetic-listing' })); });
    const inputs = tree.root.findAllByType('input').filter(input => input.props.type === 'range');
    assert.equal(inputs.length, 2);
    const term = tree.root.findAllByType('button').find(button => button.children.join('') === `${scenario.term}m`);
    assert.ok(term);
    await act(async () => {
      inputs[0].props.onChange({ target: { value: String(scenario.price * scenario.deposit / 100) } });
      term.props.onClick();
      inputs[1].props.onChange({ target: { value: String(scenario.apr) } });
    });
    const result = finance.calculateVehicleFinance(scenario.price, scenario.deposit, scenario.term, scenario.apr);
    assert.ok(result);
    const rendered = textContent(tree.toJSON());
    assert.ok(rendered.includes(`Monthly Payment${finance.formatFinanceMoney(result.monthlyPayment)}`));
    assert.ok(rendered.includes(`Total Payable: ${finance.formatFinanceMoney(result.totalPayable)}`));
    assert.ok(rendered.includes(`Deposit Amount${finance.formatFinanceMoney(result.deposit)}`));
    await act(async () => tree.unmount());
  });
}

test('both source calculators hide an invalid-price estimate', async () => {
  for (const price of [0, -1, NaN, Infinity]) {
    let tree;
    await act(async () => { tree = create(React.createElement(web.FinanceCalculator, { vehiclePrice: price, listingId: 'synthetic-listing' })); });
    assert.equal(tree.toJSON(), null);
    assert.equal(finance.calculateVehicleFinance(price, 10, 48, 19), null);
    await act(async () => tree.unmount());
  }
});
