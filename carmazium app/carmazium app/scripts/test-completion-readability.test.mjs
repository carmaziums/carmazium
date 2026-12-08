import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
function compile(path, modules = {}) {
  const exports = {};
  const source = readFileSync(new URL('../src/' + path, import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true, target: ts.ScriptTarget.ES2022 } }).outputText;
  runInNewContext(code, { exports, setTimeout, clearTimeout, require: name => {
    assert.ok(Object.hasOwn(modules, name), 'Unexpected dependency: ' + name);
    return modules[name];
  } });
  return exports;
}
const flatten = style => Object.assign({}, ...[style].flat(Infinity).filter(Boolean));
function luminance(hex) {
  assert.match(hex, /^#[0-9a-f]{6}$/i, 'Expected opaque palette colour');
  const rgb = hex.slice(1).match(/../g).map(v => parseInt(v, 16) / 255).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
}
function contrast(a, b) {
  const values = [luminance(a), luminance(b)].sort((a,b) => b-a);
  return (values[0] + 0.05) / (values[1] + 0.05);
}
function background(node) {
  for (let current=node; current; current=current.parent) {
    const style=flatten(current.props.style);
    assert.ok(style.opacity === undefined || style.opacity === 1, 'Do not fade required instructions or disabled labels');
    if (style.backgroundColor) return style.backgroundColor;
  }
  throw new Error('No explicit surface behind completion text');
}
for (const theme of ['light', 'dark']) for (const role of ['customer', 'provider']) for (const hasEvidence of [false, true]) {
  test('completion remains readable: ' + theme + '/' + role + '/evidence=' + hasEvidence, async t => {
    const colors=compile('constants/colors.ts'); colors.applyThemePalette(theme);
    const native={ StyleSheet:{create: value=>value}, Linking:{openURL:async()=>{}}, ...Object.fromEntries(['View','Text','TextInput','TouchableOpacity'].map(name=>[name,name])) };
    const {CompletionEvidencePanel}=compile('components/CompletionEvidencePanel.tsx', {
      react:React, 'react-native':native, '../constants/colors':colors,
      'expo-document-picker':{getDocumentAsync:async()=>({canceled:true})},
      '../lib/apiClient':{apiClient:async()=>({data:{entries:hasEvidence?[{id:'fixture',kind:'PHOTO',label:'Synthetic evidence',url:null}]:[],proof:null}})}
    });
    // Deliberately embed in the opposite theme: the component must own a
    // matching surface instead of inheriting an unreadable test/host backdrop.
    let renderer;
    await act(async()=>{renderer=create(React.createElement('View',{style:{backgroundColor:theme==='light'?'#1B2538':'#FFFFFF'}},React.createElement(CompletionEvidencePanel,{jobId:'fixture',status:'IN_PROGRESS',role})));});
    t.after(async()=>act(async()=>renderer.unmount()));
    for(const node of renderer.root.findAll(n=>n.type==='Text' || n.type==='TextInput')) {
      const style=flatten(node.props.style), surface=background(node);
      assert.ok(contrast(style.color,surface)>=4.5,'Text contrast below 4.5:1');
      assert.ok(style.fontSize>=16,'Completion text must remain readable at default scale');
      if(node.type==='TextInput') {
        assert.ok(contrast(node.props.placeholderTextColor,surface)>=4.5,'Placeholder contrast below 4.5:1');
        assert.ok(contrast(style.borderColor,surface)>=3,'Input outline contrast below 3:1');
      }
    }
    for(const node of renderer.root.findAllByType('TouchableOpacity')) {
      const style=flatten(node.props.style);
      assert.ok(style.minHeight>=48,'Completion touch target below 48 dp');
    }
    if(role==='customer' && !hasEvidence) {
      const generate=renderer.root.findAllByType('TouchableOpacity').find(n=>n.findAllByType('Text').some(text=>text.children.includes('Generate completion code')));
      assert.equal(generate.props.disabled,true);
    }
  });
}
