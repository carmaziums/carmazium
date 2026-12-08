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
test('progressive replacement is explicit and preserves all non-model fields and unmigrated conditions', async () => {
    const initial = rule(), original = clone(initial), h = await mount(initial)
    await twoRates(h)
    assert.equal(h.state.changes.length, 0)
    assert.deepEqual(h.state.value, original)
    assert.ok(text(h.tree.toJSON()).includes('Earlier miles keep their earlier rate'))
    assert.equal(field(h.tree, 'Finish changing the pricing method').props.required, true)
    await click(h.tree, 'Apply replacement')
    assert.deepEqual(h.state.value.model, { kind: 'TIERED_MILEAGE', tiers: [{ upToMiles: 50, pencePerMile: 200 }, { upToMiles: null, pencePerMile: 125 }] })
    assert.deepEqual({ ...h.state.value, model: original.model }, original)
    assert.equal(h.state.value.adjustmentApplicability, undefined)
    assert.equal(h.tree.root.findAllByProps({ 'aria-label': 'Finish changing the pricing method' }).length, 0)
    await h.close()
})
test('whole-journey bands disclose their meaning and create bands rather than progressive tiers', async () => {
    const h = await mount()
    await twoRates(h, 'BANDED_MILEAGE')
    assert.ok(text(h.tree.toJSON()).includes('That band’s rate applies to every mile'))
    await click(h.tree, 'Apply replacement')
    assert.deepEqual(h.state.value.model, { kind: 'BANDED_MILEAGE', bands: [{ upToMiles: 50, pencePerMile: 200 }, { upToMiles: null, pencePerMile: 125 }] })
    await h.close()
})
test('cancelling edited tier thresholds retains the complete original rule', async () => {
    const initial = { ...rule(), model: { kind: 'TIERED_MILEAGE', tiers: [{ upToMiles: 50, pencePerMile: 200 }, { upToMiles: null, pencePerMile: 100 }] } }
    const h = await mount(initial)
    await click(h.tree, 'Change pricing method or rates')
    await enter(h.tree, 'Upper mileage limit for rate 1', '75')
    await enter(h.tree, 'Price per mile for rate 2 (£)', '0.50')
    await click(h.tree, 'Cancel replacement')
    assert.deepEqual(h.state.value, initial); assert.equal(h.state.changes.length, 0)
    await h.close()
})
test('invalid raw rate text and empty finite limits stay visible and cannot be applied', async () => {
    const h = await mount()
    await twoRates(h)
    await enter(h.tree, 'Price per mile for rate 1 (£)', '1.751')
    assert.equal(field(h.tree, 'Price per mile for rate 1 (£)').props.value, '1.751')
    assert.equal(button(h.tree, 'Apply replacement').props.disabled, true)
    await enter(h.tree, 'Price per mile for rate 1 (£)', '1.75')
    await enter(h.tree, 'Upper mileage limit for rate 1', '')
    assert.equal(field(h.tree, 'Upper mileage limit for rate 1').props.value, '')
    assert.equal(button(h.tree, 'Apply replacement').props.disabled, true)
    assert.equal(h.state.changes.length, 0)
    await h.close()
})
test('unordered, duplicate, fractional and excessive finite limits block replacement', async () => {
    const h = await mount()
    await twoRates(h)
    await click(h.tree, 'Add mileage limit')
    await enter(h.tree, 'Price per mile for rate 2 (£)', '1.50')
    for (const invalid of ['50', '25', '50.5', '50001', '0']) {
        await enter(h.tree, 'Upper mileage limit for rate 2', invalid)
        assert.equal(button(h.tree, 'Apply replacement').props.disabled, true, invalid)
    }
    await enter(h.tree, 'Upper mileage limit for rate 2', '100')
    assert.equal(button(h.tree, 'Apply replacement').props.disabled, false)
    assert.equal(h.state.changes.length, 0)
    await h.close()
})
test('finite rows can be removed but the unlimited final row cannot', async () => {
    const h = await mount()
    await twoRates(h)
    assert.equal(button(h.tree, 'Remove rate 2'), undefined)
    await click(h.tree, 'Remove rate 1')
    await click(h.tree, 'Apply replacement')
    assert.deepEqual(h.state.value.model, { kind: 'TIERED_MILEAGE', tiers: [{ upToMiles: null, pencePerMile: 125 }] })
    await h.close()
})
test('new multi-rate prices require explicit minimum, base and VAT with an entered VAT rate', async () => {
    const h = await mount(null)
    await enter(h.tree, 'Pricing method', 'TIERED_MILEAGE')
    await enter(h.tree, 'Price per mile for rate 1 (£)', '1.25')
    assert.equal(button(h.tree, 'Set price').props.disabled, true)
    await enter(h.tree, 'Minimum booking charge (£)', '0')
    await enter(h.tree, 'Additional base / call-out (£)', '0')
    assert.equal(button(h.tree, 'Set price').props.disabled, true)
    await enter(h.tree, 'Provider VAT treatment', 'EXCLUSIVE')
    assert.equal(button(h.tree, 'Set price').props.disabled, true)
    await enter(h.tree, 'VAT rate (%)', '100.01')
    assert.equal(button(h.tree, 'Set price').props.disabled, true)
    await enter(h.tree, 'VAT rate (%)', '20')
    await act(async () => field(h.tree, 'Collection to destination').props.onChange({ target: { checked: true } }))
    await click(h.tree, 'Set price')
    assert.equal(h.state.value.minimumPence, 0); assert.equal(h.state.value.basePence, 0)
    assert.deepEqual(h.state.value.tax, { mode: 'EXCLUSIVE', basisPoints: 2000 })
    assert.deepEqual(h.state.value.billableLegs, ['COLLECTION_TO_DESTINATION'])
    await h.close()
})
test('new whole-journey pricing can explicitly choose no VAT', async () => {
    const h = await mount(null)
    await enter(h.tree, 'Pricing method', 'BANDED_MILEAGE')
    await enter(h.tree, 'Price per mile for rate 1 (£)', '2.30')
    await enter(h.tree, 'Minimum booking charge (£)', '50')
    await enter(h.tree, 'Additional base / call-out (£)', '15')
    await enter(h.tree, 'Provider VAT treatment', 'NONE')
    await act(async () => field(h.tree, 'Collection to destination').props.onChange({ target: { checked: true } }))
    await click(h.tree, 'Set price')
    assert.deepEqual(h.state.value.model, { kind: 'BANDED_MILEAGE', bands: [{ upToMiles: null, pencePerMile: 230 }] })
    assert.deepEqual(h.state.value.tax, { mode: 'NONE' })
    assert.equal(h.state.value.minimumPence, 5000); assert.equal(h.state.value.basePence, 1500)
    await h.close()
})
test('inspection remains fixed-only and unsupported rules remain untouched', async () => {
    const newInspection = await mount(null, true)
    assert.deepEqual(field(newInspection.tree, 'Pricing method').findAllByType('option').map(node => node.props.value), ['FIXED'])
    await newInspection.close()
    for (const model of [{ kind: 'HOURLY', pencePerHour: 5000 }, { kind: 'MILEAGE', pencePerMile: 125, futureField: true }]) {
        const initial = { ...rule(), model }, h = await mount(initial)
        assert.equal(h.tree.root.findAllByType('input').length, 0)
        assert.equal(h.tree.root.findAllByType('button').length, 0)
        assert.deepEqual(h.state.value, initial); assert.equal(h.state.changes.length, 0)
        await h.close()
    }
})
test('invalid legs and future adjustment predicates stay read-only', async () => {
    for (const initial of [
        { ...rule(), billableLegs: ['UNKNOWN_LEG'] },
        { ...rule(), adjustmentApplicability: { schemaVersion: 2, charges: [], discounts: [] } },
        { ...rule(), adjustmentApplicability: { schemaVersion: 1, charges: [{ id: 'large', when: { kind: 'TIME_OF_DAY' } }], discounts: [] } },
    ]) {
        const h = await mount(initial)
        assert.equal(h.tree.root.findAllByType('button').length, 0); assert.equal(h.state.changes.length, 0)
        await h.close()
    }
})
test('the existing service editor uses the extracted real price editor', async () => {
    const load = loader(), { ServiceConfigurationEditor } = load(path.join(root, 'src/components/tradexchange/marketplace/ServiceConfigurationEditor.tsx'))
    const value = { schemaVersion: 1, title: 'Delivery', description: 'Synthetic', vehicleTypes: ['CAR'], collectionCoverage: { kind: 'UK_NATIONWIDE' }, destinationCoverage: { kind: 'UK_NATIONWIDE' }, pricing: rule(), inspectionPackages: [], availability: null }
    let tree; await act(async () => { tree = create(React.createElement(ServiceConfigurationEditor, { category: 'delivery', value, onChange() {} })) })
    assert.ok(button(tree, 'Change pricing method or rates'))
    await act(async () => tree.unmount())
})
test('existing single-rate invalid precision never overwrites the stored pence', async () => {
    const h = await mount()
    const validity = await enter(h.tree, 'Price per road mile (£)', '1.251')
    assert.equal(field(h.tree, 'Price per road mile (£)').props.value, '1.251')
    assert.equal(h.state.value.model.pencePerMile, 125); assert.equal(h.state.changes.length, 0)
    assert.ok(validity.some(Boolean))
    await h.close()
})

