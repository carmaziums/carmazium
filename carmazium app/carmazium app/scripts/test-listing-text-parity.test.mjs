import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function listingText(file) {
  const exports = {};
  const code = ts.transpileModule(readFileSync(new URL(`../src/components/${file}`, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true },
  }).outputText;
  runInNewContext(code, { exports, require(name) {
    if (name === 'react') return React;
    if (name === 'react-native') return { Text: 'Text' };
    throw Error(`Unexpected module: ${name}`);
  } });
  return exports.ListingText;
}

for (const file of ['ListingText.tsx', 'ListingText.android.tsx']) {
  test(`${file}: vehicle information supports native selection and preserves text props`, async () => {
    const ListingText = listingText(file);
    const onPress = () => {};
    const style = { color: 'red' };
    let tree;
    await act(async () => { tree = create(React.createElement(ListingText, {
      accessibilityLabel: 'Vehicle registration', numberOfLines: 2, onPress, style,
    }, 'AB12 CDE')); });
    const text = tree.root.findByType('Text');
    assert.equal(text.props.selectable, true);
    assert.equal(text.props.accessibilityLabel, 'Vehicle registration');
    assert.equal(text.props.numberOfLines, 2);
    assert.equal(text.props.onPress, onPress);
    assert.equal(text.props.style, style);
    assert.deepEqual(text.children, ['AB12 CDE']);
    await act(async () => { tree.update(React.createElement(ListingText, { selectable: false }, 'Action label')); });
    assert.equal(tree.root.findByType('Text').props.selectable, false);
    await act(async () => tree.unmount());
  });
}

test('generic/iOS text preserves native refs', async () => {
  const ListingText = listingText('ListingText.tsx');
  const ref = React.createRef();
  const nativeHandle = { focus() {} };
  let tree;
  await act(async () => { tree = create(React.createElement(ListingText, { ref }, 'VIN123'), {
    createNodeMock: element => element.type === 'Text' ? nativeHandle : null,
  }); });
  assert.equal(ref.current, nativeHandle);
  await act(async () => tree.unmount());
  assert.equal(ref.current, null);
});
