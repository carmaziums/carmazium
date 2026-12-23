import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

// Root-only SSR dependencies: this suite also runs when the native package is not installed.
const root = path.resolve(import.meta.dirname, '..'), require = createRequire(path.join(root, 'package.json'))
const ts = require('typescript'), React = require('react'), { renderToStaticMarkup } = require('react-dom/server')
const site = 'https://www.carmazium.com'
function app(marketplaceEnabled, relatedEnabled = true) {
    const cache = new Map()
    function load(file) {
        if (cache.has(file)) return cache.get(file)
        const exports = {}; cache.set(file, exports)
        const code = ts.transpileModule(readFileSync(path.join(root, file), 'utf8'), {
            compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
        }).outputText
        const dependencies = name => {
            if (name === '@/lib/tradeMarketplace') return { marketplaceExperienceEnabled: marketplaceEnabled }
            if (name === '@/lib/featureFlags') return { deliveryServiceEnabled: true, inspectionServiceEnabled: true, financeServiceEnabled: relatedEnabled, warrantyServiceEnabled: relatedEnabled }
            if (name.endsWith('/TradeXchangeAccountActions')) return {
                TradeXchangeAccountActions: () => null,
                TradeXchangePartnerAction: () => React.createElement('a', { href: '/become-a-partner' }, 'Become a provider'),
            }
            if (name === 'next/link') return ({ children, ...props }) => React.createElement('a', props, children)
            if (name === 'next/image') return ({ fill, priority, ...props }) => React.createElement('img', props)
            if (name.startsWith('@/') || name.startsWith('.')) {
                const base = name.startsWith('@/') ? 'src/' + name.slice(2) : path.posix.join(path.posix.dirname(file), name)
                return load(base + (existsSync(path.join(root, base + '.ts')) ? '.ts' : '.tsx'))
            }
            return require(name)
        }
        new Function('exports', 'require', 'process', code)(exports, dependencies, { env: {} })
        return exports
    }
    return { load, render: Component => renderToStaticMarkup(React.createElement(Component)) }
}
function graph(html) {
    return [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
        .flatMap(match => JSON.parse(match[1])['@graph'] || [])
}
function node(nodes, id) {
    const matching = nodes.filter(value => value['@id'] === site + id)
    assert.equal(matching.length, 1, 'one structured-data node for ' + id)
    return matching[0]
}
const categories = [
    ['Vehicle Delivery', '/services/delivery?kind=delivery'],
    ['Vehicle Collection', '/services/delivery?kind=collection'],
    ['Vehicle Recovery', '/services/delivery?kind=recovery'],
    ['Vehicle Inspection', '/services/inspection'],
]

test('marketplace hub renders its canonical collection, breadcrumb and four primary service category links', () => {
    const { load, render } = app(true), html = render(load('src/app/auctions/page.tsx').default), nodes = graph(html)
    const page = node(nodes, '/auctions#webpage')
    assert.equal(page['@type'], 'CollectionPage')
    assert.equal(page.url, site + '/auctions')
    assert.equal(page.about['@id'], site + '/#tradexchange')
    assert.equal(page.mainEntity['@id'], site + '/auctions#service-directory')
    assert.deepEqual(node(nodes, '/auctions#breadcrumb').itemListElement.map(item => item.item), [site, site + '/auctions'])
    const directory = node(nodes, '/auctions#service-directory')
    assert.equal(directory['@type'], 'ItemList')
    assert.deepEqual(directory.itemListElement.map(item => [item.position, item.name, item.url]), categories.map(([name, url], index) => [index + 1, name, site + url]))
    for (const [name, href] of categories) {
        assert.ok(html.includes('href="' + href + '"'), name + ' has a real link')
        assert.ok(html.includes(name), name + ' is visible')
    }
    assert.match(html, /Marketplace preview/)
    assert.doesNotMatch(JSON.stringify(nodes), /"Offer"|"AggregateRating"|"price"|"review"/)
})

for (const enabled of [false, true]) test('legacy request redirect has a rendered target with marketplace ' + (enabled ? 'on' : 'off'), () => {
    const { load, render } = app(enabled), html = render(load('src/app/auctions/page.tsx').default)
    const config = readFileSync(path.join(root, 'next.config.ts'), 'utf8')
    assert.match(config, /source: '\/services\/jobs\/new', destination: '\/auctions#request-services', permanent: true/)
    assert.equal([...html.matchAll(/id="request-services"/g)].length, 1)
    assert.equal(load('src/app/auctions/layout.tsx').metadata.alternates.canonical, '/auctions')
})

test('legacy hub retains its service graph and auction entry while the marketplace flag is off', () => {
    const { load, render } = app(false), html = render(load('src/app/auctions/page.tsx').default), nodes = graph(html)
    assert.equal(node(nodes, '/auctions#webpage')['@type'], 'CollectionPage')
    const directory = node(nodes, '/auctions#service-directory')
    assert.equal(directory.itemListElement.length, 5)
    assert.equal(directory.itemListElement[0].url, site + '/auctions/how-it-works')
    assert.ok(html.includes('href="/auctions/how-it-works"'))
    assert.doesNotMatch(html, /Marketplace preview/)
})

const legacy = {
    delivery: 'Request vehicle delivery, collection or recovery and compare fixed-price quotes from approved transport providers through CarMazium TradeXchange.',
    inspection: 'Request pre-purchase, mechanical, cosmetic or multi-vehicle inspections and compare fixed-price quotes from approved inspection providers through CarMazium TradeXchange.',
}
for (const service of ['delivery', 'inspection']) for (const enabled of [false, true]) {
    test(service + ' metadata and rendered service schema match the ' + (enabled ? 'published-price preview' : 'legacy quote request'), () => {
        const { load, render } = app(enabled), module = load('src/app/services/' + service + '/layout.tsx'), metadata = module.metadata
        assert.equal(metadata.alternates.canonical, '/services/' + service)
        assert.equal(metadata.openGraph.url, '/services/' + service)
        assert.equal(metadata.openGraph.description, metadata.description)
        assert.equal(metadata.twitter.description, metadata.description)
        if (enabled) {
            assert.match(metadata.description, /published/)
            assert.match(metadata.description, /estimates/)
            assert.doesNotMatch(metadata.description, /fixed-price quotes|Request/)
        } else assert.equal(metadata.description, legacy[service])
        const nodes = graph(render(module.default))
        assert.equal(node(nodes, '/services/' + service + '#webpage').description, metadata.description)
        assert.equal(node(nodes, '/services/' + service + '#service').description, metadata.description)
        assert.deepEqual(node(nodes, '/services/' + service + '#breadcrumb').itemListElement.map(item => item.item), [site, site + '/auctions', site + '/services/' + service])
    })
}


test('marketplace redesign retains real related service links without adding them to fixed-price service schema', () => {
    const { load, render } = app(true)
    const html = render(load('src/app/auctions/page.tsx').default)
    const primary = node(graph(html), '/auctions#service-directory')
    assert.equal(primary.itemListElement.length, 4)
    for (const href of ['/auctions/how-it-works','/services/finance','/services/warranty']) {
        assert.ok(html.includes('href="' + href + '"'), href)
        assert.ok(!primary.itemListElement.some(item => item.url === site + href), href)
    }
    assert.match(html,/Auction bidding is available to verified motor dealers only/)
    assert.match(html,/Direct booking and checkout are not active/)
    assert.doesNotMatch(html,/href="\/services\/(delivery|inspection)\/new"/)
})

test('unavailable related services are not navigable from the marketplace', () => {
    const { load, render } = app(true, false)
    const html = render(load('src/app/auctions/page.tsx').default)
    assert.ok(html.includes('href="/auctions/how-it-works"'))
    assert.doesNotMatch(html,/href="\/services\/(finance|warranty)"/)
    assert.equal([...html.matchAll(/Temporarily unavailable/g)].length,2)
})

for (const enabled of [false,true]) test('automotive hero and service-first directory remain visible with marketplace '+enabled, () => {
    const {load,render}=app(enabled)
    const html=render(load('src/app/auctions/page.tsx').default)
    assert.match(html,/The professional marketplace for the motor trade/)
    assert.match(html,/Trade<span[^>]*>X<\/span>change/)
    const anchor=enabled?'request-services':'tradexchange-areas'
    assert.ok(html.includes('href="#'+anchor+'"'))
    assert.ok(html.includes('id="'+anchor+'"'))
    assert.match(html,/\/assets\/images\/trade-exchange\/delivery.webp/)
    assert.match(html,/\/assets\/images\/trade-exchange\/inspection.webp/)
    assert.ok(html.indexOf('id="'+anchor+'"') < html.indexOf(enabled?'id="provider-business"':'id="tradexchange-fees"'))
})
