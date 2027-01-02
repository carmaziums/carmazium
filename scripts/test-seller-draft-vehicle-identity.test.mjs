import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

const source = readFileSync(new URL('../src/lib/sellerDraftVehicleIdentity.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
const { assertSellerDraftVehicleIdentity: verify, readBoundSellerDraftId } = await import('data:text/javascript;base64,' + Buffer.from(compiled).toString('base64'))
const id = '10000000-0000-4000-8000-000000000001'
const otherId = '10000000-0000-4000-8000-000000000002'
const motor = { vrm: 'AB12CDE', bodyType: 'SEDAN' }
const caravan = { bodyType: 'CARAVAN' }
const server = (draft, patch = {}) => ({ ...draft, id, ...patch })
const rejects = (draft, listing, ...expected) => assert.throws(() => verify(draft, listing, expected.length ? expected[0] : id), /Reopen the correct saved listing, or start a new draft/)

test('motor draft restores only against the exact requested server row and matching normalized registration', () => {
  assert.equal(verify({ ...motor, vrm: ' ab 12\tcde\n' }, server(motor), id), undefined)
  assert.equal(verify({ ...motor, damageBoundListingId: id }, server(motor), id), undefined)
  for (const value of [otherId, undefined, null, '', ` ${id}`, 123, { toString: () => id }]) rejects(motor, server(motor, { id: value }))
  for (const expected of ['', ` ${id}`, null, undefined, 123]) rejects(motor, server(motor), expected)
})

test('an explicit snapshot listing ID must be valid and match even when vehicle identifiers agree', () => {
  assert.equal(readBoundSellerDraftId({}), undefined)
  assert.equal(readBoundSellerDraftId({ damageBoundListingId: id }), id)
  for (const value of [otherId, null, undefined, '', ' ', ` ${id}`, `${id} `, 123, true, {}, []]) {
    rejects({ ...motor, damageBoundListingId: value }, server(motor))
  }
  for (const draft of [null, undefined, [], 'draft']) assert.throws(() => readBoundSellerDraftId(draft), /cannot be read safely/)
})

test('motor vehicles require VRMs on both sides; neither matching VIN nor bound ID substitutes', () => {
  const vin = 'WXYZ1234567890123'
  for (const bodyType of ['SEDAN', 'CAMPERVAN', 'MOTORHOME', 'MOTORCYCLE', 'HGV_TRACTOR_UNIT', '', undefined]) {
    const snapshot = { bodyType, vin, damageBoundListingId: id }
    rejects(snapshot, server({ bodyType, vin }))
    rejects({ ...snapshot, vrm: 'AB12CDE' }, server({ bodyType, vin }))
    rejects(snapshot, server({ bodyType, vin, vrm: 'AB12CDE' }))
  }
})

test('VRM and VIN conflicts cannot be excused by an agreeing identifier or bound ID', () => {
  for (const bodyType of ['SEDAN', 'CARAVAN']) {
    const snapshot = { bodyType, vrm: 'AB12CDE', vin: 'CHASSIS123', damageBoundListingId: id }
    rejects(snapshot, server(snapshot, { vrm: 'XY99ZZZ' }))
    rejects(snapshot, server(snapshot, { vin: 'CHASSIS456' }))
    rejects(snapshot, server(snapshot, { vrm: 'XY99ZZZ', vin: 'CHASSIS456' }))
  }
})

test('unreadable or punctuation-bearing identity values never normalize into a false match or empty fallback', () => {
  for (const value of [true, 123, {}, [], 'AB12!CDE', 'AB12-CDE', '---', 'ß12ABC']) {
    rejects({ ...motor, vrm: value, damageBoundListingId: id }, server(motor))
    rejects(motor, server(motor, { vrm: value }))
    rejects({ ...caravan, vin: value, damageBoundListingId: id }, server(caravan))
    rejects({ ...caravan, damageBoundListingId: id }, server(caravan, { vin: value }))
  }
})

test('caravans can match normalized VIN/chassis identity without a registration or preexisting bound ID', () => {
  assert.equal(verify({ bodyType: ' caravan ', vin: ' chassis 123\n' }, server({ ...caravan, vin: 'CHASSIS123' }), id), undefined)
  assert.equal(verify({ ...caravan, vin: 'WXYZ1234567890123' }, server({ ...caravan, vin: 'wxyz1234567890123' }), id), undefined)
  assert.equal(verify({ ...caravan, vrm: 'AB12CDE' }, server({ ...caravan, vrm: 'AB12CDE' }), id), undefined)
})

test('a complete matching identity permits optional one-sided enrichment but never an explicit conflict', () => {
  assert.equal(verify(motor, server(motor, { vin: 'CHASSIS123' }), id), undefined)
  assert.equal(verify({ ...motor, vin: 'CHASSIS123' }, server(motor), id), undefined)
  assert.equal(verify({ ...caravan, vin: 'CHASSIS123' }, server({ ...caravan, vin: 'CHASSIS123', vrm: 'AB12CDE' }), id), undefined)
})

test('an unidentified caravan requires its binding in the same snapshot, never only a separate storage ID', () => {
  const listing = server(caravan)
  rejects(caravan, listing) // expectedListingId represents the stale separate storage key.
  rejects({ ...caravan, damageBoundListingId: otherId }, listing)
  assert.equal(verify({ ...caravan, damageBoundListingId: id }, listing, id), undefined)
  assert.equal(verify({ ...caravan, vrm: ' ', vin: null, damageBoundListingId: id }, { ...listing, vrm: null, vin: '\t' }, id), undefined)
  const inheritedBinding = Object.assign(Object.create({ damageBoundListingId: id }), caravan)
  assert.equal(readBoundSellerDraftId(inheritedBinding), undefined)
  rejects(inheritedBinding, listing)
})

test('one-sided caravan identity cannot use the empty-identity bound-ID exception', () => {
  for (const field of ['vrm', 'vin']) {
    for (const value of ['AB12CDE', 'CHASSIS123']) {
      rejects({ ...caravan, [field]: value, damageBoundListingId: id }, server(caravan))
      rejects({ ...caravan, damageBoundListingId: id }, server({ ...caravan, [field]: value }))
    }
  }
})

test('the caravan exception requires both snapshot and server to identify a caravan', () => {
  for (const bodyType of ['SEDAN', 'CAMPERVAN', 'MOTORHOME', undefined, null, 123]) {
    rejects({ ...caravan, vin: 'CHASSIS123', damageBoundListingId: id }, server({ bodyType, vin: 'CHASSIS123' }))
    rejects({ bodyType, vin: 'CHASSIS123', damageBoundListingId: id }, server({ ...caravan, vin: 'CHASSIS123' }))
  }
})

test('ordinary motor body metadata may change while the vehicle identity still matches', () => {
  assert.equal(verify({ ...motor, bodyType: 'HATCHBACK' }, server(motor, { bodyType: 'ESTATE' }), id), undefined)
})

test('verification is pure and malformed containers fail with an actionable error', () => {
  const draft = Object.freeze({ ...motor, damageBoundListingId: id })
  const listing = Object.freeze(server(motor))
  const before = JSON.stringify({ draft, listing })
  verify(draft, listing, id)
  assert.equal(JSON.stringify({ draft, listing }), before)
  for (const value of [null, undefined, [], 123, 'listing']) { rejects(value, listing); rejects(draft, value) }
})
