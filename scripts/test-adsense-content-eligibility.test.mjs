import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import vm from 'node:vm'
import ts from 'typescript'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const require = createRequire(import.meta.url)
const source = readFileSync(new URL('../src/components/analytics/GoogleAdSense.tsx', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText

function render(pathname, { granted = true, enabled = true } = {}) {
    const exports = {}
    vm.runInNewContext(compiled, { exports, require(name) {
        if (name === 'next/navigation') return { usePathname: () => pathname }
        if (name === '@/context/ConsentContext') return { useConsent: () => ({ granted }) }
        if (name === '@/lib/analyticsEnv') return { analyticsEnabled: enabled }
        if (name === 'next/script') return { default: (props) => React.createElement('script', { src: props.src }) }
        return require(name)
    } })
    return renderToStaticMarkup(React.createElement(exports.GoogleAdBanner))
}

test('explicit article placements load the publisher script and unit together', () => {
    for (const route of ['/blog/a-buying-guide', '/blog/a-guide/']) {
        const html = render(route)
        assert.match(html, /adsbygoogle\.js\?client=ca-pub-4507155809658636/)
        assert.match(html, /data-ad-slot="7894745304"/)
        assert.match(html, /aria-label="Advertisement"/)
    }
})

test('retail detail pages never request ads even with consent in production', () => {
    for (const route of ['/buy-cars/ford-fiesta-2019', '/buy-cars/kia-picanto-2012-ceed', '/buy-cars/bmw-x1-2018-537d/']) {
        assert.equal(render(route, { granted: true, enabled: true }), '', route)
    }
})

test('search, forms, archives and protected destinations cannot render advertising', () => {
    for (const route of ['/', '/sell', '/sell/auction-submitted', '/search', '/compare', '/blog', '/blog/tag', '/blog/tag/', '/blog/tag/used-cars', '/buy-cars', '/dashboard', '/dashboard/admin/blog', '/auth/login', '/checkout', '/reviews', '/used-cars/make/ford', '/blog/a-guide/edit', '/editorial-policy']) {
        assert.equal(render(route), '', route)
    }
})

test('refused optional consent and nonproduction environments load neither script nor unit', () => {
    assert.equal(render('/blog/a-guide', { granted: false }), '')
    assert.equal(render('/blog/a-guide', { enabled: false }), '')
})

test('global layout cannot load Auto ads on error and empty-content pages', () => {
    const layout = readFileSync(new URL('../src/app/layout.tsx', import.meta.url), 'utf8')
    assert.doesNotMatch(layout, /<GoogleAdSense/)
    assert.match(layout, /"google-adsense-account": "ca-pub-4507155809658636"/)
})
