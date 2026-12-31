#!/usr/bin/env node
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
const read = (path) => readFileSync(resolve(root, path), 'utf8')

test('Reviews page does not contain unsupported claims or repeated invented testimonials', () => {
  const page = read('src/app/reviews/page.tsx')
  for (const falseClaim of [
    '50k+', '4.9/5', '100%', 'thousands of satisfied customers',
    'James Wilson', 'Bought a Porsche 911', 'Absolutely fantastic service',
    'Recent Reviews',
  ]) {
    assert.ok(!page.includes(falseClaim), 'Unsupported review claim: ' + falseClaim)
  }
  assert.doesNotMatch(page, /AggregateRating|reviewRating|reviewCount|ratingValue/)
  assert.match(page, /do not currently display a sourced customer-review feed/i)
  assert.match(page, /feedback by email does not automatically publish a public review/i)
})

test('Reviews page has canonical metadata and genuine feedback channel', () => {
  const page = read('src/app/reviews/page.tsx')
  const footer = read('src/components/layout/Footer.tsx')
  const sitemap = read('src/app/sitemap.ts')
  assert.match(page, /export const metadata: Metadata/)
  assert.match(page, /canonical: SITE_URL \+ "\/reviews"/)
  assert.match(page, /mailto:info@carmazium\.com\?subject=CarMazium%20customer%20feedback/)
  assert.match(page, /href="\/search"/)
  assert.match(page, /href="\/used-car-types"/)
  assert.match(page, /buyers pay the seller directly/i)
  assert.match(footer, /href="\/reviews"/)
  assert.match(sitemap, /"\/reviews"/)
})


function loadSource(path, mocks = {}, browser = {}) {
  const { outputText } = ts.transpileModule(read(path), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020 },
    fileName: path,
  })
  const exports = {}
  runInNewContext(outputText, {
    exports,
    window: browser,
    require: (name) => {
      assert.ok(name in mocks, 'Unexpected module dependency: ' + name)
      return mocks[name]
    },
  })
  return exports
}

const { TRUSTPILOT } = loadSource('src/lib/trustpilot.ts')
const Script = Symbol('NextScript')
const elements = (node) => Array.isArray(node)
  ? node.flatMap(elements)
  : node && typeof node === 'object'
    ? [node, ...elements(node.props?.children)]
    : []

// Exercise the component's click and script callbacks without loading a third party.
function collectorHarness(trustpilot) {
  const cells = []
  let cursor = 0
  const target = { nodeName: 'DIV' }
  const hooks = {
    useState(initial) {
      const index = cursor++
      if (!(index in cells)) cells[index] = initial
      return [cells[index], (next) => { cells[index] = typeof next === 'function' ? next(cells[index]) : next }]
    },
    useRef(initial) {
      const index = cursor++
      if (!(index in cells)) cells[index] = { current: initial }
      return cells[index]
    },
  }
  const jsx = (type, props) => ({ type, props })
  const { TrustpilotReviewCollector } = loadSource('src/components/reviews/TrustpilotReviewCollector.tsx', {
    react: hooks,
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: Symbol('Fragment') },
    'next/script': { default: Script, __esModule: true },
    '@/lib/trustpilot': { TRUSTPILOT },
  }, { Trustpilot: trustpilot })

  function render() {
    cursor = 0
    const tree = TrustpilotReviewCollector()
    for (const node of elements(tree)) {
      if (node.props?.ref) node.props.ref.current = target
    }
    return tree
  }
  function enable() {
    const button = elements(render()).find((node) => node.type === 'button')
    assert.ok(button, 'An explicit load button must precede the script')
    button.props.onClick()
    return render()
  }
  return { render, enable, target }
}

test('Trustpilot links are neutral, public and independent of the optional widget', () => {
  assert.equal(TRUSTPILOT.profileUrl, 'https://uk.trustpilot.com/review/carmazium.com')
  assert.equal(TRUSTPILOT.writeReviewUrl, 'https://uk.trustpilot.com/evaluate/carmazium.com')
  const page = read('src/app/reviews/page.tsx')
  assert.match(page, /href=\{TRUSTPILOT.profileUrl\}/)
  assert.match(page, /href=\{TRUSTPILOT.writeReviewUrl\}/)
  assert.match(page, /positive, mixed or negative/)
  assert.match(page, /<TrustpilotReviewCollector\s*\/>/)
  assert.match(read('src/components/layout/Footer.tsx'), /href=\{TRUSTPILOT.profileUrl\}[^>]*rel="noopener noreferrer"[^>]*>CarMazium on Trustpilot/)
})

test('Trustpilot makes no embedded request before a visitor explicitly loads it', () => {
  const harness = collectorHarness()
  const initial = elements(harness.render())
  assert.ok(initial.some((node) => node.type === 'button'))
  assert.ok(!initial.some((node) => node.type === Script || node.type === 'iframe'))
  assert.ok(!initial.some((node) => node.props?.className === 'trustpilot-widget'))
  assert.ok(!initial.some((node) => node.props?.rel === 'preconnect' || node.props?.rel === 'preload'))

  const enabled = elements(harness.enable())
  const script = enabled.find((node) => node.type === Script)
  const collector = enabled.find((node) => node.props?.className === 'trustpilot-widget')
  assert.equal(script.props.src, 'https://widget.trustpilot.com/bootstrap/v5/tp.widget.bootstrap.min.js')
  assert.equal(collector.props['data-businessunit-id'], '6a97c93d93a7a59a46a4bc58')
  assert.equal(collector.props['data-template-id'], '56278e9abfbbba0bdcd568bc')
  assert.equal(collector.props['data-locale'], 'en-GB')
  assert.equal(collector.props['data-style-height'], '52px')
  assert.equal(collector.props['data-style-width'], '100%')
})

test('Trustpilot initialises after script readiness and after an explicitly enabled SPA remount', () => {
  const calls = []
  const api = { loadFromElement: (...args) => calls.push(args) }
  for (let mount = 0; mount < 2; mount++) {
    const harness = collectorHarness(api)
    assert.ok(!elements(harness.render()).some((node) => node.type === Script))
    const script = elements(harness.enable()).find((node) => node.type === Script)
    script.props.onReady()
    assert.equal(calls[mount][0], harness.target)
    assert.equal(calls[mount][1], true)
  }
  assert.equal(calls.length, 2)
})

test('Trustpilot script and initialisation failures preserve the external fallback link', () => {
  for (const failure of ['network', 'missing-api', 'throwing-api']) {
    const api = failure === 'throwing-api' ? { loadFromElement() { throw new Error('blocked') } } : undefined
    const harness = collectorHarness(api)
    const script = elements(harness.enable()).find((node) => node.type === Script)
    if (failure === 'network') script.props.onError()
    else script.props.onReady()
    const tree = harness.render()
    assert.match(JSON.stringify(tree), /The collector could not load/)
    assert.ok(elements(tree).some((node) => node.type === 'a' && node.props.href === TRUSTPILOT.profileUrl))
  }
})

test('Cookie policy explains the independent Trustpilot choice and retained links', () => {
  const policy = read('src/app/cookie-policy/page.tsx')
  assert.match(policy, /Accepting analytics and marketing cookies does not load it automatically/)
  assert.match(policy, /ordinary read and write review links remain available/)
  assert.match(policy, /choice is not stored for future visits/)
})
