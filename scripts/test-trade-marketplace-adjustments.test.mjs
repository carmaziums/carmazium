import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
// This suite runs in Mobile CI: resolve all React/SSR/renderer/TS dependencies from one installed package.
const root = path.resolve(import.meta.dirname, '..'), require = createRequire(path.join(root, 'carmazium app/carmazium app/package.json')), cache = new Map()
const ts = require('typescript'), React = require('react'), { renderToStaticMarkup } = require('react-dom/server')
function load(file) {
    if (cache.has(file)) return cache.get(file)
    const exports = {}; cache.set(file, exports)
    const code = ts.transpileModule(readFileSync(path.join(root, file), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText
    const dependencies = name => {
        if (name === './apiClient') return { apiClient() { throw new Error('No network in adjustment tests') } }
        if (name === '@/components/ui/Button') return { Button: ({ variant, ...props }) => React.createElement('button', props) }
        if (name.startsWith('@/')) return load(name.slice(2).replace(/^/, 'src/') + (name.includes('/lib/') ? '.ts' : '.tsx'))
        if (name.startsWith('.')) {
            const relative = path.posix.join(path.posix.dirname(file), name)
            return load(relative + (existsSync(path.join(root, relative + '.ts')) ? '.ts' : '.tsx'))
        }
        return require(name)
    }
    new Function('exports', 'require', 'process', code)(exports, dependencies, { env: {} })
    return exports
}
const helper = load('src/lib/tradeMarketplaceAdjustmentEditing.ts')
const { blankAdjustmentDraft, priceAdjustmentDraft, applyPriceAdjustment, removePriceAdjustment, changeDiscountTiming, supportsAdjustmentAmounts } = helper
const { PricingAdjustmentsEditor } = load('src/components/tradexchange/marketplace/PricingAdjustmentsEditor.tsx')
const { calculateMarketplacePrice, validatePricingRule } = load('backend/src/services/marketplace-pricing.ts')
const { resolveMarketplacePricingAdjustments, validateAdjustmentApplicability } = load('backend/src/services/marketplace-pricing-context.ts')
const rule = () => ({ version: 'preserved-v1', model: { kind: 'FIXED', pricePence: 9000 }, billableLegs: [], basePence: 1000, minimumPence: 12000, discountTiming: 'BEFORE_MINIMUM', tax: { mode: 'EXCLUSIVE', basisPoints: 2000 }, charges: [], discounts: [] })
const charge = value => ({ ...blankAdjustmentDraft(value, 'charges'), label: 'Large vehicle', pounds: '25.00', minimumIncludes: 'INCLUDED', when: { kind: 'MATCH', vehicleTypes: ['VAN'] } })
const discount = value => ({ ...blankAdjustmentDraft(value, 'discounts'), label: 'Vehicle saving', kind: 'PERCENT', percent: '10.01', when: { kind: 'ALWAYS' } })
const render = value => renderToStaticMarkup(React.createElement(PricingAdjustmentsEditor, { value, onChange() { throw new Error('Rendering must not edit prices') } }))

test('blank rows require explicit amount, condition and minimum or discount type, and allocate an unused stable ID', () => {
    const value = rule(), draft = blankAdjustmentDraft(value, 'charges')
    assert.deepEqual(draft, { id: 'charge-1', label: '', kind: 'FIXED', pounds: '', percent: '', minimumIncludes: '', when: null })
    assert.equal(blankAdjustmentDraft(value, 'discounts').kind, '')
    value.charges.push({ id: 'charge-1', label: 'Existing', amountPence: 1, minimumIncludes: false })
    assert.equal(blankAdjustmentDraft(value, 'charges').id, 'charge-2')
    assert.equal(value.adjustmentApplicability, undefined)
})
test('creates real supported rules that calculate exact VAT and penny allocation through the backend', () => {
    const original = rule(), before = JSON.stringify(original)
    let next = applyPriceAdjustment(original, 'charges', charge(original))
    next = applyPriceAdjustment(next, 'discounts', discount(next))
    validatePricingRule(next)
    const context = { routeLegs: [], ...resolveMarketplacePricingAdjustments(next, { vehicleType: 'VAN' }) }
    const price = calculateMarketplacePrice(next, context)
    assert.equal(price.grossPence, 14400); assert.equal(price.platformFeePence, 1296); assert.equal(price.contractorPence, 13104)
    const afterMinimum = calculateMarketplacePrice(changeDiscountTiming(next, 'AFTER_MINIMUM'), context)
    assert.equal(afterMinimum.grossPence, 13499); assert.equal(afterMinimum.platformFeePence, 1215); assert.equal(afterMinimum.contractorPence, 12284)
    assert.equal(next.version, original.version)
    assert.equal(JSON.stringify(original), before)
})
test('fixed and percentage discounts use distinct raw fields without reinterpreting the inactive amount', () => {
    const value = rule(), draft = { ...discount(value), pounds: '7.23', percent: '2.15' }
    const fixed = applyPriceAdjustment(value, 'discounts', { ...draft, kind: 'FIXED' })
    const percent = applyPriceAdjustment(value, 'discounts', draft)
    assert.equal(fixed.discounts[0].amountPence, 723)
    assert.equal(percent.discounts[0].basisPoints, 215)
    assert.equal(draft.pounds, '7.23'); assert.equal(draft.percent, '2.15')
})
test('edits preserve ID, order, unrelated prices, bindings and the original object', () => {
    let value = applyPriceAdjustment(rule(), 'charges', charge(rule()))
    value = applyPriceAdjustment(value, 'charges', { ...charge(value), label: 'Second charge' })
    const before = JSON.stringify(value), draft = priceAdjustmentDraft(value, 'charges', 'charge-2')
    const next = applyPriceAdjustment(value, 'charges', { ...draft, pounds: '9.99', label: 'Updated', minimumIncludes: 'AFTER_MINIMUM' }, 'charge-2')
    assert.deepEqual(next.charges.map(item => item.id), ['charge-1', 'charge-2'])
    assert.equal(next.charges[1].amountPence, 999); assert.equal(next.charges[1].minimumIncludes, false)
    assert.deepEqual(next.charges[0], value.charges[0])
    assert.deepEqual(next.tax, value.tax); assert.deepEqual(next.model, value.model)
    next.adjustmentApplicability.charges[0].when.vehicleTypes.push('CAR')
    assert.equal(JSON.stringify(value), before)
})
test('partial legacy migration changes only the explicit row and the backend still rejects missing bindings', () => {
    const value = rule()
    value.charges = [{ id: 'legacy', label: 'Legacy', amountPence: 250, minimumIncludes: true }]
    value.discounts = [{ id: 'old-discount', label: 'Old discount', kind: 'FIXED', amountPence: 100 }]
    const before = JSON.stringify(value), draft = priceAdjustmentDraft(value, 'charges', 'legacy')
    assert.equal(draft.when, null)
    assert.throws(() => applyPriceAdjustment(value, 'charges', draft, 'legacy'), /Choose when/)
    const next = applyPriceAdjustment(value, 'charges', { ...draft, when: { kind: 'ALWAYS' } }, 'legacy')
    assert.deepEqual(next.adjustmentApplicability.discounts, [])
    assert.throws(() => validateAdjustmentApplicability(next, next.adjustmentApplicability), /Each adjustment/)
    assert.deepEqual(next.discounts, value.discounts)
    assert.equal(JSON.stringify(value), before)
})
test('removal clears only its matching binding and never creates applicability on a legacy rule', () => {
    const legacy = { ...rule(), charges: [{ id: 'legacy', label: 'Legacy', amountPence: 1, minimumIncludes: true }] }
    assert.equal(removePriceAdjustment(legacy, 'charges', 'legacy').adjustmentApplicability, undefined)
    let value = applyPriceAdjustment(rule(), 'charges', charge(rule()))
    value = applyPriceAdjustment(value, 'discounts', discount(value))
    const next = removePriceAdjustment(value, 'charges', 'charge-1')
    assert.deepEqual(next.charges, []); assert.deepEqual(next.adjustmentApplicability.charges, [])
    assert.deepEqual(next.discounts, value.discounts); assert.deepEqual(next.adjustmentApplicability.discounts, value.adjustmentApplicability.discounts)
    assert.throws(() => removePriceAdjustment(value, 'charges', 'missing'))
})
test('guards duplicate IDs, stale edits, ID changes and 100 rows per group', () => {
    const first = applyPriceAdjustment(rule(), 'charges', charge(rule()))
    assert.throws(() => applyPriceAdjustment(first, 'charges', charge(rule())), /identifier/)
    assert.throws(() => applyPriceAdjustment(first, 'charges', { ...charge(first), id: 'renamed' }, 'charge-1'), /changed/)
    assert.throws(() => applyPriceAdjustment(first, 'charges', charge(first), 'missing'), /changed/)
    const full = { ...rule(), charges: Array.from({ length: 100 }, (_, i) => ({ id: 'charge-' + (i + 1), label: 'Charge ' + i, amountPence: 0, minimumIncludes: false })) }
    assert.throws(() => blankAdjustmentDraft(full, 'charges'), /at most 100/)
    assert.throws(() => applyPriceAdjustment(full, 'charges', { ...charge(rule()), id: 'new' }), /limit/)
    assert.equal(supportsAdjustmentAmounts({ ...full, charges: [...full.charges, { ...full.charges[0], id: 'extra' }] }), false)
})
test('matches money/percentage/label boundaries without blank, negative, exponent or fractional-penny coercion', () => {
    const value = rule(), valid = charge(value)
    for (const pounds of ['', '-1', '1.001', '1e3', ' 5', '21474836.48']) assert.throws(() => applyPriceAdjustment(value, 'charges', { ...valid, pounds }))
    assert.equal(applyPriceAdjustment(value, 'charges', { ...valid, pounds: '21474836.47' }).charges[0].amountPence, 2147483647)
    assert.equal(applyPriceAdjustment(value, 'charges', { ...valid, pounds: '0' }).charges[0].amountPence, 0)
    for (const percent of ['100.01', '-1', '', '0.001']) assert.throws(() => applyPriceAdjustment(value, 'discounts', { ...discount(value), percent }))
    assert.equal(applyPriceAdjustment(value, 'discounts', { ...discount(value), percent: '100' }).discounts[0].basisPoints, 10000)
    assert.equal(applyPriceAdjustment(value, 'charges', { ...valid, label: 'a'.repeat(200) }).charges[0].label.length, 200)
    for (const label of ['', ' ', 'a'.repeat(201)]) assert.throws(() => applyPriceAdjustment(value, 'charges', { ...valid, label }))
})
test('requires explicit complete applicability and blocks unsupported inspection conditions', () => {
    const value = rule(), valid = charge(value)
    for (const when of [null, { kind: 'MATCH' }, { kind: 'MATCH', vehicleTypes: [] }, { kind: 'MATCH', vehicleTypes: ['CAR', 'CAR'] }, { kind: 'MATCH', vehicleTypes: ['UNKNOWN'] }, { kind: 'ALWAYS', coupon: 'x' }])
        assert.throws(() => applyPriceAdjustment(value, 'charges', { ...valid, when }))
    assert.throws(() => applyPriceAdjustment(value, 'charges', { ...valid, minimumIncludes: '' }))
    assert.throws(() => applyPriceAdjustment(value, 'charges', { ...valid, when: { kind: 'MATCH', vehicleConditions: ['RUNNING'] } }, null, true), /Inspection/)
    assert.equal(applyPriceAdjustment(value, 'charges', valid, null, true).charges.length, 1)
})
test('unsupported or malformed items remain read-only without throwing or changing input', () => {
    for (const value of [null, { ...rule(), charges: undefined }, { ...rule(), charges: [null] }, { ...rule(), charges: ['unexpected'] },
        { ...rule(), model: { kind: 'HOURLY', pencePerHour: 100 } },
        { ...rule(), model: { kind: 'MILEAGE', pencePerMile: 100 }, billableLegs: ['UNKNOWN_LEG'] },
        { ...rule(), charges: [{ id: 'a', label: 'Future', amountPence: 1, minimumIncludes: true, future: 1 }] }]) {
        const before = JSON.stringify(value)
        assert.equal(supportsAdjustmentAmounts(value), false)
        assert.throws(() => blankAdjustmentDraft(value, 'charges'))
        assert.equal(JSON.stringify(value), before)
    }
})
test('timing is an explicit supported rule change and cannot change tax, amounts or applicability', () => {
    const value = applyPriceAdjustment(rule(), 'discounts', discount(rule()))
    const next = changeDiscountTiming(value, 'AFTER_MINIMUM')
    assert.deepEqual({ ...next, discountTiming: value.discountTiming }, value)
    assert.throws(() => changeDiscountTiming(value, 'UNKNOWN'))
    assert.equal(value.discountTiming, 'BEFORE_MINIMUM')
})
test('web offers empty-rule authoring and existing-row editing without mutating prices during render', () => {
    const value = rule(), before = JSON.stringify(value), html = render(value)
    assert.match(html, />Add charge</); assert.match(html, />Add discount</)
    assert.equal(JSON.stringify(value), before)
    let configured = applyPriceAdjustment(value, 'charges', charge(value))
    configured = applyPriceAdjustment(configured, 'discounts', discount(configured))
    const existing = render(configured)
    assert.match(existing, />Edit charge</); assert.match(existing, />Remove charge</)
    assert.match(existing, />Edit discount</); assert.match(existing, />Remove discount</)
    assert.match(existing, /When discounts are deducted/); assert.match(existing, /discounts can reduce the price floor/)
    assert.doesNotMatch(existing, /charge-1|discount-1/)
})
test('generated native helper retains exact shared implementation', () => {
    const source = readFileSync(path.join(root, 'src/lib/tradeMarketplaceAdjustmentEditing.ts'), 'utf8')
    const native = readFileSync(path.join(root, 'carmazium app/carmazium app/src/lib/tradeMarketplaceAdjustmentEditing.ts'), 'utf8')
    assert.ok(native.endsWith(source))
})

const requireNative = require
const InteractiveReact = requireNative('react')
const { act, create } = requireNative('react-test-renderer')
globalThis.IS_REACT_ACT_ENVIRONMENT = true
function interactiveLoader() {
    const modules = new Map()
    function module(file) {
        if (!path.extname(file)) file += existsSync(file + '.tsx') ? '.tsx' : '.ts'
        if (modules.has(file)) return modules.get(file)
        const exports = {}; modules.set(file, exports)
        const code = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText
        const dependency = name => {
            if (name === 'react') return InteractiveReact
            if (name === 'react/jsx-runtime') return requireNative(name)
            if (name.endsWith('/apiClient')) return { apiClient() { throw new Error('No network in editor interaction tests') } }
            if (name === '@/components/ui/Button') return { Button: ({ variant, ...props }) => InteractiveReact.createElement('button', props) }
            if (name.startsWith('@/')) return module(path.join(root, 'src', name.slice(2)))
            if (name.startsWith('.')) return module(path.resolve(path.dirname(file), name))
            throw new Error('Unexpected interactive dependency: ' + name)
        }
        new Function('exports', 'require', 'process', code)(exports, dependency, { env: {} })
        return exports
    }
    return module
}
const nodeText = node => typeof node === 'string' || typeof node === 'number' ? String(node) : node?.children?.map(nodeText).join('') ?? ''
const editorButton = (tree, label) => tree.root.findAllByType('button').find(node => nodeText(node) === label)
const editorField = (tree, label) => tree.root.findByProps({ 'aria-label': label })
async function press(h, label) {
    const target = editorButton(h.tree, label)
    assert.ok(target, 'Missing control: ' + label); assert.equal(!!target.props.disabled, false, 'Disabled: ' + label)
    await act(async () => target.props.onClick())
}
async function input(h, label, value) {
    await act(async () => editorField(h.tree, label).props.onChange({ target: { value, setCustomValidity() {} } }))
}
async function mountEditor(initial = rule(), fixedOnly = false) {
    const module = interactiveLoader()
    const { PriceRuleEditor } = module(path.join(root, 'src/components/tradexchange/marketplace/PriceRuleEditor.tsx'))
    const state = { value: structuredClone(initial), changes: [] }
    function Host() {
        const [value, update] = InteractiveReact.useState(state.value)
        return InteractiveReact.createElement(PriceRuleEditor, { value, fixedOnly, onChange(next) { state.value = next; state.changes.push(structuredClone(next)); update(next) } })
    }
    let tree; await act(async () => { tree = create(InteractiveReact.createElement(Host)) })
    return { tree, state, close: () => act(async () => tree.unmount()) }
}
async function completeCharge(h) {
    await input(h, 'Adjustment label', 'Vehicle supplement')
    await input(h, 'Charge amount (£)', '12.34')
    await input(h, 'How this charge affects the minimum', 'AFTER_MINIMUM')
    await input(h, 'When this adjustment applies', 'ALWAYS')
}
test('web add/edit drafts block service save and method replacement until explicit Apply or Cancel', async () => {
    const h = await mountEditor(), before = structuredClone(h.state.value)
    await press(h, 'Add charge')
    assert.equal(editorField(h.tree, 'Finish editing the charge or discount').props.required, true)
    assert.equal(editorButton(h.tree, 'Change pricing method or rates').props.disabled, true)
    await completeCharge(h)
    assert.deepEqual(h.state.value, before)
    await press(h, 'Apply charge')
    assert.equal(h.state.value.charges[0].amountPence, 1234)
    assert.equal(h.state.value.charges[0].minimumIncludes, false)
    assert.equal(h.tree.root.findAllByProps({ 'aria-label': 'Finish editing the charge or discount' }).length, 0)
    await press(h, 'Edit charge'); await input(h, 'Charge amount (£)', '99.99'); await press(h, 'Cancel charge changes')
    assert.equal(h.state.value.charges[0].amountPence, 1234)
    await h.close()
})
test('web preserves invalid raw amounts and independent fixed/percentage drafts while switching type', async () => {
    const h = await mountEditor()
    await press(h, 'Add discount')
    await input(h, 'Adjustment label', 'Saving')
    await input(h, 'Discount type', 'FIXED'); await input(h, 'Discount amount (£)', '1.234')
    await input(h, 'When this adjustment applies', 'ALWAYS')
    assert.equal(editorButton(h.tree, 'Apply discount').props.disabled, true)
    await input(h, 'Discount type', 'PERCENT'); await input(h, 'Discount percentage (%)', '12.50')
    await input(h, 'Discount type', 'FIXED')
    assert.equal(editorField(h.tree, 'Discount amount (£)').props.value, '1.234')
    assert.equal(editorButton(h.tree, 'Apply discount').props.disabled, true)
    await input(h, 'Discount type', 'PERCENT')
    assert.equal(editorField(h.tree, 'Discount percentage (%)').props.value, '12.50')
    await press(h, 'Apply discount')
    assert.equal(h.state.value.discounts[0].basisPoints, 1250)
    assert.equal(h.state.value.discounts[0].amountPence, undefined)
    await h.close()
})
test('web keeps selected-vehicle choices when switching applicability modes', async () => {
    const h = await mountEditor()
    await press(h, 'Add charge'); await completeCharge(h)
    await input(h, 'When this adjustment applies', 'MATCH')
    assert.equal(editorButton(h.tree, 'Apply charge').props.disabled, true)
    const van = h.tree.root.findAllByType('label').find(node => nodeText(node) === 'Vans').findByType('input')
    await act(async () => van.props.onChange({ target: { checked: true } }))
    await input(h, 'When this adjustment applies', 'ALWAYS'); await input(h, 'When this adjustment applies', 'MATCH')
    const restored = h.tree.root.findAllByType('label').find(node => nodeText(node) === 'Vans').findByType('input')
    assert.equal(restored.props.checked, true)
    await press(h, 'Apply charge')
    assert.deepEqual(h.state.value.adjustmentApplicability.charges[0].when, { kind: 'MATCH', vehicleTypes: ['VAN'] })
    await h.close()
})
test('web removes the chosen row/binding and exposes explicit global discount timing', async () => {
    let value = applyPriceAdjustment(rule(), 'charges', charge(rule()))
    value = applyPriceAdjustment(value, 'discounts', discount(value))
    const h = await mountEditor(value)
    await input(h, 'When discounts are deducted', 'AFTER_MINIMUM')
    assert.equal(h.state.value.discountTiming, 'AFTER_MINIMUM')
    await press(h, 'Remove charge')
    assert.deepEqual(h.state.value.charges, []); assert.deepEqual(h.state.value.adjustmentApplicability.charges, [])
    assert.equal(h.state.value.discounts.length, 1)
    await h.close()
})
test('web inspection can author type-only adjustments and never offers new condition predicates', async () => {
    const h = await mountEditor(rule(), true)
    await press(h, 'Add charge'); await completeCharge(h); await input(h, 'When this adjustment applies', 'MATCH')
    assert.ok(!nodeText(h.tree.toJSON()).includes('Vehicle conditions'))
    assert.ok(nodeText(h.tree.toJSON()).includes('Inspection adjustments use vehicle types or every booking'))
    assert.equal(editorButton(h.tree, 'Apply charge').props.disabled, true)
    await press(h, 'Cancel charge changes'); assert.deepEqual(h.state.value.charges, [])
    await h.close()
})

test('web new single-mileage prices require an explicit VAT choice before creating a rule', async () => {
    const h = await mountEditor(null)
    await input(h, 'Your rate per mile (£)', '1.25')
    assert.equal(editorButton(h.tree, 'Set price').props.disabled, true)
    assert.equal(h.state.value, null)
    await input(h, 'Provider VAT treatment', 'NONE')
    await act(async () => editorField(h.tree, 'Collection to destination').props.onChange({ target: { checked: true } }))
    await press(h, 'Set price')
    assert.deepEqual(h.state.value.tax, { mode: 'NONE' })
    await h.close()
})
test('web new fixed prices require a valid explicit VAT rate when VAT applies', async () => {
    const h = await mountEditor(null)
    await input(h, 'Pricing method', 'FIXED'); await input(h, 'Your fixed price (£)', '50')
    await input(h, 'Provider VAT treatment', 'EXCLUSIVE')
    assert.equal(editorButton(h.tree, 'Set price').props.disabled, true)
    await input(h, 'VAT rate (%)', '100.01')
    assert.equal(editorButton(h.tree, 'Set price').props.disabled, true)
    await input(h, 'VAT rate (%)', '20')
    await press(h, 'Set price')
    assert.deepEqual(h.state.value.tax, { mode: 'EXCLUSIVE', basisPoints: 2000 })
    await h.close()
})
