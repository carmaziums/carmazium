import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const read = file => readFileSync(new URL('../src/' + file, import.meta.url), 'utf8');
const theme = {};
runInNewContext(ts.transpile(read('constants/colors.ts'), {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
}), { exports: theme });

// Read the actual StyleSheet declarations after selecting the startup palette.
function sheet(file, Colors) {
  const source = ts.createSourceFile(file, read(file + '.tsx'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let styles;
  function visit(node) {
    if (ts.isCallExpression(node) && node.expression.getText(source) === 'StyleSheet.create') {
      styles = runInNewContext('(' + node.arguments[0].getText(source) + ')', {
        Colors, FontFamily: {}, FontSize: {}, Radius: {}, Elevation: {}, LetterSpacing: {},
        TextPresets: {}, Spacing: {}, Platform: { select: () => 0 }, StyleSheet: {},
      });
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  assert.ok(styles, file);
  return styles;
}

function rgb(hex) {
  assert.match(hex, /^#[a-f0-9]{6}$/i);
  return hex.slice(1).match(/../g).map(x => parseInt(x, 16));
}

function luminance(channels) {
  const [r, g, b] = channels.map(c => c / 255).map(c =>
    c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function check(label, ink, surface) {
  const a = luminance(rgb(ink)), b = luminance(surface);
  const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  assert.ok(ratio >= 4.5, label + ' contrast ' + ratio.toFixed(2));
}

for (const [mode, palette] of Object.entries(theme.palettes)) {
  const page = rgb(palette.bgPrimary);
  const styles = file => sheet(file, palette);
  test(mode + ' business heading and status on the page, separate from pale cards', () => {
    const dash = styles('components/BusinessDashboardCards');
    for (const name of ['heading', 'business', 'status']) check(name, dash[name].color, page);
    check('card text', dash.text.color, rgb(dash.editor.backgroundColor));
    check('alert heading', dash.title.color, rgb(dash.alerts.backgroundColor));
  });
  test(mode + ' dealer settings and selected navigation', () => {
    const settings = styles('components/DealerServicesNotice');
    check('settings', settings.link.color, rgb(palette.bgCard));
    check('active tab', styles('navigation/TabNavigator').tabLabelActive.color, rgb(palette.bgDropdown));
  });
  test(mode + ' account links and warnings, including the top of the red gradient', () => {
    const [r, g, b, alpha] = palette.accentAlpha08.match(/[\d.]+/g).map(Number);
    const glow = page.map((v, i) => v * (1 - alpha) + [r, g, b][i] * alpha);
    for (const [screen, names] of Object.entries({
      Login: ['titleRed', 'signupLink', 'forgotText', 'guestBtnText'],
      Signup: ['stepIndicator', 'titleRed', 'loginLink', 'fieldError'],
      ResetPassword: ['titleAccent', 'validationError', 'submitError', 'signInBtnText', 'backLink'],
      ForgotPassword: ['titleAccent', 'errorText', 'backToSignInText'],
    })) {
      const s = styles('screens/auth/' + screen + 'Screen');
      for (const name of names) for (const bg of [page, glow]) check(name, s[name].color, bg);
    }
  });
  test(mode + ' verification navigation, session warning and resend countdown', () => {
    const s = styles('screens/auth/VerifyEmailScreen');
    for (const name of ['hint', 'navText', 'alert', 'backBtnText', 'secondaryBtnText']) check(name, s[name].color, page);
    check('warning', s.notVerifiedText.color, page.map((v, i) => v * 0.92 + [255, 170, 0][i] * 0.08));
    assert.equal(s.secondaryBtnDisabled.opacity ?? 1, 1);
    check('countdown', s.secondaryBtnText.color, rgb(s.secondaryBtnDisabled.backgroundColor));
  });
  test(mode + ' primary actions and disabled labels retain solid contrast', () => {
    const cta = styles('components/PrimaryCTA'), button = styles('components/Button');
    assert.equal(cta.disabled.opacity ?? 1, 1);
    check('continue', cta.labelFilled.color, rgb(cta.filled.backgroundColor));
    check('save', palette.onAccent, rgb(button.primary.backgroundColor));
    for (const style of [cta.disabledFill, button.disabled]) {
      assert.equal(style.opacity ?? 1, 1);
      check('disabled', palette.onAccent, rgb(style.backgroundColor));
    }
  });
}

function renderAction(file, Colors, props) {
  const exports = {};
  const children = [];
  const mocks = {
    react: {
      createElement(type, attributes) {
        const item = { type, ...attributes };
        children.push(item);
        return item;
      },
      useState: () => [{ width: 240, height: 52 }, () => {}],
    },
    'react-native': {
      TouchableOpacity: 'Press', Text: 'Text', ActivityIndicator: 'Spinner',
      View: 'View', StyleSheet: { create: s => s },
    },
    'react-native-reanimated': {
      createAnimatedComponent: component => component,
      useSharedValue: value => ({ value }), useAnimatedStyle: fn => fn(),
    },
    'react-native-svg': { Path: 'Path' },
    '../constants/typography': { FontFamily: {}, FontSize: {}, LetterSpacing: {} },
    '../constants/colors': { Colors },
  };
  const js = ts.transpile(read('components/' + file + '.tsx'), {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true,
  });
  runInNewContext(js, { exports, require: id => mocks[id] });
  exports[file]({ label: 'Action', onPress() {}, ...props });
  return type => children.find(c => c.type === type);
}

for (const [mode, palette] of Object.entries(theme.palettes)) {
  for (const [component, variants] of [['Button', ['primary', 'dark', 'outline', 'ghost']], ['PrimaryCTA', ['filled', 'outline', 'ghost']]]) {
    test(mode + ' ' + component + ' disabled variants and loading labels', () => {
      for (const variant of variants) for (const hasChamfer of component === 'Button' ? [false] : [true, false]) {
        const view = renderAction(component, palette, { variant, hasChamfer, disabled: true });
        const press = view('Press');
        assert.equal(press.disabled, true);
        assert.equal(press.accessibilityState.disabled, true);
        const background = hasChamfer ? view('Path').fill : Object.assign({}, ...press.style.flat()).backgroundColor;
        assert.equal(background, palette.actionDisabled, variant);
        const ink = Object.assign({}, ...view('Text').style.flat()).color;
        check(variant, ink, rgb(background));
      }
      const loading = renderAction(component, palette, { loading: true, isLoading: true });
      assert.equal(loading('Press').accessibilityLabel, 'Action');
      assert.equal(loading('Press').accessibilityState.busy, true);
    });
  }
}
