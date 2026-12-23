import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '../..')
const require = createRequire(path.join(root, 'package.json'))
const ts = require('typescript'), React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const ref = process.env.TRADEXCHANGE_UI_SOURCE || '7ecc6ec7634e7528735ec0c27f02bb6362b1c623'
const read = file => execFileSync('git', ['show', ref + ':' + file], {cwd:root, encoding:'utf8'})
const serviceLinks = ['/services/delivery?kind=delivery','/services/delivery?kind=collection','/services/delivery?kind=recovery','/services/inspection']
// Candidate-only patch prototype. Never mutates Director's source or feature flags.
function propose(source) {
  function replace(old, next) {
    assert.equal(source.split(old).length, 2, 'exact patch anchor: ' + old.slice(0,80))
    source = source.replace(old, next)
  }
  replace("import { financeServiceEnabled, warrantyServiceEnabled }", "import { deliveryServiceEnabled, inspectionServiceEnabled, financeServiceEnabled, warrantyServiceEnabled }")
  replace("const relatedServices = [", "const categoryEnabled = (category: typeof categories[number]) => category.photo === 'inspection' ? inspectionServiceEnabled : deliveryServiceEnabled\nconst relatedServices = [")
  replace("itemListElement: categories.map(", "itemListElement: categories.filter(categoryEnabled).map(")
  const start = '{categories.map((c, i) => <Link key={c.photo} href={c.href} className="'
  const end = '            </Link>)}'
  const from = source.indexOf(start), to = source.indexOf(end, from)
  assert.ok(from >= 0 && to > from, 'exact category JSX anchors')
  const block = source.slice(from, to + end.length)
  const firstEnd = block.indexOf('">')
  assert.ok(firstEnd > start.length)
  const style = block.slice(start.length, firstEnd)
  const content = block.slice(firstEnd + 2, block.lastIndexOf(end))
  const body = content.replace('Browse Providers <ArrowRight size={17} aria-hidden="true" />', '{enabled ? <>Browse Providers <ArrowRight size={17} aria-hidden="true" /></> : \'Temporarily unavailable\'}').replace('className="mt-auto flex min-h-12 items-center justify-center gap-2 rounded-xl bg-primary px-3 py-3 font-bold text-white"', 'className={"mt-auto flex min-h-12 items-center justify-center gap-2 rounded-xl px-3 py-3 font-bold " + (enabled ? "bg-primary text-white" : "bg-[var(--bg-input)] text-[var(--text-secondary)]")}')
  assert.notEqual(content, body)
  replace(block, '{categories.map((c, i) => {\n            const enabled = categoryEnabled(c)\n            const style = ' + JSON.stringify(style) + '\n            const content = <>' + body + '</>\n            return enabled ? <Link key={c.photo} href={c.href} className={style}>{content}</Link> : <article key={c.photo} className={style.replace(/\\b(?:hover|focus-visible):[^ ]+/g, "").trim()}>{content}</article>\n        })}')
  return source
}

function render(delivery, inspection) {
  const exports = {}
  let directory
  const source = read('src/components/tradexchange/marketplace/TradeServicesHome.tsx')
  const code = ts.transpileModule(process.env.TRADEXCHANGE_UI_PROPOSED === '1' ? propose(source) : source, {
    compilerOptions:{ module:ts.ModuleKind.CommonJS, jsx:ts.JsxEmit.ReactJSX, target:ts.ScriptTarget.ES2022, esModuleInterop:true }
  }).outputText
  const deps = name => {
    if (name === '@/lib/featureFlags') return {deliveryServiceEnabled:delivery, inspectionServiceEnabled:inspection, financeServiceEnabled:false, warrantyServiceEnabled:false}
    if (name === '@/components/seo/PageJsonLd') return {SEO_SITE:'https://www.carmazium.com', SEO_TRADEXCHANGE:{}, PageJsonLd:props=>{directory=props.mainEntity.itemListElement;return null}}
    if (name.endsWith('/TradeXchangeAccountActions')) return {TradeXchangeAccountActions:()=>null, TradeXchangePartnerAction:()=>null}
    if (name === 'next/link') return ({children,...props})=>React.createElement('a',props,children)
    if (name === 'next/image') return ({fill,priority,...props})=>React.createElement('img',props)
    return require(name)
  }
  new Function('exports','require',code)(exports,deps)
  const html = renderToStaticMarkup(React.createElement(exports.TradeServicesHome))
  return {html, directory}
}
for (const delivery of [true,false]) for (const inspection of [true,false]) {
  test('marketplace category emergency switches: delivery='+delivery+', inspection='+inspection, () => {
    const {html,directory} = render(delivery,inspection)
    const expected = serviceLinks.filter((_,i)=>i===3?inspection:delivery)
    const actual = serviceLinks.filter(href=>html.includes('href="'+href+'"'))
    const listed = directory.map(item=>new URL(item.url).pathname+new URL(item.url).search)
    assert.deepEqual({navigable:actual,structuredData:listed},{navigable:expected,structuredData:expected})
    assert.equal((html.match(/Temporarily unavailable/g)||[]).length, 2 + serviceLinks.length - expected.length)
    for (const name of ['Vehicle Delivery','Vehicle Collection','Vehicle Recovery','Vehicle Inspection']) assert.ok(html.includes(name))
    assert.ok(html.includes('id="request-services"'))
    assert.ok(html.includes('href="/auctions/how-it-works"'))
    assert.doesNotMatch(html,/href="\/services\/(finance|warranty)"/)
    assert.doesNotMatch(html,/href="\/services\/(delivery|inspection)\/new"/)
  })
}
