import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import vm from 'node:vm'
import ts from 'typescript'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const require = createRequire(import.meta.url)
function load(path, mocks = {}) {
    const exports = {}
    const source = readFileSync(new URL('../' + path, import.meta.url), 'utf8')
    const code = ts.transpileModule(source, { compilerOptions: {
        module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
    } }).outputText
    vm.runInNewContext(code, { exports, URL, URLSearchParams, require: name => name in mocks ? mocks[name] : require(name) })
    return exports
}
const engine = load('src/lib/engineDisplacement.ts')
const mocks = { '@/lib/engineDisplacement': engine }
const seo = load('src/components/seo/RetailVehicleJsonLd.tsx', mocks)
const facts = load('src/components/listing/BuyerVehicleInformation.tsx', mocks)
const listing = overrides => ({
    id: 'synthetic-id', slug: 'nissan-juke-2023-example', title: 'Nissan Juke 2023',
    type: 'CLASSIFIED', status: 'ACTIVE', year: 2023, make: 'Nissan', model: 'Juke',
    price: 10.2, engineSize: 1, images: [], ...overrides,
})
const vehicleSchema = data => JSON.parse(renderToStaticMarkup(seo.RetailVehicleJsonLd({ listing: data }))
    .match(/<script[^>]*>([\s\S]*)<\/script>/)[1])['@graph'].find(item => item['@id'].endsWith('#vehicle'))

test('ambiguous engine units are not inferred as litres or published as tiny cc values', () => {
    for (const value of [0.6, 1, 1.6, 2, 10]) {
        assert.equal(engine.engineDisplacementCc(value), null)
        assert.equal(engine.formatEngineDisplacement(value), 'Awaiting confirmation')
    }
    for (const value of [undefined, null, NaN, Infinity, -1, 0, '1']) {
        assert.equal(engine.engineDisplacementCc(value), null)
        assert.equal(engine.formatEngineDisplacement(value), null)
    }
    for (const value of [49, 998, 1998, 5000]) {
        assert.equal(engine.engineDisplacementCc(value), value)
        assert.equal(engine.formatEngineDisplacement(value), value + ' cc')
    }
})

test('visible facts and structured data agree without changing the seller price or raw engine value', () => {
    const car = listing()
    const html = renderToStaticMarkup(React.createElement(facts.BuyerVehicleInformation, { listing: car }))
    assert.match(html, /Awaiting confirmation/)
    assert.doesNotMatch(html, /1 cc/)
    assert.equal(vehicleSchema(car).vehicleEngine, undefined)
    assert.equal(vehicleSchema(car).offers.price, '10.20')
    assert.equal(car.engineSize, 1)
    assert.equal(car.price, 10.2)
    const valid = listing({ engineSize: 1998 })
    assert.match(renderToStaticMarkup(React.createElement(facts.BuyerVehicleInformation, { listing: valid })), /1998 cc/)
    assert.deepEqual(vehicleSchema(valid).vehicleEngine.engineDisplacement,
        { '@type': 'QuantitativeValue', value: 1998, unitCode: 'CMQ' })
})

test('MOT facts retain history and direct buyers to current roadworthiness checks', () => {
    const html = renderToStaticMarkup(React.createElement(facts.BuyerVehicleInformation, { listing: listing() }))
    assert.match(html, /A current MOT does not guarantee that a vehicle is safe to drive/)
    assert.match(html, /href="https:\/\/www.gov.uk\/check-mot-history"/)
    assert.match(html, /href="https:\/\/www.gov.uk\/check-vehicle-safe"/)
})