test('switching methods retains each pending draft without changing the original price', async () => {
    const initial = rule(), h = await mount(initial)
    await twoRates(h)
    await enter(h.tree, 'Pricing method', 'BANDED_MILEAGE')
    await enter(h.tree, 'Price per mile for rate 1 (£)', '3.50')
    await enter(h.tree, 'Pricing method', 'FIXED')
    await enter(h.tree, 'Your fixed price (£)', '125.00')
    await enter(h.tree, 'Pricing method', 'TIERED_MILEAGE')
    assert.equal(field(h.tree, 'Upper mileage limit for rate 1').props.value, '50')
    assert.equal(field(h.tree, 'Price per mile for rate 1 (£)').props.value, '2.00')
    assert.equal(field(h.tree, 'Price per mile for rate 2 (£)').props.value, '1.25')
    await enter(h.tree, 'Pricing method', 'BANDED_MILEAGE')
    assert.equal(field(h.tree, 'Price per mile for rate 1 (£)').props.value, '3.50')
    await enter(h.tree, 'Pricing method', 'FIXED')
    assert.equal(field(h.tree, 'Your fixed price (£)').props.value, '125.00')
    assert.deepEqual(h.state.value, initial); assert.equal(h.state.changes.length, 0)
    await click(h.tree, 'Cancel replacement')
    assert.deepEqual(h.state.value, initial)
    await h.close()
})
