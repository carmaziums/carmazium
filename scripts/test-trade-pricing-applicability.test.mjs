import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import ts from 'typescript'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
const require = createRequire(import.meta.url)
const cache = new Map()
function load(path) {
    if (cache.has(path)) return cache.get(path)
    const exports = {}; cache.set(path, exports)
    const code = ts.transpileModule(readFileSync(new URL('../' + path, import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText
    const dependencies = name => {
        if (name === '@/lib/tradeMarketplace' || name === './tradeMarketplace') return load('src/lib/tradeMarketplace.ts')
        if (name === '@/lib/tradeMarketplaceApplicability') return load('src/lib/tradeMarketplaceApplicability.ts')
        if (name === './tradeMarketplaceMileageEditing' || name === '@/lib/tradeMarketplaceMileageEditing') return load('src/lib/tradeMarketplaceMileageEditing.ts')
        if (name === './apiClient') return { apiClient() { throw new Error('No network in applicability editor tests') } }
        return require(name)
    }
    new Function('exports', 'require', 'process', code)(exports, dependencies, { env: {} })
    return exports
}
const { supportsAdjustmentEditing, setAdjustmentWhen } = load('src/lib/tradeMarketplaceApplicability.ts')
const { PricingApplicabilityEditor } = load('src/components/tradexchange/marketplace/PricingApplicabilityEditor.tsx')
const { copyTransportSettings, transportSettingsFromRows, previewSimplePrice } = load('src/lib/tradeMarketplaceEditing.ts')
const rule = () => ({ version: 'old-price', model: { kind: 'MILEAGE', pencePerMile: 125 }, billableLegs: ['COLLECTION_TO_DESTINATION'], minimumPence: 5000, basePence: 500, discountTiming: 'BEFORE_MINIMUM', tax: { mode: 'INCLUSIVE', basisPoints: 2000 }, charges: [{ id: 'private-charge-key', label: 'Large vehicle', amountPence: 2000, minimumIncludes: true }], discounts: [{ id: 'private-discount-key', label: 'Small vehicle saving', kind: 'PERCENT', basisPoints: 500 }] })
const render = (value, extra = {}) => renderToStaticMarkup(React.createElement(PricingApplicabilityEditor, { value, onChange() { throw new Error('Render must not migrate settings') }, ...extra }))
test('untouched legacy adjusted rules remain byte-for-byte unchanged and are never defaulted to every booking', () => {
    const value = rule(), before = JSON.stringify(value), html = render(value)
    assert.equal(JSON.stringify(value), before)
    assert.equal(value.adjustmentApplicability, undefined)
    assert.match(html, /Leaving all choices untouched preserves your existing settings/)
    assert.equal((html.match(/value="" selected=""/g) || []).length, 2)
    assert.doesNotMatch(html, /<select[^>]*required/)
    assert.doesNotMatch(html, /private-charge-key|private-discount-key|schemaVersion/)
})
test('choosing the first adjustment migrates only that explicit binding and preserves all prices', () => {
    const original = rule(), next = setAdjustmentWhen(original, 'charges', original.charges[0].id, { kind: 'MATCH', vehicleTypes: ['VAN'], vehicleConditions: ['RUNNING'] })
    assert.equal(original.adjustmentApplicability, undefined)
    assert.deepEqual(next.adjustmentApplicability.discounts, [])
    assert.deepEqual(next.adjustmentApplicability.charges, [{ id: original.charges[0].id, when: { kind: 'MATCH', vehicleTypes: ['VAN'], vehicleConditions: ['RUNNING'] } }])
    const { adjustmentApplicability, ...unchanged } = next
    assert.deepEqual(unchanged, original)
    const html = render(next)
    assert.equal((html.match(/<select[^>]*required/g) || []).length, 2)
    assert.match(html, /must match both groups/)
})
test('explicit all-bookings binding and removal do not infer missing conditions', () => {
    let next = setAdjustmentWhen(rule(), 'charges', 'private-charge-key', { kind: 'ALWAYS' })
    next = setAdjustmentWhen(next, 'discounts', 'private-discount-key', { kind: 'MATCH', vehicleTypes: ['CAR'] })
    assert.equal(next.adjustmentApplicability.charges[0].when.kind, 'ALWAYS')
    const removed = setAdjustmentWhen(next, 'discounts', 'private-discount-key', null)
    assert.deepEqual(removed.adjustmentApplicability.discounts, [])
    assert.equal(next.adjustmentApplicability.discounts.length, 1)
    assert.match(render(removed), /<option value="" selected="">Choose when it applies/)
})
test('an empty selected-vehicles draft requires a visible selection before form submission', () => {
    const next = setAdjustmentWhen(rule(), 'charges', 'private-charge-key', { kind: 'MATCH' })
    const html = render(next)
    assert.match(html, /Choose at least one vehicle type or condition/)
    assert.equal((html.match(/type="checkbox"[^>]*required/g) || []).length, 1)
    const conditionOnly = setAdjustmentWhen(next, 'charges', 'private-charge-key', { kind: 'MATCH', vehicleConditions: ['RUNNING'] })
    assert.doesNotMatch(render(conditionOnly), /type="checkbox"[^>]*required/)
})
test('unsupported models, depot routes and future condition shapes remain read-only and cannot be rewritten', () => {
    const bad = [
        { ...rule(), model: { kind: 'HOURLY', pencePerHour: 5000 } },
        { ...rule(), billableLegs: ['BASE_TO_COLLECTION', 'COLLECTION_TO_DESTINATION'] },
        { ...rule(), adjustmentApplicability: { schemaVersion: 2, charges: [], discounts: [] } },
        { ...rule(), adjustmentApplicability: { schemaVersion: 1, charges: [{ id: 'private-charge-key', when: { kind: 'MATCH', coupon: 'code' } }], discounts: [] } },
        { ...rule(), adjustmentApplicability: { schemaVersion: 1, charges: [{ id: 'unknown-key', when: { kind: 'ALWAYS' } }], discounts: [] } },
    ]
    for (const value of bad) {
        const before = JSON.stringify(value)
        assert.equal(supportsAdjustmentEditing(value), false)
        assert.doesNotMatch(render(value), /<select|type="checkbox"/)
        assert.throws(() => setAdjustmentWhen(value, 'charges', 'private-charge-key', { kind: 'ALWAYS' }))
        assert.equal(JSON.stringify(value), before)
    }
})
test('copies and category overrides preserve exact independent conditions without copying publication authority', () => {
    const pricing = setAdjustmentWhen(rule(), 'charges', 'private-charge-key', { kind: 'MATCH', vehicleTypes: ['VAN'] })
    const source = { schemaVersion: 1, title: 'Delivery', description: 'Transport', vehicleTypes: ['CAR', 'VAN'], collectionCoverage: null, destinationCoverage: null, pricing, inspectionPackages: [], availability: null, published: true, capabilityId: 'not-copied' }
    const copy = copyTransportSettings(source, 'recovery', 'Recovery')
    assert.deepEqual(copy.pricing.adjustmentApplicability, pricing.adjustmentApplicability)
    copy.pricing.adjustmentApplicability.charges[0].when.vehicleTypes.push('SUV')
    assert.deepEqual(pricing.adjustmentApplicability.charges[0].when.vehicleTypes, ['VAN'])
    assert.equal(copy.published, undefined); assert.equal(copy.capabilityId, undefined)
    const settings = transportSettingsFromRows([{ category: 'delivery', configuration: source }, { category: 'recovery', configuration: copy }], source)
    assert.deepEqual(settings.overrides.recovery.pricing.adjustmentApplicability.charges[0].when.vehicleTypes, ['VAN', 'SUV'])
})
test('existing charge amount, percentage, minimum timing and inspection limitation are visible without activation claims', () => {
    const html = render(rule(), { inspection: true })
    assert.match(html, /Large vehicle · £20\.00 charge/)
    assert.match(html, /Small vehicle saving · 5% discount/)
    assert.match(html, /Included when checking the minimum booking charge/)
    assert.match(html, /Applied before the minimum booking charge/)
    assert.match(html, /Inspection pricing can use vehicle types or every booking/)
    assert.match(html, /Saving these settings does not publish your service/)
    assert.equal(previewSimplePrice(rule(), 20), null)
})
test('rules with no adjustments add no extra controls or implied migration', () => {
    const value = { ...rule(), charges: [], discounts: [] }
    assert.equal(render(value), '')
    assert.equal(value.adjustmentApplicability, undefined)
})

test('inspection offers only vehicle-type choices for new matches and retains existing conditions until explicitly removed', () => {
    const newMatch = setAdjustmentWhen(rule(), 'charges', 'private-charge-key', { kind: 'MATCH' })
    const fresh = render(newMatch, { inspection: true })
    assert.doesNotMatch(fresh, /Vehicle conditions for|>Running<|>Non-running<|>Damaged</)
    const legacy = setAdjustmentWhen(rule(), 'charges', 'private-charge-key', { kind: 'MATCH', vehicleConditions: ['DAMAGED'] })
    const before = JSON.stringify(legacy), existing = render(legacy, { inspection: true })
    assert.match(existing, /Vehicle conditions for Large vehicle/)
    assert.equal((existing.match(/type="checkbox"[^>]*disabled/g) || []).length, 2)
    assert.match(existing, /Remove the saved vehicle-condition restrictions before publishing/)
    assert.equal(JSON.stringify(legacy), before)
    const cleared = setAdjustmentWhen(legacy, 'charges', 'private-charge-key', { kind: 'MATCH', vehicleTypes: ['CAR'] })
    assert.doesNotMatch(render(cleared, { inspection: true }), /Vehicle conditions for/)
    assert.deepEqual(legacy.adjustmentApplicability.charges[0].when.vehicleConditions, ['DAMAGED'])
})