function findElement(node, predicate) {
    if (!node || typeof node !== 'object') return undefined
    if (Array.isArray(node)) return node.map(child => findElement(child, predicate)).find(Boolean)
    if (predicate(node)) return node
    return findElement(node.props?.children, predicate)
}
function financeHarness(enabled = true) {
    const slots = []
    let cursor = 0
    let pending = []
    const hooks = {
        ...React,
        useState(initial) {
            const index = cursor++
            if (!slots[index]) slots[index] = { value: typeof initial === 'function' ? initial() : initial }
            return [slots[index].value, value => {
                slots[index].value = typeof value === 'function' ? value(slots[index].value) : value
            }]
        },
        useEffect(callback, deps) {
            const index = cursor++
            const previous = slots[index]
            if (!previous || deps.some((value, n) => !Object.is(value, previous.deps[n]))) {
                slots[index] = { deps }
                pending.push(() => {
                    previous?.cleanup?.()
                    slots[index].cleanup = callback()
                })
            }
        },
    }
    const { FinanceCalculator } = load('src/components/features/FinanceCalculator.tsx', {
        react: hooks,
        '@/lib/apiClient': { apiClient: async () => ({ data: { enabled } }) },
        'next/link': { default: ({ href, children, ...props }) => React.createElement('a', { href, ...props }, children) },
    })
    function draw(props) {
        cursor = 0
        const tree = FinanceCalculator(props)
        return { tree, html: renderToStaticMarkup(tree), deposit: findElement(tree, node => node.type === 'input' && node.props.type === 'range') }
    }
    return {
        draw,
        async settle(props) {
            for (let i = 0; i < 3; i++) {
                draw(props)
                const effects = pending
                pending = []
                effects.forEach(effect => effect())
                await Promise.resolve()
            }
            return draw(props)
        },
    }
}

test('small positive finance estimates show pennies and preserve the listed amount', async () => {
    const result = await financeHarness().settle({ vehiclePrice: 10.2, listingId: 'synthetic-id' })
    assert.match(result.html, /£0\.27/)
    assert.match(result.html, /Total Payable: £14\.20/)
    assert.match(result.html, /£1\.02/)
    assert.equal(result.deposit.props.max, 5.1)
    assert.match(result.html, /Figures are illustrative estimates/)
})

test('finance stays hidden for invalid prices or disabled provider settings', async () => {
    for (const vehiclePrice of [NaN, Infinity, -20, 0]) {
        assert.equal((await financeHarness().settle({ vehiclePrice, listingId: 'synthetic-id' })).html, '')
    }
    assert.equal((await financeHarness(false).settle({ vehiclePrice: 9995, listingId: 'synthetic-id' })).html, '')
})

test('deposit changes survive ordinary renders and reset safely when vehicle or price changes', async () => {
    const app = financeHarness()
    const original = { vehiclePrice: 10000, listingId: 'first' }
    let result = await app.settle(original)
    assert.equal(result.deposit.props.value, 1000)
    result.deposit.props.onChange({ target: { value: '4000' } })
    result = await app.settle(original)
    assert.equal(result.deposit.props.value, 4000)
    const cheaper = { vehiclePrice: 100, listingId: 'first' }
    assert.equal(app.draw(cheaper).deposit.props.value, 50)
    result = await app.settle(cheaper)
    assert.equal(result.deposit.props.value, 10)
    result.deposit.props.onChange({ target: { value: '25' } })
    assert.equal((await app.settle(cheaper)).deposit.props.value, 25)
    assert.equal((await app.settle({ vehiclePrice: 100, listingId: 'second' })).deposit.props.value, 10)
})

test('the comparison workspace is noindex and absent from sitemap while real catalogue URLs remain', async () => {
    const layout = load('src/app/compare/layout.tsx', {
        '@/components/seo/PageJsonLd': { PageJsonLd: () => null },
        './compare-responsive.module.css': { default: {} },
    })
    assert.equal(layout.metadata.robots.index, false)
    assert.equal(layout.metadata.robots.follow, true)
    const sitemap = load('src/app/sitemap.ts', {
        '@/lib/serverBackendFetch': { serverBackendFetch: async () => ({ ok: true, json: async () => ({ data: [], pagination: { totalPages: 0 } }) }) },
        '@/lib/retailCollections': { getRetailCollections: async () => ({ makes: [], locations: [] }), collectionPath: () => '' },
        '@/lib/businessSpotlights': { businessSpotlights: [] },
    })
    const urls = (await sitemap.default()).map(row => row.url)
    assert.equal(urls.includes('https://www.carmazium.com/compare'), false)
    for (const route of ['/search', '/used-cars', '/blog']) assert.ok(urls.includes('https://www.carmazium.com' + route))
})
