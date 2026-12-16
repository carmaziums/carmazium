import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const root = path.resolve(import.meta.dirname, '..')
const requireNative = createRequire(path.join(root, 'carmazium app/carmazium app/package.json'))
const React = requireNative('react')
const { act, create } = requireNative('react-test-renderer')
const ts = requireNative('typescript')
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const clone = value => JSON.parse(JSON.stringify(value))
const rule = () => ({
    version: 'existing-rule', model: { kind: 'MILEAGE', pencePerMile: 125 },
    billableLegs: ['COLLECTION_TO_DESTINATION'], minimumPence: 5000, basePence: 900,
    tax: { mode: 'INCLUSIVE', basisPoints: 2000 }, discountTiming: 'AFTER_MINIMUM',
    charges: [{ id: 'large', label: 'Large vehicle', amountPence: 500, minimumIncludes: false }],
    discounts: [{ id: 'small', label: 'Small vehicle saving', kind: 'PERCENT', basisPoints: 500 }],
})
function loader() {
    const cache = new Map()
    function load(filename) {
        if (!path.extname(filename)) filename += fs.existsSync(filename + '.tsx') ? '.tsx' : '.ts'
        if (cache.has(filename)) return cache.get(filename)
        const exports = {}; cache.set(filename, exports)
        const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
            compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
        }).outputText
        const req = name => {
            if (name === 'react') return React
            if (name === 'react/jsx-runtime') return requireNative(name)
            if (name.endsWith('/apiClient')) return { apiClient() { throw new Error('No API calls are allowed in editor tests') } }
            if (name === '@/components/ui/Button') return { Button: ({ children, ...props }) => React.createElement('button', props, children) }
            if (name.endsWith('/ServiceAvailabilityEditor')) return { ServiceAvailabilityEditor: () => React.createElement('aside', null, 'Availability') }
            if (name.endsWith('/ServiceEarningsPreview')) return { ServiceEarningsPreview: () => React.createElement('aside', null, 'Illustration') }
            if (name.startsWith('@/')) return load(path.join(root, 'src', name.slice(2)))
            if (name.startsWith('.')) return load(path.resolve(path.dirname(filename), name))
            throw new Error('Unexpected editor dependency: ' + name)
        }
        new Function('exports', 'require', 'process', code)(exports, req, { env: {} })
        return exports
    }
    return load
}
function text(node) {
    if (typeof node === 'string' || typeof node === 'number') return String(node)
    return node?.children?.map(text).join('') ?? ''
}
const button = (tree, label) => tree.root.findAllByType('button').find(node => text(node) === label)
const field = (tree, label) => tree.root.findByProps({ 'aria-label': label })
async function click(tree, label) {
    const node = button(tree, label); assert.ok(node, 'Missing button ' + label); assert.equal(!!node.props.disabled, false, label + ' disabled')
    await act(async () => node.props.onClick())
}
async function enter(tree, label, value) {
    const node = field(tree, label), validity = []
    await act(async () => node.props.onChange({ target: { value, setCustomValidity: message => validity.push(message) } }))
    return validity
}
async function mount(initial = rule(), fixedOnly = false) {
    const load = loader(), { PriceRuleEditor } = load(path.join(root, 'src/components/tradexchange/marketplace/PriceRuleEditor.tsx'))
    const state = { value: clone(initial), changes: [] }
    function Host() {
        const [value, setValue] = React.useState(state.value)
        state.external = next => { state.value = clone(next); setValue(state.value) }
        return React.createElement(PriceRuleEditor, { value, fixedOnly, onChange(next) { state.value = next; state.changes.push(clone(next)); setValue(next) } })
    }
    let tree; await act(async () => { tree = create(React.createElement(Host)) })
    return { tree, state, close: async () => act(async () => tree.unmount()) }
}
async function chooseReplacement(h, kind) {
    await click(h.tree, 'Change pricing method or rates')
    await enter(h.tree, 'Pricing method', kind)
}
async function twoRates(h, kind = 'TIERED_MILEAGE') {
    await chooseReplacement(h, kind)
    await click(h.tree, 'Add mileage limit')
    await enter(h.tree, 'Upper mileage limit for rate 1', '50')
    await enter(h.tree, 'Price per mile for rate 1 (£)', '2.00')
    await enter(h.tree, 'Price per mile for rate 2 (£)', '1.25')
}
const shared = loader()
const { parseBillableLegs, supportsEditableBillableLegs, setBillableLegs, replacePricingModel, billableLegChoices } = shared(path.join(root, 'src/lib/tradeMarketplaceMileageEditing.ts'))
const { supportsAdjustmentEditing } = shared(path.join(root, 'src/lib/tradeMarketplaceApplicability.ts'))
const { calculateMarketplacePrice, validatePricingRule, MILLIMETRES_PER_MILE } = shared(path.join(root, 'backend/src/services/marketplace-pricing.ts'))
const legs = billableLegChoices.map(choice => choice.value)
const models = [
    { kind: 'MILEAGE', pencePerMile: 125 },
    { kind: 'TIERED_MILEAGE', tiers: [{ upToMiles: 50, pencePerMile: 200 }, { upToMiles: null, pencePerMile: 100 }] },
    { kind: 'BANDED_MILEAGE', bands: [{ upToMiles: 50, pencePerMile: 200 }, { upToMiles: null, pencePerMile: 100 }] },
]
const providerRule = () => ({ ...rule(), billableLegs: ['DESTINATION_TO_BASE', 'BASE_TO_COLLECTION'] })
async function check(h, label, checked) {
    await act(async () => field(h.tree, label).props.onChange({ target: { checked } }))
}
test('all seven nonempty subsets are valid for each supported mileage model, including provider-only legs', () => {
    for (const model of models) for (let mask = 1; mask < 8; mask++) {
        const selected = legs.filter((_leg, index) => mask & (1 << index)), value = { ...rule(), model, billableLegs: selected }
        assert.equal(supportsEditableBillableLegs(value), true)
        assert.equal(supportsAdjustmentEditing(value), true)
        validatePricingRule(value)
        const parsed = parseBillableLegs(selected); assert.deepEqual(parsed, selected); assert.notEqual(parsed, selected)
    }
})
test('unknown, duplicate, missing, empty and invalid model/leg shapes fail closed without normalization', () => {
    for (const selected of [null, undefined, {}, [], [legs[0], legs[0]], ['UNKNOWN'], [null], [...legs, legs[0]]]) {
        assert.throws(() => parseBillableLegs(selected))
        assert.equal(supportsEditableBillableLegs({ ...rule(), billableLegs: selected }), false)
    }
    for (const value of [null, { ...rule(), model: { kind: 'HOURLY', pencePerHour: 100 } }, { ...rule(), model: { ...models[0], future: true } }, { ...rule(), model: { kind: 'FIXED', pricePence: 1 } }]) {
        assert.equal(supportsEditableBillableLegs(value), false)
    }
    assert.equal(supportsEditableBillableLegs({ ...rule(), model: { kind: 'FIXED', pricePence: 1 }, billableLegs: [] }), true)
})
test('leg changes clone and preserve all unrelated prices, IDs, tax and legacy applicability', () => {
    const value = providerRule(), original = clone(value), next = setBillableLegs(value, [legs[0]])
    assert.deepEqual({ ...next, billableLegs: original.billableLegs }, original)
    assert.equal(next.adjustmentApplicability, undefined)
    next.charges[0].label = 'Separate copy'
    assert.deepEqual(value, original)
    assert.throws(() => setBillableLegs({ ...value, model: { kind: 'FIXED', pricePence: 1 }, billableLegs: [] }, [legs[0]]))
})
test('mileage replacement preserves exact existing leg order; fixed replacement and fixed-to-mileage are explicit', () => {
    const original = providerRule()
    const next = replacePricingModel(original, models[1])
    assert.deepEqual(next.billableLegs, original.billableLegs)
    assert.deepEqual({ ...next, model: original.model }, original)
    const fixed = replacePricingModel(original, { kind: 'FIXED', pricePence: 3000 })
    assert.deepEqual(fixed.billableLegs, [])
    assert.throws(() => replacePricingModel(fixed, models[0]), /Choose at least one/)
    const mileage = replacePricingModel(fixed, models[0], [legs[2]])
    assert.deepEqual(mileage.billableLegs, [legs[2]])
    assert.deepEqual(original, providerRule())
})
test('authoritative engine prices the summed selected distance once for rates, tiers and bands', () => {
    const routeLegs = legs.map((leg, index) => ({ leg, distanceMillimetres: [10, 20, 30][index] * MILLIMETRES_PER_MILE }))
    const context = { routeLegs, chargeIds: [], discountIds: [] }
    const prices = models.map(model => calculateMarketplacePrice({ ...rule(), model, billableLegs: [...legs] }, context))
    assert.deepEqual(prices.map(price => price.billableMillimetres), [60, 60, 60].map(miles => miles * MILLIMETRES_PER_MILE))
    assert.deepEqual(prices.map(price => price.servicePence), [7500, 11000, 6000])
    const providerOnly = calculateMarketplacePrice({ ...rule(), billableLegs: [legs[0]] }, context)
    assert.equal(providerOnly.servicePence, 1250)
    assert.equal(providerOnly.minimumAdjustmentPence, 2850)
    assert.equal(providerOnly.grossPence, 5000)
})
test('existing provider-only rules open without writes and direct rate edits retain their legs', async () => {
    const initial = providerRule(), h = await mount(initial)
    assert.equal(h.state.changes.length, 0)
    assert.ok(text(h.tree.toJSON()).includes('Destination to operating base'))
    assert.ok(button(h.tree, 'Change mileage journey parts'))
    await enter(h.tree, 'Price per road mile (£)', '2.50')
    assert.deepEqual(h.state.value.billableLegs, initial.billableLegs)
    assert.equal(h.state.value.model.pencePerMile, 250)
    await h.close()
})
test('existing leg drafts require Apply or Cancel, allow provider-only choices, and retain the original before Apply', async () => {
    const initial = rule(), h = await mount(initial)
    await click(h.tree, 'Change mileage journey parts')
    assert.equal(field(h.tree, 'Finish editing mileage journey parts').props.required, true)
    assert.equal(button(h.tree, 'Change pricing method or rates').props.disabled, true)
    await check(h, 'Collection to destination', false)
    assert.equal(button(h.tree, 'Apply journey parts').props.disabled, true)
    await check(h, 'Operating base to collection', true)
    assert.deepEqual(h.state.value, initial)
    await click(h.tree, 'Apply journey parts')
    assert.deepEqual(h.state.value.billableLegs, [legs[0]])
    assert.equal(h.tree.root.findAllByProps({ 'aria-label': 'Finish editing mileage journey parts' }).length, 0)
    await click(h.tree, 'Change mileage journey parts')
    await check(h, 'Destination to operating base', true)
    await click(h.tree, 'Cancel journey changes')
    assert.deepEqual(h.state.value.billableLegs, [legs[0]])
    await h.close()
})
test('leg Apply preserves newer unrelated values and raw invalid money text', async () => {
    const h = await mount()
    await click(h.tree, 'Change mileage journey parts')
    await check(h, 'Operating base to collection', true)
    await enter(h.tree, 'Minimum booking charge (£)', '50.001')
    await act(async () => h.state.external({ ...h.state.value, basePence: 1234 }))
    await click(h.tree, 'Apply journey parts')
    assert.equal(h.state.value.basePence, 1234)
    assert.equal(field(h.tree, 'Minimum booking charge (£)').props.value, '50.001')
    assert.equal(h.state.value.minimumPence, 5000)
    assert.deepEqual(h.state.value.billableLegs, [legs[1], legs[0]])
    await h.close()
})
test('a concurrent change to stored legs cannot be overwritten by an old leg draft', async () => {
    const h = await mount()
    await click(h.tree, 'Change mileage journey parts')
    await check(h, 'Operating base to collection', true)
    await act(async () => h.state.external({ ...h.state.value, billableLegs: [legs[2]] }))
    assert.equal(button(h.tree, 'Apply journey parts').props.disabled, true)
    assert.match(text(h.tree.toJSON()), /changed while you were editing/)
    await click(h.tree, 'Cancel journey changes')
    assert.deepEqual(h.state.value.billableLegs, [legs[2]])
    await h.close()
})
test('new mileage, progressive and banded rules require an explicit leg choice', async () => {
    for (const model of models) {
        const h = await mount(null)
        await enter(h.tree, 'Pricing method', model.kind)
        if (model.kind === 'MILEAGE') await enter(h.tree, 'Your rate per mile (£)', '1.25')
        else {
            await enter(h.tree, 'Price per mile for rate 1 (£)', '1.25')
            await enter(h.tree, 'Minimum booking charge (£)', '0')
            await enter(h.tree, 'Additional base / call-out (£)', '0')
        }
        await enter(h.tree, 'Provider VAT treatment', 'NONE')
        for (const choice of billableLegChoices) assert.equal(field(h.tree, choice.label).props.checked, false)
        assert.equal(button(h.tree, 'Set price').props.disabled, true)
        assert.equal(h.state.value, null)
        await check(h, 'Destination to operating base', true)
        await click(h.tree, 'Set price')
        assert.deepEqual(h.state.value.billableLegs, [legs[2]])
        await h.close()
    }
})
test('new-price method switches retain mileage choices locally but fixed prices emit no legs', async () => {
    const h = await mount(null)
    await enter(h.tree, 'Your rate per mile (£)', '1.25')
    await check(h, 'Operating base to collection', true)
    await enter(h.tree, 'Pricing method', 'FIXED')
    await enter(h.tree, 'Your fixed price (£)', '75')
    await enter(h.tree, 'Pricing method', 'MILEAGE')
    assert.equal(field(h.tree, 'Operating base to collection').props.checked, true)
    await enter(h.tree, 'Pricing method', 'FIXED')
    await enter(h.tree, 'Provider VAT treatment', 'NONE')
    await click(h.tree, 'Set price')
    assert.deepEqual(h.state.value.billableLegs, [])
    await h.close()
})
test('replacement retains exact provider legs and newer unrelated amounts across mileage model changes', async () => {
    const h = await mount(providerRule())
    await twoRates(h)
    assert.equal(field(h.tree, 'Collection to destination').props.checked, false)
    await act(async () => h.state.external({ ...h.state.value, basePence: 2500 }))
    await click(h.tree, 'Apply replacement')
    assert.deepEqual(h.state.value.billableLegs, providerRule().billableLegs)
    assert.equal(h.state.value.basePence, 2500)
    assert.equal(h.state.value.model.kind, 'TIERED_MILEAGE')
    await h.close()
})
test('replacement keeps selections through fixed mode and only clears on explicit fixed Apply', async () => {
    const initial = providerRule(), h = await mount(initial)
    await chooseReplacement(h, 'FIXED')
    await enter(h.tree, 'Your fixed price (£)', '90')
    assert.match(text(h.tree.toJSON()), /removes the mileage journey parts/)
    await enter(h.tree, 'Pricing method', 'MILEAGE')
    assert.equal(field(h.tree, 'Destination to operating base').props.checked, true)
    assert.equal(field(h.tree, 'Operating base to collection').props.checked, true)
    await enter(h.tree, 'Pricing method', 'FIXED')
    assert.deepEqual(h.state.value, initial)
    await click(h.tree, 'Apply replacement')
    assert.deepEqual(h.state.value.billableLegs, [])
    await h.close()
})
test('fixed-to-mileage replacement never inserts a hidden customer leg', async () => {
    const initial = { ...rule(), model: { kind: 'FIXED', pricePence: 5000 }, billableLegs: [] }, h = await mount(initial)
    await chooseReplacement(h, 'MILEAGE')
    await enter(h.tree, 'Your rate per mile (£)', '1.25')
    assert.equal(button(h.tree, 'Apply replacement').props.disabled, true)
    await check(h, 'Operating base to collection', true)
    await click(h.tree, 'Apply replacement')
    assert.deepEqual(h.state.value.billableLegs, [legs[0]])
    await h.close()
})
test('stale model replacements fail closed while preserving the new parent state', async () => {
    const h = await mount(providerRule())
    await twoRates(h)
    const concurrent = { ...h.state.value, model: { kind: 'MILEAGE', pencePerMile: 350 } }
    await act(async () => h.state.external(concurrent))
    assert.equal(button(h.tree, 'Apply replacement').props.disabled, true)
    assert.match(text(h.tree.toJSON()), /changed while you were editing/)
    await click(h.tree, 'Cancel replacement')
    assert.deepEqual(h.state.value, concurrent)
    await h.close()
})
test('inspection remains fixed-only, and malformed/future rules stay read-only unchanged', async () => {
    const h = await mount(null, true)
    assert.equal(h.tree.root.findAllByProps({ type: 'checkbox' }).length, 0)
    assert.deepEqual(field(h.tree, 'Pricing method').findAllByType('option').map(node => node.props.value), ['FIXED'])
    await h.close()
    for (const initial of [
        { ...rule(), billableLegs: [] }, { ...rule(), billableLegs: [legs[0], legs[0]] }, { ...rule(), billableLegs: ['UNKNOWN'] },
        { ...providerRule(), model: { ...models[0], future: true } },
        { ...providerRule(), adjustmentApplicability: { schemaVersion: 2, charges: [], discounts: [] } },
    ]) {
        const h = await mount(initial)
        assert.equal(h.tree.root.findAllByType('button').length, 0)
        assert.deepEqual(h.state.value, initial); assert.equal(h.state.changes.length, 0)
        await h.close()
    }
})
test('leg and adjustment drafts cannot be opened as competing structural editors', async () => {
    const h = await mount()
    await click(h.tree, 'Add charge')
    assert.equal(button(h.tree, 'Change mileage journey parts').props.disabled, true)
    await click(h.tree, 'Cancel charge changes')
    await click(h.tree, 'Change mileage journey parts')
    let ancestor = button(h.tree, 'Add charge').parent, disabled = false
    while (ancestor) { disabled ||= ancestor.type === 'fieldset' && !!ancestor.props.disabled; ancestor = ancestor.parent }
    assert.equal(disabled, true)
    await click(h.tree, 'Cancel journey changes')
    await h.close()
})

