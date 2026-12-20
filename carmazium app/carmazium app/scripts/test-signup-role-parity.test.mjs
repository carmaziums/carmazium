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
    const store = { isLoading: false, signup: async (...args) => calls.push(['email', args[3], args[2]]) };
    const mocks = {
      react: React,
      'react-native': { Platform: { OS: os }, StyleSheet: { create: x => x },
        View: 'View', Text: 'Text', TextInput: 'Input', TouchableOpacity: 'Press',
        Keyboard: { dismiss: () => {} }, ScrollView: 'Scroll', StatusBar: 'Status', ActivityIndicator: 'Spinner' },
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
    const buttons = () => tree.root.findAllByType('Press');
    const radios = () => buttons().filter(b => b.props.accessibilityRole === 'radio');
    const toggle = () => buttons().find(b => b.props.accessibilityLabel === 'Account Type');
    const tap = b => act(async () => { await b.props.onPress(); });
    const cta = () => tree.root.findByType('CTA');
    const social = name => buttons().find(b => b.findAllByType('Text').some(t => t.children.includes(name)));
    const content = child => typeof child === 'string' ? child : child.children.map(content).join('');
    const text = () => tree.root.findAllByType('Text').map(content).join(' ');
    const change = async index => {
      if (!toggle().props.accessibilityState.expanded) await tap(toggle());
      await tap(radios()[index]);
      assert.equal(toggle().props.accessibilityState.expanded, false);
      assert.equal(radios().length, 0);
    };
    const labels = ['Personal Account', 'Dealer / Sole Trader / Partner Account'];
    try {
      assert.equal(toggle().props.accessibilityValue.text, labels[1]);
      assert.equal(cta().props.disabled, true);
      for (const field of tree.root.findAllByType('Input')) assert.equal(field.props.value, '');
      await tap(toggle());
      assert.equal(radios()[1].props.accessibilityState.checked, true);
    } finally { await act(async () => tree.unmount()); }

    await act(async () => { tree = create(React.createElement(exports.SignupScreen, { navigation: {} })); });
    try {
      const prompt = 'Select your account type...';
      assert.equal(toggle().props.accessibilityValue.text, prompt);
      assert.equal(radios().length, 0);
      assert.equal(cta().props.label, 'Create Account');
      for (const copy of [prompt, 'Create Account', 'Log In',
        'Choose Personal Account, or Dealer / Sole Trader / Partner Account for motor trade and business use',
        'Please verify an email/password signup within 30 days. Unused, unverified signups are then automatically removed; you can register again.',
      ]) assert.ok(web.includes(copy) && text().includes(copy), copy);
      assert.doesNotMatch(text(), /Buyer \/ Seller|I AM A/);
      const inputs = tree.root.findAllByType('Input');
      assert.deepEqual(inputs.slice(0, 4).map(i => i.props.placeholder), ['John', 'Doe', 'john@example.com', 'Create a password']);
      await act(async () => inputs.forEach((input, i) =>
        input.props.onChangeText([' Test ', ' Person ', 'test@example.invalid', 'example-test', 'example-test'][i])));
      const terms = buttons().find(b => b.findAllByType('Text').some(t => t.children.includes('Terms & Conditions')));
      assert.equal(terms.props.accessibilityRole, 'checkbox');
      assert.equal(terms.props.accessibilityState.checked, false);
      await tap(terms);
      assert.equal(terms.props.accessibilityState.checked, true);
      assert.equal(cta().props.disabled, true);
      await tap(cta());
      await tap(social('Google'));
      await tap(social('Apple'));
      assert.deepEqual(calls, [], 'An undecided signup must never become a personal account');
      if (!toggle().props.accessibilityState.expanded) await tap(toggle());
      assert.equal(radios().length, 2);
      for (const [index, label] of labels.entries()) {
        const radio = radios()[index];
        assert.equal(radio.props.accessibilityState.checked, false);
        assert.equal(radio.props.style[0].width, '100%');
        const lines = radio.findAllByType('Text');
        for (const line of lines) assert.ok(!line.props.numberOfLines);
        const [title, hint] = lines.map(t => t.children.join(''));
        assert.equal(title, label);
        assert.ok(web.includes('label: "' + title + '"') && web.includes('sub: "' + hint + '"'));
        assert.equal(radio.props.accessibilityLabel, title + '. ' + hint);
      }
      await change(1);
      assert.match(text(), /Sole traders do not need Companies House registration/);
      const review = () => buttons().find(b => b !== terms && b.props.accessibilityRole === 'checkbox');
      assert.equal(Boolean(review()), agreement);
      assert.equal(cta().props.disabled, agreement);
      if (agreement) {
        await tap(social('Google'));
        await tap(social('Apple'));
        assert.deepEqual(calls, [], 'Neither provider may start before agreement review');
        await tap(review());
      }
      for (const [index, role] of [[1, 'DEALER'], [0, 'BUYER']]) {
        await change(index);
        assert.equal(toggle().props.accessibilityValue.text, labels[index]);
        await tap(toggle());
        assert.equal(radios()[index].props.accessibilityState.selected, true);
        assert.equal(radios()[index].props.accessibilityState.checked, true);
        assert.equal(radios()[1-index].props.accessibilityState.checked, false);
        await tap(toggle());
        assert.equal(cta().props.disabled, false);
        await tap(cta());
        await tap(social('Google'));
        await tap(social('Apple'));
        assert.deepEqual(calls.splice(0), [['email', role, 'Test Person'], ['google', role], ['apple', role]]);
      }
      await change(1);
      assert.equal(cta().props.disabled, agreement, 'Re-selecting dealer requires fresh review');
    } finally { await act(async () => tree.unmount()); }
  });
}
