import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '../..')
const require = createRequire(path.join(root, 'package.json'))
const ts = require('typescript'), React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const read = file => readFileSync(path.join(root,file),'utf8')
const serviceLinks = ['/services/delivery?kind=delivery','/services/delivery?kind=collection','/services/delivery?kind=recovery','/services/inspection']
function render(delivery, inspection) {
  const exports = {}
  let directory
  const source = read('src/components/tradexchange/marketplace/TradeServicesHome.tsx')
  const code = ts.transpileModule(source, {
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