test('retained leg Apply handlers preserve the latest parent amounts and fields', async () => {
    const h = await mount()
    await click(h.tree, 'Change mileage journey parts')
    await check(h, 'Operating base to collection', true)
    const apply = button(h.tree, 'Apply journey parts').props.onClick
    const latest = { ...h.state.value, basePence: 2678, tax: { mode: 'NONE' }, version: 'new-parent', futureMetadata: { retained: true } }
    await act(async () => h.state.external(latest))
    await act(async () => apply())
    assert.deepEqual(h.state.value, { ...latest, billableLegs: [legs[1], legs[0]] })
    await h.close()
})
test('retained replacement Apply handlers preserve unrelated updates and reject changed source models', async () => {
    const h = await mount(providerRule())
    await twoRates(h)
    const apply = button(h.tree, 'Apply replacement').props.onClick
    const latest = { ...h.state.value, basePence: 4567, tax: { mode: 'NONE' }, version: 'new-parent' }
    await act(async () => h.state.external(latest))
    await act(async () => apply())
    assert.deepEqual({ ...h.state.value, model: latest.model }, latest)
    await chooseReplacement(h, 'MILEAGE')
    await enter(h.tree, 'Your rate per mile (£)', '1.50')
    const stale = button(h.tree, 'Apply replacement').props.onClick
    const changed = { ...h.state.value, billableLegs: [legs[2]] }
    await act(async () => h.state.external(changed))
    await act(async () => stale())
    assert.deepEqual(h.state.value, changed)
    await h.close()
})
