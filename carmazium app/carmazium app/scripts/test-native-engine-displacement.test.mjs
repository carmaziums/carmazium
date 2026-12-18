import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const read = path => readFileSync(new URL('../src/' + path, import.meta.url), 'utf8');
function load(source, modules = {}) {
  const exports = {};
  const code = ts.transpileModule(source, { compilerOptions: {
    jsx: ts.JsxEmit.React, module: ts.ModuleKind.CommonJS, esModuleInterop: true,
    target: ts.ScriptTarget.ES2022,
  } }).outputText;
  runInNewContext(code, { exports, require: name => {
    assert.ok(name in modules, name);
    return modules[name];
  } });
  return exports;
}
const native = load(read('lib/engineDisplacement.ts'));
const web = load(readFileSync(new URL('../../../src/lib/engineDisplacement.ts', import.meta.url), 'utf8'));
const values = [undefined, null, 0, -1, NaN, Infinity, -Infinity, '1998', {}, [], 0.6, 1, 2, 10, 10.1, 125, 999, 1598, 1998, 3000];

test('native engine-unit interpretation matches the website without guessing or mutating legacy values', () => {
  for (const value of values) {
    assert.equal(native.engineDisplacementCc(value), web.engineDisplacementCc(value));
    assert.equal(native.formatEngineDisplacement(value), web.formatEngineDisplacement(value));
  }
  assert.equal(native.engineDisplacementCc(2), null);
  assert.equal(native.formatEngineDisplacement(2), 'Awaiting confirmation');
  assert.equal(native.formatEngineDisplacement(10), 'Awaiting confirmation');
  assert.equal(native.formatEngineDisplacement(1998), '1998 cc');
  assert.equal(native.formatEngineDisplacement('1998'), null);
});

function parse(path) {
  return ts.createSourceFile(path, read(path), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
}
function find(ast, predicate) {
  const matches = [];
  function visit(node) {
    if (predicate(node)) matches.push(node);
    ts.forEachChild(node, visit);
  }
  visit(ast);
  assert.ok(matches.length, 'Expected the production engine binding');
  return matches;
}

test('retail performance text preserves power while refusing an ambiguous litre conversion', () => {
  const ast = parse('screens/vehicle/VehicleDetailScreen.tsx');
  const declaration = find(ast, node => ts.isVariableStatement(node) && node.declarationList.declarations.some(item => item.name.getText(ast) === 'SPEC_GROUPS'))[0];
  const { groups } = load(`import { formatEngineDisplacement } from 'engine'; ${declaration.getText(ast)}; export const groups = SPEC_GROUPS;`, { engine: native });
  const engineText = listing => groups.find(group => group.title === 'PERFORMANCE').rows(listing).find(row => row.label === 'Engine').value;
  assert.equal(engineText({ engineSize: 2, bhp: 150 }), 'Awaiting confirmation · 150 bhp');
  assert.equal(engineText({ engineSize: 1998, bhp: 150 }), '1998 cc · 150 bhp');
  assert.equal(engineText({ engineSize: null, bhp: 150 }), '150 bhp');
  assert.equal(engineText({ engineSize: 0 }), null);
});

test('buyer vehicle facts render confirmed cc or the pending-confirmation message and omit invalid values', async () => {
  const { BuyerVehicleFacts } = load(read('components/BuyerVehicleFacts.tsx'), {
    react: React, './ListingText': { ListingText: 'Text' },
    'react-native': { View: 'View', TouchableOpacity: 'Button', StyleSheet: { create: value => value }, Linking: {} },
    '@/components/BrandIcon': { Ionicons: 'Icon' }, '../constants/colors': { Colors: {} },
    '../constants/typography': { FontFamily: {} }, '../lib/engineDisplacement': native,
  });
  let tree;
  for (const engineSize of [2, 10, 1998, 0, null, NaN]) {
    const record = Object.freeze({ engineSize });
    await act(async () => {
      const element = React.createElement(BuyerVehicleFacts, { record });
      if (tree) tree.update(element);
      else tree = create(element);
    });
    const text = tree.root.findAllByType('Text').map(node => node.children.join(''));
    const expected = native.formatEngineDisplacement(engineSize);
    assert.equal(text.includes('Engine displacement'), expected !== null);
    if (expected !== null) assert.ok(text.includes(expected));
    assert.ok(Object.is(record.engineSize, engineSize));
  }
  await act(async () => tree.unmount());
});

test('auction and import previews use the same guarded engine display', () => {
  const auction = parse('screens/vehicle/AuctionDetailScreen.tsx');
  const row = find(auction, node => ts.isArrayLiteralExpression(node) && node.elements[0]?.text === 'Engine')[0];
  const preview = parse('components/ImportListingModal.tsx');
  const chip = find(preview, node => ts.isCallExpression(node) && node.expression.getText(preview) === 'fmtSpec' && node.arguments[0]?.text === 'Engine')[0];
  const { auctionValue, importValue } = load(`
    import { formatEngineDisplacement } from 'engine';
    export const auctionValue = engineSize => { const auction = { listing: { engineSize } }; return ${row.elements[1].getText(auction)}; };
    export const importValue = engineSize => { const preview = { engineSize }; return ${chip.arguments[1].getText(preview)}; };
  `, { engine: native });
  for (const value of values) {
    assert.equal(auctionValue(value), native.formatEngineDisplacement(value));
    assert.equal(importValue(value), native.formatEngineDisplacement(value));
  }
});

test('saved dealer purchase details do not publish guessed engine units', () => {
  const ast = parse('screens/main/DealerPurchaseDetailScreen.tsx');
  const variable = find(ast, node => ts.isVariableStatement(node) && node.declarationList.declarations.some(item => item.name.getText(ast) === 'engineDisplacement'))[0];
  const node = find(ast, node => ts.isJsxExpression(node) && node.expression && ts.isBinaryExpression(node.expression) &&
    ts.isJsxSelfClosingElement(node.expression.right) && node.expression.right.tagName.getText(ast) === 'LabelValue' &&
    node.expression.right.attributes.properties.some(prop => prop.name?.getText(ast) === 'label' && prop.initializer?.text === 'Engine'))[0];
  const { render } = load(`
    import React from 'react'; import { formatEngineDisplacement } from 'engine';
    const LabelValue = 'Value';
    export function render(engineSize) { const r = { engineSize }; ${variable.getText(ast)} return <>${node.getText(ast)}</>; }
  `, { react: React, engine: native });
  assert.equal(render(2).props.children.props.value, 'Awaiting confirmation');
  assert.equal(render(1998).props.children.props.value, '1998 cc');
  assert.equal(render(null).props.children, false);
});
