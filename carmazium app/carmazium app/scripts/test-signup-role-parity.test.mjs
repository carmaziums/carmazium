import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const source = read('../src/screens/auth/SignupScreen.tsx');
const web = read('../../../src/app/auth/signup/page.tsx');
const compiled = ts.transpileModule(source, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true, target: ts.ScriptTarget.ES2022,
}}).outputText;

for (const os of ['android', 'ios']) for (const agreement of [true, false]) {
  test(os + ' agreement=' + agreement + ' signup matches the website and passes the chosen role to email and social signup', async () => {
    const calls = [];
    const store = { isLoading: false, signup: async (...args) => calls.push(['email', args[3]]) };
    const mocks = {
      react: React,
      'react-native': { Platform: { OS: os }, StyleSheet: { create: x => x },
        View: 'View', Text: 'Text', TextInput: 'Input', TouchableOpacity: 'Press',
        ScrollView: 'Scroll', StatusBar: 'Status', ActivityIndicator: 'Spinner' },
      'expo-linear-gradient': { LinearGradient: 'Gradient' },
      'expo-linking': {},
      '@/components/BrandIcon': { Ionicons: 'Icon', GoogleIcon: 'Google', AppleIcon: 'Apple' },
      '../../store/authStore': { useAuthStore: select => select(store) },
      '../../lib/nativeOAuth': { signInWithNativeOAuth: async (...args) => calls.push(args) },
      '../../components/PrimaryCTA': { PrimaryCTA: 'CTA' },
      '../../components/KeyboardStickyView': { KeyboardStickyView: 'Sticky' },
      '../../components/ui/ErrorBanner': { ErrorBanner: 'ErrorBanner' },
      '../../components/IconButton': { IconButton: 'IconButton' },
      '../../constants/colors': { Colors: {} },
      '../../constants/typography': { FontFamily: {}, FontSize: {} },
      '../../constants/spacing': { Radius: {}, Elevation: {} },
    };
    const exports = {};
    runInNewContext(compiled, { exports, require: id => mocks[id],
      process: { env: { EXPO_PUBLIC_PARTNER_AGREEMENT_SIGNING_ENABLED: String(agreement) } } });
    let tree;
    await act(async () => { tree = create(React.createElement(exports.SignupScreen, {
      navigation: {}, route: { params: { initialRole: 'DEALER' } },
    })); });
    try {
      const radios = tree.root.findAllByType('Press').filter(b => b.props.accessibilityRole === 'radio');
      assert.equal(radios[1].props.accessibilityState.checked, true);
      for (const field of tree.root.findAllByType('Input')) assert.equal(field.props.value, '');
      assert.equal(tree.root.findByType('CTA').props.disabled, true);
    } finally { await act(async () => tree.unmount()); }
    await act(async () => { tree = create(React.createElement(exports.SignupScreen, { navigation: {} })); });
    try {
      const buttons = () => tree.root.findAllByType('Press');
      const radios = () => buttons().filter(b => b.props.accessibilityRole === 'radio');
      const tap = b => act(async () => { await b.props.onPress(); });
      const cta = () => tree.root.findByType('CTA');
      const social = name => buttons().find(b => b.findAllByType('Text').some(t => t.children.includes('CONTINUE WITH ' + name)));
      assert.equal(radios().length, 2);
      assert.equal(radios()[0].props.accessibilityState.checked, true);
      for (const [index, label] of ['Personal Account', 'Dealer / Sole Trader / Partner Account'].entries()) {
        assert.equal(radios()[index].props.style[0].width, '100%');
        for (const line of radios()[index].findAllByType('Text')) {
          assert.ok(!line.props.numberOfLines, 'Account descriptions must wrap without truncation');
        }
        const [title, hint] = radios()[index].findAllByType('Text').map(t => t.children.join(''));
        assert.equal(title, label);
        assert.ok(web.includes('label: "' + title + '"') && web.includes('sub: "' + hint + '"'));
        assert.equal(radios()[index].props.accessibilityLabel, title + '. ' + hint);
      }
      await tap(radios()[1]);
      await act(async () => tree.root.findAllByType('Input').forEach((input, i) =>
        input.props.onChangeText(['Test', 'test@example.invalid', 'example-test', 'example-test'][i])));
      const terms = buttons().find(b => b.findAllByType('Text').some(t => t.children.includes('Terms')));
      assert.equal(terms.props.accessibilityRole, 'checkbox');
      assert.equal(terms.props.accessibilityState.checked, false);
      await tap(terms);
      assert.equal(terms.props.accessibilityState.checked, true);
      const review = buttons().find(b => b !== terms && b.props.accessibilityRole === 'checkbox');
      assert.equal(Boolean(review), agreement);
      assert.equal(cta().props.disabled, agreement);
      if (agreement) {
        await tap(social('GOOGLE'));
        await tap(social('APPLE'));
        assert.deepEqual(calls, [], 'Neither provider may start before agreement review');
        await tap(review);
      }
      for (const [index, role] of [[1, 'DEALER'], [0, 'BUYER']]) {
        await tap(radios()[index]);
        assert.equal(radios()[index].props.accessibilityState.selected, true);
        assert.equal(radios()[index].props.accessibilityState.checked, true);
        assert.equal(radios()[1-index].props.accessibilityState.checked, false);
        assert.equal(cta().props.disabled, false);
        await tap(cta());
        await tap(social('GOOGLE'));
        await tap(social('APPLE'));
        assert.deepEqual(calls.splice(0), [['email', role], ['google', role], ['apple', role]]);
      }
    } finally { await act(async () => tree.unmount()); }
  });
}
